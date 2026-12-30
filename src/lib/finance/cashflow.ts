import { eventCountsAsExpense, eventCountsAsIncome, eventReducesExpense } from './classification';
import { toDateKey } from './money';
import type { Transaction } from '../types';

export interface MonthlyCashflowSummary {
  monthKey: string;
  incomePaise: number;
  cashbackPaise: number;
  loanDisbursementPaise: number;
  expenseOutflowPaise: number;
  refundInflowPaise: number;
  netCashflowPaise: number;
}

/**
 * Separates earned income from cashback, loan disbursements, refunds, and transfers.
 */
export function calculateMonthlyCashflow(
  ledger: Transaction[],
  monthKey: string,
): MonthlyCashflowSummary {
  let incomePaise = 0;
  let cashbackPaise = 0;
  let loanDisbursementPaise = 0;
  let expenseOutflowPaise = 0;
  let refundInflowPaise = 0;

  for (const tx of ledger) {
    if (toDateKey(tx.transactionDate).slice(0, 7) !== monthKey) continue;
    if (tx.type === 'failed') continue;

    if (eventCountsAsIncome(tx.type)) {
      incomePaise += tx.amount;
    } else if (tx.type === 'cashback') {
      cashbackPaise += tx.amount;
    } else if (tx.type === 'loan_disbursement') {
      loanDisbursementPaise += tx.amount;
    } else if (eventReducesExpense(tx.type)) {
      refundInflowPaise += tx.amount;
    } else if (eventCountsAsExpense(tx.type)) {
      expenseOutflowPaise += tx.amount;
    }
  }

  return {
    monthKey,
    incomePaise,
    cashbackPaise,
    loanDisbursementPaise,
    expenseOutflowPaise,
    refundInflowPaise,
    netCashflowPaise: incomePaise + cashbackPaise + refundInflowPaise - expenseOutflowPaise,
  };
}
