package app.localfileconverter;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/** Hält die App wach, solange die Warteschlange läuft, auch minimiert oder bei ausgeschaltetem Bildschirm. */
public class WorkService extends Service {

    private static final String CHANNEL = "work";
    private static final int RUNNING = 1;
    private static final int FINISHED = 2;
    private static final long MAX_MS = 6 * 60 * 60 * 1000; // länger erlaubt Android den Dienst nicht

    private PowerManager.WakeLock wakeLock;

    /** Nur bei geöffneter App aufrufen, aus dem Hintergrund verbietet Android den Start. */
    static void start(Context context, String text) {
        manager(context).cancel(FINISHED);
        context.startService(new Intent(context, WorkService.class).putExtra("text", text));
    }

    static void update(Context context, String text) {
        manager(context).notify(RUNNING, notification(context, text, true));
    }

    static void stop(Context context, String result) {
        context.stopService(new Intent(context, WorkService.class));
        manager(context).cancel(RUNNING);
        if (result != null) manager(context).notify(FINISHED, notification(context, result, false));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
            ServiceCompat.startForeground(this, RUNNING, notification(this, intent.getStringExtra("text"), true), type);
        } catch (RuntimeException e) {
            // Android lehnt ab, z. B. weil das Zeitlimit erreicht ist: Dann läuft die Arbeit nur bei geöffneter App.
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wakeLock == null) {
            wakeLock = ((PowerManager) getSystemService(POWER_SERVICE))
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LocalFileConverter:work");
            wakeLock.acquire(MAX_MS);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int type) {
        stopSelf();
    }

    /** Die App wurde weggewischt, damit ist auch die Arbeit beendet. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
    }

    private static Notification notification(Context context, String text, boolean running) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager(context).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Fortschritt", NotificationManager.IMPORTANCE_LOW));
        }
        // Wie ein Tippen auf das App-Symbol: holt die laufende App nach vorn
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        return new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(running ? android.R.drawable.stat_notify_sync : android.R.drawable.stat_sys_download_done)
            .setContentTitle(running ? "Dateien werden verarbeitet" : "Fertig")
            .setContentText(text)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(running)
            .setAutoCancel(!running)
            .setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }
}
