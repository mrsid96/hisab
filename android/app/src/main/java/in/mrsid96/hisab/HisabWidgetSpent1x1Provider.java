package in.mrsid96.hisab;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

public class HisabWidgetSpent1x1Provider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            HisabWidgetHelper.updateSingleWidget(context, appWidgetManager, appWidgetId, 5);
        }
    }
}
