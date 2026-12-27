package cn.makabaka.recipes;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

public final class BackupStreamTest {
    private static int count;
    private interface Action { void run() throws IOException; }
    private static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        count++;
    }
    private static void rejects(Action action, String name) {
        try { action.run(); throw new AssertionError(name); }
        catch (IOException expected) { count++; }
    }
    private static String encode(byte[] bytes) { return Base64.getEncoder().encodeToString(bytes); }

    public static void main(String[] args) throws Exception {
        check(BackupStream.isJsonInput(new String[]{".json,application/json"}), "combined accept");
        check(BackupStream.isJsonInput(new String[]{"application/json", ".json"}), "separate accept");
        check(BackupStream.isJsonInput(new String[]{".JSON"}), "extension");
        check(!BackupStream.isJsonInput(new String[]{"image/*"}), "photo");
        check(!BackupStream.isJsonInput(new String[]{"text/plain", ".md"}), "template");
        for (String mime : BackupStream.TYPES)
            check(BackupStream.allowedName("我的手机备份.JSON", mime), "JSON MIME");
        check(BackupStream.allowedName("backup.json", null), "unknown MIME");
        check(!BackupStream.allowedName("backup.json.txt", "text/plain"), "double extension");
        check(!BackupStream.allowedName("backup.json", "image/png"), "wrong MIME");
        check(!BackupStream.allowedName("../backup.json", "application/json"), "unsafe path");
        check(!BackupStream.validLength(-1) && !BackupStream.validLength(0), "invalid size");
        check(BackupStream.validLength(268435456L), "256 MiB permitted");
        check(!BackupStream.validLength(268435457L), "over limit");
        check(!BackupStream.bounded(new ByteArrayInputStream(new byte[0])), "empty stream");
        check(BackupStream.bounded(new ByteArrayInputStream(new byte[]{1})), "nonempty stream");
        byte[] prefix = "{\"title\":\"".getBytes(StandardCharsets.UTF_8);
        byte[] chars = "菜谱🥘\"}".getBytes(StandardCharsets.UTF_8);
        byte[] body = new byte[BackupStream.CHUNK * 3 - 1 + chars.length];
        Arrays.fill(body, (byte)'a');
        System.arraycopy(prefix, 0, body, 0, prefix.length);
        System.arraycopy(chars, 0, body, body.length - chars.length, chars.length);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        BackupStream writer = new BackupStream(out, body.length);
        for (int off = 0, index = 0; off < body.length; off += BackupStream.CHUNK, index++) {
            String chunk = encode(Arrays.copyOfRange(body, off, Math.min(body.length, off + BackupStream.CHUNK)));
            check(writer.append(index, chunk) == index + 1, "sequential acknowledgement");
        }
        writer.finish();
        check(Arrays.equals(body, out.toByteArray()), "split UTF-8 preserved");
        rejects(() -> writer.append(4, "YQ=="), "no writes after finish");
        rejects(writer::finish, "no duplicate finish");
        rejects(() -> new BackupStream(null, 3), "no stream");
        rejects(() -> new BackupStream(out, 0), "missing length");
        rejects(() -> new BackupStream(out, BackupStream.LIMIT + 1), "oversize");
        BackupStream test = new BackupStream(new ByteArrayOutputStream(), 2);
        rejects(() -> test.append(1, "YQ=="), "out of order");
        rejects(() -> test.append(-1, "YQ=="), "negative index");
        rejects(() -> test.append(0, "!!!?"), "invalid base64");
        rejects(() -> test.append(0, ""), "empty chunk");
        rejects(() -> test.append(0, "YQ"), "unpadded base64");
        rejects(() -> test.append(0, "YWJj"), "size mismatch");
        rejects(() -> test.append(0, encode(new byte[BackupStream.CHUNK + 1])), "chunk too large");
        test.append(0, "YQ==");
        rejects(() -> test.append(0, "YQ=="), "duplicate");
        rejects(test::finish, "truncated transfer");
        test.close();
        rejects(() -> test.append(1, "YQ=="), "cancelled");
        OutputStream broken = new OutputStream() {
            @Override public void write(int b) throws IOException { throw new IOException("full"); }
        };
        BackupStream failure = new BackupStream(broken, 1);
        rejects(() -> failure.append(0, "YQ=="), "write failure");
        rejects(failure::finish, "failed transfer cannot complete");
        System.out.println("Backup transfer checks passed: " + count);
    }
}
