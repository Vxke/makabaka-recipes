package cn.makabaka.recipes;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Signal only. All sync work goes through JobScheduler and origin-specific network checks. */
public final class WifiArrivalReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !SyncJobs.eligible(context, SyncJobs.address(context))) return;
        String action = intent.getAction();
        if (SyncJobs.WIFI.equals(action)) SyncJobs.queue(context, true);
        else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action))
            SyncJobs.ensure(context);
    }
}
