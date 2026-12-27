package cn.makabaka.recipes;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

public final class SyncPolicyTest {
    private static final ServerAddress TARGET = ServerAddress.parse("192.168.2.23");
    private static final String ORIGIN = TARGET.origin();
    private static int count;
    private static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
        count++;
    }
    private static void reject(String path, String method, boolean main) {
        check(SyncPolicy.route(TARGET, ORIGIN + "/" + path, method, main) == null, "rejected route " + path);
    }
    private static void rejectChunk(String value) {
        try {
            SyncPolicy.upload(1, new ByteArrayOutputStream(), offset -> value);
            throw new AssertionError("invalid data accepted");
        } catch (IOException expected) { count++; }
    }

    private static void checkPhoneChange() throws IOException {
        // Simulate background.js splitting a UTF-8 category/step edit in the middle of a Chinese character.
        String prefix = "{\"libraryId\":\"book_1\",\"categoryIds\":[\"dinner\"],\"notes\":[{\"text\":\"";
        StringBuilder json = new StringBuilder(prefix);
        while (json.length() < BackupStream.CHUNK - 1) json.append('a');
        byte[] payload = json.append("焯水后控干，再下锅。\"}]}").toString().getBytes(StandardCharsets.UTF_8);
        String route = SyncPolicy.route(TARGET, ORIGIN + "/api/sync", "POST", false);
        Map<String,String> headers = new HashMap<>();
        headers.put("Authorization", "Bearer phone-test-token");
        headers.put("X-Library-Id", "book_1");
        headers.put("X-Makabaka-Bytes", Integer.toString(payload.length));
        check(SyncPolicy.request(route, headers, false) == null, "probe required before phone changes");
        SyncPolicy.Request approved = SyncPolicy.request(route, headers, true);
        check(approved != null && approved.bytes == payload.length && !approved.probe
            && approved.library.equals("book_1") && approved.authorization.equals(headers.get("Authorization")),
            "device sync headers");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        SyncPolicy.upload(approved.bytes, out, offset -> Base64.getEncoder().encodeToString(
            Arrays.copyOfRange(payload, offset, Math.min(offset + BackupStream.CHUNK, payload.length))));
        check(Arrays.equals(payload, out.toByteArray()), "step notes must survive UTF-8 chunk boundaries");
    }

    public static void main(String[] args) throws Exception {
        check(SyncPolicy.INTERVAL == 900000, "15 minute cycle");
        check(SyncPolicy.BACKOFF == 60000, "initial backoff");
        check(SyncPolicy.TIMEOUT < 180000, "bounded lifetime");
        check(SyncPolicy.eligible(true, ORIGIN, ORIGIN, ORIGIN), "paired job");
        check(!SyncPolicy.eligible(false, ORIGIN, ORIGIN, ORIGIN), "disabled");
        check(!SyncPolicy.eligible(true, ORIGIN, "", ORIGIN), "not paired");
        check(!SyncPolicy.eligible(true, ORIGIN, ORIGIN, "192.168.2.27"), "stale address");
        check(!SyncPolicy.eligible(true, "", "", ""), "no target");
        check(!SyncPolicy.eligible(true, "8.8.8.8", "8.8.8.8", "8.8.8.8"), "not a LAN");
        byte[] wifi = {(byte)192,(byte)168,2,100};
        check(SyncPolicy.sameSubnet(TARGET, wifi, 24), "same subnet");
        check(!SyncPolicy.sameSubnet(TARGET, wifi, 29), "different short subnet");
        check(!SyncPolicy.sameSubnet(TARGET, wifi, 0), "no prefix");
        check(!SyncPolicy.sameSubnet(TARGET, new byte[16], 24), "IPv6 only");
        check(!SyncPolicy.sameSubnet(TARGET, new byte[]{10,0,0,1}, 24), "another network");
        check(SyncPolicy.sameSubnet(ServerAddress.parse("10.0.23.4"), new byte[]{10,0,1,1}, 16), "10.x");
        for (String name : new String[]{"background.html","background.js","catalog.mjs","sync-engine.mjs",
                "merge.mjs","defaults.mjs","personal.mjs","api/status","api/recipes","api/sync"}) {
            String method = name.equals("api/sync") ? "POST" : "GET";
            boolean main = name.equals("background.html");
            check(name.equals(SyncPolicy.route(TARGET, ORIGIN + "/" + name, method, main)), name);
            reject(name, method, !main);
            reject(name, "DELETE", main);
        }
        for (String blocked : new String[]{"index.html", "app.js", "api/config", "api/pair", "__offline/recipes",
                "api/status?forward=1", "api/status#extra", "api/%73tatus", "../app.js", "api/sync", "//api/status"})
            reject(blocked, "GET", false);
        for (String bad : new String[]{null,"file:///data", "https://example.org/api/recipes",
                "http://192.168.2.22:3789/api/status","http://192.168.2.23:3790/api/status"})
            check(SyncPolicy.route(TARGET, bad, "GET", false) == null, "wrong origin");
        check(LocalRoutes.BLOCK.equals(LocalRoutes.route(TARGET, ORIGIN + "/background.html", "GET", true)), "no main route");
        check(LocalRoutes.BLOCK.equals(LocalRoutes.route(TARGET, ORIGIN + "/background.js", "GET", false)), "no subresource");
        Map<String,String> h = new HashMap<>();
        h.put("x-makabaka-probe", "1");
        h.put("Cookie", "not-forwarded");
        SyncPolicy.Request anonymous = SyncPolicy.request("api/status", h, false);
        check(anonymous != null && anonymous.probe && anonymous.authorization == null && anonymous.library == null,
            "anonymous probe");
        check(SyncPolicy.request("api/recipes", h, false) == null, "no anonymous data");
        h.put("Authorization", "Bearer test-only");
        check(SyncPolicy.request("api/status", h, false) == null, "no credentials on probe");
        h.remove("x-makabaka-probe");
        check(SyncPolicy.request("api/status", h, false) == null, "probe first");
        check(SyncPolicy.request("api/status", h, true) != null, "authorized status");
        check(SyncPolicy.request("api/recipes", h, true) != null, "authorized data");
        check(SyncPolicy.request("api/sync", h, true) == null, "library required");
        h.put("x-library-id", "book_1");
        h.put("x-makabaka-bytes", "1234");
        SyncPolicy.Request post = SyncPolicy.request("api/sync", h, true);
        check(post != null && post.bytes == 1234 && "book_1".equals(post.library), "sync post");
        check(SyncPolicy.request("api/status", h, true).library == null, "no library header on GET");
        h.put("x-library-id", "invalid\nheader");
        check(SyncPolicy.request("api/sync", h, true) == null, "header injection");
        h.put("x-library-id", "book_1");
        for (String length : new String[]{"-1","0","1.1","268435457","99999999999"}) {
            h.put("x-makabaka-bytes", length);
            check(SyncPolicy.request("api/sync", h, true) == null, "bad upload size");
        }
        h.put("Authorization","Bearer bad\r\nHost:x");
        check(SyncPolicy.request("api/status", h, true) == null, "bad token");
        byte[] bytes = new byte[BackupStream.CHUNK * 3 + 5];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte)i;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        SyncPolicy.upload(bytes.length, out, offset -> Base64.getEncoder().encodeToString(
            Arrays.copyOfRange(bytes, offset, Math.min(bytes.length, offset + BackupStream.CHUNK))));
        check(Arrays.equals(out.toByteArray(), bytes), "byte offset transfer");
        checkPhoneChange();
        rejectChunk(null);
        rejectChunk("");
        rejectChunk("!!!");
        rejectChunk("aGk=");
        rejectChunk(Base64.getEncoder().encodeToString(bytes));
        for (String result : new String[]{"synced","idle","retry","conflict","pair","confirm","unpaired","busy","error"})
            check(SyncPolicy.recognized(result), "known result");
        check(!SyncPolicy.recognized("bgConfigure"), "no settings on background port");
        check(SyncPolicy.retry("busy") && SyncPolicy.retry("retry"), "retry classes");
        check(!SyncPolicy.retry("conflict") && !SyncPolicy.retry("pair"), "no retry loop");
        check(SyncPolicy.review("pair") && SyncPolicy.review("confirm") && SyncPolicy.review("conflict"), "notify");
        check(SyncPolicy.needsPair("unpaired") && SyncPolicy.needsPair("pair"), "suspend");
        check(SyncPolicy.done("synced") && SyncPolicy.done("idle"), "completed");
        System.out.println("Background network and job policy checks passed: " + count);
    }
}
