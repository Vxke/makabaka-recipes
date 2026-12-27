package cn.makabaka.recipes;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONTokener;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Every HTTP connection is opened on the assigned Wi-Fi network. No global network binding. */
final class WifiTransport {
    private final Context context;
    private final ServerAddress server;
    private final Network network;
    private final Handler main;
    private final WebView browser;
    private final Set<HttpURLConnection> connections = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Set<CountDownLatch> waiting = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile boolean cancelled;
    private volatile boolean probeReceived;

    WifiTransport(Context context, ServerAddress server, Network network, Handler main, WebView browser) {
        this.context = context;
        this.server = server;
        this.network = network;
        this.main = main;
        this.browser = browser;
    }

    static boolean usable(Context c, ServerAddress host, Network net) {
        if (net == null) return false;
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            NetworkCapabilities cap = cm.getNetworkCapabilities(net);
            if (cap == null || !cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || cap.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                    || cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return false;
            LinkProperties link = cm.getLinkProperties(net);
            if (link == null) return false;
            for (LinkAddress a : link.getLinkAddresses()) {
                if (SyncPolicy.sameSubnet(host, a.getAddress().getAddress(), a.getPrefixLength())) return true;
            }
        } catch (RuntimeException unavailable) { return false; }
        return false;
    }

    private boolean active() {
        return !cancelled && SyncJobs.eligible(context, server.origin())
            && usable(context, server, network);
    }

    // Runs on WebView's interception thread. Never block the main thread for I/O or chunk delivery.
    WebResourceResponse respond(WebResourceRequest request) {
        if (cancelled) return failure(503);
        String route = SyncPolicy.route(server, request.getUrl().toString(), request.getMethod(), request.isForMainFrame());
        if (route == null) return failure(403);
        if (route.startsWith("api/")) {
            SyncPolicy.Request approved = SyncPolicy.request(route, request.getRequestHeaders(), probeReceived);
            if (approved == null) return failure(403);
            if (Looper.myLooper() == Looper.getMainLooper() || !active()) return failure(503);
            return fetch(route, approved);
        }
        try {
            String type = SyncPolicy.HOME.equals(route) ? "text/html" : "application/javascript";
            return new WebResourceResponse(type, "UTF-8", 200, "OK",
                Collections.singletonMap("Cache-Control", "no-store"), context.getAssets().open("web/" + route));
        } catch (IOException | RuntimeException failure) { return failure(404); }
    }

    private WebResourceResponse fetch(String route, SyncPolicy.Request approved) {
        HttpURLConnection request = null;
        boolean handedOff = false;
        try {
            request = (HttpURLConnection) network.openConnection(new URL(server.origin() + "/" + route), Proxy.NO_PROXY);
            connections.add(request);
            if (!active()) return failure(503);
            request.setUseCaches(false);
            request.setInstanceFollowRedirects(false);
            request.setConnectTimeout(5000);
            request.setReadTimeout(SyncPolicy.STATUS.equals(route) ? 7500 : 55000);
            request.setRequestProperty("Accept", "application/json");
            if (approved.probe) request.setRequestProperty("X-Makabaka-Probe", "1");
            else request.setRequestProperty("Authorization", approved.authorization);
            if (approved.bytes > 0) {
                request.setRequestMethod("POST");
                request.setDoOutput(true);
                request.setFixedLengthStreamingMode(approved.bytes);
                request.setRequestProperty("Content-Type", "application/json");
                request.setRequestProperty("X-Library-Id", approved.library);
                try (OutputStream out = request.getOutputStream()) {
                    SyncPolicy.upload(approved.bytes, out, this::chunk);
                }
            } else request.setRequestMethod("GET");
            int code = request.getResponseCode();
            if (cancelled || code < 200 || code >= 600 || (code >= 300 && code < 400)) return failure(502);
            String type = request.getContentType();
            if (type == null || !type.split(";", 2)[0].trim().equalsIgnoreCase("application/json"))
                return failure(code >= 400 ? code : 502);
            if (request.getContentLengthLong() > BackupStream.LIMIT) return failure(502);
            InputStream body = code >= 400 ? request.getErrorStream() : request.getInputStream();
            if (body == null) return failure(code >= 400 ? code : 502);
            if (approved.probe && code == 200) probeReceived = true;
            WebResourceResponse response = json(code, bounded(request, body));
            handedOff = true;
            return response;
        } catch (IOException | RuntimeException error) {
            return failure(503);
        } finally {
            if (!handedOff && request != null) disconnect(request);
        }
    }

    private InputStream bounded(HttpURLConnection request, InputStream input) {
        return new FilterInputStream(input) {
            private long total;
            private void check(int count) throws IOException {
                if (count > 0) total += count;
                if (cancelled || total > BackupStream.LIMIT) throw new IOException("Cancelled");
            }
            @Override public int read() throws IOException {
                int b = in.read();
                check(b == -1 ? 0 : 1);
                return b;
            }
            @Override public int read(byte[] buffer, int start, int count) throws IOException {
                int n = in.read(buffer, start, count);
                check(n);
                return n;
            }
            @Override public void close() throws IOException {
                try { super.close(); } finally { disconnect(request); }
            }
        };
    }

    // WebResourceRequest exposes no POST body. The APK script provides only the active snapshot,
    // requested by numeric byte offset. Never evaluate text supplied by a server or message.
    private String chunk(int offset) throws IOException {
        if (cancelled) throw new IOException("Cancelled");
        CountDownLatch signal = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        waiting.add(signal);
        try {
            if (cancelled) throw new IOException("Cancelled");
            main.post(() -> {
                try {
                    if (cancelled || !SyncPolicy.HOME.equals(SyncPolicy.route(server, browser.getUrl(), "GET", true))) {
                        signal.countDown();
                        return;
                    }
                    browser.evaluateJavascript("window.makabakaSyncChunk(" + offset + ")", raw -> {
                        try {
                            if (!cancelled && raw != null && raw.length() <= 131076) {
                                Object value = new JSONTokener(raw).nextValue();
                                if (value instanceof String) result.set((String) value);
                            }
                        } catch (JSONException ignored) { }
                        finally { signal.countDown(); }
                    });
                } catch (RuntimeException unavailable) { signal.countDown(); }
            });
            if (!signal.await(8, TimeUnit.SECONDS) || cancelled || result.get() == null)
                throw new IOException("Upload interrupted");
            return result.get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("Upload cancelled");
        } finally { waiting.remove(signal); }
    }

    private static WebResourceResponse json(int status, InputStream body) {
        Map<String,String> headers = Collections.singletonMap("Cache-Control", "no-store");
        return new WebResourceResponse("application/json", "UTF-8", status, status < 400 ? "OK" : "Error", headers, body);
    }

    private static WebResourceResponse failure(int code) {
        return json(code, new ByteArrayInputStream(new byte[]{'{','}'}));
    }

    private void disconnect(HttpURLConnection request) {
        if (connections.remove(request)) {
            try { request.disconnect(); } catch (RuntimeException ignored) { }
        }
    }

    void cancel() {
        cancelled = true;
        for (CountDownLatch signal : waiting) signal.countDown();
        if (!connections.isEmpty()) new Thread(() -> {
            for (HttpURLConnection request : connections) disconnect(request);
        }, "stop-recipe-sync").start();
    }
}
