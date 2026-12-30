import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const BEDTIME_NOTIFICATION_ID = 9001;
const TEST_NOTIFICATION_ID = 9002;
const CHANNEL_ID = 'rupeepulse-bedtime';

export async function ensureNotificationChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'Nightly Spend Check',
      description: 'Before-sleep reminder to review and import today’s bank/UPI SMSs.',
      importance: 4,
      visibility: 1,
    });
  } catch {
    // Ignore if unsupported
  }
}

export async function scheduleDailyBedtimeReminder(
  hour: number,
  minute: number,
  enabled: boolean,
): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return {
      ok: true,
      message: enabled
        ? `Saved ${formatTime(hour, minute)} reminder (active when installed on Android).`
        : 'Bedtime reminder paused.',
    };
  }

  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') {
      const req = await LocalNotifications.requestPermissions();
      if (req.display !== 'granted') {
        return { ok: false, message: 'Notification permission was not granted.' };
      }
    }

    await ensureNotificationChannel();
    await LocalNotifications.cancel({ notifications: [{ id: BEDTIME_NOTIFICATION_ID }] });

    if (!enabled) {
      return { ok: true, message: 'Bedtime reminder turned off.' };
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: BEDTIME_NOTIFICATION_ID,
          title: 'Bedtime Spend Check',
          body: "Tap to scan today's UPI & card SMSs and see how your monthly cap looks.",
          channelId: CHANNEL_ID,
          smallIcon: 'ic_stat_rupeepulse',
          extra: { action: 'nightly-triage' },
          schedule: {
            on: { hour, minute },
            repeats: true,
            allowWhileIdle: true,
          },
        },
      ],
    });

    return { ok: true, message: `Daily reminder set for ${formatTime(hour, minute)}.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to schedule notification.',
    };
  }
}

export async function sendTestBedtimeNotification(): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return {
      ok: true,
      message: 'Web preview: simulated tap opens your Nightly SMS Triage!',
    };
  }

  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') {
      const req = await LocalNotifications.requestPermissions();
      if (req.display !== 'granted') {
        return { ok: false, message: 'Notification permission denied.' };
      }
    }
    await ensureNotificationChannel();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TEST_NOTIFICATION_ID,
          title: 'Bedtime Spend Check (Test)',
          body: "Tap to import today's SMSs before you sleep.",
          channelId: CHANNEL_ID,
          smallIcon: 'ic_stat_rupeepulse',
          extra: { action: 'nightly-triage' },
          schedule: { at: new Date(Date.now() + 2500), allowWhileIdle: true },
        },
      ],
    });
    return { ok: true, message: 'Test notification will arrive in ~3 seconds.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not send test notification.',
    };
  }
}

export function onBedtimeNotificationTap(callback: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const handlePromise = LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const action = event.notification?.extra?.action;
    if (action === 'nightly-triage') {
      callback();
    }
  });
  return () => {
    if (removed) return;
    removed = true;
    void handlePromise.then((h) => h.remove());
  };
}

export function formatTime(hour: number, minute: number): string {
  const h12 = hour % 12 || 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  return `${h12}:${String(minute).padStart(2, '0')} ${ampm}`;
}
