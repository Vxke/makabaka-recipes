package cn.makabaka.recipes;

import android.annotation.SuppressLint;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

/** One transient, same-process WebView per sync. No persistent service, external navigation or file bridge. */
public final class SyncJobService extends JobService {
    private static Session current;
    private final Handler main = new Handler(Looper.getMainLooper());

    static boolean running() { return current != null; }
    static void yieldToApp() {
        if (current != null) current.finish(null);
    }

    @Override public boolean onStartJob(JobParameters params) {
        String origin = params.getExtras().getString(SyncJobs.ADDRESS);
        if (current != null || SyncJobs.inForeground() || !SyncJobs.eligible(this, origin)) return false;
        Session session = new Session(params, ServerAddress.stored(origin));
        current = session;
        main.post(session::start);
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        Session session = current;
        if (session == null || session.params.getJobId() != params.getJobId()) return false;
        session.release(); // The system owns completion after onStopJob, never call jobFinished here.
        if (Build.VERSION.SDK_INT >= 31 && (params.getStopReason() == JobParameters.STOP_REASON_USER
                || params.getStopReason() == JobParameters.STOP_REASON_CANCELLED_BY_APP)) return false;
        return !SyncJobs.inForeground() && SyncJobs.eligible(this, session.server.origin());
    }

    @Override public void onNetworkChanged(JobParameters params) {
        Session session = current;
        if (session != null && !session.server.bundled() && session.params.getJobId() == params.getJobId() && session.network != null
                && !session.network.equals(params.getNetwork())) session.finish("retry");
    }

    @Override public void onDestroy() {
        if (current != null && current.owner() == this) current.release();
        super.onDestroy();
    }

    private final class Session {
        final JobParameters params;
        final ServerAddress server;
        final Runnable timeout = () -> finish("retry");
        Network network;
        ConnectivityManager cm;
        ConnectivityManager.NetworkCallback watcher;
        WebView view;
        WebMessagePort port;
        volatile WifiTransport transport;

        Session(JobParameters params, ServerAddress server) {
            this.params = params;
            this.server = server;
        }
        SyncJobService owner() { return SyncJobService.this; }
        boolean ready() {
            return current == this && !SyncJobs.inForeground() && SyncJobs.eligible(owner(), server.origin());
        }
        boolean home(String url) {
            return SyncPolicy.HOME.equals(SyncPolicy.route(server, url, "GET", true));
        }

        private boolean prepareNetwork() {
            cm = getSystemService(ConnectivityManager.class);
            // Cloud fetch uses the WebView's default internet route. LAN calls
            // still use only the Wi-Fi Network the scheduler assigned.
            if (server.bundled()) {
                Network active = cm.getActiveNetwork();
                NetworkCapabilities cap = active == null ? null : cm.getNetworkCapabilities(active);
                return cap != null && cap.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            }
            network = Build.VERSION.SDK_INT >= 28 ? params.getNetwork() : cm.getActiveNetwork();
            if (!WifiTransport.usable(owner(), server, network)) return false;
            watcher = new ConnectivityManager.NetworkCallback() {
                @Override public void onLost(Network lost) {
                    if (network.equals(lost)) finish("retry");
                }
                @Override public void onCapabilitiesChanged(Network candidate, NetworkCapabilities cap) {
                    if (network.equals(candidate) && (!cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                            || cap.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                            || cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN))) finish("retry");
                }
            };
            cm.registerNetworkCallback(SyncJobs.wifi(), watcher, main);
            return true;
        }

        @SuppressLint("SetJavaScriptEnabled")
        @SuppressWarnings("deprecation")
        void start() {
            if (!ready()) { finish(null); return; }
            main.postDelayed(timeout, SyncPolicy.TIMEOUT);
            try {
                if (!prepareNetwork()) { finish("retry"); return; }
                view = new WebView(owner());
                WebSettings s = view.getSettings();
                s.setJavaScriptEnabled(true);
                s.setDomStorageEnabled(true);
                s.setAllowContentAccess(false);
                s.setAllowFileAccess(false);
                s.setAllowFileAccessFromFileURLs(false);
                s.setAllowUniversalAccessFromFileURLs(false);
                s.setJavaScriptCanOpenWindowsAutomatically(false);
                s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                s.setGeolocationEnabled(false);
                LocalPage.identify(owner(), s);
                s.setBlockNetworkLoads(!server.bundled());
                CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
                final LocalPage cloud = server.bundled() ? new LocalPage(owner(), server) : null;
                final WifiTransport io = server.bundled() ? null : new WifiTransport(owner(), server, network, main, view);
                transport = io;
                view.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) { return true; }
                    @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                        return cloud == null ? io.respond(req) : cloud.cloudBackground(req);
                    }
                    @Override public void onPageStarted(WebView w, String url, Bitmap favicon) {
                        if (!home(url) || port != null) main.post(() -> finish("error"));
                    }
                    @Override public void onPageFinished(WebView w, String url) {
                        if (w == view && home(url) && port == null && ready()) attach();
                    }
                    @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError e) {
                        if (req.isForMainFrame()) main.post(() -> finish("error"));
                    }
                    @Override public void onReceivedHttpError(WebView w, WebResourceRequest req, WebResourceResponse e) {
                        if (req.isForMainFrame()) main.post(() -> finish("error"));
                    }
                    @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail detail) {
                        main.post(() -> finish("error"));
                        return true;
                    }
                });
                view.loadUrl(server.origin() + "/background.html");
            } catch (RuntimeException failure) { finish("error"); }
        }

        void attach() {
            try {
                if (!home(view.getUrl())) { main.post(() -> finish("error")); return; }
                WebMessagePort[] pair = view.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                        if (!ready() || !home(view.getUrl()) || message == null) return;
                        String raw = message.getData();
                        if (raw == null || raw.length() > 256) return;
                        try {
                            JSONObject result = new JSONObject(raw);
                            String status = result.optString("status");
                            if ("bgResult".equals(result.optString("type")) && SyncPolicy.recognized(status))
                                main.post(() -> finish(status));
                        } catch (JSONException ignored) { }
                    }
                });
                view.postWebMessage(new WebMessage("makabaka:background-port", new WebMessagePort[]{pair[1]}),
                    Uri.parse(server.origin()));
            } catch (RuntimeException error) { main.post(() -> finish("error")); }
        }

        void finish(String status) {
            if (current != this) return;
            boolean report = status != null && ready();
            release();
            jobFinished(params, report && SyncPolicy.retry(status));
            if (report) SyncJobs.record(owner(), status);
        }

        void release() {
            if (current != this) return;
            current = null;
            main.removeCallbacks(timeout);
            if (transport != null) transport.cancel();
            if (watcher != null) {
                try { cm.unregisterNetworkCallback(watcher); } catch (RuntimeException ignored) { }
                watcher = null;
            }
            if (port != null) {
                try { port.close(); } catch (RuntimeException ignored) { }
                port = null;
            }
            if (view != null) {
                try { view.destroy(); } catch (RuntimeException ignored) { }
                view = null;
            }
        }
    }
}
