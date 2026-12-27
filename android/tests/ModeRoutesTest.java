package cn.makabaka.recipes;

/** Pure-Java coverage of the actual foreground/background routing decisions. */
public final class ModeRoutesTest {
    private static final ServerAddress LAN = ServerAddress.parse("192.168.1.8");
    private static final ServerAddress APP = ServerAddress.BUNDLED;
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String RPC = "https://abcdefghijklmnop1234.supabase.co/rest/v1/rpc/mkbk_sync";
    private static int checks;

    private static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
        checks++;
    }

    private static void blocked(ServerAddress target, String url, String method, boolean main) {
        check(LocalRoutes.BLOCK.equals(LocalRoutes.route(target, url, method, main)),
            "foreground must block " + method + " " + url);
        check(SyncPolicy.route(target, url, method, main) == null, "background must block " + method + " " + url);
    }

    public static void main(String[] args) {
        check(APP.origin().equals(ORIGIN), "bundled origin");
        check(APP == ServerAddress.stored(ORIGIN), "resume selected mode");
        check(ServerAddress.parse(ORIGIN) == null, "address field still accepts only private LAN addresses");
        check(LAN.origin().equals(ServerAddress.stored(LAN.origin()).origin()), "LAN resume");
        check(!LAN.bundled(), "LAN identity");
        check(LAN.startPage(null).equals("http://192.168.1.8:3789/"), "LAN home");
        check(APP.startPage(null).equals(ORIGIN + "/"), "resume URI does not force a mode");
        for (String mode : new String[]{"solo", "cloud"}) {
            String page = APP.startPage(mode);
            check(page.equals(ORIGIN + "/?mode=" + mode), "initial intent");
            check("index.html".equals(LocalRoutes.route(APP, page, "GET", true)), "bundled mode home");
            check(SyncPolicy.route(APP, page, "GET", true) == null, "no UI in job");
        }
        check(SyncPolicy.eligible(true, ORIGIN, ORIGIN, ORIGIN), "cloud scheduled");
        check(!SyncPolicy.eligible(true, ORIGIN, "", ORIGIN), "solo not scheduled");
        check(!SyncPolicy.eligible(false, ORIGIN, ORIGIN, ORIGIN), "cloud disabled");
        check(!SyncPolicy.eligible(true, ORIGIN, ORIGIN, LAN.origin()), "superseded LAN job");
        check(!SyncPolicy.eligible(true, LAN.origin(), LAN.origin(), ORIGIN), "superseded cloud job");
        check(!SyncPolicy.sameSubnet(APP, new byte[]{10, 0, 0, 1}, 24), "no LAN binding on bundled origin");
        for (String bad : new String[]{ORIGIN + "/", ORIGIN + ":443", ORIGIN + ".invalid", RPC,
                "https://user@appassets.androidplatform.net", "http://appassets.androidplatform.net"})
            check(ServerAddress.stored(bad) == null, "invalid saved origin " + bad);

        for (String method : new String[]{"POST", "OPTIONS"}) {
            check(LocalRoutes.NETWORK.equals(LocalRoutes.route(APP, RPC, method, false)), "CORS foreground " + method);
            check(SyncPolicy.CLOUD.equals(SyncPolicy.route(APP, RPC, method, false)), "CORS background " + method);
            blocked(LAN, RPC, method, false);
            blocked(APP, RPC, method, true);
            for (String bad : new String[]{null, RPC + "/", RPC + "?apikey=bad", RPC + "#anything",
                    RPC.replace("https:", "http:"), RPC.replace("abcdefghijklmnop1234", "abcd"),
                    RPC.replace("1234", "12345"), RPC.replace("supabase.co", "supabase.co.invalid"),
                    RPC.replace("supabase.co", "example.com"), RPC.replace(".co/", ".co:444/"),
                    RPC.replace("https://", "https://user@"), RPC.replace("https://", "//"),
                    RPC.replace("mkbk_sync", "other"), RPC.replace("rpc/", "rpc/../rpc/"),
                    RPC.replace("rpc/", "rpc%2f"), LAN.origin() + "/api/sync", ORIGIN + "/api/sync"})
                blocked(APP, bad, method, false);
        }
        for (String method : new String[]{"GET", "DELETE", "PUT", "HEAD", "PATCH"})
            blocked(APP, RPC, method, false);
        for (String path : new String[]{"api/recipes", "api/status", "__offline/recipes", "api/sync"})
            blocked(APP, ORIGIN + "/" + path, "GET", false);
        for (String file : new String[]{"modes.js", "cloud.mjs", "personal.mjs", "merge.mjs",
                "catalog.mjs", "sync-engine.mjs", "defaults.mjs"}) {
            String url = ORIGIN + "/" + file;
            check(file.equals(LocalRoutes.route(APP, url, "GET", false)), "app asset " + file);
            check(file.equals(SyncPolicy.route(APP, url, "GET", false)), "job asset " + file);
            blocked(LAN, url, "GET", false);
            blocked(APP, url, "POST", false);
        }
        for (ServerAddress host : new ServerAddress[]{LAN, APP}) {
            for (String file : new String[]{"modes.css", "menu.js", "menu.css", "dish-notes.js", "dish-notes.css"}) {
                String url = host.origin() + "/" + file;
                check(file.equals(LocalRoutes.route(host, url, "GET", false)), "foreground " + url);
                check((file.endsWith(".js") ? "application/javascript" : "text/css").equals(LocalRoutes.mime(file)),
                    "correct MIME type " + file);
                check(SyncPolicy.route(host, url, "GET", false) == null, "no UI in background " + url);
                blocked(host, url, "POST", false);
                blocked(host, url, "GET", true);
            }
        }
        check(SyncPolicy.HOME.equals(SyncPolicy.route(APP, ORIGIN + "/background.html", "GET", true)), "job home");
        check(LocalRoutes.BLOCK.equals(LocalRoutes.route(APP, ORIGIN + "/background.html", "GET", true)), "isolated job");
        check(SyncPolicy.route(APP, ORIGIN + "/app.js", "GET", false) == null, "no app script in job");
        System.out.println("Standalone, LAN and cloud routing checks passed: " + checks);
    }
}
