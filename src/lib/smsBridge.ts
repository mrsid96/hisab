import { Capacitor, registerPlugin } from '@capacitor/core';
import { getSimulatedTodaysSms } from './sampleSms';
import type { RawSmsMessage } from './types';

export interface SmsPermissionResult {
  granted: boolean;
}

export interface ReadSmsOptions {
  sinceMs: number;
  untilMs?: number;
  limit?: number;
}

export interface ReadSmsResponse {
  messages: RawSmsMessage[];
  platform: 'android' | 'web';
}

interface SmsReaderPlugin {
  checkPermission(): Promise<SmsPermissionResult>;
  requestPermission(): Promise<SmsPermissionResult>;
  readSms(options: ReadSmsOptions): Promise<{ messages: RawSmsMessage[] }>;
  syncHomeWidget(options: HomeWidgetPayload): Promise<void>;
}

export interface HomeWidgetPayload {
  monthLabel: string;
  remaining: string;
  spentSoFar: string;
  budgetCap: string;
  capSub: string;
  safePerDay: string;
  todaySpend: string;
  estEnd: string;
  topCategory: string;
  pendingCount: number;
  paceStatus: 'on_track' | 'watch' | 'over';
  estOver: boolean;
  pctUsed: number;
}

const NativeSmsReader = registerPlugin<SmsReaderPlugin>('SmsReader');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function checkSmsPermission(): Promise<boolean> {
  if (!isNativeAndroid()) return true;
  try {
    const res = await NativeSmsReader.checkPermission();
    return res.granted;
  } catch {
    return false;
  }
}

export async function requestSmsPermission(): Promise<boolean> {
  if (!isNativeAndroid()) return true;
  try {
    const res = await NativeSmsReader.requestPermission();
    return res.granted;
  } catch {
    return false;
  }
}

export async function readInboxSms(sinceMs: number, untilMs = Date.now(), limit = 400): Promise<ReadSmsResponse> {
  if (!isNativeAndroid()) {
    const sim = getSimulatedTodaysSms().filter((m) => m.date >= sinceMs && m.date <= untilMs);
    return { messages: sim, platform: 'web' };
  }

  const granted = await checkSmsPermission();
  if (!granted) {
    const req = await requestSmsPermission();
    if (!req) {
      throw new Error('SMS permission denied. Grant SMS access in Android settings to read bank alerts.');
    }
  }

  const res = await NativeSmsReader.readSms({ sinceMs, untilMs, limit });
  return { messages: res.messages || [], platform: 'android' };
}

export async function syncAndroidHomeWidget(payload: HomeWidgetPayload): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await NativeSmsReader.syncHomeWidget(payload);
  } catch {
    // Non-fatal if widget has not been placed yet
  }
}
