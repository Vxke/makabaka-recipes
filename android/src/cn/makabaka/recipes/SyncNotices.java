package cn.makabaka.recipes;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

final class SyncNotices {
    static final String OPEN = "cn.makabaka.recipes.OPEN_SYNC_CENTER";
    private static final String REVIEW_CHANNEL = "sync-review", DONE_CHANNEL = "sync-done", DEDUP = "bg.review";
    private static final int REVIEW = 1522, DONE = 1523;

    static void channels(Context c) {
        try {
            NotificationManager manager = c.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(REVIEW_CHANNEL, "同步需要处理", NotificationManager.IMPORTANCE_DEFAULT));
            manager.createNotificationChannel(new NotificationChannel(DONE_CHANNEL, "同步完成", NotificationManager.IMPORTANCE_LOW));
        } catch (RuntimeException ignored) { }
    }

    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        try { return c.getSystemService(NotificationManager.class).areNotificationsEnabled(); }
        catch (RuntimeException unavailable) { return false; }
    }

    static void clearReview(Context c) {
        if (!SyncJobs.prefs(c).contains(DEDUP)) return;
        SyncJobs.prefs(c).edit().remove(DEDUP).apply();
        try { c.getSystemService(NotificationManager.class).cancel(REVIEW); }
        catch (RuntimeException ignored) { }
    }
    static void clearSuccess(Context c) {
        try { c.getSystemService(NotificationManager.class).cancel(DONE); }
        catch (RuntimeException ignored) { }
    }

    static void publish(Context c, String status) {
        if (SyncPolicy.done(status)) clearReview(c);
        boolean review = SyncPolicy.review(status);
        if (!review && !"synced".equals(status)) return;
        if (!SyncJobs.prefs(c).getBoolean(review ? SyncJobs.CONFLICT : SyncJobs.SUCCESS, review)
                || !allowed(c)) return;
        if (review && status.equals(SyncJobs.prefs(c).getString(DEDUP, ""))) return;
        String message;
        boolean cloud = ServerAddress.BUNDLED.origin().equals(SyncJobs.address(c));
        switch (status) {
            case "pair": message = cloud ? "云端授权已失效，请重新连接。" : "配对已失效，请重新连接电脑。"; break;
            case "confirm": message = "请在同步中心确认要使用的菜谱本。"; break;
            case "conflict": message = cloud ? "手机和云端都有修改，请在同步中心核对。"
                : "手机和电脑都有修改，请在同步中心核对。"; break;
            // A successful refresh can be a download on a read-only connection.
            default: message = cloud ? "点此查看云端连接状态和同步结果。" : "点此查看局域网连接状态和同步结果。";
        }
        try {
            channels(c);
            String channel = review ? REVIEW_CHANNEL : DONE_CHANNEL;
            NotificationManager manager = c.getSystemService(NotificationManager.class);
            NotificationChannel setting = manager.getNotificationChannel(channel);
            if (setting == null || setting.getImportance() == NotificationManager.IMPORTANCE_NONE) return;
            Intent intent = new Intent(c, MainActivity.class).setAction(OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent center = PendingIntent.getActivity(c, REVIEW, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification notice = new Notification.Builder(c, channel).setSmallIcon(R.drawable.sync_notice)
                .setContentTitle(review ? "菜谱同步需要处理" : "菜谱已更新").setContentText(message)
                .setContentIntent(center).setAutoCancel(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_STATUS).build();
            manager.notify(review ? REVIEW : DONE, notice);
            if (review) SyncJobs.prefs(c).edit().putString(DEDUP, status).apply();
        } catch (RuntimeException ignored) {
            // Notification policy does not affect the outcome of the sync itself.
        }
    }
}
