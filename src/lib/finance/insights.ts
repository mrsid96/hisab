import { eventCountsAsExpense, eventReducesExpense } from './classification';
import { paiseToRupees, rupeesToPaise, toDateKey } from './money';
import { detectRecurringCommitments, type RecurringCommitment } from './recurring';
import { calculateMonthlySpending } from './spending';
import type { PaymentSource, Transaction, TransactionCandidate } from '../types';

export interface RecurringMerchantInsight {
  payee: string;
  count: number;
  total: number; // rupees for UI display compatibility
}

export interface BudgetPulseSummary {
  monthKey: string;
  daysInMonth: number;
  dayOfMonth: number;
  daysRemaining: number;
  /** Values in integer paise */
  monthlyBudgetPaise: number;
  netTrackedSpendPaise: number;
  remainingBudgetPaise: number;
  safePerDayPaise: number;
  /** Values in rupees (rounded integer/decimal from paise) for existing UI formatting */
  monthlyBudget: number;
  variableSpend: number;
  fixedSpend: number;
  refundsTotal: number;
  transfersTotal: number;
  netTrackedSpend: number;
  grossSpendAll: number;
  remainingBudget: number;
  percentUsed: number;
  expectedPercentByToday: number;
  paceDeltaRupees: number;
  paceStatus: 'on_track' | 'watch' | 'over';
  safePerDay: number;
  dailyAverage: number;
  projectedMonthEnd: number;
  projectedDelta: number;
  underBudgetStreakDays: number;
  microSpendCount: number;
  microSpendTotal: number;
  splitTotal: number;
  recurringMerchants: RecurringMerchantInsight[];
  upcomingCommitments: RecurringCommitment[];
  todaySpend: number;
  lateNightSpend: number;
  impulseSpend: number;
  pendingCount: number;
}

export interface SourceBreakdown {
  sourceKey: string;
  label: string;
  bankName: string;
  accountLast4: string | null;
  type: PaymentSource['type'];
  color: string;
  monthlyLimit: number | null;
  spent: number;
  refunds: number;
  netSpent: number;
  txCount: number;
}

/**
 * Centralized calculation service operating strictly on canonical confirmed ledger transactions
 * and pending candidate count (pending candidates never inflate confirmed expenses).
 */
export function calculateBudgetPulseFromLedger(
  ledger: Transaction[],
  candidates: TransactionCandidate[],
  monthlyBudgetRupees: number,
  excludeFixedFromDailyPace: boolean,
  nowMs = Date.now(),
): BudgetPulseSummary {
  const now = new Date(nowMs);
  const year = now.getFullYear();
  const monthIdx = now.getMonth();
  const monthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const dayOfMonth = now.getDate();
  const daysRemaining = Math.max(1, daysInMonth - dayOfMonth + 1);

  const monthlyBudgetPaise = rupeesToPaise(monthlyBudgetRupees);
  const spending = calculateMonthlySpending(ledger, monthKey, excludeFixedFromDailyPace, nowMs);

  const pendingCount = candidates.filter((c) => c.status === 'pending').length;

  // Upcoming estimated commitments within the remaining days of the current month
  const allRecurring = detectRecurringCommitments(ledger);
  const monthEndMs = new Date(year, monthIdx + 1, 0, 23, 59, 59).getTime();
  const upcomingCommitments = allRecurring.filter(
    (r) => r.nextExpectedDate > nowMs && r.nextExpectedDate <= monthEndMs,
  );
  const plannedRemainingCommitmentsPaise = upcomingCommitments.reduce((sum, c) => {
    // Do not subtract again if already excluded as fixed or if not fixed-type
    if (excludeFixedFromDailyPace) return sum;
    return sum + c.averageAmountPaise;
  }, 0);

  const remainingBudgetPaise = monthlyBudgetPaise - spending.netTrackedSpendPaise;
  const availableDiscretionaryPaise = remainingBudgetPaise - plannedRemainingCommitmentsPaise;
  const safePerDayPaise = Math.max(
    0,
    Math.floor(Math.max(0, availableDiscretionaryPaise) / daysRemaining),
  );

  const percentUsed =
    monthlyBudgetPaise > 0
      ? Math.round((spending.netTrackedSpendPaise / monthlyBudgetPaise) * 100)
      : 0;
  const expectedPercentByToday = Math.round((dayOfMonth / daysInMonth) * 100);
  const expectedSpendByTodayPaise = Math.round((monthlyBudgetPaise * dayOfMonth) / daysInMonth);
  const paceDeltaPaise = spending.netTrackedSpendPaise - expectedSpendByTodayPaise;

  let paceStatus: 'on_track' | 'watch' | 'over' = 'on_track';
  if (
    spending.netTrackedSpendPaise > monthlyBudgetPaise ||
    paceDeltaPaise > monthlyBudgetPaise * 0.12
  ) {
    paceStatus = 'over';
  } else if (paceDeltaPaise > monthlyBudgetPaise * 0.04) {
    paceStatus = 'watch';
  }

  const dailyAveragePaise = Math.round(spending.netTrackedSpendPaise / Math.max(1, dayOfMonth));
  const projectedMonthEndPaise = Math.round(
    (spending.netTrackedSpendPaise / Math.max(1, dayOfMonth)) * daysInMonth,
  );
  const projectedDeltaPaise = projectedMonthEndPaise - monthlyBudgetPaise;

  // Daily variable totals for streak calculation (paise)
  const dailyVarPaise = new Map<string, number>();
  for (const tx of ledger) {
    if (toDateKey(tx.transactionDate).slice(0, 7) !== monthKey) continue;
    if (!eventCountsAsExpense(tx.type) || tx.isFixed) continue;
    const dk = toDateKey(tx.transactionDate);
    dailyVarPaise.set(dk, (dailyVarPaise.get(dk) || 0) + tx.amount);
  }

  const targetDailyPaise = Math.floor(monthlyBudgetPaise / daysInMonth);
  let underBudgetStreakDays = 0;
  if (ledger.some((t) => toDateKey(t.transactionDate).slice(0, 7) === monthKey)) {
    for (let offset = 0; offset < dayOfMonth; offset++) {
      const d = new Date(year, monthIdx, dayOfMonth - offset);
      const dk = toDateKey(d.getTime());
      if ((dailyVarPaise.get(dk) || 0) <= targetDailyPaise) {
        underBudgetStreakDays += 1;
      } else {
        break;
      }
    }
  }

  const merchantAgg = new Map<string, { payee: string; count: number; totalPaise: number }>();
  for (const tx of ledger) {
    if (toDateKey(tx.transactionDate).slice(0, 7) !== monthKey) continue;
    if (!eventCountsAsExpense(tx.type)) continue;
    const key = tx.merchant.trim().toLowerCase();
    if (!key || key === 'unknown merchant') continue;
    const prev = merchantAgg.get(key) || { payee: tx.merchant.trim(), count: 0, totalPaise: 0 };
    prev.count += 1;
    prev.totalPaise += tx.amount;
    merchantAgg.set(key, prev);
  }

  const recurringMerchants: RecurringMerchantInsight[] = Array.from(merchantAgg.values())
    .filter((m) => m.count >= 2)
    .sort((a, b) => b.totalPaise - a.totalPaise)
    .slice(0, 5)
    .map((m) => ({
      payee: m.payee,
      count: m.count,
      total: paiseToRupees(m.totalPaise),
    }));

  return {
    monthKey,
    daysInMonth,
    dayOfMonth,
    daysRemaining,
    monthlyBudgetPaise,
    netTrackedSpendPaise: spending.netTrackedSpendPaise,
    remainingBudgetPaise,
    safePerDayPaise,
    monthlyBudget: monthlyBudgetRupees,
    variableSpend: paiseToRupees(spending.variableSpendPaise),
    fixedSpend: paiseToRupees(spending.fixedSpendPaise),
    refundsTotal: paiseToRupees(spending.refundsPaise),
    transfersTotal: paiseToRupees(spending.transfersExcludedPaise + spending.cashWithdrawalsExcludedPaise),
    netTrackedSpend: paiseToRupees(spending.netTrackedSpendPaise),
    grossSpendAll: paiseToRupees(spending.grossSpendAllPaise),
    remainingBudget: paiseToRupees(remainingBudgetPaise),
    percentUsed,
    expectedPercentByToday,
    paceDeltaRupees: Math.round(paiseToRupees(paceDeltaPaise)),
    paceStatus,
    safePerDay: Math.floor(safePerDayPaise / 100),
    dailyAverage: Math.round(paiseToRupees(dailyAveragePaise)),
    projectedMonthEnd: Math.round(paiseToRupees(projectedMonthEndPaise)),
    projectedDelta: Math.round(paiseToRupees(projectedDeltaPaise)),
    underBudgetStreakDays,
    microSpendCount: spending.microSpendCount,
    microSpendTotal: paiseToRupees(spending.microSpendTotalPaise),
    splitTotal: paiseToRupees(spending.splitTotalPaise),
    recurringMerchants,
    upcomingCommitments,
    todaySpend: paiseToRupees(spending.todaySpendPaise),
    lateNightSpend: paiseToRupees(spending.lateNightSpendPaise),
    impulseSpend: paiseToRupees(spending.impulseSpendPaise),
    pendingCount,
  };
}

export function calculateSourceBreakdownsFromLedger(
  ledger: Transaction[],
  sources: PaymentSource[],
  monthKey: string,
): SourceBreakdown[] {
  const sourceMap = new Map<string, PaymentSource>(sources.map((s) => [s.sourceKey, s]));
  const totals = new Map<string, { spentPaise: number; refundsPaise: number; txCount: number }>();

  for (const tx of ledger) {
    if (toDateKey(tx.transactionDate).slice(0, 7) !== monthKey) continue;
    if (
      tx.type === 'failed' ||
      tx.type === 'transfer' ||
      tx.type === 'cc_payment' ||
      tx.type === 'cash_withdrawal' ||
      tx.type === 'income' ||
      tx.type === 'loan_disbursement'
    ) {
      continue;
    }

    const key = tx.accountId || 'UNKNOWN';
    const entry = totals.get(key) || { spentPaise: 0, refundsPaise: 0, txCount: 0 };
    if (eventReducesExpense(tx.type)) {
      entry.refundsPaise += tx.amount;
    } else if (eventCountsAsExpense(tx.type)) {
      entry.spentPaise += tx.amount;
    }
    entry.txCount += 1;
    totals.set(key, entry);
  }

  const allKeys = new Set<string>([...sourceMap.keys(), ...totals.keys()]);
  const list: SourceBreakdown[] = [];

  for (const key of allKeys) {
    if (key === 'UNKNOWN' && !totals.has(key)) continue;
    const meta = sourceMap.get(key);
    if (meta?.hidden) continue;
    const agg = totals.get(key) || { spentPaise: 0, refundsPaise: 0, txCount: 0 };
    const netPaise = Math.max(0, agg.spentPaise - agg.refundsPaise);
    const label =
      meta?.nickname ||
      (meta?.accountLast4
        ? `${meta.bankName} ${meta.type === 'credit_card' ? 'Card ' : ''}••${meta.accountLast4}`
        : key === 'UNKNOWN'
          ? 'Unassigned Account'
          : key);
    list.push({
      sourceKey: key,
      label,
      bankName: meta?.bankName || key.split('-')[0] || 'Bank',
      accountLast4: meta?.accountLast4 ?? null,
      type: meta?.type || (key.includes('-CC-') ? 'credit_card' : 'bank'),
      color: meta?.color || '#34D399',
      monthlyLimit: meta?.monthlyLimit ?? null,
      spent: paiseToRupees(agg.spentPaise),
      refunds: paiseToRupees(agg.refundsPaise),
      netSpent: paiseToRupees(netPaise),
      txCount: agg.txCount,
    });
  }

  return list.sort((a, b) => b.netSpent - a.netSpent);
}
