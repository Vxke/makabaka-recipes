package cn.makabaka.recipes;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public final class LocalRoutesTest {
    private static final ServerAddress HOST = ServerAddress.parse("192.168.1.20");
    private static final String BASE = HOST.origin();
    private static int count;
    private static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        count++;
    }
    private static void route(String name, String method, boolean main, String expected) {
        check(expected.equals(LocalRoutes.route(HOST, BASE + name, method, main)), name);
    }
    private static boolean missing(File file) {
        try (InputStream ignored = LocalRoutes.openSeed(file)) { return false; }
        catch (IOException expected) { return true; }
    }
    private static void write(File file, String name, String content, boolean compressed) throws IOException {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(file.toPath()))) {
            ZipEntry entry = new ZipEntry(name);
            if (!compressed) {
                CRC32 crc = new CRC32();
                crc.update(bytes);
                entry.setMethod(ZipEntry.STORED);
                entry.setSize(bytes.length);
                entry.setCompressedSize(bytes.length);
                entry.setCrc(crc.getValue());
            }
            out.putNextEntry(entry);
            out.write(bytes);
            out.closeEntry();
        }
    }

    public static void main(String[] args) throws Exception {
        route("/", "GET", true, "index.html");
        route("/?restored=1", "GET", true, "index.html");
        route("/index.html", "GET", true, "index.html");
        route("/app.js?v=2", "GET", false, "app.js");
        route("/images/chef.webp", "GET", false, "images/chef.webp");
        route("/local.mjs", "GET", false, "local.mjs");
        route("/style.css", "GET", false, "style.css");
        check("application/javascript".equals(LocalRoutes.mime("merge.mjs")), "module MIME");
        for (String method : new String[]{"GET","POST","PUT","DELETE","PATCH","OPTIONS"}) {
            route("/api/recipes", method, false, LocalRoutes.NETWORK);
            route("/api/recipes", method, true, LocalRoutes.BLOCK);
        }
        route("/api/status", "GET", false, LocalRoutes.NETWORK);
        route("/api/sync?rev=1", "POST", false, LocalRoutes.NETWORK);
        route("/__offline/recipes", "GET", false, LocalRoutes.SEED);
        route("/__offline/recipes", "GET", true, LocalRoutes.BLOCK);
        route("/__offline/recipes", "POST", false, LocalRoutes.BLOCK);
        for (String path : new String[]{"/api", "/api/../app.js", "/__offline/status", "/__offline/index.html",
                "/.env", "/other.json", "/images/../app.js", "/images/%2e%2e/app.js", "//bad", "/%61pi/status"})
            route(path, "GET", false, LocalRoutes.BLOCK);
        for (String other : new String[]{null, "file:///tmp/x", "content://files", "javascript:void(0)",
                "http://192.168.1.20/api/status", "http://192.168.1.21:3789/api/recipes", "http://127.0.0.1/",
                "https://192.168.1.20:3789/app.js", "https://offline.makabaka.invalid/api/recipes",
                "http://user@192.168.1.20:3789/api/recipes", "http://192.168.1.20:3789@bad.invalid/"}) {
            check(LocalRoutes.BLOCK.equals(LocalRoutes.route(HOST, other, "GET", false)), "cross-origin request");
        }
        File root = Files.createTempDirectory("legacy-route-").toFile();
        File file = LocalRoutes.legacyArchive(root, HOST);
        File other = LocalRoutes.legacyArchive(root, ServerAddress.parse("192.168.1.21"));
        try {
            check(file.getName().equals("http___192.168.1.20_3789.zip"), "1.3 legacy name");
            check(!file.equals(other), "different computer");
            check(missing(file), "no legacy archive");
            Files.createDirectories(file.getParentFile().toPath());
            write(file, "app.js", "untrusted", false);
            check(missing(file), "no execution of old scripts");
            write(file, "api/status", "{}", false);
            check(missing(file), "no stale status");
            write(file, "api/recipes", "{}", true);
            check(missing(file), "no compressed input");
            String seed = "{\"recipes\":[{\"title\":\"旧版菜谱\"}]}";
            write(file, "api/recipes", seed, false);
            try (InputStream data = LocalRoutes.openSeed(file)) {
                check(seed.equals(TemplateFile.readUtf8(data)), "1.3 data migration");
            }
            check(missing(other), "no cross-host migration");
            if (args.length > 0) try (InputStream data = LocalRoutes.openSeed(new File(args[0]))) {
                check(TemplateFile.readUtf8(data).contains("\"recipes\":"), "1.3 demonstration archive");
            }
        } finally {
            Files.deleteIfExists(file.toPath());
            Files.deleteIfExists(file.getParentFile().toPath());
            Files.deleteIfExists(root.toPath());
        }
        System.out.println("Local page and migration checks passed: " + count);
    }
}
