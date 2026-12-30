import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Flame,
  GitMerge,
  Layers,
  Moon,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { CATEGORIES, VIBE_OPTIONS } from '../lib/categories';
import type { BudgetPulseSummary } from '../lib/budgetMath';
import { db } from '../lib/db';
import { confirmCandidate, ignoreCandidate, resolveDuplicateCandidate } from '../lib/finance/ledger';
import { formatPaise, rupeesToPaise } from '../lib/finance/money';
import { hapticConfirm, hapticSuccess, hapticTap } from '../lib/haptics';
import { CustomSelect } from './CustomSelect';
import { ToggleSwitch } from './ToggleSwitch';
import type {
  CategoryId,
  FinancialEventType,
  PaymentSource,
  ReviewBucket,
  TransactionCandidate,
  VibeTag,
} from '../lib/types';

interface Props {
  pulse: BudgetPulseSummary;
  candidates: TransactionCandidate[];
  sources: PaymentSource[];
  scanning: boolean;
  onScanToday: () => void;
  onScanWeek: () => void;
}

const BUCKET_LABELS: Array<{ id: ReviewBucket | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'duplicate', label: 'Duplicates' },
  { id: 'uncertain', label: 'Verify' },
  { id: 'refund_reversal', label: 'Refunds' },
  { id: 'unrecognised_merchant', label: 'Unknown' },
  { id: 'unusual_recurring', label: 'Recurring' },
  { id: 'normal', label: 'Ready' },
];

const EVENT_TYPE_CHOICES: Array<{ id: FinancialEventType; label: string }> = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'cc_payment', label: 'CC Bill' },
  { id: 'cash_withdrawal', label: 'ATM Cash' },
  { id: 'refund', label: 'Refund' },
];

export function TriageTab({
  pulse,
  candidates,
  sources,
  scanning,
  onScanToday,
  onScanWeek,
}: Props) {
  const [bucketFilter, setBucketFilter] = useState<ReviewBucket | 'all'>('all');
  const [cursorIndex, setCursorIndex] = useState(0);

  const pendingAll = useMemo(
    () =>
      candidates
        .filter((c) => c.status === 'pending')
        .sort((a, b) => b.transactionDate - a.transactionDate),
    [candidates],
  );

  const bucketCounts = useMemo(() => {
    const counts = new Map<ReviewBucket, number>();
    for (const c of pendingAll) {
      counts.set(c.reviewBucket, (counts.get(c.reviewBucket) || 0) + 1);
    }
    return counts;
  }, [pendingAll]);

  const pending = useMemo(
    () =>
      bucketFilter === 'all'
        ? pendingAll
        : pendingAll.filter((c) => c.reviewBucket === bucketFilter),
    [pendingAll, bucketFilter],
  );

  // Clamp cursor index whenever pending list shrinks
  const safeIndex = pending.length === 0 ? 0 : Math.min(cursorIndex, pending.length - 1);
  const current = pending[safeIndex];

  useEffect(() => {
    if (cursorIndex !== safeIndex) {
      setCursorIndex(safeIndex);
    }
  }, [cursorIndex, safeIndex]);

  const sourceMap = useMemo(() => new Map(sources.map((s) => [s.sourceKey, s])), [sources]);

  const rawEvidence = useLiveQuery(
    async () => {
      if (!current?.rawMessageIds?.length) return [];
      const rows = await db.rawMessages.bulkGet(current.rawMessageIds);
      return rows.filter((r): r is NonNullable<typeof r> => Boolean(r));
    },
    [current?.id],
  ) ?? [];

  const duplicateTarget = useLiveQuery(
    async () => {
      if (!current?.duplicateOfCandidateId) return undefined;
      return db.candidates.get(current.duplicateOfCandidateId);
    },
    [current?.duplicateOfCandidateId],
  );

  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftCat, setDraftCat] = useState<CategoryId | null>(null);
  const [draftType, setDraftType] = useState<FinancialEventType | null>(null);
  const [draftAccount, setDraftAccount] = useState<string | null>(null);
  const [draftVibe, setDraftVibe] = useState<VibeTag | undefined>(undefined);
  const [remember, setRemember] = useState(true);
  const [showRaw, setShowRaw] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [splitSecondCat, setSplitSecondCat] = useState<CategoryId | null>(null);
  const [splitSecondRupees, setSplitSecondRupees] = useState('');

  const resetDraft = () => {
    setDraftName(null);
    setDraftCat(null);
    setDraftType(null);
    setDraftAccount(null);
    setDraftVibe(undefined);
    setRemember(true);
    setShowRaw(false);
    setShowAdvanced(false);
    setSplitSecondCat(null);
    setSplitSecondRupees('');
  };

  const goToIndex = (nextIdx: number) => {
    if (pending.length === 0) return;
    void hapticTap();
    const wrapped = (nextIdx + pending.length) % pending.length;
    setCursorIndex(wrapped);
    resetDraft();
  };

  const handleConfirm = async (
    cand: TransactionCandidate,
    overrideType?: FinancialEventType,
  ) => {
    void hapticConfirm();
    const resolvedType = overrideType ?? draftType ?? cand.type;
    const primaryCat = draftCat ?? cand.category ?? 'other';
    const splitPaise = splitSecondCat ? rupeesToPaise(Number.parseFloat(splitSecondRupees) || 0) : 0;

    const splits =
      splitSecondCat && splitPaise > 0 && splitPaise < cand.amount
        ? [
            { category: primaryCat, amount: cand.amount - splitPaise },
            { category: splitSecondCat, amount: splitPaise },
          ]
        : undefined;

    await confirmCandidate(
      cand.id,
      {
        merchant: draftName ?? cand.merchant,
        category: primaryCat,
        type: resolvedType,
        accountId: draftAccount ?? cand.accountId,
        vibe: draftVibe !== undefined ? draftVibe : cand.vibe,
        splits,
      },
      remember,
    );

    if (pending.length === 1) {
      void hapticSuccess();
    }
    resetDraft();
  };

  const handleIgnore = async (cand: TransactionCandidate) => {
    void hapticConfirm();
    await ignoreCandidate(cand.id);
    resetDraft();
  };

  const handleConfirmAll = async () => {
    void hapticSuccess();
    for (const c of pending) {
      await confirmCandidate(c.id, {}, false);
    }
    setCursorIndex(0);
    resetDraft();
  };

  const verdictLabel =
    pulse.paceStatus === 'over'
      ? 'TRIM TOMORROW'
      : pulse.paceStatus === 'watch'
        ? 'HOLD STEADY'
        : 'UNDER PACE';

  return (
    <div className="space-y-4 pb-28">
      <div className="flex items-center justify-between">
        <div>
          <div className="eyebrow">Bedtime Check-In</div>
          <h1 className="font-display text-xl font-bold mt-0.5">Review &amp; Settle</h1>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={scanning}
            onClick={() => {
              void hapticTap();
              onScanToday();
            }}
            className="neopop-btn inline-flex items-center gap-1.5 px-3 py-2 text-[11px] font-bold uppercase tracking-wider disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
            Scan Today
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => {
              void hapticTap();
              onScanWeek();
            }}
            className="px-2.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[11px] font-bold text-[var(--text-muted)]"
          >
            7D
          </button>
        </div>
      </div>

      {/* Review Bucket Filter Chips */}
      {pendingAll.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {BUCKET_LABELS.map((b) => {
            const count = b.id === 'all' ? pendingAll.length : bucketCounts.get(b.id) || 0;
            if (b.id !== 'all' && count === 0) return null;
            const active = bucketFilter === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  void hapticTap();
                  setBucketFilter(b.id);
                  setCursorIndex(0);
                  resetDraft();
                }}
                className={`shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition ${
                  active
                    ? 'bg-[var(--surface-elevated)] border-[var(--gold)]/50 text-[var(--gold-text)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-faint)]'
                }`}
              >
                {b.label} ({count})
              </button>
            );
          })}
        </div>
      )}

      {!current ? (
        <div data-tour="review-queue" className="cred-panel-sharp p-6 space-y-5 animate-sheet">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="eyebrow">Nightly Verdict</div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--accent-soft)] text-[var(--accent-text)] text-[11px] font-bold uppercase tracking-[0.1em] whitespace-nowrap">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                {verdictLabel}
              </span>
            </div>
            {pulse.underBudgetStreakDays >= 1 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--gold-soft)] text-[var(--gold-text)] text-xs font-bold whitespace-nowrap shrink-0">
                <Flame className="w-3.5 h-3.5 shrink-0" />
                {pulse.underBudgetStreakDays}d streak
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-[var(--surface-tint)] border border-[var(--border)]">
              <div className="eyebrow">Spent Today</div>
              <div className="font-display text-2xl font-bold tabular-nums mt-1">
                {formatPaise(rupeesToPaise(pulse.todaySpend))}
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[var(--surface-tint)] border border-[var(--border)]">
              <div className="eyebrow">Safe Tomorrow</div>
              <div className="font-display text-2xl font-bold tabular-nums text-[var(--accent-text)] mt-1">
                {formatPaise(pulse.safePerDayPaise)}
              </div>
            </div>
          </div>

          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            Zero unreviewed items{bucketFilter !== 'all' ? ' in this filter' : ' tonight'}. Projected month-end spend is{' '}
            <strong className="text-[var(--text)]">
              {formatPaise(rupeesToPaise(pulse.projectedMonthEnd))}
            </strong>{' '}
            against your{' '}
            <strong className="text-[var(--text)]">
              {formatPaise(pulse.monthlyBudgetPaise)}
            </strong>{' '}
            cap.
          </p>
        </div>
      ) : (
        <div data-tour="review-queue" className="space-y-3">
          {/* Explicit Item Navigation Bar (Browse freely without approving) */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="inline-flex items-center gap-1.5 bg-[var(--surface)] border border-[var(--border)] rounded-xl p-1">
              <button
                type="button"
                disabled={pending.length <= 1}
                onClick={() => goToIndex(safeIndex - 1)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-30"
                aria-label="Previous item"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono-card text-[11px] font-semibold px-2 tabular-nums">
                {safeIndex + 1} / {pending.length}
              </span>
              <button
                type="button"
                disabled={pending.length <= 1}
                onClick={() => goToIndex(safeIndex + 1)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-30"
                aria-label="Next item"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {pending.length > 1 && (
              <button
                type="button"
                onClick={handleConfirmAll}
                className="text-[11px] font-bold uppercase tracking-wider text-[var(--gold-text)]"
              >
                Approve All ({pending.length})
              </button>
            )}
          </div>

          {/* Quick Jump Strip when multiple items exist */}
          {pending.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-0.5">
              {pending.map((item, idx) => {
                const active = idx === safeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => goToIndex(idx)}
                    className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-mono-card border transition ${
                      active
                        ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)] font-bold'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    {formatPaise(item.amount)} · {item.merchant.slice(0, 10)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Potential Duplicate Resolution Banner */}
          {current.reconciliationOutcome === 'potential_duplicate' && duplicateTarget && (
            <div className="p-3.5 rounded-2xl bg-[var(--amber-soft)] border border-[var(--amber)]/40 space-y-2">
              <div className="flex items-start gap-2 text-xs text-[var(--amber-text)]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Possible duplicate detected</div>
                  <div className="text-[11px] opacity-90 mt-0.5">
                    {current.reconciliationReason || 'Matches'}:{' '}
                    <strong>{duplicateTarget.merchant}</strong> ({formatPaise(duplicateTarget.amount)})
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void hapticConfirm();
                    void resolveDuplicateCandidate(current.id, 'merge').then(resetDraft);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[var(--amber)] text-[#0A0A0C] text-[11px] font-bold"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  Merge with Existing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    void resolveDuplicateCandidate(current.id, 'keep_separate').then(resetDraft);
                  }}
                  className="py-2 px-3 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[11px] font-semibold"
                >
                  Keep Separate
                </button>
              </div>
            </div>
          )}

          {/* Active Candidate Card (No Swipe Gesture) */}
          <div className="cred-panel-sharp p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono-card text-[var(--text-muted)]">
                <span className="truncate min-w-0">
                  {(current.accountId && sourceMap.get(current.accountId)?.nickname) ||
                    current.accountId ||
                    'Account'}{' '}
                  · {current.paymentRail || 'UPI'}
                </span>
                <span className="text-[var(--text-faint)] whitespace-nowrap shrink-0">
                  {new Date(current.transactionDate).toLocaleString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
              </div>

              <div className="flex items-end justify-between gap-2">
                <div className="font-display text-4xl font-bold tabular-nums leading-none">
                  {current.direction === 'credit' ? '+' : ''}
                  {formatPaise(current.amount)}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                  {current.rawMessageIds.length > 1 && (
                    <span className="px-1.5 py-0.5 rounded bg-[var(--sky-soft)] text-[var(--sky-text)] text-[9px] font-bold whitespace-nowrap">
                      {current.rawMessageIds.length} SMSs
                    </span>
                  )}
                  {current.isLateNight && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--gold-soft)] text-[var(--gold-text)] text-[9px] font-bold uppercase whitespace-nowrap">
                      <Clock className="w-2.5 h-2.5" />
                      Late
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider whitespace-nowrap ${
                      current.confidenceLevel === 'high'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : current.confidenceLevel === 'medium'
                          ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                          : 'bg-[var(--rose-soft)] text-[var(--rose-text)]'
                    }`}
                  >
                    {current.confidenceLevel === 'high'
                      ? 'High'
                      : current.confidenceLevel === 'medium'
                        ? 'Verify'
                        : 'Manual'}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <div className="eyebrow mb-1.5">Merchant / Payee</div>
              <input
                type="text"
                value={draftName ?? current.merchant}
                onChange={(e) => setDraftName(e.target.value)}
                className="hisab-input w-full px-3.5 py-2.5 font-semibold"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => {
                const active = (draftCat ?? current.category ?? 'other') === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      setDraftCat(c.id);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                      active
                        ? 'text-[#0A0A0C]'
                        : 'bg-[var(--surface-tint)] text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                    style={active ? { backgroundColor: c.color } : undefined}
                  >
                    {c.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {VIBE_OPTIONS.map((v) => {
                const currentVibe = draftVibe !== undefined ? draftVibe : current.vibe ?? null;
                const active = currentVibe === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      setDraftVibe(active ? null : v.id);
                    }}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                      active
                        ? 'text-[#0A0A0C]'
                        : 'bg-[var(--surface-tint)] text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                    style={active ? { backgroundColor: v.color } : undefined}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Moon className="w-3.5 h-3.5 text-[var(--gold)]" />
                <span>Remember merchant name</span>
              </div>
              <ToggleSwitch checked={remember} onChange={setRemember} label="Remember merchant" />
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className="text-[11px] font-mono-card text-[var(--text-faint)] hover:text-[var(--text-muted)]"
              >
                {showRaw ? 'HIDE SMS' : `RAW SMS (${current.rawMessageIds.length})`}
              </button>
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--gold-text)]"
              >
                <Layers className="w-3 h-3" />
                {showAdvanced ? 'Less options' : 'Type · Account · Split'}
                {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>

            {showRaw && (
              <div className="space-y-1.5">
                {rawEvidence.map((r) => (
                  <p
                    key={r.id}
                    className="p-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] font-mono-card break-words"
                  >
                    <span className="text-[var(--gold-text)]">[{r.address}]</span> {r.body}
                  </p>
                ))}
              </div>
            )}

            {showAdvanced && (
              <div className="p-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] space-y-3">
                <div>
                  <div className="eyebrow mb-1.5">Classification</div>
                  <div className="flex flex-wrap gap-1.5">
                    {EVENT_TYPE_CHOICES.map((t) => {
                      const active = (draftType ?? current.type) === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setDraftType(t.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                            active
                              ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)]'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="eyebrow mb-1">Account / Card</div>
                  <CustomSelect
                    value={draftAccount ?? current.accountId ?? ''}
                    onChange={(val) => setDraftAccount(val)}
                    sheetTitle="Select Account / Card"
                    options={sources.map((s) => ({
                      value: s.sourceKey,
                      label: s.nickname,
                      sub: s.sourceKey,
                    }))}
                    className="px-3 py-2 text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="eyebrow mb-1">Split 2nd Category</div>
                    <CustomSelect
                      value={splitSecondCat ?? ''}
                      onChange={(val) =>
                        setSplitSecondCat((val || null) as CategoryId | null)
                      }
                      sheetTitle="Split 2nd Category"
                      options={[
                        { value: '', label: 'No split' },
                        ...CATEGORIES.map((c) => ({ value: c.id, label: c.shortLabel })),
                      ]}
                      className="px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  {splitSecondCat && (
                    <div>
                      <div className="eyebrow mb-1">2nd Part (₹)</div>
                      <input
                        type="number"
                        value={splitSecondRupees}
                        onChange={(e) => setSplitSecondRupees(e.target.value)}
                        placeholder="e.g. 200"
                        className="hisab-input w-full px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleConfirm(current)}
                className="neopop-btn-accent col-span-2 inline-flex items-center justify-center gap-2 py-3.5 px-4 font-bold text-xs uppercase tracking-[0.1em]"
              >
                <Check className="w-4 h-4" />
                {current.direction === 'credit'
                  ? `Confirm ${current.type === 'income' ? 'Income' : 'Refund'}`
                  : 'Confirm Expense'}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirm(current, 'cc_payment')}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)]"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Self / CC Bill
              </button>
              <button
                type="button"
                onClick={() => void handleIgnore(current)}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--rose-soft)] text-xs font-semibold text-[var(--rose-text)]"
              >
                <Ban className="w-3.5 h-3.5" />
                Ignore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
