import {
  calculateBudgetPulseFromLedger,
  calculateSourceBreakdownsFromLedger,
  type BudgetPulseSummary,
  type RecurringMerchantInsight,
  type SourceBreakdown,
} from './finance/insights';
import { formatPaise, rupeesToPaise, toDateKey, toMonthKey } from './finance/money';
import type { PaymentSource, Transaction, TransactionCandidate } from './types';

export type { BudgetPulseSummary, RecurringMerchantInsight, SourceBreakdown };
export { toDateKey, toMonthKey, calculateBudgetPulseFromLedger, calculateSourceBreakdownsFromLedger };

export function formatRupees(amount: number, compact = false): string {
  return formatPaise(rupeesToPaise(amount), compact);
}

export function calculateBudgetPulse(
  ledger: Transaction[],
  monthlyBudget: number,
  excludeFixedFromDailyPace: boolean,
  nowMs = Date.now(),
  candidates: TransactionCandidate[] = [],
): BudgetPulseSummary {
  return calculateBudgetPulseFromLedger(
    ledger,
    candidates,
    monthlyBudget,
    excludeFixedFromDailyPace,
    nowMs,
  );
}

export function calculateSourceBreakdowns(
  ledger: Transaction[],
  sources: PaymentSource[],
  monthKey: string,
): SourceBreakdown[] {
  return calculateSourceBreakdownsFromLedger(ledger, sources, monthKey);
}
