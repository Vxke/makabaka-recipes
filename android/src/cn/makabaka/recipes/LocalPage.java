package cn.makabaka.recipes;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

final class LocalPage {
    private final AssetManager assets;
    private final ServerAddress server;
    private final File legacy;

    // Foreground and background use the same APK version and device channel.
    @SuppressWarnings("deprecation")
    static void identify(Context context, WebSettings settings) {
        try {
            String version = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            settings.setUserAgentString(settings.getUserAgentString()
                + " MakabakaAndroid/" + version + " MakabakaLocal/" + version);
        } catch (PackageManager.NameNotFoundException unexpected) {
            throw new IllegalStateException("Installed package metadata unavailable", unexpected);
        }
    }

    LocalPage(Context context, ServerAddress address) {
        assets = context.getAssets();
        server = address;
        legacy = LocalRoutes.legacyArchive(context.getNoBackupFilesDir(), address);
    }

    WebResourceResponse respond(WebResourceRequest request) {
        String scheme = request.getUrl().getScheme();
        if (!request.isForMainFrame() && ("data".equals(scheme) || "blob".equals(scheme))) return null;
        String resource = LocalRoutes.route(server, request.getUrl().toString(), request.getMethod(), request.isForMainFrame());
        if (LocalRoutes.NETWORK.equals(resource)) return null;
        if (LocalRoutes.BLOCK.equals(resource)) return failure(403, "Forbidden");
        return asset(resource);
    }

    // Background cloud WebView uses its own much smaller asset list. Fetch and
    // its CORS preflight are the only requests allowed through to the internet.
    WebResourceResponse cloudBackground(WebResourceRequest request) {
        if (!server.bundled()) return failure(403, "Forbidden");
        String route = SyncPolicy.route(server, request.getUrl().toString(), request.getMethod(), request.isForMainFrame());
        if (route == null) return failure(403, "Forbidden");
        if (SyncPolicy.CLOUD.equals(route)) return null;
        return asset(route);
    }

    private WebResourceResponse asset(String resource) {
        boolean seed = LocalRoutes.SEED.equals(resource);
        String type = seed ? "application/json" : SyncPolicy.HOME.equals(resource) ? "text/html" : LocalRoutes.mime(resource);
        if (type == null) return failure(403, "Forbidden");
        String encoding = type.startsWith("image/") ? null : "UTF-8";
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("X-DNS-Prefetch-Control", "off");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self'; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
            + "connect-src 'self'" + (server.bundled() ? " https://*.supabase.co/rest/v1/rpc/mkbk_sync" : "")
            + "; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'");
        try {
            InputStream stream = seed ? LocalRoutes.openSeed(legacy)
                : assets.open("web/" + resource, AssetManager.ACCESS_STREAMING);
            return new WebResourceResponse(type, encoding, 200, "OK", headers, stream);
        } catch (IOException | RuntimeException unavailable) {
            return failure(404, "Not Found");
        }
    }

    private WebResourceResponse failure(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason,
            Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }
}
