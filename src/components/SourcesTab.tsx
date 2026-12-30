import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  Coffee,
  CreditCard,
  Flame,
  Landmark,
  Moon,
  Plus,
  Repeat,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import { type BudgetPulseSummary } from '../lib/budgetMath';
import { db } from '../lib/db';
import { calculateMonthlyCashflow } from '../lib/finance/cashflow';
import {
  eventCountsAsExpense,
  eventReducesExpense,
} from '../lib/finance/classification';
import { buildSourceMap, formatMonthLabel } from '../lib/finance/display';
import {
  convertBillOrLoanToExpense,
  detectCreditCardBillsFromHistory,
  dismissBillOrLoanNotice,
} from '../lib/finance/ledger';
import { formatPaise, toDateKey, toMonthKey } from '../lib/finance/money';
import { calculateMonthlySpending } from '../lib/finance/spending';
import { hapticTap } from '../lib/haptics';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';
import { TransactionRow } from './TransactionRow';
import type {
  CategoryId,
  CreditCardBill,
  LoanEmiBill,
  PaymentSource,
  Transaction,
} from '../lib/types';

interface Props {
  pulse: BudgetPulseSummary;
  viewMonthKey: string;
  ledger: Transaction[];
  ccBills: CreditCardBill[];
  loanBills: LoanEmiBill[];
  sources: PaymentSource[];
  onSelectTx: (tx: Transaction) => void;
  onAddManualForDate: (dateMs: number) => void;
  onShowToast?: (msg: string) => void;
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function formatCompactDayRupees(paise: number): string {
  const rupees = Math.round(paise / 100);
  if (rupees <= 0) return '';
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 10000) return `₹${Math.round(rupees / 1000)}k`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `₹${rupees}`;
}

export function SourcesTab({
  pulse,
  viewMonthKey,
  ledger,
  ccBills: allCcBills,
  loanBills: allLoanBills,
  sources,
  onSelectTx,
  onAddManualForDate,
  onShowToast,
}: Props) {
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => toDateKey(Date.now()));
  const [drillFilter, setDrillFilter] = useState<
    | { kind: 'category'; categoryId: CategoryId; label: string }
    | { kind: 'merchant'; merchantName: string }
    | null
  >(null);
  const [inspectNotice, setInspectNotice] = useState<
    | { kind: 'cc'; item: CreditCardBill }
    | { kind: 'loan'; item: LoanEmiBill }
    | null
  >(null);
  useBodyScrollLock(drillFilter !== null || inspectNotice !== null);
  useModalBackHandler(inspectNotice !== null, () => setInspectNotice(null));
  useModalBackHandler(drillFilter !== null && inspectNotice === null, () => setDrillFilter(null));

  const noticeRawMessage = useLiveQuery(
    async () => {
      if (!inspectNotice) return undefined;
      return db.rawMessages.get(inspectNotice.item.rawMessageId);
    },
    [inspectNotice?.item.rawMessageId],
  );

  useEffect(() => {
    setDrillFilter(null);
    const currentToday = toDateKey(Date.now());
    setSelectedDateKey(currentToday.startsWith(viewMonthKey) ? currentToday : `${viewMonthKey}-01`);
  }, [viewMonthKey]);

  const sourceLookup = useMemo(() => buildSourceMap(sources), [sources]);

  const [yearNum, monthNum] = viewMonthKey.split('-').map(Number);
  const monthStart = new Date(yearNum, monthNum - 1, 1);
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const leadingBlanks = (monthStart.getDay() + 6) % 7;

  const spending = useMemo(
    () => calculateMonthlySpending(ledger, viewMonthKey, false),
    [ledger, viewMonthKey],
  );

  const cashflow = useMemo(
    () => calculateMonthlyCashflow(ledger, viewMonthKey),
    [ledger, viewMonthKey],
  );

  const dayData = useMemo(() => {
    const map = new Map<string, { netPaise: number; txs: Transaction[] }>();
    for (const tx of ledger) {
      if (toMonthKey(tx.transactionDate) !== viewMonthKey || tx.type === 'failed') continue;
      const dk = toDateKey(tx.transactionDate);
      const entry = map.get(dk) || { netPaise: 0, txs: [] };
      entry.txs.push(tx);
      if (eventCountsAsExpense(tx.type)) {
        entry.netPaise += tx.amount;
      } else if (eventReducesExpense(tx.type)) {
        entry.netPaise -= tx.amount;
      }
      map.set(dk, entry);
    }
    for (const entry of map.values()) {
      entry.txs.sort((a, b) => b.transactionDate - a.transactionDate);
      entry.netPaise = Math.max(0, entry.netPaise);
    }
    return map;
  }, [ledger, viewMonthKey]);

  const maxDaySpendPaise = useMemo(() => {
    let max = 1;
    for (const v of dayData.values()) {
      if (v.netPaise > max) max = v.netPaise;
    }
    return max;
  }, [dayData]);

  const selectedEntry = dayData.get(selectedDateKey) || { netPaise: 0, txs: [] };
  const selectedDateObj = useMemo(() => {
    const [sy, sm, sd] = selectedDateKey.split('-').map(Number);
    return new Date(sy, sm - 1, sd, 12, 0, 0);
  }, [selectedDateKey]);

  // ALL active categories for the heatmap (no slicing!)
  const categoryTotals = useMemo(() => {
    const totalSum =
      Array.from(spending.categoryTotalsPaise.values()).reduce((a, b) => a + b, 0) || 1;
    const list = CATEGORIES.map((c) => {
      const amountPaise = spending.categoryTotalsPaise.get(c.id) || 0;
      return {
        ...c,
        amountPaise,
        share: Math.round((amountPaise / totalSum) * 100),
      };
    })
      .filter((c) => c.amountPaise > 0)
      .sort((a, b) => b.amountPaise - a.amountPaise);
    const maxCatPaise = list[0]?.amountPaise || 1;
    return list.map((c) => ({
      ...c,
      heatRatio: c.amountPaise / maxCatPaise,
    }));
  }, [spending]);

  const habits = useMemo(() => {
    const base = Math.max(1, spending.grossSpendAllPaise);
    return [
      {
        id: 'micro',
        label: 'Micro-UPI (≤₹150)',
        sub: `${spending.microSpendCount} small taps`,
        amountPaise: spending.microSpendTotalPaise,
        pct: Math.min(100, Math.round((spending.microSpendTotalPaise / base) * 100)),
        color: '#E5C17B',
        icon: Coffee,
      },
      {
        id: 'late',
        label: 'Late Night (9:30 PM+)',
        sub: 'After-hours orders',
        amountPaise: spending.lateNightSpendPaise,
        pct: Math.min(100, Math.round((spending.lateNightSpendPaise / base) * 100)),
        color: '#38BDF8',
        icon: Moon,
      },
      {
        id: 'impulse',
        label: 'Impulse Tagged',
        sub: 'Marked avoidable',
        amountPaise: spending.impulseSpendPaise,
        pct: Math.min(100, Math.round((spending.impulseSpendPaise / base) * 100)),
        color: '#F59E0B',
        icon: Flame,
      },
      {
        id: 'split',
        label: 'Split / Shared',
        sub: 'Owed back or shared',
        amountPaise: spending.splitTotalPaise,
        pct: Math.min(100, Math.round((spending.splitTotalPaise / base) * 100)),
        color: '#34D399',
        icon: Users,
      },
    ];
  }, [spending]);

  const repeatMerchants = useMemo(() => {
    const agg = new Map<string, { payee: string; count: number; totalPaise: number }>();
    for (const tx of ledger) {
      if (toMonthKey(tx.transactionDate) !== viewMonthKey) continue;
      if (!eventCountsAsExpense(tx.type)) continue;
      const key = tx.merchant.trim().toLowerCase();
      if (!key || key === 'unknown merchant') continue;
      const prev = agg.get(key) || { payee: tx.merchant.trim(), count: 0, totalPaise: 0 };
      prev.count += 1;
      prev.totalPaise += tx.amount;
      agg.set(key, prev);
    }
    const list = Array.from(agg.values())
      .filter((m) => m.count >= 2)
      .sort((a, b) => b.totalPaise - a.totalPaise)
      .slice(0, 6);
    const maxTotal = list[0]?.totalPaise || 1;
    return list.map((m) => ({
      ...m,
      avgPaise: Math.round(m.totalPaise / m.count),
      barPct: Math.max(8, Math.round((m.totalPaise / maxTotal) * 100)),
    }));
  }, [ledger, viewMonthKey]);

  const ccBills = useMemo(() => {
    const statements = allCcBills
      .filter((b) => b.monthKey === viewMonthKey && !b.dismissed)
      .sort((a, b) => b.totalDuePaise - a.totalDuePaise);
    const statementTotalPaise = statements.reduce((sum, s) => sum + s.totalDuePaise, 0);

    const items = ledger
      .filter((tx) => toMonthKey(tx.transactionDate) === viewMonthKey && tx.type === 'cc_payment')
      .sort((a, b) => b.transactionDate - a.transactionDate);
    const totalPaise = items.reduce((sum, tx) => sum + tx.amount, 0);
    const byCard = new Map<string, { label: string; totalPaise: number; txs: Transaction[] }>();
    for (const tx of items) {
      const src = tx.accountId ? sourceLookup.get(tx.accountId) : undefined;
      const label = src?.type === 'credit_card' ? src.nickname : tx.merchant;
      const key = label.trim().toLowerCase();
      const cur = byCard.get(key) || { label, totalPaise: 0, txs: [] };
      cur.totalPaise += tx.amount;
      cur.txs.push(tx);
      byCard.set(key, cur);
    }
    return {
      statements,
      statementTotalPaise,
      totalPaise,
      items,
      groups: Array.from(byCard.values()).sort((a, b) => b.totalPaise - a.totalPaise),
    };
  }, [allCcBills, ledger, sourceLookup, viewMonthKey]);

  const loanEmis = useMemo(() => {
    const reminders = allLoanBills
      .filter((b) => b.monthKey === viewMonthKey && !b.dismissed)
      .sort((a, b) => b.amountPaise - a.amountPaise);
    const reminderTotalPaise = reminders.reduce((sum, r) => sum + r.amountPaise, 0);

    const paidItems = ledger
      .filter((tx) => toMonthKey(tx.transactionDate) === viewMonthKey && tx.type === 'emi_principal')
      .sort((a, b) => b.transactionDate - a.transactionDate);
    const paidTotalPaise = paidItems.reduce((sum, tx) => sum + tx.amount, 0);

    return {
      reminders,
      reminderTotalPaise,
      paidItems,
      paidTotalPaise,
    };
  }, [allLoanBills, ledger, viewMonthKey]);

  const drillTransactions = useMemo(() => {
    if (!drillFilter) return [];
    return ledger
      .filter((tx) => toMonthKey(tx.transactionDate) === viewMonthKey && tx.type !== 'failed')
      .filter((tx) => {
        if (drillFilter.kind === 'category') {
          if (tx.splits?.length) {
            return tx.splits.some((s) => s.category === drillFilter.categoryId);
          }
          return tx.category === drillFilter.categoryId;
        }
        return tx.merchant.trim().toLowerCase() === drillFilter.merchantName.trim().toLowerCase();
      })
      .sort((a, b) => b.transactionDate - a.transactionDate);
  }, [drillFilter, ledger, viewMonthKey]);

  const todayKey = toDateKey(Date.now());

  return (
    <div className="space-y-5 pb-28">
      {/* Month Overview & Daily Spend Calendar */}
      <section data-tour="vault-calendar" className="cred-panel-sharp p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="eyebrow">
              {monthStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} Overview
            </span>
            <h1 className="font-display text-lg font-bold mt-0.5">Spend Calendar</h1>
          </div>
          <span className="text-[10px] font-medium text-[var(--text-faint)]">
            {viewMonthKey === pulse.monthKey ? 'Active month' : 'Past month'}
          </span>
        </div>

        <div className="grid grid-cols-3 divide-x divide-[var(--border)] border-y border-[var(--border)] py-2.5">
          <div className="pr-2">
            <div className="eyebrow">Spent</div>
            <div className="font-display text-base font-bold tabular-nums mt-0.5">
              {formatPaise(spending.grossSpendAllPaise)}
            </div>
          </div>
          <div className="px-3">
            <div className="eyebrow">Income</div>
            <div className="font-display text-base font-bold tabular-nums text-[var(--accent-text)] mt-0.5">
              {formatPaise(cashflow.incomePaise)}
            </div>
          </div>
          <div className="pl-3">
            <div className="eyebrow">Refunds</div>
            <div className="font-display text-base font-bold tabular-nums text-[var(--gold-text)] mt-0.5">
              {formatPaise(spending.refundsPaise)}
            </div>
          </div>
        </div>

        {/* 7-Column Calendar Grid */}
        <div>
          <div className="grid grid-cols-7 gap-1 mb-1.5">
            {WEEKDAYS.map((d, i) => (
              <div
                key={i}
                className="text-center text-[10px] font-bold text-[var(--text-faint)] py-0.5"
              >
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: leadingBlanks }).map((_, idx) => (
              <div key={`blank-${idx}`} className="h-[52px]" />
            ))}

            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const dateKey = `${viewMonthKey}-${String(day).padStart(2, '0')}`;
              const info = dayData.get(dateKey);
              const spentPaise = info?.netPaise || 0;
              const isSelected = selectedDateKey === dateKey;
              const isToday = todayKey === dateKey;
              const intensity = spentPaise > 0 ? Math.min(1, spentPaise / maxDaySpendPaise) : 0;

              return (
                <button
                  key={dateKey}
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setSelectedDateKey(dateKey);
                  }}
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--gold-soft)'
                      : intensity > 0.65
                        ? 'rgba(251, 113, 133, 0.12)'
                        : intensity > 0
                          ? 'var(--surface-tint)'
                          : 'transparent',
                  }}
                  className={`h-[52px] rounded-xl flex flex-col items-center justify-between py-1.5 px-0.5 border transition ${
                    isSelected
                      ? 'border-[var(--gold)]'
                      : isToday
                        ? 'border-[var(--accent)]/60'
                        : 'border-transparent hover:border-[var(--border)]'
                  }`}
                >
                  <span
                    className={`text-xs font-bold tabular-nums leading-none ${
                      isSelected
                        ? 'text-[var(--gold-text)]'
                        : isToday
                          ? 'text-[var(--accent-text)]'
                          : 'text-[var(--text)]'
                    }`}
                  >
                    {day}
                  </span>

                  <span
                    className={`text-[9px] font-mono-card tabular-nums leading-none truncate max-w-full ${
                      spentPaise > 0
                        ? intensity > 0.65
                          ? 'text-[var(--rose-text)] font-bold'
                          : 'text-[var(--text-muted)] font-semibold'
                        : 'text-[var(--text-faint)]/40'
                    }`}
                  >
                    {spentPaise > 0 ? formatCompactDayRupees(spentPaise) : '·'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Selected Day Detailed Transactions */}
      <section className="cred-panel overflow-hidden">
        <div className="px-4 py-3 bg-[var(--surface-elevated)] border-b border-[var(--border)] flex items-center justify-between gap-2">
          <div>
            <div className="eyebrow">
              {selectedDateObj.toLocaleDateString('en-IN', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              })}
            </div>
            <div className="font-display text-base font-bold tabular-nums mt-0.5">
              {formatPaise(selectedEntry.netPaise)} spent
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void hapticTap();
              onAddManualForDate(selectedDateObj.getTime());
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-[11px] font-bold text-[var(--gold-text)]"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </div>

        {selectedEntry.txs.length === 0 ? (
          <div className="p-5 text-center text-xs text-[var(--text-faint)]">
            No confirmed transactions on this date.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {selectedEntry.txs.map((tx) => (
              <TransactionRow
                key={tx.id}
                tx={tx}
                source={tx.accountId ? sourceLookup.get(tx.accountId) : undefined}
                dateMode="time"
                onSelect={onSelectTx}
              />
            ))}
          </div>
        )}
      </section>

      {/* Category Split (Synced to active Vault month) */}
      {categoryTotals.length > 0 && (
        <section className="cred-panel p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="eyebrow">Category Split ({categoryTotals.length})</span>
            <span className="text-[10px] text-[var(--text-faint)]">Tap tile to inspect</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {categoryTotals.map((cat, idx) => {
              // Top category spans full width if odd count >= 3 so the grid stays balanced
              const spanFull = idx === 0 && categoryTotals.length % 2 === 1 && categoryTotals.length >= 3;
              const bgAlpha = (0.1 + cat.heatRatio * 0.18).toFixed(2);
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setDrillFilter({
                      kind: 'category',
                      categoryId: cat.id,
                      label: cat.label,
                    });
                  }}
                  style={{
                    backgroundColor: `color-mix(in srgb, ${cat.color} ${Math.round(Number(bgAlpha) * 100)}%, var(--surface-tint))`,
                    borderColor: `color-mix(in srgb, ${cat.color} 38%, var(--border))`,
                  }}
                  className={`${spanFull ? 'col-span-2' : ''} p-3 rounded-2xl border text-left transition hover:brightness-110`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">{cat.shortLabel}</span>
                    <span
                      className="font-mono-card text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/20"
                      style={{ color: cat.color }}
                    >
                      {cat.share}%
                    </span>
                  </div>
                  <div className="font-display text-base font-bold tabular-nums mt-1.5">
                    {formatPaise(cat.amountPaise)}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Spending Habits with Clean Spacing & Alignment */}
      <section className="cred-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <span className="eyebrow">Spending Habits</span>
        </div>
        <div className="space-y-4">
          {habits.map((h) => {
            const Icon = h.icon;
            return (
              <div key={h.id} className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[var(--surface-tint)]"
                      style={{ color: h.color }}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{h.label}</div>
                      <div className="text-[11px] text-[var(--text-faint)] truncate">{h.sub}</div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-display text-sm font-bold">{formatPaise(h.amountPaise)}</div>
                    <div className="font-mono-card text-[10px] text-[var(--text-faint)]">
                      {h.pct}% of spend
                    </div>
                  </div>
                </div>

                <div className="h-1.5 rounded-full bg-[var(--surface-tint)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${h.amountPaise > 0 ? Math.max(4, h.pct) : 0}%`,
                      backgroundColor: h.color,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive Repeat Merchants Leaderboard */}
      {repeatMerchants.length > 0 && (
        <section className="cred-panel p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 eyebrow">
              <Repeat className="w-3.5 h-3.5 text-[var(--gold)]" />
              Repeat Merchants
            </span>
            <span className="text-[10px] text-[var(--text-faint)]">Tap to view</span>
          </div>

          <div className="space-y-2">
            {repeatMerchants.map((m, idx) => (
              <button
                key={m.payee}
                type="button"
                onClick={() => {
                  void hapticTap();
                  setDrillFilter({ kind: 'merchant', merchantName: m.payee });
                }}
                className="w-full p-3 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--border-strong)] text-left space-y-2 transition"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[var(--gold-soft)] text-[var(--gold-text)] font-mono-card text-xs font-bold flex items-center justify-center shrink-0">
                      #{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{m.payee}</div>
                      <div className="text-[11px] text-[var(--text-faint)] tabular-nums">
                        {m.count} visits · avg {formatPaise(m.avgPaise)}/visit
                      </div>
                    </div>
                  </div>

                  <span className="font-display text-sm font-bold tabular-nums shrink-0">
                    {formatPaise(m.totalPaise)}
                  </span>
                </div>

                <div className="h-1 rounded-full bg-[var(--surface-tint)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--gold)]"
                    style={{ width: `${m.barPct}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Credit Card Bills (Statement notices + settled CC payments, excluded from expenses) */}
      <section className="cred-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 eyebrow">
            <CreditCard className="w-3.5 h-3.5 text-[var(--sky)]" />
            Credit Card Bills
          </span>
          <span className="text-[10px] font-medium text-[var(--text-faint)]">
            {ccBills.statementTotalPaise > 0
              ? `${formatPaise(ccBills.statementTotalPaise)} billed`
              : ccBills.totalPaise > 0
                ? `${formatPaise(ccBills.totalPaise)} paid`
                : 'Excluded from spend'}
          </span>
        </div>

        {ccBills.statements.length === 0 && ccBills.groups.length === 0 ? (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--text-faint)]">
              No credit card statements or bill payments matched in {formatMonthLabel(viewMonthKey)} yet.
            </p>
            <button
              type="button"
              onClick={async () => {
                void hapticTap();
                const count = await detectCreditCardBillsFromHistory();
                onShowToast?.(
                  count > 0
                    ? `Found ${count} credit card bill ${count === 1 ? 'SMS' : 'SMSs'}.`
                    : 'No bill SMSs found in stored history.',
                );
              }}
              className="px-3 py-2 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold text-[var(--gold-text)]"
            >
              Detect CC Bills from Stored SMSs
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {ccBills.statements.map((bill) => {
              const isPaid = ccBills.items.some(
                (p) =>
                  (bill.cardLast4 &&
                    (p.accountLast4 === bill.cardLast4 ||
                      p.merchant.includes(bill.cardLast4))) ||
                  p.amount === bill.totalDuePaise,
              );
              const cardTitle = bill.cardLast4
                ? `${bill.bankName} Card ··${bill.cardLast4}`
                : `${bill.bankName} Credit Card`;
              return (
                <button
                  key={bill.id}
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setInspectNotice({ kind: 'cc', item: bill });
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--border-strong)] space-y-2 text-left transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{cardTitle}</div>
                      <div className="font-mono-card text-[10px] text-[var(--text-faint)] mt-0.5">
                        {bill.dueDateText ? `Due ${bill.dueDateText}` : 'Statement generated'}
                        {bill.minDuePaise !== null ? ` · Min ${formatPaise(bill.minDuePaise)}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display text-sm font-bold tabular-nums">
                        {formatPaise(bill.totalDuePaise)}
                      </div>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                          isPaid
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                        }`}
                      >
                        {isPaid ? 'Paid' : 'Due'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}

            {ccBills.groups.map((grp) => (
              <div
                key={grp.label}
                className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] overflow-hidden"
              >
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-[var(--border)]">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{grp.label}</div>
                    <div className="text-[10px] text-[var(--text-faint)]">
                      {grp.txs.length} {grp.txs.length === 1 ? 'bill payment' : 'bill payments'}
                    </div>
                  </div>
                  <div className="font-display text-sm font-bold tabular-nums text-[var(--sky-text)] shrink-0">
                    {formatPaise(grp.totalPaise)}
                  </div>
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {grp.txs.map((tx) => (
                    <TransactionRow
                      key={tx.id}
                      tx={tx}
                      source={tx.accountId ? sourceLookup.get(tx.accountId) : undefined}
                      dateMode="smart"
                      onSelect={onSelectTx}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Loans & EMIs (Excluded from monthly expenses) */}
      <section className="cred-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 eyebrow">
            <Landmark className="w-3.5 h-3.5 text-[var(--gold)]" />
            Loans &amp; EMIs
          </span>
          <span className="text-[10px] font-medium text-[var(--text-faint)]">
            {loanEmis.reminderTotalPaise > 0
              ? `${formatPaise(loanEmis.reminderTotalPaise)} due`
              : loanEmis.paidTotalPaise > 0
                ? `${formatPaise(loanEmis.paidTotalPaise)} paid`
                : 'Excluded from spend'}
          </span>
        </div>

        {loanEmis.reminders.length === 0 && loanEmis.paidItems.length === 0 ? (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--text-faint)]">
              No loan or EMI reminders matched in {formatMonthLabel(viewMonthKey)} yet.
            </p>
            <button
              type="button"
              onClick={async () => {
                void hapticTap();
                const count = await detectCreditCardBillsFromHistory();
                onShowToast?.(
                  count > 0
                    ? `Found ${count} bill/loan ${count === 1 ? 'SMS' : 'SMSs'}.`
                    : 'No loan or EMI SMSs found in stored history.',
                );
              }}
              className="px-3 py-2 rounded-xl bg-[var(--surface-tint)] border border-[var(--border)] text-xs font-semibold text-[var(--gold-text)]"
            >
              Detect Loans &amp; EMIs from SMSs
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {loanEmis.reminders.map((loan) => {
              const isPaid = loanEmis.paidItems.some(
                (p) =>
                  p.amount === loan.amountPaise ||
                  (loan.loanLast4 && p.merchant.includes(loan.loanLast4)),
              );
              const title = loan.loanLast4
                ? `${loan.lenderName} Loan ··${loan.loanLast4}`
                : `${loan.lenderName} EMI`;
              return (
                <button
                  key={loan.id}
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    setInspectNotice({ kind: 'loan', item: loan });
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] hover:border-[var(--border-strong)] text-left transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{title}</div>
                      <div className="font-mono-card text-[10px] text-[var(--text-faint)] mt-0.5">
                        {loan.dueDateText ? `Due ${loan.dueDateText}` : 'Upcoming EMI'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display text-sm font-bold tabular-nums">
                        {formatPaise(loan.amountPaise)}
                      </div>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                          isPaid
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'bg-[var(--gold-soft)] text-[var(--gold-text)]'
                        }`}
                      >
                        {isPaid ? 'Paid' : 'EMI Due'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}

            {loanEmis.paidItems.length > 0 && (
              <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[var(--border)] flex items-center justify-between text-xs">
                  <span className="font-semibold">Recorded EMI Payments</span>
                  <span className="font-display font-bold tabular-nums text-[var(--gold-text)]">
                    {formatPaise(loanEmis.paidTotalPaise)}
                  </span>
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {loanEmis.paidItems.map((tx) => (
                    <TransactionRow
                      key={tx.id}
                      tx={tx}
                      source={tx.accountId ? sourceLookup.get(tx.accountId) : undefined}
                      dateMode="smart"
                      onSelect={onSelectTx}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Action Sheet for CC Bill or Loan/EMI Notice (Discard false positive or Move to Expenses) */}
      {inspectNotice && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg max-h-[82vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="eyebrow">
                  {inspectNotice.kind === 'cc' ? 'Credit Card Bill' : 'Loan / EMI Reminder'}
                </div>
                <h3 className="font-display text-lg font-bold mt-0.5">
                  {inspectNotice.kind === 'cc'
                    ? inspectNotice.item.cardLast4
                      ? `${inspectNotice.item.bankName} Card ··${inspectNotice.item.cardLast4}`
                      : `${inspectNotice.item.bankName} Credit Card`
                    : inspectNotice.item.loanLast4
                      ? `${inspectNotice.item.lenderName} Loan ··${inspectNotice.item.loanLast4}`
                      : `${inspectNotice.item.lenderName} EMI`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectNotice(null)}
                className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <div className="font-display text-3xl font-bold tabular-nums">
                {formatPaise(
                  inspectNotice.kind === 'cc'
                    ? inspectNotice.item.totalDuePaise
                    : inspectNotice.item.amountPaise,
                )}
              </div>
              <div className="font-mono-card text-[11px] text-[var(--text-faint)] mt-1">
                {inspectNotice.item.dueDateText ? `Due ${inspectNotice.item.dueDateText}` : 'Notice detected from SMS'}
                {inspectNotice.kind === 'cc' && inspectNotice.item.minDuePaise !== null
                  ? ` · Min due ${formatPaise(inspectNotice.item.minDuePaise)}`
                  : ''}
              </div>
            </div>

            {noticeRawMessage && (
              <pre className="p-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] whitespace-pre-wrap break-words font-mono-card">
                [{noticeRawMessage.address}] {noticeRawMessage.body}
              </pre>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={async () => {
                  void hapticTap();
                  await dismissBillOrLoanNotice(inspectNotice.kind, inspectNotice.item.id);
                  setInspectNotice(null);
                  onShowToast?.('Discarded notice (will not reappear).');
                }}
                className="inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-2xl bg-[var(--rose-soft)] border border-[var(--rose)]/25 text-[var(--rose-text)] text-xs font-bold uppercase tracking-wider"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Discard
              </button>
              <button
                type="button"
                onClick={async () => {
                  void hapticTap();
                  await convertBillOrLoanToExpense(inspectNotice.kind, inspectNotice.item.id);
                  setInspectNotice(null);
                  onShowToast?.('Moved to monthly expenses.');
                }}
                className="neopop-btn inline-flex items-center justify-center gap-1.5 py-3 px-3 text-xs font-bold uppercase tracking-wider"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Move to Expense
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drill-down sheet for tapped Category Split tile or Repeat Merchant */}
      {drillFilter && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
          <div className="cred-panel-sharp w-full max-w-lg max-h-[82vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="eyebrow">{formatMonthLabel(viewMonthKey)}</div>
                <h3 className="font-display text-lg font-bold mt-0.5">
                  {drillFilter.kind === 'category'
                    ? drillFilter.label
                    : drillFilter.merchantName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDrillFilter(null)}
                className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="cred-panel divide-y divide-[var(--border)] overflow-hidden">
              {drillTransactions.length === 0 ? (
                <p className="p-4 text-xs text-[var(--text-faint)]">No matching transactions.</p>
              ) : (
                drillTransactions.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    source={tx.accountId ? sourceLookup.get(tx.accountId) : undefined}
                    dateMode="smart"
                    onSelect={(selected) => {
                      setDrillFilter(null);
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
