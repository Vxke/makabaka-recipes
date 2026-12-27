package cn.makabaka.recipes;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;

/** All stream access is serialized on the worker. Navigation or cancellation invalidates pending callbacks. */
final class BackupDocuments {
    interface Reply { void send(String status, int next, String message); }
    private final Activity activity;
    private final int request;
    private final ExecutorService worker;
    private final Reply reply;
    private long expected;
    private int next;
    private boolean selecting;
    private boolean writing;
    private int generation;
    private BackupStream stream; // Worker access only.

    BackupDocuments(Activity activity, int request, ExecutorService worker, Reply reply) {
        this.activity = activity;
        this.request = request;
        this.worker = worker;
        this.reply = reply;
    }

    boolean busy() { return expected > 0; }

    private static long number(Object value) {
        return value instanceof Integer || value instanceof Long ? ((Number) value).longValue() : -1;
    }

    void receive(String type, JSONObject data, boolean otherFile) {
        if ("backupStart".equals(type)) {
            if (otherFile || busy()) {
                reply.send("busy", next, "请先完成当前文件操作");
                return;
            }
            if (!activity.hasWindowFocus()) {
                reply.send("error", 0, "请回到菜谱页面后再备份");
                return;
            }
            long bytes = number(data.opt("bytes"));
            if (!BackupStream.validLength(bytes)) {
                reply.send("error", 0, "备份文件大小须在 256 MiB 以内");
                return;
            }
            expected = bytes;
            next = 0;
            selecting = true;
            String time = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date());
            Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json").putExtra(Intent.EXTRA_TITLE, "玛卡巴卡菜谱-手机备份-" + time + ".json");
            try { activity.startActivityForResult(create, request); }
            catch (RuntimeException unavailable) { stop("error", "无法打开系统保存窗口"); }
        } else if ("backupAbort".equals(type)) {
            if (busy()) stop("cancelled", "已中止备份，请勿使用未写完的文件");
        } else if (!busy()) {
            reply.send("error", 0, "请先选择备份保存位置");
        } else if (selecting || writing) {
            reply.send("busy", next, "请等待上一块写入完成");
        } else if ("backupChunk".equals(type) && data.opt("data") instanceof String) {
            long index = number(data.opt("index"));
            String chunk = (String) data.opt("data");
            perform("chunk", () -> stream.append(index, chunk));
        } else if ("backupEnd".equals(type)) {
            final int finalIndex = next;
            perform("saved", () -> {
                stream.finish();
                stream = null;
                return finalIndex;
            });
        } else stop("error", "无效的备份指令，已停止写入");
    }

    boolean onResult(int code, Uri uri) {
        if (code != request) return false;
        if (!selecting || !busy()) return true;
        selecting = false;
        if (uri == null) {
            stop("cancelled", "已取消保存");
            return true;
        }
        final long bytes = expected;
        perform("ready", () -> {
            if (!PageDocuments.granted(activity, uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
                throw new IOException("No grant");
            OutputStream out = activity.getContentResolver().openOutputStream(uri, "w");
            stream = new BackupStream(out, bytes);
            return 0;
        });
        return true;
    }

    private interface Step { int run() throws IOException; }
    private void perform(String status, Step action) {
        final int id = generation;
        writing = true;
        worker.execute(() -> {
            try {
                int index = action.run();
                activity.runOnUiThread(() -> {
                    if (id != generation) return;
                    writing = false;
                    next = index;
                    boolean saved = "saved".equals(status);
                    if (saved) expected = 0;
                    reply.send(status, index, saved ? "手机备份已保存" : "");
                });
            } catch (IOException | RuntimeException error) {
                activity.runOnUiThread(() -> {
                    if (id == generation) stop("error", "备份未完成，请检查存储空间并重新导出");
                });
            }
        });
    }

    private void stop(String status, String message) {
        int index = next;
        close();
        reply.send(status, index, message);
    }

    void close() {
        generation++;
        selecting = false;
        writing = false;
        expected = 0;
        worker.execute(() -> {
            if (stream != null) {
                try { stream.close(); } catch (IOException | RuntimeException ignored) { }
                stream = null;
            }
        });
    }
}
