package cn.makabaka.recipes;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Base64;
import java.util.Locale;

/** One backup is written in acknowledged, ordered chunks. No whole-library buffer in the native process. */
final class BackupStream implements Closeable {
    static final long LIMIT = 256L * 1024 * 1024;
    static final int CHUNK = 48 * 1024;
    static final String[] TYPES = {"application/json", "text/json", "text/plain", "application/octet-stream"};
    private final OutputStream out;
    private final long expected;
    private int next;
    private long written;
    private boolean closed;

    BackupStream(OutputStream out, long bytes) throws IOException {
        if (out == null || !validLength(bytes)) throw new IOException("Invalid backup");
        this.out = out;
        expected = bytes;
    }

    static boolean validLength(long size) { return size > 0 && size <= LIMIT; }

    static boolean isJsonInput(String[] types) {
        if (types == null) return false;
        for (String value : types) {
            if (value == null) continue;
            for (String type : value.toLowerCase(Locale.ROOT).split(",")) {
                switch (type.trim()) {
                    case ".json": case "application/json": case "text/json": return true;
                }
            }
        }
        return false;
    }

    static boolean allowedName(String name, String type) {
        if (name == null || name.contains("/") || name.contains("\\")
                || !name.toLowerCase(Locale.ROOT).endsWith(".json")) return false;
        if (type == null || type.isEmpty()) return true;
        for (String candidate : TYPES) if (candidate.equalsIgnoreCase(type)) return true;
        return false;
    }

    static boolean bounded(InputStream stream) throws IOException {
        if (stream == null) return false;
        byte[] data = new byte[32768];
        long total = 0;
        int amount;
        while ((amount = stream.read(data)) != -1) {
            total += amount;
            if (total > LIMIT || Thread.currentThread().isInterrupted()) return false;
        }
        return validLength(total);
    }

    int append(long index, String base64) throws IOException {
        if (closed || index != next || base64 == null || base64.isEmpty()
                || base64.length() > CHUNK / 3 * 4 || base64.length() % 4 != 0)
            throw new IOException("Invalid backup chunk");
        final byte[] data;
        try { data = Base64.getDecoder().decode(base64); }
        catch (IllegalArgumentException invalid) { throw new IOException("Invalid base64"); }
        if (written + data.length > expected) throw new IOException("Incorrect size");
        out.write(data);
        written += data.length;
        return ++next;
    }

    void finish() throws IOException {
        if (closed || written != expected) throw new IOException("Incomplete backup");
        out.flush();
        close();
    }

    @Override public void close() throws IOException {
        if (!closed) {
            closed = true;
            out.close();
        }
    }
}
