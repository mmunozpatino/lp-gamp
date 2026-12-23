package ar.lp.gamp;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * El widget de la pantalla de inicio: dos botones, Usé y Compré, que abren la app con el escáner prendido. No muestra
 * datos de la alacena, así que no hay nada que actualizar.
 */
public class ScanWidget extends AppWidgetProvider {

    static final String ACTION_USE = "ar.lp.gamp.ESCANEAR_USE";
    static final String ACTION_BUY = "ar.lp.gamp.ESCANEAR_COMPRE";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_scan);
        views.setOnClickPendingIntent(R.id.widget_use, open(context, ACTION_USE));
        views.setOnClickPendingIntent(R.id.widget_buy, open(context, ACTION_BUY));
        manager.updateAppWidget(ids, views);
    }

    private static PendingIntent open(Context context, String action) {
        Intent intent = new Intent(context, MainActivity.class).setAction(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
