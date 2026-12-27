package cn.makabaka.recipes;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** File format policy shared by the Android picker, exporter and JVM tests. */
final class TemplateFile {
    static final int MAX_BYTES = 64 * 1024;
    static final String[] TYPES = { "text/plain", "text/markdown", "text/x-markdown", "application/octet-stream" };
    final String name;
    final String mime;
    final byte[] content;

    private TemplateFile(String extension, byte[] content) {
        this.name = "玛卡巴卡菜谱模板." + extension;
        this.mime = "txt".equals(extension) ? "text/plain" : "text/markdown";
        this.content = content;
    }

    static TemplateFile create(String format, String text) {
        if (!"txt".equals(format) && !"md".equals(format)) return null;
        if (text == null || text.length() > MAX_BYTES || !plainText(text)) return null;
        if (!StandardCharsets.UTF_8.newEncoder().canEncode(text)) return null;
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        return data.length > MAX_BYTES ? null : new TemplateFile(format, data);
    }

    private static boolean plainText(String text) {
        if (text.trim().isEmpty()) return false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isISOControl(c) && c != '\t' && c != '\n' && c != '\r') return false;
        }
        return true;
    }

    // Some older document providers label a Markdown file as generic binary data.
    // Its extension, length and actual UTF-8 contents must also pass validation.
    static boolean acceptedName(String name, String mime) {
        if (name == null || name.contains("/") || name.contains("\\") || !plainText(name)) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        if (!lower.endsWith(".txt") && !lower.endsWith(".md")) return false;
        if (mime == null || mime.isEmpty()) return true;
        for (String type : TYPES) if (type.equalsIgnoreCase(mime)) return true;
        return false;
    }

    static boolean isTextInput(String[] accepted) {
        if (accepted == null) return false;
        for (String value : accepted) {
            if (value == null) continue;
            for (String item : value.toLowerCase(Locale.ROOT).split(",")) {
                switch (item.trim()) {
                    case ".txt": case ".md": case "text/plain": case "text/markdown": case "text/x-markdown": return true;
                }
            }
        }
        return false;
    }

    static boolean checkContents(InputStream source) throws IOException {
        return plainText(readUtf8(source));
    }

    static String readUtf8(InputStream source) throws IOException {
        if (source == null) throw new IOException("Missing stream");
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = source.read(buffer)) != -1) {
            if (data.size() + count > MAX_BYTES) throw new IOException("Size limit exceeded");
            data.write(buffer, 0, count);
        }
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data.toByteArray())).toString();
    }

}
