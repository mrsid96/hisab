import { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronRight,
  Flame,
  Moon,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import {
  calculateSourceBreakdownsFromLedger,
  formatRupees,
  type BudgetPulseSummary,
  type SourceBreakdown,
} from '../lib/budgetMath';
import { eventCountsAsExpense } from '../lib/finance/classification';
import {
  buildSourceMap,
  formatMonthLabel,
} from '../lib/finance/display';
import { formatPaise, paiseToRupees, rupeesToPaise, toMonthKey } from '../lib/finance/money';
import { calculateMonthlySpending } from '../lib/finance/spending';
import { hapticTap } from '../lib/haptics';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';
import { TransactionRow } from './TransactionRow';
import type { PaymentSource, Transaction } from '../lib/types';

interface Props {
  userName?: string;
  pulse: BudgetPulseSummary;
  ledger: Transaction[];
  sources: PaymentSource[];
  scanning: boolean;
  onScanToday: () => void;
  onOpenTriage: () => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  onSelectTx: (tx: Transaction) => void;
  onAddManual: () => void;
}

function PaceGauge({
  usedPct,
  statusColor,
}: {
  usedPct: number;
  statusColor: string;
}) {
  const size = 82;
  const stroke = 6;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const clampedUsed = Math.min(100, Math.max(0, usedPct));
  const dashOffset = circ - (clampedUsed / 100) * circ;
  const cx = size / 2;
  const cy = size / 2;

  return (
    <div className="relative w-[82px] h-[82px] shrink-0 flex items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="var(--surface-tint)"
          strokeWidth={stroke}
        />
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={statusColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 500ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-base font-bold tabular-nums leading-none">
          {usedPct}%
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-faint)] mt-0.5">
          used
        </span>
      </div>
    </div>
  );
}

export function PulseTab({
  userName,
  pulse,
  ledger,
  sources,
  scanning,
  onScanToday,
  onOpenTriage,
  onOpenVault,
  onOpenSettings,
  onSelectTx,
  onAddManual,
}: Props) {
  const [inspectSource, setInspectSource] = useState<SourceBreakdown | null>(null);
  const [catChartStyle, setCatChartStyle] = useState<'donut' | 'top4' | 'bento' | 'list'>('donut');
  const [catShowAll, setCatShowAll] = useState(false);
  useBodyScrollLock(inspectSource !== null);
  useModalBackHandler(inspectSource !== null, () => setInspectSource(null));

  const sourceLookup = useMemo(() => buildSourceMap(sources), [sources]);

  const monthlySourceBreakdowns = useMemo(
    () =>
      calculateSourceBreakdownsFromLedger(ledger, sources, pulse.monthKey).filter(
        (s) => s.netSpent > 0 || s.txCount > 0,
      ),
    [ledger, sources, pulse.monthKey],
  );

  const monthlySourcesTotal = useMemo(
    () => monthlySourceBreakdowns.reduce((sum, s) => sum + s.netSpent, 0),
    [monthlySourceBreakdowns],
  );

  const inspectSourceTxs = useMemo(() => {
    if (!inspectSource) return [];
    return ledger
      .filter(
        (tx) =>
          toMonthKey(tx.transactionDate) === pulse.monthKey &&
          (tx.accountId || 'UNKNOWN') === inspectSource.sourceKey &&
          tx.type !== 'failed' &&
          tx.type !== 'transfer' &&
          tx.type !== 'cc_payment' &&
          tx.type !== 'cash_withdrawal' &&
          tx.type !== 'income' &&
          tx.type !== 'loan_disbursement',
      )
      .sort((a, b) => b.transactionDate - a.transactionDate);
  }, [inspectSource, ledger, pulse.monthKey]);

  const recentTxs = useMemo(() => {
    return ledger
      .filter((tx) => toMonthKey(tx.transactionDate) === pulse.monthKey && tx.type !== 'failed')
      .sort((a, b) => b.transactionDate - a.transactionDate)
      .slice(0, 5);
  }, [ledger, pulse.monthKey]);

  const monthlyCategoryChart = useMemo(() => {
    const spending = calculateMonthlySpending(ledger, pulse.monthKey, false);
    const totalPaise = Array.from(spending.categoryTotalsPaise.values()).reduce((a, b) => a + b, 0);
    const rows = CATEGORIES.map((c) => {
      const amountPaise = spending.categoryTotalsPaise.get(c.id) || 0;
      return {
        id: c.id,
        label: c.shortLabel,
        color: c.color,
        amountPaise,
        pct: totalPaise > 0 ? Math.round((amountPaise / totalPaise) * 100) : 0,
      };
    })
      .filter((r) => r.amountPaise > 0)
      .sort((a, b) => b.amountPaise - a.amountPaise);
    return { rows, totalPaise };
  }, [ledger, pulse.monthKey]);


  const topMerchants = useMemo(() => {
    const map = new Map<string, { name: string; totalPaise: number; count: number }>();
    for (const tx of ledger) {
      if (toMonthKey(tx.transactionDate) !== pulse.monthKey) continue;
      if (!eventCountsAsExpense(tx.type)) continue;
      const name = (tx.merchant || tx.rawMerchant || 'Unknown').trim();
      const key = name.toLowerCase();
      const existing = map.get(key) || { name, totalPaise: 0, count: 0 };
      existing.totalPaise += tx.amount;
      existing.count += 1;
      map.set(key, existing);
    }
    return Array.from(map.values())
      .sort((a, b) => b.totalPaise - a.totalPaise)
      .slice(0, 6);
  }, [ledger, pulse.monthKey]);

  const statusColor =
    pulse.paceStatus === 'over'
      ? 'var(--rose)'
      : pulse.paceStatus === 'watch'
        ? 'var(--amber)'
        : 'var(--accent)';

  const isOver = pulse.remainingBudget < 0;

  return (
    <div className="space-y-5 pb-28">
      {userName && (
        <div className="px-1">
          <div className="text-sm font-semibold text-[var(--text-muted)]">
            Hey <span className="text-[var(--text)]">{userName}</span>, here&apos;s your month
          </div>
        </div>
      )}

      {/* Top Runway Card */}
      <section data-tour="home-runway" className="cred-panel-sharp p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={`eyebrow ${isOver ? '!text-[var(--rose-text)]' : ''}`}>
                {new Date().toLocaleDateString('en-IN', { month: 'long' })}{' '}
                {isOver ? 'Spent · Over Cap' : 'Left to Spend'}
              </span>
              {pulse.underBudgetStreakDays >= 2 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--gold-soft)] text-[var(--gold-text)] text-[9px] font-bold uppercase tracking-wider">
                  <Flame className="w-2.5 h-2.5" />
                  {pulse.underBudgetStreakDays}D
                </span>
              )}
            </div>

            <div
              className={`font-display text-4xl font-bold tabular-nums leading-none mt-2 ${
                isOver ? 'text-[var(--rose-text)]' : ''
              }`}
            >
              {isOver
                ? formatPaise(pulse.netTrackedSpendPaise)
                : formatPaise(pulse.remainingBudgetPaise)}
            </div>
            <div className="text-xs text-[var(--text-muted)] mt-1.5 tabular-nums">
              {isOver ? (
                <>
                  <strong className="text-[var(--rose-text)]">
                    {formatPaise(Math.abs(pulse.remainingBudgetPaise))} over
                  </strong>{' '}
                  {formatPaise(pulse.monthlyBudgetPaise)} cap · {pulse.daysRemaining}d left
                </>
              ) : (
                <>
                  <strong className="text-[var(--text)]">
                    {formatPaise(pulse.netTrackedSpendPaise)}
                  </strong>{' '}
                  spent of {formatPaise(pulse.monthlyBudgetPaise)} · {pulse.daysRemaining}d left
                </>
              )}
            </div>
          </div>

          <PaceGauge usedPct={pulse.percentUsed} statusColor={statusColor} />
        </div>

        <div className="grid grid-cols-3 divide-x divide-[var(--border)] border-y border-[var(--border)] py-3">
          <div className="pr-2">
            <div className="eyebrow">Safe / Day</div>
            <div className="font-display text-base font-bold tabular-nums text-[var(--accent-text)] mt-0.5">
              {formatPaise(pulse.safePerDayPaise)}
            </div>
          </div>
          <div className="px-3">
            <div className="eyebrow">Today</div>
            <div className="font-display text-base font-bold tabular-nums mt-0.5">
              {formatPaise(rupeesToPaise(pulse.todaySpend))}
            </div>
          </div>
          <div className="pl-3">
            <div className="eyebrow">Est. End</div>
            <div
              className="font-display text-base font-bold tabular-nums mt-0.5"
              style={{
                color: pulse.projectedDelta > 0 ? 'var(--rose-text)' : 'var(--text)',
              }}
            >
              {formatRupees(pulse.projectedMonthEnd, true)}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: statusColor }}
            />
            <span className="font-medium text-[var(--text-muted)]">
              {pulse.paceStatus === 'over'
                ? 'Above monthly pace'
                : pulse.paceStatus === 'watch'
                  ? 'Watch daily pace'
                  : 'On track for month'}
              {' · '}
              <span className="text-[var(--text-faint)]">
                Day {pulse.dayOfMonth}/{pulse.daysInMonth}
              </span>
            </span>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={() => {
              void hapticTap();
              onScanToday();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-tint)] border border-[var(--border-strong)] text-[11px] font-bold uppercase tracking-wider text-[var(--gold-text)] disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning' : 'Sync SMS'}
          </button>
        </div>
      </section>

      {/* Bedtime Review Prompt */}
      {pulse.pendingCount > 0 && (
        <section className="cred-panel-sharp p-4 flex items-center justify-between gap-3 border-[var(--gold)]/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--gold-soft)] text-[var(--gold-text)] flex items-center justify-center shrink-0">
              <Moon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {pulse.pendingCount} {pulse.pendingCount === 1 ? 'SMS' : 'SMSs'} waiting for review
              </div>
              <div className="text-xs text-[var(--text-muted)] truncate">
                Confirm spends &amp; teach merchant names
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void hapticTap();
              onOpenTriage();
            }}
            className="neopop-btn px-3.5 py-2 text-[11px] font-bold uppercase tracking-[0.08em] inline-flex items-center gap-1 shrink-0"
          >
            Review
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* 2. Top 6 Merchants / Payees (3 rows x 2 cards) */}
      {topMerchants.length > 0 && (
        <section className="cred-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="eyebrow">Top 6 Merchants / Payees</span>
            <span className="font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-tint)] border border-[var(--border)] text-[var(--text-muted)]">
              {formatMonthLabel(pulse.monthKey)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {topMerchants.map((m, idx) => {
              const barPct =
                topMerchants[0].totalPaise > 0
                  ? Math.max(10, Math.round((m.totalPaise / topMerchants[0].totalPaise) * 100))
                  : 0;
              return (
                <div
                  key={m.name.toLowerCase()}
                  className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="w-5 h-5 rounded-md bg-[var(--surface-tint)] border border-[var(--border)] font-mono-card text-[10px] font-bold text-[var(--gold-text)] flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="font-mono-card text-[10px] text-[var(--text-faint)] shrink-0">
                      {m.count}×
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{m.name}</div>
                    <div className="font-display text-sm font-bold tabular-nums mt-0.5">
                      {formatPaise(m.totalPaise)}
                    </div>
                  </div>
                  <div className="h-1 rounded-full bg-[var(--surface-tint)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--gold)]/85 transition-all duration-300"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Expenses by Category (4 Interactive Preview Modes) */}
      {monthlyCategoryChart.rows.length > 0 && (() => {
        const rows = monthlyCategoryChart.rows;
        const totalPaise = monthlyCategoryChart.totalPaise || 1;
        const topCat = rows[0];
        const radius = 44;
        const circumference = 2 * Math.PI * radius;
        let cumulativeLen = 0;

        return (
          <section className="cred-panel p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="eyebrow">Expenses by Category</div>
                <div className="font-display text-lg font-bold tabular-nums mt-0.5">
                  {formatPaise(monthlyCategoryChart.totalPaise)}
                </div>
              </div>
              <span className="font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-tint)] border border-[var(--border)] text-[var(--text-muted)]">
                {formatMonthLabel(pulse.monthKey)}
              </span>
            </div>

            {/* Preview Switcher */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)]">
              {(
                [
                  { id: 'donut', label: 'Donut' },
                  { id: 'top4', label: 'Top 4' },
                  { id: 'bento', label: 'Bento' },
                  { id: 'list', label: 'List' },
                ] as const
              ).map((opt) => {
                const active = catChartStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      setCatChartStyle(opt.id);
                      setCatShowAll(false);
                    }}
                    className={`py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition ${
                      active
                        ? 'bg-[var(--surface-elevated)] text-[var(--gold-text)] border border-[var(--gold)]/35 shadow-sm'
                        : 'text-[var(--text-faint)] hover:text-[var(--text-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Option 1: Donut / Ring Chart + Compact Ranked Legend */}
            {catChartStyle === 'donut' && (
              <div className="flex items-center gap-4 pt-1">
                <div className="relative w-28 h-28 shrink-0">
                  <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                    <circle
                      cx="60"
                      cy="60"
                      r={radius}
                      fill="none"
                      stroke="var(--surface-tint)"
                      strokeWidth="14"
                    />
                    {rows.map((cat) => {
                      const segLen = (cat.amountPaise / totalPaise) * circumference;
                      const dashArray = `${Math.max(2, segLen - 1.5)} ${circumference}`;
                      const dashOffset = -cumulativeLen;
                      cumulativeLen += segLen;
                      return (
                        <circle
                          key={cat.id}
                          cx="60"
                          cy="60"
                          r={radius}
                          fill="none"
                          stroke={cat.color}
                          strokeWidth="14"
                          strokeDasharray={dashArray}
                          strokeDashoffset={dashOffset}
                          strokeLinecap="butt"
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                    <span className="font-display text-base font-extrabold tabular-nums leading-none">
                      {topCat.pct}%
                    </span>
                    <span className="text-[10px] font-semibold text-[var(--text-muted)] truncate max-w-[64px] mt-0.5">
                      {topCat.label}
                    </span>
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  {(catShowAll ? rows : rows.slice(0, 5)).map((cat) => (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="font-semibold truncate">{cat.label}</span>
                        <span className="font-mono-card text-[10px] text-[var(--text-faint)] shrink-0">
                          {cat.pct}%
                        </span>
                      </span>
                      <span className="font-display font-bold tabular-nums shrink-0">
                        {formatRupees(Math.round(paiseToRupees(cat.amountPaise)), true)}
                      </span>
                    </div>
                  ))}
                  {rows.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setCatShowAll((v) => !v)}
                      className="text-[11px] font-semibold text-[var(--gold-text)]"
                    >
                      {catShowAll ? 'Show top 5' : `+${rows.length - 5} more`}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Option 2: Top 4 Horizontal Bars + Collapsible Rest */}
            {catChartStyle === 'top4' && (
              <div className="space-y-2.5">
                {(catShowAll ? rows : rows.slice(0, 4)).map((cat) => {
                  const barPct =
                    topCat.amountPaise > 0
                      ? Math.max(6, Math.round((cat.amountPaise / topCat.amountPaise) * 100))
                      : 0;
                  return (
                    <div key={cat.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-2 font-semibold min-w-0 truncate">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: cat.color }}
                          />
                          <span className="truncate">{cat.label}</span>
                          <span className="font-mono-card text-[10px] text-[var(--text-faint)]">
                            {cat.pct}%
                          </span>
                        </span>
                        <span className="font-display font-bold tabular-nums shrink-0">
                          {formatPaise(cat.amountPaise)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--surface-tint)] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${barPct}%`, backgroundColor: cat.color }}
                        />
                      </div>
                    </div>
                  );
                })}
                {rows.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setCatShowAll((v) => !v)}
                    className="w-full py-2 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-[11px] font-semibold text-[var(--gold-text)]"
                  >
                    {catShowAll
                      ? 'Show top 4'
                      : `+ ${rows.length - 4} more categories · ${formatPaise(
                          rows.slice(4).reduce((s, r) => s + r.amountPaise, 0),
                        )}`}
                  </button>
                )}
              </div>
            )}

            {/* Option 3: Proportional Bento / Treemap Blocks */}
            {catChartStyle === 'bento' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {rows.slice(0, 2).map((cat) => (
                    <div
                      key={cat.id}
                      className="p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] relative overflow-hidden"
                    >
                      <div
                        className="absolute inset-x-0 top-0 h-1"
                        style={{ backgroundColor: cat.color }}
                      />
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-semibold text-[var(--text-muted)] truncate">
                          {cat.label}
                        </span>
                        <span className="font-mono-card font-bold" style={{ color: cat.color }}>
                          {cat.pct}%
                        </span>
                      </div>
                      <div className="font-display text-base font-extrabold tabular-nums mt-1">
                        {formatPaise(cat.amountPaise)}
                      </div>
                    </div>
                  ))}
                </div>
                {rows.length > 2 && (
                  <div className="grid grid-cols-3 gap-2">
                    {rows.slice(2).map((cat) => (
                      <div
                        key={cat.id}
                        className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] relative overflow-hidden min-w-0"
                      >
                        <div
                          className="absolute inset-y-0 left-0 w-1"
                          style={{ backgroundColor: cat.color }}
                        />
                        <div className="pl-1.5">
                          <div className="text-[10px] font-semibold text-[var(--text-muted)] truncate">
                            {cat.label} · {cat.pct}%
                          </div>
                          <div className="font-display text-xs font-bold tabular-nums mt-0.5 truncate">
                            {formatRupees(Math.round(paiseToRupees(cat.amountPaise)), true)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Option 4: Stacked Bar + Uniform Single-Column List */}
            {catChartStyle === 'list' && (
              <div className="space-y-3">
                <div className="h-2.5 rounded-full overflow-hidden flex gap-0.5 bg-[var(--surface-tint)]">
                  {rows.map((cat) => (
                    <div
                      key={cat.id}
                      style={{
                        width: `${Math.max(4, cat.pct)}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  ))}
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {(catShowAll ? rows : rows.slice(0, 5)).map((cat) => (
                    <div
                      key={cat.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="font-semibold truncate">{cat.label}</span>
                        <span className="font-mono-card text-[10px] text-[var(--text-faint)]">
                          {cat.pct}%
                        </span>
                      </span>
                      <span className="font-display font-bold tabular-nums shrink-0">
                        {formatPaise(cat.amountPaise)}
                      </span>
                    </div>
                  ))}
                </div>
                {rows.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setCatShowAll((v) => !v)}
                    className="text-[11px] font-semibold text-[var(--gold-text)]"
                  >
                    {catShowAll ? 'Show top 5' : `Show all (${rows.length})`}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* 5. Recent Activity */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="eyebrow">Recent Activity</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void hapticTap();
                onOpenVault();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--gold-text)]"
            >
              <Calendar className="w-3 h-3" />
              Calendar
            </button>
            <button
              type="button"
              data-tour="home-add-cash"
              onClick={() => {
                void hapticTap();
                onAddManual();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[11px] font-bold text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
        </div>

        {recentTxs.length === 0 ? (
          <div className="cred-panel p-6 text-center space-y-1.5">
            <div className="text-sm font-semibold">No confirmed entries yet</div>
            <p className="text-xs text-[var(--text-muted)]">
              {pulse.pendingCount > 0
                ? 'Review your pending SMS items in Review.'
                : 'Tap Sync SMS above or Add to log an expense.'}
            </p>
          </div>
        ) : (
          <div className="cred-panel divide-y divide-[var(--border)] overflow-hidden">
            {recentTxs.map((tx) => (
              <TransactionRow
                key={tx.id}
                tx={tx}
                source={tx.accountId ? sourceLookup.get(tx.accountId) : undefined}
                dateMode="smart"
                onSelect={onSelectTx}
              />
            ))}
          </div>
        )}
      </section>

      {/* 6. Spend by Source (Current Month) */}
      <section data-tour="home-sources" className="cred-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="eyebrow">Spend by Source</div>
            <div className="font-display text-lg font-bold tabular-nums mt-0.5">
              {formatRupees(monthlySourcesTotal)}
            </div>
          </div>

          <span className="font-mono-card text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-tint)] border border-[var(--border)] text-[var(--text-muted)]">
            {formatMonthLabel(pulse.monthKey)}
          </span>
        </div>

        {monthlySourceBreakdowns.length === 0 ? (
          <p className="text-xs text-[var(--text-faint)] py-1">
            No confirmed spends in {formatMonthLabel(pulse.monthKey)} yet.
          </p>
        ) : (
          <>
            <div className="h-2.5 rounded-full overflow-hidden flex gap-0.5 bg-[var(--surface-tint)]">
              {monthlySourceBreakdowns.map((src) => {
                const share =
                  monthlySourcesTotal > 0
                    ? Math.max(3, Math.round((src.netSpent / monthlySourcesTotal) * 100))
                    : 0;
                return (
                  <div
                    key={src.sourceKey}
                    style={{ width: `${share}%`, backgroundColor: src.color }}
                  />
                );
              })}
            </div>

            <div className="divide-y divide-[var(--border)]">
              {monthlySourceBreakdowns.map((src) => {
                const sharePct =
                  monthlySourcesTotal > 0
                    ? Math.round((src.netSpent / monthlySourcesTotal) * 100)
                    : 0;

                return (
                  <button
                    key={src.sourceKey}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      setInspectSource(src);
                    }}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:opacity-90 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: src.color }}
                      />
                      <span className="text-xs font-semibold truncate">{src.label}</span>
                      <span className="font-mono-card text-[10px] text-[var(--text-faint)] shrink-0">
                        {sharePct}%
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-display text-sm font-bold tabular-nums">
                        {formatRupees(src.netSpent)}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-faint)]" />
                    </div>
                  </button>
                );
              })}
            </div>

            {monthlySourceBreakdowns.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  void hapticTap();
                  onOpenSettings();
                }}
                className="text-[11px] text-[var(--text-faint)] hover:text-[var(--gold-text)]"
              >
                Duplicate bank/card entries? Merge them in Settings →
              </button>
            )}
          </>
        )}
      </section>

      {/* Source Drill-Down Sheet */}
      {inspectSource && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg max-h-[82vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="eyebrow">{formatMonthLabel(pulse.monthKey)}</div>
                <h3 className="font-display text-lg font-bold mt-0.5">{inspectSource.label}</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectSource(null)}
                className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="cred-panel divide-y divide-[var(--border)] overflow-hidden">
              {inspectSourceTxs.length === 0 ? (
                <p className="p-4 text-xs text-[var(--text-faint)]">No transactions for this source.</p>
              ) : (
                inspectSourceTxs.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    source={inspectSource ? sourceLookup.get(inspectSource.sourceKey) : undefined}
                    dateMode="smart"
                    onSelect={(selected) => {
                      setInspectSource(null);
                      onSelectTx(selected);
                    }}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
