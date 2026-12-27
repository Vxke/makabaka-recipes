package cn.makabaka.recipes;

import android.annotation.SuppressLint;
import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

public final class MainActivity extends Activity {
    private static final int PAPER = 0xfffbfaf6, INK = 0xff262721, GRAY = 0xff706e65, ORANGE = 0xffed592f;
    private static final int MATCH = -1, WRAP = -2;
    private static final String ADDRESS = "address";
    private static final String HISTORY = "local_libraries";
    private static final int NOTIFY_REQUEST = 65110;
    private SharedPreferences preferences;
    private FrameLayout root;
    private WebView browser;
    private ServerAddress server;
    private PageDocuments documents;
    private int nextRequest = 301;
    private View loading;
    private boolean awakeRequested;
    private boolean resumed;
    private boolean openCenter;
    private final Runnable timeout = () -> {
        if (browser != null && loading != null) fail("本机页面打开超时，请重试。手机数据仍保留在原地址下。");
    };

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        SyncJobService.yieldToApp();
        openCenter = SyncNotices.OPEN.equals(getIntent().getAction());
        CameraProvider.clean(this);
        preferences = getSharedPreferences("recipe_server", MODE_PRIVATE);
        SyncNotices.channels(this);
        root = new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        if (Build.VERSION.SDK_INT == 26) getWindow().setNavigationBarColor(INK);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        ServerAddress saved = ServerAddress.stored(preferences.getString(ADDRESS, null));
        if (saved == null) setup("", ""); else connect(saved);
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable box(int fill, int radius) {
        GradientDrawable result = new GradientDrawable();
        result.setColor(fill);
        result.setCornerRadius(dp(radius));
        return result;
    }

    private void add(LinearLayout parent, View child, int w, int h, int space) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(w, h);
        params.topMargin = dp(space);
        parent.addView(child, params);
    }

    private TextView text(String label, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setTextColor(color);
        t.setTextSize(size);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(0, 1.15f);
        return t;
    }

    private TextView action(String label, boolean primary, View.OnClickListener click) {
        TextView t = text(label, 16, primary ? Color.WHITE : INK, true);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(54));
        t.setPadding(dp(12), dp(10), dp(12), dp(10));
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22000000),
            box(primary ? ORANGE : 0xfff2efe8, 17), null));
        t.setOnClickListener(click);
        t.setFocusable(true);
        t.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View v, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(v, info);
                info.setClassName("android.widget.Button");
            }
        });
        return t;
    }

    private LinearLayout panel(String title, String subtitle) {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(PAPER);
        FrameLayout frame = new FrameLayout(this);
        scroll.addView(frame, MATCH, WRAP);
        LinearLayout column = new LinearLayout(this) {
            @Override protected void onMeasure(int width, int height) {
                int limit = Math.min(MeasureSpec.getSize(width), dp(490));
                super.onMeasure(MeasureSpec.makeMeasureSpec(limit, MeasureSpec.EXACTLY), height);
            }
        };
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(28), dp(40), dp(28), dp(40));
        column.setFocusableInTouchMode(true);
        frame.addView(column, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.CENTER));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.pot);
        icon.setBackground(box(ORANGE, 24));
        add(column, icon, dp(86), dp(86), 0);
        add(column, text(title, 28, INK, true), MATCH, WRAP, 20);
        add(column, text(subtitle, 15, GRAY, false), MATCH, WRAP, 10);
        root.addView(scroll, MATCH, MATCH);
        return column;
    }

    private void setup(String previous, String error) {
        disposeBrowser();
        root.removeAllViews();
        LinearLayout col = panel("玛卡巴卡菜谱", "在手机上选菜、跟着步骤做饭。连接后可查看是否支持双向同步。");
        if (!error.isEmpty()) add(col, text(error, 14, 0xffb43012, true), MATCH, WRAP, 14);
        add(col, action("云端模式", true, v -> openMode("cloud")), MATCH, WRAP, 22);
        add(col, text("使用网页端生成的手机连接码。电脑关机时也能从云端获取菜谱。", 13, GRAY, false),
            MATCH, WRAP, 7);
        add(col, action("单机模式", false, v -> openMode("solo")), MATCH, WRAP, 18);
        add(col, text("使用这部手机上的菜谱本。分类和批注只保存在本机。", 13, GRAY, false), MATCH, WRAP, 7);
        add(col, text("局域网模式", 18, INK, true), MATCH, WRAP, 28);
        add(col, text("连到同一家庭网络，输入电脑上显示的地址。若提示只读，请按页面指引重新配对。", 14, GRAY, false),
            MATCH, WRAP, 7);
        EditText entry = new EditText(this);
        entry.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        entry.setSingleLine(true);
        entry.setImeOptions(EditorInfo.IME_ACTION_GO);
        entry.setHint("例如 192.168.1.8:3789");
        entry.setText(previous);
        entry.setSelection(previous.length());
        entry.setTextSize(16);
        entry.setTextColor(INK);
        entry.setHintTextColor(0xff918d83);
        entry.setPadding(dp(16), dp(14), dp(16), dp(14));
        GradientDrawable field = box(Color.WHITE, 16);
        field.setStroke(dp(1), 0xffdfdbd1);
        entry.setBackground(field);
        add(col, entry, MATCH, WRAP, 10);
        TextView status = text("可直接输入局域网 IP，默认端口为 3789。", 13, GRAY, false);
        add(col, status, MATCH, WRAP, 10);
        TextView connectButton = action("连接局域网电脑", false, v -> {
            ServerAddress address = ServerAddress.parse(entry.getText().toString());
            if (address == null) {
                status.setText("请填写电脑显示的内网 IPv4 地址，例如 192.168.1.8:3789。");
                status.setTextColor(0xffb43012);
                return;
            }
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(entry.getWindowToken(), 0);
            selectAddress(address);
        });
        add(col, connectButton, MATCH, WRAP, 12);
        entry.setOnEditorActionListener((v, action, key) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            return connectButton.performClick();
        });
        List<ServerAddress> history = history();
        if (!history.isEmpty()) {
            add(col, text("用过的电脑地址", 14, INK, true), MATCH, WRAP, 24);
            add(col, text("不同地址的手机菜谱分开保存。回到原地址可找回待同步内容。", 13, GRAY, false), MATCH, WRAP, 6);
            for (ServerAddress address : history) {
                add(col, action(address.origin(), false, v -> selectAddress(address)), MATCH, WRAP, 8);
            }
        }
        add(col, text("三种模式分别保存。切换、换机或卸载前请先备份。局域网模式仅限可信家庭网络。",
            13, GRAY, false), MATCH, WRAP, 23);
    }

    private void openMode(String mode) {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(), 0);
        // A new selection must not revive a previous cloud background task
        // while the solo library or the cloud setup screen is open.
        SyncJobs.unpair(this);
        connect(ServerAddress.BUNDLED, mode);
    }

    private List<ServerAddress> history() {
        List<ServerAddress> result = new ArrayList<>();
        for (String origin : preferences.getString(HISTORY, "").split("\n")) {
            ServerAddress address = ServerAddress.parse(origin);
            if (address != null) result.add(address);
        }
        return result;
    }

    private void remember(ServerAddress target) {
        if (!target.origin().equals(preferences.getString(ADDRESS, ""))) SyncJobs.unpair(this);
        LinkedHashSet<String> origins = new LinkedHashSet<>();
        if (!target.bundled()) origins.add(target.origin());
        for (ServerAddress old : history()) origins.add(old.origin());
        preferences.edit().putString(ADDRESS, target.origin())
            .putString(HISTORY, String.join("\n", origins)).remove("read_offline").apply();
        SyncJobs.ensure(this);
    }

    private void selectAddress(ServerAddress address) {
        String previousOrigin = preferences.getString(ADDRESS, "");
        if (ServerAddress.parse(previousOrigin) != null && !previousOrigin.equals(address.origin())) {
            new AlertDialog.Builder(this).setTitle("打开另一台电脑的菜谱？")
                .setMessage("原地址的菜谱与待同步内容仍会保留。切换后不会带到新地址，回到原地址即可继续。")
                .setNegativeButton("取消", null)
                .setPositiveButton("打开", (d, which) -> connect(address)).show();
        } else connect(address);
    }

    private void connect(ServerAddress target) {
        connect(target, null);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    private void connect(ServerAddress target, String mode) {
        disposeBrowser();
        root.removeAllViews();
        server = target;
        final LocalPage page = new LocalPage(this, target);
        LinearLayout col = panel("正在打开手机菜谱", target.bundled()
            ? ("solo".equals(mode) ? "单机模式" : "cloud".equals(mode) ? "云端模式" : "正在读取上次使用的模式")
            : target.origin());
        ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        add(col, progress, MATCH, WRAP, 24);
        add(col, action("重新选择模式", false,
            v -> setup(target.bundled() ? "" : target.origin(), "")), MATCH, WRAP, 18);
        loading = root.getChildAt(0);
        WebView w;
        try {
            w = new WebView(this);
        } catch (RuntimeException e) {
            fail("无法启动系统 WebView，请更新 Android 系统 WebView 后再试。");
            return;
        }
        browser = w;
        w.setBackgroundColor(PAPER);
        // The menu owns press-and-drag and horizontal note swipes. Avoid the
        // edge stretch effect while preserving native scrolling and text selection.
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowContentAccess(false);
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        LocalPage.identify(this, s);
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false);
        w.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                return browser == view && documents != null && documents.choose(cb, params);
            }
        });
        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (browser != view) return true;
                if (target.owns(url)) return !"index.html".equals(LocalRoutes.route(target, url, req.getMethod(), true));
                if (req.isForMainFrame() && target.owns(view.getUrl())) {
                    if ("makabaka://disconnect".equals(url)) {
                        confirmDisconnect();
                    } else if (req.hasGesture() && !req.isRedirect()) {
                        URI source = ServerAddress.externalLink(url);
                        if (source != null) confirmExternal(source);
                    }
                }
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return page.respond(req);
            }

            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (browser != view) return;
                closeDocuments();
                if (!target.owns(url)) {
                    view.stopLoading();
                    fail("网页地址不匹配，请检查电脑端地址。");
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (browser != view || !target.owns(url) || !target.owns(view.getUrl())) return;
                if (documents == null) {
                    remember(target);
                    if (nextRequest > 65000) nextRequest = 301;
                    documents = new PageDocuments(MainActivity.this, view, target, nextRequest);
                    nextRequest += 4;
                    documents.attach();
                }
                root.removeCallbacks(timeout);
                if (loading != null) {
                    root.removeView(loading);
                    loading = null;
                }
                CookieManager.getInstance().flush();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError e) {
                if (browser == view && req.isForMainFrame()) {
                    fail("无法打开本机页面，请检查 Android 系统 WebView 后重试。");
                }
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse response) {
                if (browser == view && req.isForMainFrame()) {
                    fail("本机页面打开失败，请使用原签名的安装包覆盖更新。请勿卸载或清除数据。");
                }
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (browser == view) fail("页面进程已退出，请重新连接。");
                return true;
            }
        });
        root.addView(w, 0, new FrameLayout.LayoutParams(MATCH, MATCH));
        root.postDelayed(timeout, 15000);
        w.loadUrl(target.startPage(mode));
    }

    private void fail(String message) {
        setup(server == null || server.bundled() ? "" : server.origin(), message);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (documents != null) documents.onResult(request, result, data);
    }

    private void closeDocuments() {
        setAwake(false);
        if (documents != null) documents.close();
        documents = null;
    }

    private void confirmExternal(URI source) {
        new AlertDialog.Builder(this)
            .setTitle("在外部应用中打开？")
            .setMessage("即将离开菜谱，访问以下网站。\n\n" + source.getScheme() + "://" + source.getRawAuthority())
            .setNegativeButton("取消", null)
            .setPositiveButton("继续打开", (dialog, which) -> {
                Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(source.toASCIIString()));
                open.addCategory(Intent.CATEGORY_BROWSABLE);
                try {
                    startActivity(open);
                } catch (ActivityNotFoundException | SecurityException e) {
                    Toast.makeText(this, "未找到可打开链接的浏览器", Toast.LENGTH_SHORT).show();
                }
            }).show();
    }

    void confirmDisconnect() {
        final WebView old = browser;
        if (old == null || server == null || !server.owns(old.getUrl())) return;
        if (server.bundled()) {
            // Switching modes pauses jobs but keeps the device's saved cloud
            // configuration. Only an explicit logout in the web app clears it.
            SyncJobs.unpair(this);
            preferences.edit().remove(ADDRESS).apply();
            setup("", "");
            return;
        }
        // The packaged foreground page confirms the switch and attempts revocation
        // before navigating. Never silently drop a remaining credential on fallback.
        old.evaluateJavascript("(function(){try{return !localStorage.getItem('mkbk-pair')}catch(e){return false}})()", value -> {
            if (old != browser || isFinishing() || isDestroyed()) return;
            if ("true".equals(value)) {
                disconnect();
                return;
            }
            new AlertDialog.Builder(this).setTitle("原电脑授权未撤销")
                .setMessage("请先导出手机备份。建议返回同步中心，连上原电脑后断开配对。继续只会清除本机配对，需在原电脑的「授权设备」中手动撤销。手机内容仍保存在原地址下。")
                .setNegativeButton("取消", null)
                .setPositiveButton("仅清除本机配对并更换", (d, which) -> disconnect()).show();
        });
    }

    private void disconnect() {
        final WebView old = browser;
        if (old == null || server == null || !server.owns(old.getUrl())) return;
        old.evaluateJavascript("(function(){try{localStorage.removeItem('mkbk-pair');localStorage.removeItem('mkbk-target-v15');return true}catch(e){return false}})()", value -> {
            if (old != browser || isFinishing() || isDestroyed()) return;
            if (!"true".equals(value)) {
                Toast.makeText(this, "未能解除配对，请重新打开应用后重试", Toast.LENGTH_SHORT).show();
                return;
            }
            SyncJobs.unpair(this);
            preferences.edit().remove(ADDRESS).apply();
            setup("", "");
        });
    }

    @Override public void onBackPressed() {
        if (loading != null && server != null) setup(server.bundled() ? "" : server.origin(), "");
        else if (browser != null && browser.canGoBack()) browser.goBack();
        else if (browser != null) moveTaskToBack(true);
        else super.onBackPressed();
    }

    void setAwake(boolean enabled) {
        awakeRequested = enabled;
        root.setKeepScreenOn(enabled && resumed);
    }

    void notificationPermission(boolean settings) {
        if (!resumed || !hasWindowFocus()) return;
        boolean ask = !settings && Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            && (!preferences.getBoolean("bg.permissionAsked", false)
                || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
        try {
            if (ask) {
                preferences.edit().putBoolean("bg.permissionAsked", true).apply();
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFY_REQUEST);
            } else if (settings || !SyncNotices.allowed(this)) {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            }
        } catch (RuntimeException unavailable) {
            Toast.makeText(this, "请前往系统设置中的应用通知页面调整", Toast.LENGTH_LONG).show();
        }
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == NOTIFY_REQUEST) backgroundState();
    }

    void backgroundState() {
        if (documents != null && documents.sendBackgroundState(openCenter && resumed) && resumed) openCenter = false;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (SyncNotices.OPEN.equals(intent.getAction())) {
            openCenter = true;
            if (resumed) backgroundState();
        }
    }

    @Override protected void onStart() {
        super.onStart();
        SyncJobs.enter();
    }

    @Override protected void onStop() {
        SyncJobs.leave(this);
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        root.setKeepScreenOn(awakeRequested);
        backgroundState();
    }

    @Override protected void onPause() {
        resumed = false;
        root.setKeepScreenOn(false);
        super.onPause();
    }

    private void disposeBrowser() {
        root.removeCallbacks(timeout);
        loading = null;
        closeDocuments();
        if (browser != null) {
            WebView old = browser;
            browser = null;
            root.removeView(old);
            old.destroy();
        }
    }

    @Override protected void onDestroy() {
        disposeBrowser();
        CameraProvider.clean(this);
        super.onDestroy();
    }
}
