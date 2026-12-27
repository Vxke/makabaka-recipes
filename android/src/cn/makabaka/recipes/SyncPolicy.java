package cn.makabaka.recipes;

import java.io.IOException;
import java.io.OutputStream;
import java.net.URI;
import java.util.Base64;
import java.util.Map;

/** Shared rules for job requests. No URL, header or arbitrary script is accepted from a message port. */
final class SyncPolicy {
    static final long INTERVAL = 15 * 60 * 1000L;
    static final long BACKOFF = 60 * 1000L;
    static final long TIMEOUT = 150 * 1000L;
    static final String HOME = "background.html";
    static final String STATUS = "api/status";
    static final String RECIPES = "api/recipes";
    static final String SYNC = "api/sync";
    static final String CLOUD = ":cloud";

    static boolean eligible(boolean enabled, String address, String paired, String selected) {
        return enabled && address != null && address.equals(paired) && address.equals(selected)
            && ServerAddress.stored(address) != null;
    }

    static boolean sameSubnet(ServerAddress host, byte[] address, int prefix) {
        if (host == null || host.bundled() || address == null || address.length != 4 || prefix < 8 || prefix > 32) return false;
        String[] octets = URI.create(host.origin()).getHost().split("[.]");
        int network = 0, server = 0;
        for (int i = 0; i < 4; i++) {
            network = (network << 8) | (address[i] & 255);
            server = (server << 8) | Integer.parseInt(octets[i]);
        }
        return (network >>> (32 - prefix)) == (server >>> (32 - prefix));
    }

    static String route(ServerAddress host, String url, String method, boolean main) {
        if (host == null) return null;
        if (host.permitsRpc(url, method, main)) return CLOUD;
        if (!host.owns(url)) return null;
        URI parsed = URI.create(url);
        if (parsed.getRawQuery() != null || parsed.getRawFragment() != null) return null;
        String path = parsed.getRawPath();
        if (path == null || !path.startsWith("/")) return null;
        String key = path.substring(1);
        if (main) return "GET".equals(method) && HOME.equals(key) ? HOME : null;
        if (host.bundled() && key.startsWith("api/")) return null;
        if ("POST".equals(method)) return SYNC.equals(key) ? SYNC : null;
        if (!"GET".equals(method)) return null;
        switch (key) {
            case "background.js": case "sync-engine.mjs": case "catalog.mjs": case "merge.mjs":
            case "cloud.mjs": case "modes.js":
            case "defaults.mjs": case "personal.mjs": case STATUS: case RECIPES: return key;
            default: return null;
        }
    }

    static boolean recognized(String state) {
        if (state == null) return false;
        switch (state) {
            case "synced": case "idle": case "retry": case "conflict": case "pair":
            case "confirm": case "unpaired": case "busy": case "error": return true;
            default: return false;
        }
    }
    static boolean retry(String state) { return "busy".equals(state) || "retry".equals(state); }
    static boolean done(String state) { return "synced".equals(state) || "idle".equals(state); }
    static boolean review(String state) {
        return "pair".equals(state) || "conflict".equals(state) || "confirm".equals(state);
    }
    static boolean needsPair(String state) { return "pair".equals(state) || "unpaired".equals(state); }

    private static String header(Map<String,String> headers, String key) {
        for (Map.Entry<String,String> pair : headers.entrySet())
            if (key.equalsIgnoreCase(pair.getKey())) return pair.getValue();
        return null;
    }

    static final class Request {
        final boolean probe;
        final String authorization;
        final String library;
        final int bytes;
        Request(boolean probe, String authorization, String library, int bytes) {
            this.probe = probe;
            this.authorization = authorization;
            this.library = library;
            this.bytes = bytes;
        }
    }

    static Request request(String route, Map<String,String> headers, boolean probed) {
        if (headers == null || !(STATUS.equals(route) || RECIPES.equals(route) || SYNC.equals(route))) return null;
        String probe = header(headers, "X-Makabaka-Probe");
        String auth = header(headers, "Authorization");
        String library = header(headers, "X-Library-Id");
        if (probe != null) {
            if (!"1".equals(probe) || !STATUS.equals(route) || auth != null || library != null) return null;
            return new Request(true, null, null, 0);
        }
        if (!probed || auth == null || !auth.matches("Bearer [a-zA-Z0-9._~+/=-]{1,512}")) return null;
        if (!SYNC.equals(route)) return new Request(false, auth, null, 0);
        String length = header(headers, "X-Makabaka-Bytes");
        if (length == null || !length.matches("[0-9]{1,9}") || library == null
                || !library.matches("[A-Za-z0-9_-]{1,160}")) return null;
        int bytes = Integer.parseInt(length);
        return BackupStream.validLength(bytes) ? new Request(false, auth, library, bytes) : null;
    }

    interface Source { String chunk(int offset) throws IOException; }
    static void upload(int bytes, OutputStream out, Source source) throws IOException {
        if (!BackupStream.validLength(bytes)) throw new IOException("Bad upload size");
        int written = 0;
        while (written < bytes) {
            String raw = source.chunk(written);
            if (raw == null || raw.length() == 0 || raw.length() > BackupStream.CHUNK / 3 * 4)
                throw new IOException("Bad upload block");
            byte[] data;
            try { data = Base64.getDecoder().decode(raw); }
            catch (IllegalArgumentException bad) { throw new IOException("Bad upload encoding"); }
            if (data.length < 1 || data.length > bytes - written) throw new IOException("Bad upload length");
            out.write(data);
            written += data.length;
        }
    }
}
