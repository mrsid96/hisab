package in.mrsid96.hisab;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;

public final class HisabWidgetHelper {

    public static final String PREFS_NAME = "hisab_widget_prefs";

    private HisabWidgetHelper() {}

    public static void updateAllWidgetsForAllSizes(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        updateProvider(context, manager, HisabWidget1x1Provider.class, 1);
        updateProvider(context, manager, HisabWidget2x1Provider.class, 2);
        updateProvider(context, manager, HisabWidget4x1Provider.class, 3);
        updateProvider(context, manager, HisabRunwayWidgetProvider.class, 4);
        updateProvider(context, manager, HisabWidgetSpent1x1Provider.class, 5);
        updateProvider(context, manager, HisabWidgetLeft1x1Provider.class, 6);
    }

    public static void updateProvider(
        Context context,
        AppWidgetManager manager,
        Class<?> providerClass,
        int mode
    ) {
        ComponentName component = new ComponentName(context, providerClass);
        int[] ids = manager.getAppWidgetIds(component);
        for (int id : ids) {
            updateSingleWidget(context, manager, id, mode);
        }
    }

    public static void updateSingleWidget(
        Context context,
        AppWidgetManager manager,
        int appWidgetId,
        int mode
    ) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        String monthLabel = prefs.getString("monthLabel", "MONTHLY RUNWAY");
        String remaining = prefs.getString("remaining", "₹35,000");
        String spentSoFar = prefs.getString("spentSoFar", "₹0");
        String budgetCap = prefs.getString("budgetCap", "₹35,000");
        String capSub = prefs.getString("capSub", "Open Hisab to sync SMSs");
        String safePerDay = prefs.getString("safePerDay", "₹1,167");
        String todaySpend = prefs.getString("todaySpend", "₹0");
        String estEnd = prefs.getString("estEnd", "₹0");
        String topCategory = prefs.getString("topCategory", "No spends yet");
        int pendingCount = prefs.getInt("pendingCount", 0);
        String paceStatus = prefs.getString("paceStatus", "on_track");
        boolean estOver = prefs.getBoolean("estOver", false);
        int pctUsed = Math.max(0, Math.min(100, prefs.getInt("pctUsed", 0)));

        int heroColor = "over".equals(paceStatus)
            ? Color.parseColor("#FDA4AF")
            : "watch".equals(paceStatus)
                ? Color.parseColor("#FCD34D")
                : Color.parseColor("#F6F5F0");

        int safeColor = "over".equals(paceStatus)
            ? Color.parseColor("#FDA4AF")
            : Color.parseColor("#6EE7B7");

        RemoteViews views;
        if (mode == 1) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_1x1);
            views.setTextViewText(R.id.widget_1x1_safe, safePerDay);
            views.setTextColor(R.id.widget_1x1_safe, safeColor);
            views.setTextViewText(R.id.widget_1x1_today, "TODAY " + todaySpend);
        } else if (mode == 2) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_2x1);
            views.setTextViewText(R.id.widget_2x1_label, "over".equals(paceStatus) ? "SPENT" : "LEFT");
            views.setTextViewText(R.id.widget_2x1_remaining, remaining);
            views.setTextColor(R.id.widget_2x1_remaining, heroColor);
            views.setTextViewText(R.id.widget_2x1_safe, safePerDay);
            views.setTextColor(R.id.widget_2x1_safe, safeColor);
            views.setProgressBar(R.id.widget_2x1_progress, 100, pctUsed, false);
        } else if (mode == 3) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_4x1);
            views.setTextViewText(R.id.widget_4x1_label, monthLabel);
            views.setTextViewText(R.id.widget_4x1_remaining, remaining);
            views.setTextColor(R.id.widget_4x1_remaining, heroColor);
            views.setTextViewText(R.id.widget_4x1_safe, safePerDay);
            views.setTextColor(R.id.widget_4x1_safe, safeColor);
            views.setTextViewText(R.id.widget_4x1_today, todaySpend);
        } else if (mode == 5) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_1x1_spent);
            views.setTextViewText(R.id.widget_1x1_spent, spentSoFar);
            views.setTextViewText(R.id.widget_1x1_cap, pctUsed + "% USED");
        } else if (mode == 6) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_1x1_left);
            views.setTextViewText(R.id.widget_1x1_left_label, "over".equals(paceStatus) ? "SPENT" : "LEFT");
            views.setTextViewText(R.id.widget_1x1_left_val, remaining);
            views.setTextColor(R.id.widget_1x1_left_val, heroColor);
            views.setTextViewText(R.id.widget_1x1_left_safe, "SAFE " + safePerDay + "/D");
            views.setTextColor(R.id.widget_1x1_left_safe, safeColor);
        } else {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_hisab_runway);
            views.setTextViewText(R.id.widget_month_label, monthLabel);
            views.setTextViewText(
                R.id.widget_pending_badge,
                pendingCount > 0 ? pendingCount + " PENDING" : ""
            );
            views.setTextViewText(R.id.widget_remaining, remaining);
            views.setTextColor(R.id.widget_remaining, heroColor);
            views.setTextViewText(R.id.widget_cap_sub, capSub);
            views.setTextViewText(R.id.widget_spent_so_far, spentSoFar);
            views.setTextViewText(R.id.widget_budget_cap, budgetCap);
            views.setTextViewText(R.id.widget_top_category, topCategory);
            String paceLabel = "over".equals(paceStatus)
                ? "OVER CAP"
                : "watch".equals(paceStatus)
                    ? "WATCH"
                    : "ON TRACK";
            views.setTextViewText(R.id.widget_pace_badge, paceLabel);
            views.setTextColor(R.id.widget_pace_badge, heroColor);
            views.setTextViewText(R.id.widget_safe_per_day, safePerDay);
            views.setTextColor(R.id.widget_safe_per_day, safeColor);
            views.setTextViewText(R.id.widget_today, todaySpend);
            views.setTextViewText(R.id.widget_est_end, estEnd);
            views.setTextColor(
                R.id.widget_est_end,
                Color.parseColor(estOver ? "#FDA4AF" : "#F6F5F0")
            );
            views.setProgressBar(R.id.widget_progress, 100, pctUsed, false);
        }

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            mode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);

        manager.updateAppWidget(appWidgetId, views);
    }
}
