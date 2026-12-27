package cn.makabaka.recipes;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.PersistableBundle;

import org.json.JSONException;
import org.json.JSONObject;

/** Only the LAN or bundled UI origin is persisted. No cloud keys or project IDs enter JobScheduler. */
final class SyncJobs {
    private static final int PERIODIC = 1520, EARLY = 1521;
    static final String ADDRESS = "address";
    private static final String PAIRED = "bg.paired", ENABLED = "bg.enabled", PENDING = "bg.pending";
    static final String CONFLICT = "bg.conflict", SUCCESS = "bg.success";
    private static final String WHEN = "bg.at", STATE = "bg.state";
    static final String WIFI = "cn.makabaka.recipes.WIFI";
    private static int visible;
    private static boolean watching;
    private static String warning = "";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("recipe_server", Context.MODE_PRIVATE); }
    static String address(Context c) { return prefs(c).getString(ADDRESS, ""); }
    static boolean enabled(Context c) { return prefs(c).getBoolean(ENABLED, true); }
    static boolean inForeground() { return visible > 0; }
    static boolean eligible(Context c, String origin) {
        return SyncPolicy.eligible(enabled(c), address(c), prefs(c).getString(PAIRED, ""), origin);
    }

    static void enter() {
        visible++;
        SyncJobService.yieldToApp();
    }
    static void leave(Context c) {
        visible = Math.max(0, visible - 1);
        if (visible == 0 && prefs(c).getBoolean(PENDING, false)) queue(c, false);
    }

    static NetworkRequest wifi() {
        return new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build();
    }

    private static NetworkRequest online() {
        return new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build();
    }

    private static PendingIntent signal(Context c) {
        Intent i = new Intent(c, WifiArrivalReceiver.class).setAction(WIFI);
        return PendingIntent.getBroadcast(c, EARLY, i, PendingIntent.FLAG_IMMUTABLE);
    }

    private static void watch(Context c, boolean active) {
        if (active && watching) return;
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            if (active) cm.registerNetworkCallback(ServerAddress.BUNDLED.origin().equals(address(c))
                ? online() : wifi(), signal(c));
            else cm.unregisterNetworkCallback(signal(c));
            watching = active;
        } catch (RuntimeException unavailable) {
            watching = false;
            if (active) warning = "系统未启用网络恢复提醒，仍可使用周期任务";
        }
    }

    private static boolean matches(JobInfo job, String origin) {
        return job != null && origin.equals(job.getExtras().getString(ADDRESS));
    }

    private static boolean scheduled(Context c) {
        try {
            return eligible(c, address(c)) && matches(c.getSystemService(JobScheduler.class).getPendingJob(PERIODIC), address(c));
        } catch (RuntimeException unavailable) { return false; }
    }

    private static void schedule(Context c, int id, boolean replace) {
        String origin = address(c);
        if (!eligible(c, origin)) return;
        try {
            JobScheduler scheduler = c.getSystemService(JobScheduler.class);
            if (!replace && matches(scheduler.getPendingJob(id), origin)) return;
            PersistableBundle extras = new PersistableBundle();
            extras.putString(ADDRESS, origin);
            JobInfo.Builder builder = new JobInfo.Builder(id, new ComponentName(c, SyncJobService.class))
                .setPersisted(true).setExtras(extras)
                .setBackoffCriteria(SyncPolicy.BACKOFF, JobInfo.BACKOFF_POLICY_EXPONENTIAL);
            if (ServerAddress.BUNDLED.origin().equals(origin)) builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
            else if (Build.VERSION.SDK_INT >= 28) builder.setRequiredNetwork(wifi());
            else builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED);
            if (id == PERIODIC) builder.setPeriodic(SyncPolicy.INTERVAL);
            else builder.setMinimumLatency(15000);
            if (scheduler.schedule(builder.build()) != JobScheduler.RESULT_SUCCESS)
                warning = "系统暂未接受后台任务，请稍后重试";
        } catch (RuntimeException unavailable) {
            warning = "系统暂时无法安排后台任务";
        }
    }

    static void ensure(Context c) {
        if (!eligible(c, address(c))) return;
        warning = "";
        schedule(c, PERIODIC, false);
        watch(c, true);
        if (prefs(c).getBoolean(PENDING, false)) queue(c, false);
    }

    static void queue(Context c, boolean networkRestored) {
        if (networkRestored && (inForeground() || SyncJobService.running())) return;
        schedule(c, EARLY, networkRestored);
    }

    private static void cancel(Context c) {
        warning = "";
        try {
            JobScheduler jobs = c.getSystemService(JobScheduler.class);
            jobs.cancel(PERIODIC);
            jobs.cancel(EARLY);
        } catch (RuntimeException ignored) { }
        watch(c, false);
    }

    static void configure(Context c, boolean enabled, boolean conflict, boolean success) {
        prefs(c).edit().putBoolean(ENABLED, enabled).putBoolean(CONFLICT, conflict)
            .putBoolean(SUCCESS, success).apply();
        if (!conflict || !enabled) SyncNotices.clearReview(c);
        if (!success || !enabled) SyncNotices.clearSuccess(c);
        if (enabled) ensure(c); else cancel(c);
    }

    static void pending(Context c) {
        prefs(c).edit().putBoolean(PENDING, true).apply();
        queue(c, false);
    }

    static void connected(Context c, String origin, boolean pending) {
        if (!address(c).equals(origin) || ServerAddress.stored(origin) == null) return;
        prefs(c).edit().putString(PAIRED, origin).putBoolean(PENDING, pending).apply();
        SyncNotices.clearReview(c);
        if (!pending) {
            try {
                JobScheduler jobs = c.getSystemService(JobScheduler.class);
                if (jobs.getPendingJob(EARLY) != null) jobs.cancel(EARLY);
            } catch (RuntimeException ignored) { }
        }
        ensure(c);
    }

    static void unpair(Context c) {
        prefs(c).edit().remove(PAIRED).remove(PENDING).remove(WHEN).remove(STATE).apply();
        cancel(c);
        SyncNotices.clearReview(c);
        SyncNotices.clearSuccess(c);
    }

    static void record(Context c, String status) {
        SharedPreferences.Editor changed = prefs(c).edit().putString(STATE, status)
            .putLong(WHEN, System.currentTimeMillis());
        if (SyncPolicy.done(status)) changed.putBoolean(PENDING, false);
        if (SyncPolicy.needsPair(status)) changed.remove(PAIRED);
        changed.apply();
        if (SyncPolicy.needsPair(status)) cancel(c);
        SyncNotices.publish(c, status);
    }

    static JSONObject state(Context c, boolean openCenter) throws JSONException {
        SharedPreferences p = prefs(c);
        JSONObject reply = new JSONObject().put("type", "bgState").put("enabled", enabled(c))
            .put("notifyConflict", p.getBoolean(CONFLICT, true)).put("notifySuccess", p.getBoolean(SUCCESS, false))
            .put("permission", SyncNotices.allowed(c)).put("scheduled", scheduled(c))
            .put("lastAt", p.getLong(WHEN, 0)).put("lastStatus", p.getString(STATE, ""));
        if (!warning.isEmpty()) reply.put("message", warning);
        if (openCenter) reply.put("openCenter", true);
        return reply;
    }
}
