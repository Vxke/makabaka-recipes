package cn.makabaka.recipes;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

public final class PackagedWebTest {
    private static final ServerAddress HOST = ServerAddress.parse("192.168.1.20");
    private static final Pattern HTML_ASSET = Pattern.compile("(?:href|src)=[\"']/([^\"'?#]+)");
    private static final Pattern JS_IMPORT = Pattern.compile("\\b(?:from\\s*|import\\s*\\(?\\s*)[\"']\\.?/([\\w.-]+\\.m?js)[\"']");
    private static int count;

    // Background WebView has a smaller allowlist. An unlisted import would otherwise
    // surface only after the phone leaves the foreground.
    private static void checkBackground(File dir, String name, Set<String> seen) throws IOException {
        if (!seen.add(name)) return;
        for (ServerAddress host : new ServerAddress[]{HOST, ServerAddress.BUNDLED}) {
            if (!name.equals(SyncPolicy.route(host, host.origin() + "/" + name, "GET", "background.html".equals(name))))
                throw new AssertionError("Unroutable background dependency: " + name);
        }
        String text = new String(Files.readAllBytes(new File(dir, name).toPath()), StandardCharsets.UTF_8);
        Matcher refs = (name.endsWith(".html") ? HTML_ASSET : JS_IMPORT).matcher(text);
        while (refs.find()) checkBackground(dir, refs.group(1), seen);
    }

    private static void checkFiles(ZipFile zip, File dir, String prefix) throws IOException {
        File[] files = dir.listFiles();
        if (files == null) throw new IOException("Cannot list assets");
        for (File source : files) {
            String path = prefix + source.getName();
            if (source.isDirectory()) {
                checkFiles(zip, source, path + "/");
                continue;
            }
            String url = HOST.origin() + "/" + path;
            if ("background.html".equals(path) || "background.js".equals(path)) {
                if (!path.equals(SyncPolicy.route(HOST, url, "GET", path.endsWith(".html")))
                        || !LocalRoutes.BLOCK.equals(LocalRoutes.route(HOST, url, "GET", false)))
                    throw new AssertionError("Background asset isolation: " + path);
            } else if (!path.equals(LocalRoutes.route(HOST, url, "GET", false)))
                throw new AssertionError("Asset not routed: " + path);
            ZipEntry entry = zip.getEntry("assets/web/" + path);
            if (entry == null || entry.getSize() != source.length() || source.length() == 0)
                throw new AssertionError("Missing or truncated asset: " + path);
            try (InputStream packed = new BufferedInputStream(zip.getInputStream(entry))) {
                byte[] sourceBytes = Files.readAllBytes(source.toPath());
                for (byte next : sourceBytes) if (packed.read() != (next & 255))
                    throw new AssertionError("Asset differs: " + path);
                if (packed.read() != -1) throw new AssertionError("Extra bytes: " + path);
            }
            count++;
        }
    }
    public static void main(String[] args) throws Exception {
        File assets = new File(args[0]);
        try (ZipFile apk = new ZipFile(args[1])) {
            checkFiles(apk, assets, "");
            String html = new String(Files.readAllBytes(new File(assets, "index.html").toPath()), StandardCharsets.UTF_8);
            Matcher refs = HTML_ASSET.matcher(html);
            Set<String> loaded = new HashSet<>();
            while (refs.find()) {
                loaded.add(refs.group(1));
                if (apk.getEntry("assets/web/" + refs.group(1)) == null)
                    throw new AssertionError("Missing HTML dependency: " + refs.group(1));
            }
            for (String file : new String[]{"menu.js", "menu.css", "dish-notes.js", "dish-notes.css"})
                if (!loaded.contains(file)) throw new AssertionError("Menu dependency not referenced: " + file);
            checkBackground(assets, "background.html", new HashSet<>());
            Enumeration<? extends ZipEntry> contents = apk.entries();
            int found = 0;
            while (contents.hasMoreElements()) {
                ZipEntry entry = contents.nextElement();
                if (entry.getName().startsWith("assets/") && !entry.isDirectory()) found++;
            }
            if (count != found) throw new AssertionError("Unexpected assets");
        }
        System.out.println("Bundled web files compared byte-for-byte: " + count);
    }
}
