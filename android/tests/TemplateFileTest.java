package cn.makabaka.recipes;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class TemplateFileTest {
    private static int count;
    private static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        count++;
    }

    private static boolean readable(byte[] data) {
        try {
            return TemplateFile.checkContents(new ByteArrayInputStream(data));
        } catch (IOException expected) {
            return false;
        }
    }

    public static void main(String[] args) {
        check(TemplateFile.isTextInput(new String[]{".txt,.md,text/plain,text/markdown"}), "combined filter");
        check(TemplateFile.isTextInput(new String[]{"text/plain", "text/markdown"}), "split filter");
        check(TemplateFile.isTextInput(new String[]{".md"}), "extension only");
        check(TemplateFile.isTextInput(new String[]{"text/x-markdown"}), "legacy filter");
        check(!TemplateFile.isTextInput(new String[]{"image/*"}), "image filter");
        check(!TemplateFile.isTextInput(null), "missing filter");
        check(TemplateFile.acceptedName("菜谱.TXT", "text/plain"), "Chinese TXT");
        check(TemplateFile.acceptedName("recipe.md", "text/markdown"), "markdown");
        check(TemplateFile.acceptedName("recipe.md", "application/octet-stream"), "generic MD");
        check(TemplateFile.acceptedName("recipe.MD", null), "older provider");
        check(!TemplateFile.acceptedName("recipe.jpg", "text/plain"), "mismatched name");
        check(!TemplateFile.acceptedName("recipe.md", "image/gif"), "mismatched MIME");
        check(!TemplateFile.acceptedName("recipe.txt.html", "text/plain"), "double extension");
        check(!TemplateFile.acceptedName("../x.md", "text/plain"), "path");
        check(!TemplateFile.acceptedName("a\\b.md", "text/plain"), "Windows path");
        String text = "\ufeff# 菜谱🍳\r\n食材\t做法\n";
        TemplateFile txt = TemplateFile.create("txt", text);
        TemplateFile md = TemplateFile.create("md", text);
        check("玛卡巴卡菜谱模板.txt".equals(txt.name) && "text/plain".equals(txt.mime), "TXT name and MIME");
        check("玛卡巴卡菜谱模板.md".equals(md.name) && "text/markdown".equals(md.mime), "MD name and MIME");
        check(Arrays.equals(txt.content, text.getBytes(StandardCharsets.UTF_8)), "UTF-8 unchanged");
        check(readable(md.content) && readable(txt.content), "round trip");
        check(!readable(new byte[]{(byte)0xff, (byte)0xfe, 'x'}), "invalid UTF-8");
        check(!readable(new byte[]{'a', 0, 'b'}), "binary content");
        byte[] bytes = new byte[65536];
        Arrays.fill(bytes, (byte)'a');
        check(readable(bytes), "64 KiB");
        check(!readable(Arrays.copyOf(bytes, 65537)), "oversized input");
        check(TemplateFile.create("txt", new String(bytes, StandardCharsets.UTF_8)) != null, "max output");
        check(TemplateFile.create("md", new String(bytes, StandardCharsets.UTF_8) + "x") == null, "oversized output");
        char[] many = new char[24000];
        Arrays.fill(many, '菜');
        check(TemplateFile.create("md", new String(many)) == null, "multi-byte overflow");
        for (String format : new String[]{"html", null, "exe", "../../x", "md.exe", "TXT"}) {
            check(TemplateFile.create(format, text) == null, "unsafe format");
        }
        for (String bad : new String[]{"", null, "  ", "x\u0000y", "\ud800"}) {
            check(TemplateFile.create("txt", bad) == null, "unsafe contents");
        }
        System.out.println("Template file policy checks passed: " + count);
    }
}
