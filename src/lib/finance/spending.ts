import { eventCountsAsExpense, eventReducesExpense } from './classification';
import { toDateKey } from './money';
import type { CategoryId, Transaction } from '../types';

export interface MonthlySpendingSummary {
  monthKey: string;
  /** Integer paise */
  variableSpendPaise: number;
  fixedSpendPaise: number;
  refundsPaise: number;
  transfersExcludedPaise: number;
  cashWithdrawalsExcludedPaise: number;
  netTrackedSpendPaise: number;
  grossSpendAllPaise: number;
  todaySpendPaise: number;
  lateNightSpendPaise: number;
  impulseSpendPaise: number;
  splitTotalPaise: number;
  microSpendCount: number;
  microSpendTotalPaise: number;
  categoryTotalsPaise: Map<CategoryId, number>;
}

/**
 * Computes monthly spending strictly from canonical confirmed ledger transactions.
 * All monetary outputs are integer paise.
 */
export function calculateMonthlySpending(
  ledger: Transaction[],
  monthKey: string,
  excludeFixedFromDailyPace: boolean,
  nowMs = Date.now(),
): MonthlySpendingSummary {
  const todayKey = toDateKey(nowMs);
  const categoryTotalsPaise = new Map<CategoryId, number>();

  let variableSpendPaise = 0;
  let fixedSpendPaise = 0;
  let refundsPaise = 0;
  let transfersExcludedPaise = 0;
  let cashWithdrawalsExcludedPaise = 0;
  let todaySpendPaise = 0;
  let lateNightSpendPaise = 0;
  let impulseSpendPaise = 0;
  let splitTotalPaise = 0;
  let microSpendCount = 0;
  let microSpendTotalPaise = 0;

  // Track reversals linked to specific transactions so we only subtract once
  const linkedRefundTotals = new Map<string, number>();
  for (const tx of ledger) {
    if (eventReducesExpense(tx.type) && tx.linkedTransactionId) {
      linkedRefundTotals.set(
        tx.linkedTransactionId,
        (linkedRefundTotals.get(tx.linkedTransactionId) || 0) + tx.amount,
      );
    }
  }

  for (const tx of ledger) {
    const txMonth = toDateKey(tx.transactionDate).slice(0, 7);
    if (txMonth !== monthKey) continue;

    if (tx.type === 'failed') continue;

    if (tx.type === 'transfer' || tx.type === 'cc_payment' || tx.type === 'emi_principal') {
      transfersExcludedPaise += tx.amount;
      continue;
    }

    if (tx.type === 'cash_withdrawal') {
      cashWithdrawalsExcludedPaise += tx.amount;
      continue;
    }

    if (eventReducesExpense(tx.type)) {
      refundsPaise += tx.amount;
      if (toDateKey(tx.transactionDate) === todayKey) {
        todaySpendPaise -= tx.amount;
      }
      if (tx.category) {
        categoryTotalsPaise.set(
          tx.category,
          Math.max(0, (categoryTotalsPaise.get(tx.category) || 0) - tx.amount),
        );
      }
      continue;
    }

    if (!eventCountsAsExpense(tx.type)) {
      continue;
    }

    const isFixed = Boolean(tx.isFixed);
    if (isFixed) {
      fixedSpendPaise += tx.amount;
    } else {
      variableSpendPaise += tx.amount;
    }

    if (toDateKey(tx.transactionDate) === todayKey) {
      if (!excludeFixedFromDailyPace || !isFixed) {
        todaySpendPaise += tx.amount;
      }
    }

    if (tx.isLateNight) lateNightSpendPaise += tx.amount;
    if (tx.vibe === 'impulse') impulseSpendPaise += tx.amount;
    if (tx.vibe === 'split') splitTotalPaise += tx.amount;
    if (tx.amount <= 15000) {
      // <= ₹150 in paise
      microSpendCount += 1;
      microSpendTotalPaise += tx.amount;
    }

    if (tx.splits && tx.splits.length > 0) {
      for (const s of tx.splits) {
        categoryTotalsPaise.set(s.category, (categoryTotalsPaise.get(s.category) || 0) + s.amount);
      }
    } else {
      categoryTotalsPaise.set(tx.category, (categoryTotalsPaise.get(tx.category) || 0) + tx.amount);
    }
  }

  const grossSpendAllPaise = Math.max(0, variableSpendPaise + fixedSpendPaise - refundsPaise);
  const netTrackedSpendPaise = excludeFixedFromDailyPace
    ? Math.max(0, variableSpendPaise - refundsPaise)
    : grossSpendAllPaise;

  return {
    monthKey,
    variableSpendPaise,
    fixedSpendPaise,
    refundsPaise,
    transfersExcludedPaise,
    cashWithdrawalsExcludedPaise,
    netTrackedSpendPaise,
    grossSpendAllPaise,
    todaySpendPaise: Math.max(0, todaySpendPaise),
    lateNightSpendPaise,
    impulseSpendPaise,
    splitTotalPaise,
    microSpendCount,
    microSpendTotalPaise,
    categoryTotalsPaise,
  };
}
