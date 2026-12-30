package in.mrsid96.hisab;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Telephony;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "SmsReader",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS })
    }
)
public class SmsReaderPlugin extends Plugin {

    @PluginMethod
    public void checkPermission(PluginCall call) {
        boolean granted = getPermissionState("sms") == PermissionState.GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermissionCallback");
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        boolean granted = getPermissionState("sms") == PermissionState.GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void readSms(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("READ_SMS permission not granted");
            return;
        }

        long sinceMs = call.getLong("sinceMs", 0L);
        long untilMs = call.getLong("untilMs", System.currentTimeMillis());
        int limit = call.getInt("limit", 400);

        JSArray messages = new JSArray();
        Uri uri = Telephony.Sms.Inbox.CONTENT_URI;
        String[] projection = new String[] {
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE
        };
        String selection = Telephony.Sms.DATE + " >= ? AND " + Telephony.Sms.DATE + " <= ?";
        String[] selectionArgs = new String[] { String.valueOf(sinceMs), String.valueOf(untilMs) };
        String sortOrder = Telephony.Sms.DATE + " DESC";

        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(uri, projection, selection, selectionArgs, sortOrder);
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(Telephony.Sms._ID);
                int addrCol = cursor.getColumnIndexOrThrow(Telephony.Sms.ADDRESS);
                int bodyCol = cursor.getColumnIndexOrThrow(Telephony.Sms.BODY);
                int dateCol = cursor.getColumnIndexOrThrow(Telephony.Sms.DATE);

                int count = 0;
                while (cursor.moveToNext() && count < limit) {
                    String id = cursor.getString(idCol);
                    String address = cursor.getString(addrCol);
                    String body = cursor.getString(bodyCol);
                    long date = cursor.getLong(dateCol);

                    if (body == null || body.trim().isEmpty()) continue;

                    JSObject item = new JSObject();
                    item.put("id", "android-" + (id != null ? id : String.valueOf(date)));
                    item.put("address", address != null ? address : "UNKNOWN");
                    item.put("body", body);
                    item.put("date", date);
                    messages.put(item);
                    count++;
                }
            }
            JSObject ret = new JSObject();
            ret.put("messages", messages);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read SMS inbox: " + e.getMessage(), e);
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    @PluginMethod
    public void syncHomeWidget(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            HisabWidgetHelper.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit()
            .putString("monthLabel", call.getString("monthLabel", "MONTHLY RUNWAY"))
            .putString("remaining", call.getString("remaining", "₹0"))
            .putString("spentSoFar", call.getString("spentSoFar", "₹0"))
            .putString("budgetCap", call.getString("budgetCap", "₹35,000"))
            .putString("capSub", call.getString("capSub", ""))
            .putString("safePerDay", call.getString("safePerDay", "₹0"))
            .putString("todaySpend", call.getString("todaySpend", "₹0"))
            .putString("estEnd", call.getString("estEnd", "₹0"))
            .putString("topCategory", call.getString("topCategory", "No spends yet"))
            .putInt("pendingCount", call.getInt("pendingCount", 0))
            .putString("paceStatus", call.getString("paceStatus", "on_track"))
            .putBoolean("estOver", Boolean.TRUE.equals(call.getBoolean("estOver", false)))
            .putInt("pctUsed", call.getInt("pctUsed", 0))
            .apply();

        HisabWidgetHelper.updateAllWidgetsForAllSizes(getContext());
        call.resolve();
    }
}
