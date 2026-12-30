import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Database,
  Download,
  GitMerge,
  History,
  Landmark,
  Moon,
  Pencil,
  RefreshCw,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupees, type SourceBreakdown } from '../lib/budgetMath';
import { db, DEFAULT_SETTINGS, exportTransactionsCsv, updateSettings } from '../lib/db';
import {
  deletePaymentSource,
  ingestSmsBatch,
  mergePaymentSources,
  reprocessStoredRawMessages,
} from '../lib/finance/ledger';
import { hapticConfirm, hapticTap } from '../lib/haptics';
import {
  formatTime,
  scheduleDailyBedtimeReminder,
  sendTestBedtimeNotification,
} from '../lib/notifications';
import { getSimulatedTodaysSms, SAMPLE_LAB_MESSAGES } from '../lib/sampleSms';
import { isNativeAndroid, requestSmsPermission } from '../lib/smsBridge';
import { parseSmsMessage } from '../lib/smsParser';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';
import { CustomSelect } from './CustomSelect';
import { ToggleSwitch } from './ToggleSwitch';
import type {
  AppSettings,
  CustomPattern,
  MerchantRule,
  PaymentRail,
  PaymentSource,
  Transaction,
} from '../lib/types';

interface Props {
  settings: AppSettings;
  sources: PaymentSource[];
  sourceBreakdowns: SourceBreakdown[];
  merchantRules: MerchantRule[];
  customPatterns: CustomPattern[];
  ledger: Transaction[];
  rawCount: number;
  smsGranted: boolean;
  scanning: boolean;
  onScan30Days: () => void;
  onPermissionChange: (granted: boolean) => void;
  onReplayTour: () => void;
  onShowToast: (msg: string) => void;
}

type PayeeAnchor = 'to' | 'at' | 'towards' | 'from' | 'fixed';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function SettingsPage({
  settings,
  sources,
  sourceBreakdowns,
  merchantRules,
  customPatterns,
  ledger,
  rawCount,
  smsGranted,
  scanning,
  onScan30Days,
  onPermissionChange,
  onReplayTour,
  onShowToast,
}: Props) {
  const [nameDraft, setNameDraft] = useState(settings.userName || '');
  const [monthlyIncomeDraft, setMonthlyIncomeDraft] = useState(
    settings.monthlyIncome && settings.monthlyIncome > 0 ? String(settings.monthlyIncome) : '',
  );
  const [salaryDayDraft, setSalaryDayDraft] = useState(String(settings.salaryDay || 1));
  const [budgetDraft, setBudgetDraft] = useState(String(settings.monthlyBudget));
  const [bedtimeDraft, setBedtimeDraft] = useState(
    `${String(settings.bedtimeHour).padStart(2, '0')}:${String(settings.bedtimeMinute).padStart(2, '0')}`,
  );
  const [reminderEnabled, setReminderEnabled] = useState(settings.reminderEnabled);
  const [excludeFixed, setExcludeFixed] = useState(settings.excludeFixedFromDailyPace);

  // Collapsible sections (collapsed by default to keep Settings concise)
  const [cardsOpen, setCardsOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [merchantsOpen, setMerchantsOpen] = useState(false);

  // Clean Sheet Modals for Cards & Accounts and SMS Format Lab
  const [editingSource, setEditingSource] = useState<PaymentSource | null>(null);
  const [cardNicknameDraft, setCardNicknameDraft] = useState('');
  const [cardLimitDraft, setCardLimitDraft] = useState('');
  const [mergeTargetKey, setMergeTargetKey] = useState<string>('');

  const [smsModalOpen, setSmsModalOpen] = useState(false);
  const [smsModalMode, setSmsModalMode] = useState<'test' | 'teach' | 'view'>('test');
  const [viewingPattern, setViewingPattern] = useState<CustomPattern | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmSampleOpen, setConfirmSampleOpen] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [labSender, setLabSender] = useState('');
  const [labBody, setLabBody] = useState('');
  const [teachDirection, setTeachDirection] = useState<'debit' | 'credit'>('debit');
  const [teachBank, setTeachBank] = useState('');
  const [teachRail, setTeachRail] = useState<PaymentRail>('UPI');
  const [teachAnchor, setTeachAnchor] = useState<PayeeAnchor>('to');
  const [teachFixedPayee, setTeachFixedPayee] = useState('');
  const [selectedSampleAmountIdx, setSelectedSampleAmountIdx] = useState<number>(0);

  useBodyScrollLock(
    editingSource !== null || smsModalOpen || confirmResetOpen || confirmSampleOpen,
  );
  useModalBackHandler(confirmSampleOpen, () => setConfirmSampleOpen(false));
  useModalBackHandler(confirmResetOpen, () => setConfirmResetOpen(false));
  useModalBackHandler(smsModalOpen, () => setSmsModalOpen(false));
  useModalBackHandler(editingSource !== null, () => setEditingSource(null));

  const openFreshSmsLab = () => {
    void hapticTap();
    setViewingPattern(null);
    setLabSender('');
    setLabBody('');
    setTeachDirection('debit');
    setTeachBank('');
    setTeachRail('UPI');
    setTeachAnchor('to');
    setTeachFixedPayee('');
    setSelectedSampleAmountIdx(0);
    setSmsModalMode('test');
    setSmsModalOpen(true);
  };

  const visibleSources = useMemo(() => sources.filter((s) => !s.hidden), [sources]);

  const breakdownMap = useMemo(
    () => new Map(sourceBreakdowns.map((b) => [b.sourceKey, b])),
    [sourceBreakdowns],
  );

  const detectedNumbers = useMemo(() => {
    const list: string[] = [];
    const re = /\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/g;
    for (const m of labBody.matchAll(re)) {
      const val = Number.parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && !list.includes(m[1])) {
        list.push(m[1]);
      }
    }
    return list.slice(0, 6);
  }, [labBody]);

  const labParsed = useMemo(() => {
    if (!labBody.trim()) return null;
    return parseSmsMessage(
      {
        id: 'lab-preview',
        address: labSender || 'BANK',
        body: labBody,
        date: Date.now(),
      },
      merchantRules,
      customPatterns,
    );
  }, [labSender, labBody, merchantRules, customPatterns]);

  const openEditSourceSheet = (src: PaymentSource) => {
    void hapticTap();
    setEditingSource(src);
    setCardNicknameDraft(src.nickname);
    setCardLimitDraft(src.monthlyLimit ? String(src.monthlyLimit) : '');
    const firstOther = visibleSources.find((o) => o.sourceKey !== src.sourceKey);
    setMergeTargetKey(firstOther?.sourceKey || '');
  };

  const saveCardSettings = async (sourceKey: string) => {
    void hapticConfirm();
    const parsedLimit = Number.parseFloat(cardLimitDraft);
    await db.sources.update(sourceKey, {
      nickname: cardNicknameDraft.trim() || sourceKey,
      monthlyLimit: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null,
    });
    setEditingSource(null);
    onShowToast('Account details updated.');
  };

  const handleMergeSource = async (fromKey: string) => {
    if (!mergeTargetKey || mergeTargetKey === fromKey) return;
    void hapticConfirm();
    const res = await mergePaymentSources(fromKey, mergeTargetKey);
    setEditingSource(null);
    const targetName = visibleSources.find((s) => s.sourceKey === mergeTargetKey)?.nickname || mergeTargetKey;
    onShowToast(
      `Merged into ${targetName} (${res.movedLedger} ledger, ${res.movedCandidates} pending moved).`,
    );
  };

  const handleDeleteSource = async (src: PaymentSource) => {
    void hapticConfirm();
    await deletePaymentSource(src.sourceKey);
    if (editingSource?.sourceKey === src.sourceKey) {
      setEditingSource(null);
    }
    onShowToast(`Removed ${src.nickname} (${src.sourceKey}).`);
  };

  const handleSaveBudgetAndBedtime = async () => {
    void hapticConfirm();
    const parsedIncome = Math.max(0, Number.parseInt(monthlyIncomeDraft, 10) || 0);
    const parsedBudget = Math.max(500, Number.parseInt(budgetDraft, 10) || 35000);
    const parsedSalaryDay = Math.min(31, Math.max(1, Number.parseInt(salaryDayDraft, 10) || 1));
    const [hStr, mStr] = bedtimeDraft.split(':');
    const hour = Math.min(23, Math.max(0, Number.parseInt(hStr || '22', 10)));
    const minute = Math.min(59, Math.max(0, Number.parseInt(mStr || '30', 10)));

    await updateSettings({
      userName: nameDraft.trim(),
      monthlyIncome: parsedIncome,
      salaryDay: parsedSalaryDay,
      monthlyBudget: parsedBudget,
      bedtimeHour: hour,
      bedtimeMinute: minute,
      reminderEnabled,
      excludeFixedFromDailyPace: excludeFixed,
    });

    const res = await scheduleDailyBedtimeReminder(hour, minute, reminderEnabled);
    onShowToast(res.message);
  };

  const handleTestNotification = async () => {
    void hapticTap();
    const res = await sendTestBedtimeNotification();
    onShowToast(res.message);
  };

  const handleRequestSms = async () => {
    void hapticTap();
    const ok = await requestSmsPermission();
    onPermissionChange(ok);
    onShowToast(
      ok ? 'SMS permission granted!' : 'Blocked — check Android App Info → Allow restricted settings.',
    );
  };

  const handleReprocess = async () => {
    void hapticTap();
    const res = await reprocessStoredRawMessages();
    onShowToast(
      `Re-evaluated ${res.reprocessed} stored SMSs · updated ${res.updatedPending} pending items.`,
    );
  };

  const handleTeachSmsFormat = async () => {
    if (!labBody.trim()) {
      onShowToast('Paste a sample SMS first.');
      return;
    }
    void hapticConfirm();
    const pickedAmount = detectedNumbers[selectedSampleAmountIdx];
    const bankName = teachBank.trim() || labParsed?.bankName || 'Custom Bank';

    let amountPrefix = '(?:Rs\\.?|INR|₹)?\\s*';
    if (pickedAmount) {
      const idx = labBody.indexOf(pickedAmount);
      if (idx > 0) {
        const before = labBody.slice(Math.max(0, idx - 16), idx).trim().split(/\s+/).slice(-2).join(' ');
        if (before) {
          amountPrefix = `${escapeRegExp(before)}\\s*(?:Rs\\.?|INR|₹)?\\s*`;
        }
      }
    }

    let regexPattern = `${amountPrefix}(?<amount>[0-9][0-9,]*(?:\\.[0-9]{1,2})?)`;
    if (teachAnchor !== 'fixed') {
      regexPattern += `.*\\b${teachAnchor}\\s+(?<payee>[A-Za-z0-9*@._ -]{2,32}?)(?=\\s+(?:on|via|ref|avl|bal|\\.)|$)`;
    }

    await db.customPatterns.add({
      name: `${bankName} (${teachAnchor === 'fixed' && teachFixedPayee ? teachFixedPayee : teachRail})`,
      senderContains: labSender.replace(/^[A-Z]{2}-/, '').trim(),
      regexPattern,
      direction: teachDirection,
      bankName,
      sourceType: teachRail === 'Credit Card' ? 'credit_card' : 'bank',
      rail: teachRail,
      createdAt: Date.now(),
    });

    if (teachAnchor === 'fixed' && teachFixedPayee.trim()) {
      await db.merchantRules.add({
        pattern: 'custom match',
        displayName: teachFixedPayee.trim(),
        category: 'other',
        kind: 'expense',
        enabled: true,
        createdAt: Date.now(),
      });
    }

    const re = await reprocessStoredRawMessages();
    setSmsModalOpen(false);
    setSmsModalMode('test');
    onShowToast(`Learned ${bankName} format! Updated ${re.updatedPending} pending SMSs.`);
  };

  const handleExportCsv = () => {
    void hapticTap();
    const csv = exportTransactionsCsv(ledger);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hisab-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('Exported CSV.');
  };

  const handleToggleTheme = async () => {
    void hapticTap();
    const next = settings.theme === 'midnight' ? 'paper' : 'midnight';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('hisab_theme', next);
    await updateSettings({ theme: next });
  };

  return (
    <div className="space-y-4 pb-28">
      <div className="flex items-center justify-between">
        <div>
          <div className="eyebrow">Preferences</div>
          <h1 className="font-display text-xl font-bold mt-0.5">Settings</h1>
        </div>
        <button
          type="button"
          onClick={handleToggleTheme}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)]"
        >
          {settings.theme === 'midnight' ? (
            <>
              <Sun className="w-3.5 h-3.5 text-[var(--gold)]" /> Light
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-[var(--sky)]" /> Dark
            </>
          )}
        </button>
      </div>

      {/* Budget & Bedtime */}
      <section className="cred-panel-sharp p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <Bell className="w-3.5 h-3.5 text-[var(--gold)]" />
          <span className="eyebrow">Monthly Limit &amp; Bedtime Ping</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-[var(--text-faint)] mb-1">
              Your name
            </label>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Optional"
              className="hisab-input w-full px-3 py-2 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[var(--text-faint)] mb-1">
              Monthly salary (₹)
            </label>
            <input
              type="number"
              min={0}
              value={monthlyIncomeDraft}
              onChange={(e) => setMonthlyIncomeDraft(e.target.value)}
              placeholder="Optional"
              className="hisab-input w-full px-3 py-2 text-xs font-mono-card font-bold tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-[var(--text-faint)] mb-1">
              Salary credit day (1–31)
            </label>
            <input
              type="number"
              min={1}
              max={31}
              value={salaryDayDraft}
              onChange={(e) => setSalaryDayDraft(e.target.value)}
              className="hisab-input w-full px-3 py-2.5 text-xs font-mono-card font-bold tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[var(--text-faint)] mb-1">
              Monthly cap (₹)
            </label>
            <input
              type="number"
              value={budgetDraft}
              onChange={(e) => setBudgetDraft(e.target.value)}
              className="hisab-input w-full px-3 py-2.5 font-display font-bold tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] text-[var(--text-faint)] mb-1">
            Ping at ({formatTime(settings.bedtimeHour, settings.bedtimeMinute)})
          </label>
          <input
            type="time"
            value={bedtimeDraft}
            onChange={(e) => setBedtimeDraft(e.target.value)}
            className="hisab-input w-full px-3 py-2.5 tabular-nums"
          />
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)]">
          <span className="text-xs font-medium">Nightly before-sleep notification</span>
          <ToggleSwitch checked={reminderEnabled} onChange={setReminderEnabled} label="Bedtime reminder" />
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)]">
          <span className="text-xs font-medium pr-2">Exclude Rent/EMI from daily safe budget</span>
          <ToggleSwitch checked={excludeFixed} onChange={setExcludeFixed} label="Exclude fixed bills" />
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleSaveBudgetAndBedtime}
            className="neopop-btn py-2.5 px-3 text-[11px] font-bold uppercase tracking-wider"
          >
            Save &amp; Schedule
          </button>
          <button
            type="button"
            onClick={handleTestNotification}
            className="py-2.5 px-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold"
          >
            Send Test Ping
          </button>
        </div>
      </section>

      {/* Collapsible Cards & Bank Accounts */}
      <section data-tour="settings-cards" className="cred-panel p-4">
        <button
          type="button"
          onClick={() => {
            void hapticTap();
            setCardsOpen((o) => !o);
          }}
          className="w-full flex items-center justify-between gap-2 text-left"
          aria-expanded={cardsOpen}
        >
          <span className="inline-flex items-center gap-2 eyebrow">
            <CreditCard className="w-3.5 h-3.5 text-[var(--gold)]" />
            Cards &amp; Bank Accounts ({visibleSources.length})
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 ${
              cardsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {cardsOpen && (
          <div className="mt-3 space-y-2.5">
            {visibleSources.length === 0 ? (
              <p className="text-xs text-[var(--text-faint)]">
                Bank accounts and credit cards appear automatically when SMSs are scanned.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] overflow-hidden">
                {visibleSources.map((src) => {
                  const stats = breakdownMap.get(src.sourceKey);
                  return (
                    <div
                      key={src.sourceKey}
                      className="p-3.5 pl-4 flex items-center justify-between gap-2 relative hover:bg-[var(--surface-tint)]/60 transition"
                    >
                      <div
                        className="absolute left-0 top-0 bottom-0 w-1"
                        style={{ backgroundColor: src.color }}
                      />
                      <button
                        type="button"
                        onClick={() => openEditSourceSheet(src)}
                        className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-[var(--surface-tint)]"
                            style={{ color: src.color }}
                          >
                            {src.type === 'credit_card' ? (
                              <CreditCard className="w-4 h-4" />
                            ) : src.type === 'cash' || src.type === 'wallet' ? (
                              <Wallet className="w-4 h-4" />
                            ) : (
                              <Landmark className="w-4 h-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{src.nickname}</div>
                            <div className="font-mono-card text-[10px] text-[var(--text-faint)] truncate">
                              {src.sourceKey}
                              {src.monthlyLimit ? ` · Cap ${formatRupees(src.monthlyLimit)}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {stats && (
                            <span className="font-display text-xs font-bold tabular-nums text-[var(--text-muted)]">
                              {formatRupees(stats.netSpent)}
                            </span>
                          )}
                          <Pencil className="w-3.5 h-3.5 text-[var(--text-faint)]" />
                        </div>
                      </button>

                      {src.sourceKey !== 'CASH-WALLET' && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSource(src)}
                          className="p-1.5 rounded-lg text-[var(--text-faint)] hover:text-[var(--rose-text)] hover:bg-[var(--rose-soft)]/50 shrink-0"
                          aria-label={`Delete ${src.nickname}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* SMS Inbox & Backfill */}
      <section className="cred-panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-[var(--sky)]" />
            <span className="eyebrow">SMS Inbox &amp; Evidence ({rawCount})</span>
          </div>
          <span
            className={`text-[11px] font-bold ${
              smsGranted ? 'text-[var(--accent-text)]' : 'text-[var(--amber-text)]'
            }`}
          >
            {isNativeAndroid() ? (smsGranted ? 'Connected' : 'Permission Needed') : 'Web Preview'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {isNativeAndroid() && !smsGranted && (
            <button
              type="button"
              onClick={handleRequestSms}
              className="col-span-2 py-2.5 px-3 rounded-xl bg-[var(--sky-soft)] text-[var(--sky-text)] text-xs font-bold"
            >
              Grant SMS Access
            </button>
          )}
          <button
            type="button"
            disabled={scanning}
            onClick={onScan30Days}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold"
          >
            <History className="w-3.5 h-3.5" />
            {scanning ? 'Scanning...' : isNativeAndroid() ? 'Backfill 30 Days' : 'Load Sample'}
          </button>
          <button
            type="button"
            onClick={() => void handleReprocess()}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Re-run Rules
          </button>
        </div>

        {isNativeAndroid() && !smsGranted && (
          <p className="text-[11px] text-[var(--text-faint)] leading-relaxed">
            If Android disables the SMS toggle: open <strong>Settings → Apps → Hisab → ⋮ → Allow restricted settings</strong>.
          </p>
        )}
      </section>

      {/* Collapsible SMS Format Lab */}
      <section className="cred-panel p-4">
        <button
          type="button"
          onClick={() => {
            void hapticTap();
            setLabOpen((o) => !o);
          }}
          className="w-full flex items-center justify-between gap-2 text-left"
          aria-expanded={labOpen}
        >
          <span className="inline-flex items-center gap-1.5 eyebrow">
            <Sparkles className="w-3.5 h-3.5 text-[var(--gold)]" />
            SMS Format Lab ({customPatterns.length})
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 ${
              labOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {labOpen && (
          <div className="mt-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--text-muted)]">
                Test unrecognized alerts or teach new bank SMS formats.
              </p>
              <button
                type="button"
                onClick={openFreshSmsLab}
                className="neopop-btn px-3 py-2 text-[11px] font-bold uppercase tracking-wider shrink-0 inline-flex items-center gap-1"
              >
                Open Lab
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {customPatterns.length > 0 && (
              <div className="divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] overflow-hidden">
                {customPatterns.map((cp) => (
                  <div
                    key={cp.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{cp.name}</div>
                      <div className="font-mono-card text-[10px] text-[var(--text-faint)] truncate">
                        {cp.direction === 'debit' ? 'Spent' : 'Credit'} · {cp.rail}
                        {cp.senderContains ? ` · Sender: ${cp.senderContains}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          void hapticTap();
                          setViewingPattern(cp);
                          setSmsModalMode('view');
                          setSmsModalOpen(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[var(--surface-tint)] text-[11px] font-semibold text-[var(--gold-text)]"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => cp.id && void db.customPatterns.delete(cp.id)}
                        className="p-1.5 text-[var(--text-faint)] hover:text-[var(--rose-text)]"
                        aria-label="Delete trained format"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Remembered Merchants */}
      <section className="cred-panel p-4">
        <button
          type="button"
          onClick={() => {
            void hapticTap();
            setMerchantsOpen((o) => !o);
          }}
          className="w-full flex items-center justify-between gap-2 text-left"
          aria-expanded={merchantsOpen}
        >
          <span className="eyebrow">Remembered Merchants ({merchantRules.length})</span>
          <ChevronDown
            className={`w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 ${
              merchantsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {merchantsOpen && (
          <div className="mt-3">
            {merchantRules.length === 0 ? (
              <p className="text-xs text-[var(--text-faint)]">
                Rename any UPI payee during review and toggle “Remember merchant name” to save rules here.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {merchantRules.map((rule) => {
                  const isEnabled = rule.enabled !== false;
                  return (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[var(--surface-tint)] text-xs"
                    >
                      <div className={`min-w-0 truncate ${isEnabled ? '' : 'opacity-45 line-through'}`}>
                        <span className="text-[var(--text-muted)]">{rule.pattern}</span> →{' '}
                        <strong className="text-[var(--gold-text)]">{rule.displayName}</strong>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <ToggleSwitch
                          checked={isEnabled}
                          onChange={(next) =>
                            rule.id && void db.merchantRules.update(rule.id, { enabled: next })
                          }
                          label="Enable rule"
                        />
                        <button
                          type="button"
                          onClick={() => rule.id && void db.merchantRules.delete(rule.id)}
                          className="p-1 text-[var(--text-faint)] hover:text-[var(--rose-text)]"
                          aria-label="Delete rule"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Data Backup, Guide & Sample Data */}
      <section className="cred-panel p-4 space-y-3">
        <div className="eyebrow">Backup, Guide &amp; Data</div>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Export CSV ({ledger.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void hapticTap();
              onReplayTour();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl bg-[var(--gold-soft)] border border-[var(--gold)]/35 text-[var(--gold-text)] text-xs font-semibold"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">App Guide</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void hapticTap();
              setConfirmSampleOpen(true);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold"
          >
            <Database className="w-3.5 h-3.5 shrink-0 text-[var(--sky)]" />
            <span className="truncate">Sample Data</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void hapticTap();
              setConfirmResetOpen(true);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl bg-[var(--rose-soft)] border border-[var(--rose)]/25 text-[var(--rose-text)] text-xs font-semibold"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Reset Data</span>
          </button>
        </div>

        <div className="pt-1 flex items-center justify-between text-[11px] text-[var(--text-faint)]">
          <span>100% On-Device · Zero Cloud</span>
          <a
            href="/privacy.html"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-[var(--gold-text)] hover:underline"
          >
            Privacy Policy
          </a>
        </div>
      </section>

      {/* Confirmation Sheet before loading Sample Data */}
      {confirmSampleOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="space-y-1">
              <div className="eyebrow text-[var(--sky)]">Sample Data</div>
              <h3 className="font-display text-lg font-bold">Load sample data to explore Hisab?</h3>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                This will erase all your existing transactions, bills, accounts, and rules, and load realistic sample SMS data so you can play around and see how Hisab works.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={loadingSample}
                onClick={() => setConfirmSampleOpen(false)}
                className="py-3 rounded-2xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-bold uppercase tracking-wider disabled:opacity-50"
              >
                No
              </button>
              <button
                type="button"
                disabled={loadingSample}
                onClick={async () => {
                  setLoadingSample(true);
                  void hapticConfirm();
                  try {
                    await db.transaction(
                      'rw',
                      [
                        db.ledger,
                        db.candidates,
                        db.rawMessages,
                        db.events,
                        db.ccBills,
                        db.loanBills,
                        db.sources,
                        db.merchantRules,
                        db.customPatterns,
                      ],
                      async () => {
                        await db.ledger.clear();
                        await db.candidates.clear();
                        await db.rawMessages.clear();
                        await db.events.clear();
                        await db.ccBills.clear();
                        await db.loanBills.clear();
                        await db.sources.clear();
                        await db.merchantRules.clear();
                        await db.customPatterns.clear();
                      },
                    );
                    const result = await ingestSmsBatch(getSimulatedTodaysSms());
                    setConfirmSampleOpen(false);
                    onShowToast(
                      `Loaded sample data (${result.imported} transactions ready to review).`,
                    );
                  } finally {
                    setLoadingSample(false);
                  }
                }}
                className="py-3 rounded-2xl bg-[var(--gold)] text-[#0B0B0E] text-xs font-bold uppercase tracking-wider disabled:opacity-50"
              >
                {loadingSample ? 'Loading...' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Confirmation Sheet before Day-0 reset */}
      {confirmResetOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="space-y-1">
              <div className="eyebrow text-[var(--rose-text)]">Confirm Day-0 Reset</div>
              <h3 className="font-display text-lg font-bold">Erase everything and start fresh?</h3>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                This deletes all transactions, pending items, CC bills, loan reminders, accounts, custom formats, merchant rules, and settings — returning Hisab to its Day-0 setup screen.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="py-3 rounded-2xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-bold uppercase tracking-wider"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await db.transaction(
                    'rw',
                    [
                      db.ledger,
                      db.candidates,
                      db.rawMessages,
                      db.events,
                      db.ccBills,
                      db.loanBills,
                      db.sources,
                      db.merchantRules,
                      db.customPatterns,
                      db.settings,
                    ],
                    async () => {
                      await db.ledger.clear();
                      await db.candidates.clear();
                      await db.rawMessages.clear();
                      await db.events.clear();
                      await db.ccBills.clear();
                      await db.loanBills.clear();
                      await db.sources.clear();
                      await db.merchantRules.clear();
                      await db.customPatterns.clear();
                      await db.settings.put(DEFAULT_SETTINGS);
                    },
                  );
                  setConfirmResetOpen(false);
                  onShowToast('Hisab reset to Day-0 state.');
                }}
                className="py-3 rounded-2xl bg-[var(--rose)] text-white text-xs font-bold uppercase tracking-wider"
              >
                Reset Everything
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spacious Edit Account & Merge Sheet Modal */}
      {editingSource && (() => {
        const otherSources = visibleSources.filter((o) => o.sourceKey !== editingSource.sourceKey);
        return (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
            <div className="cred-panel-sharp w-full max-w-lg max-h-[86vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-5 animate-sheet">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="eyebrow">Edit Account</div>
                  <h3 className="font-display text-lg font-bold mt-0.5">{editingSource.nickname}</h3>
                  <div className="font-mono-card text-[11px] text-[var(--text-faint)]">
                    {editingSource.sourceKey}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSource(null)}
                  className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block eyebrow mb-1.5">Display Nickname</label>
                  <input
                    type="text"
                    value={cardNicknameDraft}
                    onChange={(e) => setCardNicknameDraft(e.target.value)}
                    placeholder="e.g. HDFC Regalia"
                    className="hisab-input w-full px-3.5 py-3 text-sm font-semibold"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="eyebrow">Monthly Soft Cap (₹)</label>
                    {cardLimitDraft && (
                      <button
                        type="button"
                        onClick={() => setCardLimitDraft('')}
                        className="text-[11px] font-semibold text-[var(--text-faint)] hover:text-[var(--text)]"
                      >
                        Remove cap
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    value={cardLimitDraft}
                    onChange={(e) => setCardLimitDraft(e.target.value)}
                    placeholder="Optional (leave blank for no limit)"
                    className="hisab-input w-full px-3.5 py-3 text-sm font-bold tabular-nums"
                  />
                </div>

                <div className="flex items-center gap-2.5">
                  {editingSource.sourceKey !== 'CASH-WALLET' && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSource(editingSource)}
                      className="inline-flex items-center justify-center gap-1.5 py-3.5 px-4 rounded-2xl bg-[var(--rose-soft)] border border-[var(--rose)]/35 text-[var(--rose-text)] text-xs font-bold uppercase tracking-wider shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void saveCardSettings(editingSource.sourceKey)}
                    className="neopop-btn flex-1 py-3.5 text-xs font-bold uppercase tracking-wider"
                  >
                    Save Account Changes
                  </button>
                </div>
              </div>

              {otherSources.length > 0 && (
                <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
                  <div>
                    <div className="eyebrow">Merge Duplicate Source</div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Moves all confirmed and pending transactions from{' '}
                      <strong>{editingSource.sourceKey}</strong> into another account.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="flex-1 min-w-0">
                      <CustomSelect
                        value={mergeTargetKey}
                        onChange={(val) => setMergeTargetKey(val)}
                        sheetTitle="Merge Into Account"
                        options={otherSources.map((o) => ({
                          value: o.sourceKey,
                          label: o.nickname,
                          sub: o.sourceKey,
                        }))}
                        className="px-3 py-2.5 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleMergeSource(editingSource.sourceKey)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--amber-soft)] text-[var(--amber-text)] text-xs font-bold shrink-0"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      Merge
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Two-Tab SMS Tester, View & Guided Trainer Sheet Modal */}
      {smsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg max-h-[88vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="eyebrow">On-Device Parser</div>
                <h3 className="font-display text-lg font-bold mt-0.5">
                  {smsModalMode === 'view' ? 'Saved SMS Format' : 'SMS Format Lab'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSmsModalOpen(false)}
                className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {smsModalMode !== 'view' && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)]">
                {(
                  [
                    { id: 'test', label: '1. Test SMS' },
                    { id: 'teach', label: '2. Teach New Format' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      setSmsModalMode(tab.id);
                    }}
                    className={`py-2 rounded-lg text-xs font-bold transition ${
                      smsModalMode === tab.id
                        ? 'bg-[var(--surface-elevated)] text-[var(--gold-text)] shadow-xs'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {smsModalMode === 'view' && viewingPattern ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-2.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Rule Name</span>
                    <strong className="text-right">{viewingPattern.name}</strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Bank / Source</span>
                    <strong>{viewingPattern.bankName}</strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Type &amp; Method</span>
                    <strong>
                      {viewingPattern.direction === 'debit' ? 'Spent' : 'Credit'} · {viewingPattern.rail}
                    </strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Sender Match</span>
                    <strong className="font-mono-card">
                      {viewingPattern.senderContains || 'Any sender'}
                    </strong>
                  </div>
                  <div className="pt-2 border-t border-[var(--border)]">
                    <div className="eyebrow mb-1">Matched Pattern</div>
                    <div className="font-mono-card text-[10px] text-[var(--text-faint)] break-all">
                      {viewingPattern.regexPattern}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLabSender(viewingPattern.senderContains || '');
                      setLabBody('');
                      setSmsModalMode('test');
                    }}
                    className="neopop-btn py-3 text-xs font-bold uppercase tracking-wider"
                  >
                    Test in Lab
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (viewingPattern.id) {
                        void db.customPatterns.delete(viewingPattern.id);
                      }
                      setSmsModalOpen(false);
                      setViewingPattern(null);
                      onShowToast('Deleted saved format.');
                    }}
                    className="py-3 rounded-xl bg-[var(--rose-soft)] border border-[var(--rose)]/25 text-[var(--rose-text)] text-xs font-bold uppercase tracking-wider"
                  >
                    Delete Format
                  </button>
                </div>
              </div>
            ) : smsModalMode === 'test' ? (
              <div className="space-y-3.5">
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                  {SAMPLE_LAB_MESSAGES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => {
                        setLabSender(s.sender);
                        setLabBody(s.body);
                        setSelectedSampleAmountIdx(0);
                      }}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[var(--surface-tint)] border border-[var(--border)] text-[11px] font-medium text-[var(--text-muted)]"
                    >
                      Sample: {s.label}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block eyebrow mb-1">Sender ID (Optional)</label>
                  <input
                    type="text"
                    value={labSender}
                    onChange={(e) => setLabSender(e.target.value)}
                    className="hisab-input w-full px-3.5 py-2.5 text-xs font-mono-card"
                    placeholder="e.g. VM-HDFCBK"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="eyebrow">SMS Message Text</label>
                    {labBody && (
                      <button
                        type="button"
                        onClick={() => {
                          setLabSender('');
                          setLabBody('');
                          setSelectedSampleAmountIdx(0);
                        }}
                        className="text-[11px] font-semibold text-[var(--gold-text)]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={4}
                    value={labBody}
                    onChange={(e) => {
                      setLabBody(e.target.value);
                      setSelectedSampleAmountIdx(0);
                    }}
                    className="hisab-input w-full px-3.5 py-2.5 text-xs leading-relaxed"
                    placeholder="Paste any bank or UPI SMS here to test recognition..."
                  />
                </div>

                {labParsed && (
                  <div className="p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-2">
                    <div className="eyebrow">Live Result</div>
                    {labParsed.isTransaction ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[var(--accent-text)] truncate">
                            {labParsed.displayPayee}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {labParsed.sourceKey} · {labParsed.rail} · {labParsed.category}
                          </div>
                        </div>
                        <div className="font-display text-lg font-bold tabular-nums shrink-0">
                          {formatRupees(labParsed.amount)}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="text-xs text-[var(--amber-text)]">
                          Not recognized ({labParsed.skipReason}).
                        </div>
                        <button
                          type="button"
                          onClick={() => setSmsModalMode('teach')}
                          className="neopop-btn w-full py-2.5 text-[11px] font-bold uppercase tracking-wider"
                        >
                          Teach This SMS Format →
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {!labBody.trim() && (
                  <p className="p-3 rounded-xl bg-[var(--amber-soft)] text-[var(--amber-text)] text-xs">
                    Paste your SMS in the <strong>1. Test SMS</strong> tab first so we can extract the amount phrase automatically.
                  </p>
                )}

                {detectedNumbers.length > 0 && (
                  <div>
                    <div className="eyebrow mb-1.5">Tap Transaction Amount</div>
                    <div className="flex flex-wrap gap-1.5">
                      {detectedNumbers.map((num, idx) => (
                        <button
                          key={`${num}-${idx}`}
                          type="button"
                          onClick={() => setSelectedSampleAmountIdx(idx)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-mono-card border ${
                            selectedSampleAmountIdx === idx
                              ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)] font-bold'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          ₹{num}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block eyebrow mb-1.5">Bank / Card Name</label>
                    <input
                      type="text"
                      value={teachBank}
                      onChange={(e) => setTeachBank(e.target.value)}
                      placeholder={labParsed?.bankName || 'e.g. Saraswat'}
                      className="hisab-input w-full px-3 py-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block eyebrow mb-1.5">Type</label>
                    <div className="grid grid-cols-2 gap-1">
                      {(['debit', 'credit'] as const).map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => setTeachDirection(dir)}
                          className={`py-2.5 rounded-xl text-xs font-semibold border ${
                            teachDirection === dir
                              ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)]'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          {dir === 'debit' ? 'Spent' : 'Credit'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block eyebrow mb-1.5">Method</label>
                    <CustomSelect
                      value={teachRail}
                      onChange={(val) => setTeachRail(val as PaymentRail)}
                      sheetTitle="Payment Method"
                      options={[
                        { value: 'UPI', label: 'UPI' },
                        { value: 'Credit Card', label: 'Credit Card' },
                        { value: 'Debit Card', label: 'Debit Card' },
                        { value: 'NetBanking', label: 'NetBanking' },
                      ]}
                      className="px-3 py-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block eyebrow mb-1.5">Payee Appears</label>
                    <CustomSelect
                      value={teachAnchor}
                      onChange={(val) => setTeachAnchor(val as PayeeAnchor)}
                      sheetTitle="Payee Location in SMS"
                      options={[
                        { value: 'to', label: 'After "to"' },
                        { value: 'at', label: 'After "at"' },
                        { value: 'towards', label: 'After "towards"' },
                        { value: 'from', label: 'After "from"' },
                        { value: 'fixed', label: 'Always same name' },
                      ]}
                      className="px-3 py-2.5 text-xs"
                    />
                  </div>
                </div>

                {teachAnchor === 'fixed' && (
                  <input
                    type="text"
                    value={teachFixedPayee}
                    onChange={(e) => setTeachFixedPayee(e.target.value)}
                    placeholder="Fixed merchant / biller name"
                    className="hisab-input w-full px-3.5 py-2.5 text-xs"
                  />
                )}

                <button
                  type="button"
                  disabled={!labBody.trim()}
                  onClick={() => void handleTeachSmsFormat()}
                  className="neopop-btn w-full inline-flex items-center justify-center gap-1.5 py-3 text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  Save Format &amp; Apply
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
