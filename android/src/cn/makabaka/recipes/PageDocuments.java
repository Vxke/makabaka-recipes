package cn.makabaka.recipes;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Process;
import android.provider.OpenableColumns;
import android.util.JsonReader;
import android.util.JsonToken;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** File operations and native controls scoped to one main-frame document. */
final class PageDocuments {
    private final MainActivity activity;
    private final WebView view;
    private final ServerAddress server;
    private final BackupDocuments backup;
    private final int openRequest;
    private final int saveRequest;
    private final int cameraRequest;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebMessagePort port;
    private boolean closed;
    private ValueCallback<Uri[]> picker;
    private boolean pickingText;
    private boolean pickingBackup;
    private TemplateFile pending;
    private boolean awaitingDocument;
    private Uri capture;

    PageDocuments(MainActivity activity, WebView view, ServerAddress server, int firstRequest) {
        this.activity = activity;
        this.view = view;
        this.server = server;
        this.openRequest = firstRequest;
        this.saveRequest = firstRequest + 1;
        this.cameraRequest = firstRequest + 2;
        this.backup = new BackupDocuments(activity, firstRequest + 3, worker, this::backupReply);
    }

    private boolean active() {
        return !closed && !activity.isFinishing() && !activity.isDestroyed() && server.owns(view.getUrl());
    }

    void attach() {
        if (!active()) return;
        try {
            WebMessagePort[] pair = view.createWebMessageChannel();
            port = pair[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort sender, WebMessage event) {
                    if (active() && port != null && event != null) receive(event.getData());
                }
            });
            // The channel is delivered to the main frame of this exact origin, never to "*".
            view.postWebMessage(new WebMessage("makabaka:template-port", new WebMessagePort[]{pair[1]}),
                Uri.parse(server.origin()));
        } catch (RuntimeException unavailable) {
            closePort(); // Keep image and text picking usable on faulty WebView builds.
        }
    }

    boolean choose(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (!active() || pending != null || picker != null || backup.busy() || params == null
                || params.getMode() != WebChromeClient.FileChooserParams.MODE_OPEN) return false;
        picker = callback;
        pickingBackup = BackupStream.isJsonInput(params.getAcceptTypes());
        pickingText = !pickingBackup && TemplateFile.isTextInput(params.getAcceptTypes());
        if (!pickingText && !pickingBackup && params.isCaptureEnabled()) {
            try {
                capture = CameraProvider.create(activity);
                activity.startActivityForResult(CameraProvider.intent(capture), cameraRequest);
                return true;
            } catch (IOException | RuntimeException noCamera) {
                releaseCapture(true);
                toast("无法启动相机，请从相册选择");
            }
        }
        chooseDocument();
        return true;
    }

    private void chooseDocument() {
        Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        if (pickingBackup) {
            open.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, BackupStream.TYPES);
        } else if (pickingText) {
            open.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, TemplateFile.TYPES);
        } else {
            open.setType("image/*");
        }
        try {
            activity.startActivityForResult(open, openRequest);
        } catch (RuntimeException unavailable) {
            finishPicker(null);
            toast("打不开系统文件选择器");
        }
    }

    private void receive(String message) {
        if (message == null || message.length() > TemplateFile.MAX_BYTES * 2) return;
        if (control(message)) return;
        if (pending != null || picker != null || backup.busy()) {
            reply("busy", "请先完成当前文件操作");
            return;
        }
        if (!activity.hasWindowFocus()) {
            reply("error", "请回到菜谱页面后再保存");
            return;
        }
        try {
            pending = parseCommand(message);
        } catch (IOException | IllegalStateException invalid) {
            pending = null;
        }
        if (pending == null) {
            reply("error", "请选择 TXT 或 MD，模板须为 64 KiB 以内的非空文本");
            return;
        }
        // Exports contain local data and require a user-selected document, not a network session.
        saveAs();
    }

    private boolean control(String message) {
        try {
            JSONObject data = new JSONObject(message);
            String type = data.optString("type");
            if (type.startsWith("bg")) {
                if (!server.origin().equals(SyncJobs.address(activity))) return true;
                switch (type) {
                    case "bgInfo": break;
                    case "bgConnected":
                        SyncJobs.connected(activity, server.origin(), data.optBoolean("pending", false));
                        break;
                    case "bgPending": SyncJobs.pending(activity); break;
                    case "bgUnpair": SyncJobs.unpair(activity); break;
                    case "bgConfigure":
                        if (!(data.opt("enabled") instanceof Boolean)
                                || !(data.opt("notifyConflict") instanceof Boolean)
                                || !(data.opt("notifySuccess") instanceof Boolean)) return true;
                        SyncJobs.configure(activity, data.getBoolean("enabled"), data.getBoolean("notifyConflict"),
                            data.getBoolean("notifySuccess"));
                        if (data.optBoolean("requestPermission", false)) activity.notificationPermission(false);
                        break;
                    case "bgNotificationSettings": activity.notificationPermission(true); break;
                    default: return true;
                }
                activity.backgroundState();
            } else if ("keepAwake".equals(type) && data.opt("enabled") instanceof Boolean) {
                activity.setAwake(data.getBoolean("enabled"));
            } else if (type.startsWith("backup")) {
                backup.receive(type, data, pending != null || picker != null);
            } else if ("unpaired".equals(type)) {
                SyncJobs.unpair(activity);
                toast("已解除配对，手机菜谱与待同步内容仍保存在这个电脑地址下");
            } else if ("changeComputer".equals(type)) {
                view.post(() -> { if (active()) activity.confirmDisconnect(); });
            } else return false;
            return true;
        } catch (JSONException ignored) { return false; }
    }

    boolean sendBackgroundState(boolean openCenter) {
        if (!active() || port == null) return false;
        try {
            JSONObject state = SyncJobs.state(activity, openCenter);
            port.postMessage(new WebMessage(state.toString()));
            return true;
        } catch (JSONException | IllegalStateException ignored) { return false; }
    }

    private void backupReply(String status, int next, String message) {
        if (!active() || port == null) return;
        try {
            JSONObject result = new JSONObject().put("type", "backupResult").put("status", status)
                .put("next", next).put("message", message);
            port.postMessage(new WebMessage(result.toString()));
        } catch (JSONException | IllegalStateException ignored) { }
    }

    private static TemplateFile parseCommand(String message) throws IOException {
        if (message == null || message.length() > TemplateFile.MAX_BYTES * 2) return null;
        String type = null, format = null, text = null;
        try (JsonReader json = new JsonReader(new StringReader(message))) {
            json.beginObject();
            while (json.hasNext()) {
                String field = json.nextName();
                if (json.peek() != JsonToken.STRING) return null;
                if ("type".equals(field) && type == null) type = json.nextString();
                else if ("format".equals(field) && format == null) format = json.nextString();
                else if ("text".equals(field) && text == null) text = json.nextString();
                else return null;
            }
            json.endObject();
            if (json.peek() != JsonToken.END_DOCUMENT || !"saveTemplate".equals(type)) return null;
        }
        return TemplateFile.create(format, text);
    }

    private void saveAs() {
        if (!activity.hasWindowFocus()) {
            finishSave("error", "请回到菜谱页面后再保存");
            return;
        }
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(pending.mime).putExtra(Intent.EXTRA_TITLE, pending.name);
        try {
            awaitingDocument = true;
            activity.startActivityForResult(create, saveRequest);
        } catch (RuntimeException unavailable) {
            finishSave("error", "打不开系统保存窗口");
        }
    }

    void onResult(int request, int result, Intent data) {
        if (!active()) return;
        if (request == cameraRequest && capture != null && picker != null) {
            Uri image = capture;
            boolean valid = result == Activity.RESULT_OK && CameraProvider.hasImage(activity, image);
            releaseCapture(!valid);
            if (valid) finishPicker(new Uri[]{image});
            else if (result == Activity.RESULT_CANCELED) finishPicker(null);
            else {
                toast("未能读取照片，请从相册选择");
                chooseDocument();
            }
            return;
        }
        Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (backup.onResult(request, uri)) return;
        if (request == openRequest && picker != null) {
            if (uri == null) {
                finishPicker(null);
                return;
            }
            final boolean text = pickingText;
            final boolean json = pickingBackup;
            worker.execute(() -> {
                boolean ok = validateSelection(uri, text, json);
                activity.runOnUiThread(() -> {
                    if (!active()) return;
                    if (!ok) toast(json ? "请选择 256 MiB 以内的 .json 备份文件" :
                        text ? "请选择 64 KiB 以内的 UTF-8 编码 .txt 或 .md 文本" : "请选择可读取的图片");
                    finishPicker(ok ? new Uri[]{uri} : null);
                });
            });
        } else if (request == saveRequest && awaitingDocument && pending != null) {
            awaitingDocument = false;
            if (uri == null) {
                finishSave("cancelled", "已取消保存");
                return;
            }
            final TemplateFile file = pending;
            worker.execute(() -> {
                try {
                    if (!granted(activity, uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) throw new IOException("No URI grant");
                    try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "w")) {
                        if (out == null) throw new IOException("No output stream");
                        out.write(file.content);
                    }
                    activity.runOnUiThread(() -> finishSave("saved", "模板已保存"));
                } catch (IOException | RuntimeException ignored) {
                    activity.runOnUiThread(() -> finishSave("error", "无法写入，请选择其他位置重试"));
                }
            });
        }
    }

    static boolean granted(Activity activity, Uri uri, int permission) {
        return ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) && uri.getAuthority() != null
            && activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), permission)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean validateSelection(Uri uri, boolean text, boolean json) {
        try {
            if (!granted(activity, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)) return false;
            ContentResolver resolver = activity.getContentResolver();
            String mime = resolver.getType(uri);
            if (!text && !json) return mime != null && mime.startsWith("image/");
            try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE},
                    null, null, null)) {
                if (cursor == null || !cursor.moveToFirst()) return false;
                String name = cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME));
                if (json) {
                    if (!BackupStream.allowedName(name, mime)) return false;
                    int column = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (column >= 0 && !cursor.isNull(column) && cursor.getLong(column) >= 0)
                        return BackupStream.validLength(cursor.getLong(column));
                } else if (!TemplateFile.acceptedName(name, mime)) return false;
            }
            try (InputStream in = resolver.openInputStream(uri)) {
                return json ? BackupStream.bounded(in) : TemplateFile.checkContents(in);
            }
        } catch (IOException | RuntimeException ignored) {
            return false;
        }
    }

    private void finishPicker(Uri[] result) {
        ValueCallback<Uri[]> callback = picker;
        picker = null;
        if (callback != null) callback.onReceiveValue(result);
    }

    private void releaseCapture(boolean remove) {
        if (capture != null) CameraProvider.release(activity, capture, remove);
        capture = null;
    }

    private void finishSave(String status, String message) {
        pending = null;
        awaitingDocument = false;
        reply(status, message);
    }

    private void reply(String status, String message) {
        if (!active() || port == null) return;
        try {
            JSONObject result = new JSONObject().put("type", "saveTemplateResult")
                .put("status", status).put("message", message);
            port.postMessage(new WebMessage(result.toString()));
        } catch (JSONException | IllegalStateException ignored) { }
    }

    private void toast(String message) {
        Toast.makeText(activity, message, Toast.LENGTH_SHORT).show();
    }

    private void closePort() {
        if (port != null) {
            try { port.close(); } catch (IllegalStateException ignored) { }
            port = null;
        }
    }

    void close() {
        closed = true;
        backup.close();
        releaseCapture(true);
        closePort();
        worker.shutdown();
        pending = null;
        finishPicker(null);
    }
}
