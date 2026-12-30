import { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, ChevronLeft, ChevronRight, Home, Inbox, Lock, Settings } from 'lucide-react';
import { GuideTourModal } from './components/GuideTourModal';
import { ManualEntryModal } from './components/ManualEntryModal';
import { OnboardingCard } from './components/OnboardingCard';
import { PulseTab } from './components/PulseTab';
import { SettingsPage } from './components/SettingsPage';
import { SourcesTab } from './components/SourcesTab';
import { TransactionModal } from './components/TransactionModal';
import { TriageTab } from './components/TriageTab';
import { formatRupees } from './lib/budgetMath';
import { DEFAULT_SETTINGS, db, ensureSettings, updateSettings } from './lib/db';
import { calculateMonthlyCashflow } from './lib/finance/cashflow';
import { formatMonthLabel, shiftMonthKey } from './lib/finance/display';
import {
  calculateBudgetPulseFromLedger,
  calculateSourceBreakdownsFromLedger,
} from './lib/finance/insights';
import {
  detectCreditCardBillsFromHistory,
  ingestSmsBatch,
} from './lib/finance/ledger';
import { formatPaise, rupeesToPaise, toMonthKey } from './lib/finance/money';
import { calculateMonthlySpending } from './lib/finance/spending';
import { hapticTap } from './lib/haptics';
import { dispatchTopModalBack } from './lib/modalBackStack';
import { onBedtimeNotificationTap, scheduleDailyBedtimeReminder } from './lib/notifications';
import { checkSmsPermission, readInboxSms, syncAndroidHomeWidget } from './lib/smsBridge';
import type { Transaction } from './lib/types';

type TabId = 'home' | 'accounts' | 'review' | 'settings';

const EMPTY_LIST: never[] = [];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [scanning, setScanning] = useState(false);
  const [smsGranted, setSmsGranted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [manualDateMs, setManualDateMs] = useState<number | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [onboardingStep, setOnboardingStep] = useState<0 | 1 | 2 | 3>(0);
  const [vaultMonthKey, setVaultMonthKey] = useState<string>(() => toMonthKey(Date.now()));
  const [navCompactScrolled, setNavCompactScrolled] = useState(false);

  const bootstrap = useLiveQuery(async () => {
    const [s, l, c] = await Promise.all([
      db.settings.get('singleton'),
      db.ledger.toArray(),
      db.candidates.toArray(),
    ]);
    return {
      settings: s ?? DEFAULT_SETTINGS,
      ledger: l,
      candidates: c,
    };
  }, []);

  const isHydrating = bootstrap === undefined;
  const settings = bootstrap?.settings ?? DEFAULT_SETTINGS;
  const ledger = bootstrap?.ledger ?? EMPTY_LIST;
  const candidates = bootstrap?.candidates ?? EMPTY_LIST;
  const rawCount = useLiveQuery(() => db.rawMessages.count(), []) ?? 0;
  const ccBills = useLiveQuery(() => db.ccBills.toArray(), []) ?? EMPTY_LIST;
  const loanBills = useLiveQuery(() => db.loanBills.toArray(), []) ?? EMPTY_LIST;
  const sources = useLiveQuery(() => db.sources.toArray(), []) ?? EMPTY_LIST;
  const merchantRules = useLiveQuery(() => db.merchantRules.toArray(), []) ?? EMPTY_LIST;
  const customPatterns = useLiveQuery(() => db.customPatterns.toArray(), []) ?? EMPTY_LIST;

  const showToast = (msg: string) => setToast(msg);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(t);
  }, [toast]);

  // Always scroll cleanly to top whenever switching tabs
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    setNavCompactScrolled(false);
  }, [activeTab]);

  // Track vertical scroll to seamlessly morph header summaries when scrolled
  useEffect(() => {
    const onScroll = () => {
      // Ignore while body is scroll-locked at a negative top offset
      if (document.body.style.position === 'fixed') return;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      setNavCompactScrolled(y > 95);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    void (async () => {
      const s = await ensureSettings();
      document.documentElement.setAttribute('data-theme', s.theme);
      localStorage.setItem('hisab_theme', s.theme);
      const granted = await checkSmsPermission();
      setSmsGranted(granted);
      if (s.reminderEnabled) {
        await scheduleDailyBedtimeReminder(s.bedtimeHour, s.bedtimeMinute, true);
      }
      if (s.onboarded && s.tourCompleted === false) {
        setTourStep(0);
      }
      if (s.onboarded) {
        await detectCreditCardBillsFromHistory();
      }
    })();
  }, []);

  useEffect(() => {
    return onBedtimeNotificationTap(() => {
      setActiveTab('review');
      void handleScanSms(1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isNativeOrPwa =
    Capacitor.isNativePlatform() ||
    (typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone)));
  const isFirstRunOnboarding = !settings.onboarded && ledger.length === 0 && candidates.length === 0;
  const showOnboarding = isFirstRunOnboarding;

  // Keep latest state in ref for Android hardware back button listener
  const navStateRef = useRef({
    activeTab,
    showOnboarding,
    onboardingStep,
    hasModal: false,
    tourOpen: false,
  });
  navStateRef.current = {
    activeTab,
    showOnboarding,
    onboardingStep,
    hasModal: selectedTx !== null || manualDateMs !== null,
    tourOpen: tourStep !== null,
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      if (dispatchTopModalBack()) {
        return;
      }
      const st = navStateRef.current;
      if (selectedTx) {
        setSelectedTx(null);
        return;
      }
      if (manualDateMs !== null) {
        setManualDateMs(null);
        return;
      }
      if (st.tourOpen) {
        setTourStep(null);
        void updateSettings({ tourCompleted: true });
        return;
      }
      if (st.showOnboarding) {
        if (st.onboardingStep > 0) {
          setOnboardingStep((s) => Math.max(0, s - 1) as 0 | 1 | 2 | 3);
          return;
        }
        void CapacitorApp.exitApp();
        return;
      }
      if (st.activeTab !== 'home') {
        setActiveTab('home');
        return;
      }
      void CapacitorApp.exitApp();
    });
    return () => {
      void listenerPromise.then((h) => h.remove());
    };
  }, [selectedTx, manualDateMs]);

  const handleScanSms = async (daysBack: number) => {
    setScanning(true);
    try {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      if (daysBack > 1) {
        d.setDate(d.getDate() - (daysBack - 1));
      }
      const { messages, platform } = await readInboxSms(d.getTime());
      setSmsGranted(true);
      const result = await ingestSmsBatch(messages, daysBack > 1);

      if (result.imported > 0 || result.mergedDuplicates > 0) {
        const parts = [`${result.imported} new`];
        if (result.mergedDuplicates > 0) parts.push(`${result.mergedDuplicates} linked`);
        if (result.potentialDuplicates > 0) parts.push(`${result.potentialDuplicates} to verify`);
        showToast(
          `Scanned ${result.scanned} ${platform === 'web' ? 'sample ' : ''}SMSs: ${parts.join(', ')}.`,
        );
        if (daysBack === 1 && result.imported > 0) {
          setActiveTab('review');
        }
      } else {
        showToast(`Scanned ${result.scanned} SMSs — everything is up to date.`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read SMS inbox.');
    } finally {
      setScanning(false);
    }
  };

  const handleCompleteOnboarding = async (payload: {
    userName: string;
    monthlyIncome: number;
    salaryDay: number;
    monthlyBudget: number;
    bedtimeHour: number;
    bedtimeMinute: number;
    scanNow: boolean;
  }) => {
    await updateSettings({
      userName: payload.userName,
      monthlyIncome: payload.monthlyIncome,
      salaryDay: payload.salaryDay,
      monthlyBudget: payload.monthlyBudget,
      bedtimeHour: payload.bedtimeHour,
      bedtimeMinute: payload.bedtimeMinute,
      reminderEnabled: true,
      onboarded: true,
      tourCompleted: isFirstRunOnboarding ? false : settings.tourCompleted,
    });
    await scheduleDailyBedtimeReminder(payload.bedtimeHour, payload.bedtimeMinute, true);
    if (payload.scanNow) {
      await handleScanSms(30);
    }
    setOnboardingStep(0);
    setActiveTab('home');
    if (isFirstRunOnboarding) {
      setTourStep(0);
    }
  };

  const pulse = useMemo(
    () =>
      calculateBudgetPulseFromLedger(
        ledger,
        candidates,
        settings.monthlyBudget,
        settings.excludeFixedFromDailyPace,
      ),
    [ledger, candidates, settings.monthlyBudget, settings.excludeFixedFromDailyPace],
  );

  const sourceBreakdowns = useMemo(
    () => calculateSourceBreakdownsFromLedger(ledger, sources, pulse.monthKey),
    [ledger, sources, pulse.monthKey],
  );

  const vaultNavSummary = useMemo(() => {
    const sp = calculateMonthlySpending(ledger, vaultMonthKey, false);
    const cf = calculateMonthlyCashflow(ledger, vaultMonthKey);
    return {
      spentPaise: sp.grossSpendAllPaise,
      incomePaise: cf.incomePaise,
      refundsPaise: sp.refundsPaise,
    };
  }, [ledger, vaultMonthKey]);

  // Sync live Runway Home Widget whenever confirmed metrics change
  useEffect(() => {
    const monthPrefix = new Date().toLocaleDateString('en-IN', { month: 'short' }).toUpperCase();
    const isOver = pulse.remainingBudget < 0;
    const sp = calculateMonthlySpending(ledger, pulse.monthKey, false);
    let topCatId = '';
    let topCatPaise = 0;
    sp.categoryTotalsPaise.forEach((amt, catId) => {
      if (amt > topCatPaise) {
        topCatPaise = amt;
        topCatId = catId;
      }
    });
    const topCategoryLabel =
      topCatPaise > 0
        ? `${topCatId.charAt(0).toUpperCase() + topCatId.slice(1)} ${formatPaise(topCatPaise)}`
        : 'No spends yet';

    void syncAndroidHomeWidget({
      monthLabel: `${monthPrefix} ${isOver ? 'SPENT · OVER CAP' : 'LEFT TO SPEND'}`,
      remaining: isOver
        ? formatPaise(pulse.netTrackedSpendPaise)
        : formatPaise(pulse.remainingBudgetPaise),
      spentSoFar: formatPaise(pulse.netTrackedSpendPaise),
      budgetCap: formatPaise(pulse.monthlyBudgetPaise),
      capSub: isOver
        ? `${formatPaise(Math.abs(pulse.remainingBudgetPaise))} over ${formatPaise(pulse.monthlyBudgetPaise)} · ${pulse.daysRemaining}d left`
        : `${formatPaise(pulse.netTrackedSpendPaise)} spent of ${formatPaise(pulse.monthlyBudgetPaise)} · ${pulse.daysRemaining}d left`,
      safePerDay: formatPaise(pulse.safePerDayPaise),
      todaySpend: formatPaise(rupeesToPaise(pulse.todaySpend)),
      estEnd: formatRupees(pulse.projectedMonthEnd, true),
      topCategory: topCategoryLabel,
      pendingCount: pulse.pendingCount,
      paceStatus: pulse.paceStatus,
      estOver: pulse.projectedDelta > 0,
      pctUsed: Math.min(100, Math.max(0, pulse.percentUsed)),
    });
  }, [pulse, ledger]);

  const finishTour = () => {
    setTourStep(null);
    setActiveTab('home');
    void updateSettings({ tourCompleted: true });
  };

  if (isHydrating) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#09090D] text-[#F6F5F0] flex flex-col items-center justify-center gap-4">
        <div className="p-0.5 rounded-[22px] bg-gradient-to-b from-[#E5C17B]/45 to-transparent shadow-[0_12px_36px_rgba(229,193,123,0.2)] animate-pulse">
          <img
            src="/app-icon.png"
            alt="Hisab"
            className="w-16 h-16 rounded-[20px] object-cover"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-2xl font-bold tracking-[0.18em]">HISAB</span>
          <span className="w-2 h-2 rounded-full bg-[#E5C17B]" />
        </div>
      </div>
    );
  }

  if (showOnboarding) {
    return (
      <>
        <OnboardingCard
          step={onboardingStep}
          onStepChange={setOnboardingStep}
          initialUserName={settings.userName}
          initialIncome={settings.monthlyIncome}
          initialSalaryDay={settings.salaryDay}
          initialBudget={settings.monthlyBudget}
          initialHour={settings.bedtimeHour}
          initialMinute={settings.bedtimeMinute}
          scanning={scanning}
          onComplete={handleCompleteOnboarding}
        />
        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[calc(100%-2rem)] px-4 py-3 rounded-xl bg-[#191920] border border-[#E5C17B]/50 text-[#F6F5F0] shadow-2xl text-xs font-semibold text-center animate-sheet">
            {toast}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Fixed Interactive Scroll-Aware App Top Navbar */}
      <header className="fixed top-0 inset-x-0 z-40 bg-[var(--nav-bg)] backdrop-blur-md border-b border-[var(--border)] safe-top transition-all duration-200">
        {!isNativeOrPwa && (
          <div className="hidden md:block bg-[var(--gold-soft)] border-b border-[var(--gold)]/30">
            <div className="max-w-lg mx-auto px-4 py-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-[var(--gold-text)] truncate">
                Desktop Browser Demo · Auto SMS on Android · Manual PWA on iOS
              </span>
              <button
                type="button"
                onClick={async () => {
                  void hapticTap();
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
                  setOnboardingStep(0);
                }}
                className="px-2.5 py-0.5 rounded-md bg-[var(--gold)] text-[#0B0B0E] font-bold uppercase tracking-wider text-[10px] shrink-0"
              >
                Exit Demo
              </button>
            </div>
          </div>
        )}
        <div className="max-w-lg mx-auto px-4">
          <div className="h-12 flex items-center justify-between gap-3">
            <span className="font-display text-base font-bold tracking-[0.12em]">
              HISAB
            </span>

            {activeTab === 'accounts' ? (
              <div className="inline-flex items-center gap-1 bg-[var(--surface)] border border-[var(--border)] rounded-xl px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setVaultMonthKey((k) => shiftMonthKey(k, -1));
                  }}
                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)]"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono-card text-[11px] font-bold px-1.5 min-w-[68px] text-center">
                  {formatMonthLabel(vaultMonthKey)}
                </span>
                <button
                  type="button"
                  disabled={vaultMonthKey >= pulse.monthKey}
                  onClick={() => {
                    void hapticTap();
                    setVaultMonthKey((k) => shiftMonthKey(k, 1));
                  }}
                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-30"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : activeTab === 'review' ? (
              <span className="font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--gold-text)]">
                {pulse.pendingCount > 0 ? `${pulse.pendingCount} pending` : 'All settled'}
              </span>
            ) : activeTab === 'settings' ? (
              <span className="inline-flex items-center gap-1 font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <Lock className="w-3 h-3" />
                On-Device
              </span>
            ) : (
              <span className="font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]">
                {formatMonthLabel(pulse.monthKey)}
              </span>
            )}
          </div>

          {/* Seamless Scroll-Revealed Second Line */}
          {activeTab !== 'settings' && (
            <div
              className={`grid transition-all duration-200 ease-out ${
                navCompactScrolled
                  ? 'grid-rows-[1fr] opacity-100 pb-2.5'
                  : 'grid-rows-[0fr] opacity-0 pb-0'
              }`}
            >
              <div className="overflow-hidden">
                {activeTab === 'home' && (
                  <div className="pt-1.5 border-t border-[var(--border)]/70 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                    <span className="font-semibold truncate">
                      <strong
                        className={
                          pulse.remainingBudget < 0 ? 'text-[var(--rose-text)]' : 'text-[var(--text)]'
                        }
                      >
                        {pulse.remainingBudget < 0
                          ? formatPaise(pulse.netTrackedSpendPaise)
                          : formatPaise(pulse.remainingBudgetPaise)}
                      </strong>{' '}
                      <span className="text-[var(--text-faint)]">
                        {pulse.remainingBudget < 0 ? 'spent' : 'left'}
                      </span>
                    </span>
                    <div className="flex items-center gap-2.5 shrink-0 font-mono-card text-[10px] text-[var(--text-muted)]">
                      <span className="text-[var(--accent-text)]">
                        Safe {formatPaise(pulse.safePerDayPaise)}/d
                      </span>
                      <span>Today {formatPaise(rupeesToPaise(pulse.todaySpend))}</span>
                      <span>Est {formatRupees(pulse.projectedMonthEnd, true)}</span>
                    </div>
                  </div>
                )}

                {activeTab === 'accounts' && (
                  <div className="pt-1.5 border-t border-[var(--border)]/70 flex items-center justify-between gap-2 text-[10px] font-mono-card tabular-nums">
                    <span className="text-[var(--text-muted)]">
                      Spent <strong className="text-[var(--text)]">{formatPaise(vaultNavSummary.spentPaise)}</strong>
                    </span>
                    <span className="text-[var(--accent-text)]">
                      In <strong>{formatPaise(vaultNavSummary.incomePaise)}</strong>
                    </span>
                    <span className="text-[var(--gold-text)]">
                      Refund <strong>{formatPaise(vaultNavSummary.refundsPaise)}</strong>
                    </span>
                  </div>
                )}

                {activeTab === 'review' && (
                  <div className="pt-1.5 border-t border-[var(--border)]/70 flex items-center justify-between gap-2 text-[10px] font-mono-card tabular-nums">
                    <span className="text-[var(--text-muted)]">
                      {pulse.pendingCount > 0
                        ? `Bedtime Check-In · ${pulse.pendingCount} to review`
                        : `Verdict: ${pulse.paceStatus === 'over' ? 'Trim Tomorrow' : pulse.paceStatus === 'watch' ? 'Hold Steady' : 'Under Pace'}`}
                    </span>
                    <span className="text-[var(--accent-text)]">
                      Safe {formatPaise(pulse.safePerDayPaise)}/d
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <div
        className={`max-w-lg mx-auto px-4 pt-[calc(max(env(safe-area-inset-top),0.75rem)+4.5rem)] ${
          !isNativeOrPwa
            ? 'md:pt-[calc(max(env(safe-area-inset-top),0.75rem)+6.5rem)]'
            : ''
        }`}
      >
        {activeTab === 'home' && (
              <PulseTab
                userName={settings.userName}
                pulse={pulse}
                ledger={ledger}
                sources={sources}
                scanning={scanning}
                onScanToday={() => handleScanSms(1)}
                onOpenTriage={() => setActiveTab('review')}
                onOpenVault={() => setActiveTab('accounts')}
                onOpenSettings={() => setActiveTab('settings')}
                onSelectTx={(tx) => setSelectedTx(tx)}
                onAddManual={() => setManualDateMs(Date.now())}
              />
            )}

            {activeTab === 'accounts' && (
              <SourcesTab
                pulse={pulse}
                viewMonthKey={vaultMonthKey}
                ledger={ledger}
                ccBills={ccBills}
                loanBills={loanBills}
                sources={sources}
                onSelectTx={(tx) => setSelectedTx(tx)}
                onAddManualForDate={(ms) => setManualDateMs(ms)}
                onShowToast={showToast}
              />
            )}

            {activeTab === 'review' && (
              <TriageTab
                pulse={pulse}
                candidates={candidates}
                sources={sources}
                scanning={scanning}
                onScanToday={() => handleScanSms(1)}
                onScanWeek={() => handleScanSms(7)}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPage
                settings={settings}
                sources={sources}
                sourceBreakdowns={sourceBreakdowns}
                merchantRules={merchantRules}
                customPatterns={customPatterns}
                ledger={ledger}
                rawCount={rawCount}
                smsGranted={smsGranted}
                scanning={scanning}
                onScan30Days={() => handleScanSms(30)}
                onPermissionChange={setSmsGranted}
                onReplayTour={() => {
                  setActiveTab('home');
                  setTourStep(0);
                }}
                onShowToast={showToast}
              />
            )}
      </div>

      {/* Bottom Toast positioned cleanly above the bottom nav bar */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[calc(100%-2rem)] px-4 py-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--gold)]/50 shadow-2xl text-xs font-semibold text-center animate-sheet">
          {toast}
        </div>
      )}

      {/* Interactive First-Time Visual Guide Tour */}
      {tourStep !== null && (
        <GuideTourModal
          step={tourStep}
          userName={settings.userName}
          onStepChange={(nextStep, targetTab) => {
            setTourStep(nextStep);
            setActiveTab(targetTab);
          }}
          onFinish={finishTour}
        />
      )}

      <nav className="fixed bottom-0 inset-x-0 z-40 bg-[var(--nav-bg)] backdrop-blur-md border-t border-[var(--border)] safe-bottom">
          <div className="max-w-lg mx-auto grid grid-cols-4 px-2">
            {(
              [
                { id: 'home', label: 'Home', icon: Home },
                { id: 'accounts', label: 'Vault', icon: Calendar },
                { id: 'review', label: 'Review', icon: Inbox, badge: pulse.pendingCount },
                { id: 'settings', label: 'Settings', icon: Settings },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setActiveTab(tab.id);
                  }}
                  className={`relative flex flex-col items-center justify-center py-2.5 transition ${
                    active ? 'text-[var(--gold-text)]' : 'text-[var(--text-faint)]'
                  }`}
                >
                  {active && (
                    <span className="absolute top-0 w-9 h-0.5 rounded-full bg-[var(--gold)]" />
                  )}
                  <div className="relative">
                    <Icon className="w-5 h-5" />
                    {'badge' in tab && tab.badge > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--gold)] text-[#0A0A0C] text-[10px] font-bold flex items-center justify-center">
                        {tab.badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.08em] mt-1">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

      {selectedTx && (
        <TransactionModal
          transaction={selectedTx}
          sources={sources}
          onClose={() => setSelectedTx(null)}
        />
      )}

      {manualDateMs !== null && (
        <ManualEntryModal
          sources={sources}
          initialDateMs={manualDateMs}
          onClose={() => setManualDateMs(null)}
        />
      )}
    </div>
  );
}
