package cn.makabaka.recipes;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** LAN and cloud have disjoint network permissions. All executable code comes from the APK. */
final class LocalRoutes {
    static final String NETWORK = ":api";
    static final String SEED = ":seed";
    static final String BLOCK = ":blocked";

    static String route(ServerAddress host, String url, String method, boolean main) {
        if (host == null) return BLOCK;
        if (host.permitsRpc(url, method, main)) return NETWORK;
        if (!host.owns(url)) return BLOCK;
        String path = URI.create(url).getRawPath();
        if (path == null || path.contains("..") || path.contains("//")) return BLOCK;
        if (path.startsWith("/api/")) return main || host.bundled() ? BLOCK : NETWORK;
        if (!"GET".equals(method)) return BLOCK;
        if (path.isEmpty() || "/".equals(path) || "/index.html".equals(path)) return "index.html";
        if (main) return BLOCK;
        if ("/__offline/recipes".equals(path)) return host.bundled() ? BLOCK : SEED;
        if ("/background.html".equals(path) || "/background.js".equals(path)) return BLOCK;
        if (!path.startsWith("/")) return BLOCK;
        String name = path.substring(1);
        return mime(name) != null ? name : BLOCK;
    }

    static String mime(String name) {
        if (name == null || name.length() > 160 || name.contains("..")) return null;
        if ("index.html".equals(name)) return "text/html";
        if (name.matches("[a-zA-Z0-9_-][a-zA-Z0-9._-]*[.]m?js")) return "application/javascript";
        if (name.matches("[a-zA-Z0-9_-][a-zA-Z0-9._-]*[.]css")) return "text/css";
        if (!name.matches("images/[a-zA-Z0-9_-][a-zA-Z0-9._-]*")) return null;
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
        return null;
    }

    static File legacyArchive(File root, ServerAddress server) {
        return new File(new File(root, "offline-v1"), server.origin().replaceAll("[^a-zA-Z0-9.-]", "_") + ".zip");
    }

    /** 1.3 migration reads only the data entry. Never evaluate old HTML, scripts, or cached API status. */
    static InputStream openSeed(File file) throws IOException {
        if (!file.isFile() || file.length() > BackupStream.LIMIT) throw new IOException("No seed");
        final ZipFile zip = new ZipFile(file);
        try {
            ZipEntry entry = zip.getEntry("api/recipes");
            if (entry == null || entry.isDirectory() || entry.getMethod() != ZipEntry.STORED
                    || entry.getSize() <= 0 || entry.getSize() > BackupStream.LIMIT
                    || entry.getCompressedSize() != entry.getSize()) throw new IOException("Invalid seed");
            return new FilterInputStream(new BufferedInputStream(zip.getInputStream(entry), 32768)) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { zip.close(); }
                }
            };
        } catch (IOException | RuntimeException failure) {
            zip.close();
            throw failure;
        }
    }
}
