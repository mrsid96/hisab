import { eventCountsAsExpense, eventReducesExpense } from './classification';
import { toDateKey } from './money';
import type { PaymentSource, Transaction } from '../types';

export interface AccountBalanceSummary {
  sourceKey: string;
  label: string;
  type: PaymentSource['type'];
  calculatedBalancePaise: number;
  extractedBalancePaise: number | null;
  creditsPaise: number;
  debitsPaise: number;
}

export interface CreditCardIntelligence {
  sourceKey: string;
  label: string;
  unbilledSpendPaise: number;
  refundsPaise: number;
  paymentsSettledPaise: number;
  estimatedOutstandingPaise: number;
  extractedLimitPaise: number | null;
  utilizationPct: number | null;
}

export interface CashHoldingsSummary {
  withdrawnPaise: number;
  cashSpentPaise: number;
  cashInHandPaise: number;
}

export function calculateCashHoldings(ledger: Transaction[]): CashHoldingsSummary {
  let withdrawnPaise = 0;
  let cashSpentPaise = 0;

  for (const tx of ledger) {
    if (tx.type === 'cash_withdrawal') {
      withdrawnPaise += tx.amount;
    } else if (
      eventCountsAsExpense(tx.type) &&
      (tx.paymentRail === 'Cash' || tx.accountId === 'CASH-WALLET')
    ) {
      cashSpentPaise += tx.amount;
    }
  }

  return {
    withdrawnPaise,
    cashSpentPaise,
    cashInHandPaise: Math.max(0, withdrawnPaise - cashSpentPaise),
  };
}

export function calculateAccountBalances(
  ledger: Transaction[],
  sources: PaymentSource[],
): AccountBalanceSummary[] {
  const map = new Map<string, { credits: number; debits: number }>();

  for (const tx of ledger) {
    if (tx.type === 'failed' || !tx.accountId) continue;
    const entry = map.get(tx.accountId) || { credits: 0, debits: 0 };
    if (tx.direction === 'credit') {
      entry.credits += tx.amount;
    } else {
      entry.debits += tx.amount;
    }
    map.set(tx.accountId, entry);
  }

  return sources
    .filter((s) => !s.hidden && s.type !== 'credit_card')
    .map((s) => {
      const agg = map.get(s.sourceKey) || { credits: 0, debits: 0 };
      const opening = s.openingBalancePaise || 0;
      return {
        sourceKey: s.sourceKey,
        label: s.nickname,
        type: s.type,
        calculatedBalancePaise: opening + agg.credits - agg.debits,
        extractedBalancePaise: s.extractedBalancePaise ?? null,
        creditsPaise: agg.credits,
        debitsPaise: agg.debits,
      };
    });
}

export function calculateCreditCardIntelligence(
  ledger: Transaction[],
  sources: PaymentSource[],
  monthKey?: string,
): CreditCardIntelligence[] {
  return sources
    .filter((s) => !s.hidden && s.type === 'credit_card')
    .map((card) => {
      let unbilledSpendPaise = 0;
      let refundsPaise = 0;
      let paymentsSettledPaise = 0;

      for (const tx of ledger) {
        if (tx.type === 'failed') continue;
        if (monthKey && toDateKey(tx.transactionDate).slice(0, 7) !== monthKey) continue;

        if (tx.accountId === card.sourceKey) {
          if (eventReducesExpense(tx.type)) {
            refundsPaise += tx.amount;
          } else if (tx.type === 'cc_payment') {
            paymentsSettledPaise += tx.amount;
          } else if (eventCountsAsExpense(tx.type)) {
            unbilledSpendPaise += tx.amount;
          }
        } else if (
          tx.type === 'cc_payment' &&
          card.bankName &&
          tx.merchant.toLowerCase().includes(card.bankName.toLowerCase())
        ) {
          paymentsSettledPaise += tx.amount;
        }
      }

      const estimatedOutstandingPaise = Math.max(
        0,
        unbilledSpendPaise - refundsPaise - paymentsSettledPaise,
      );
      const limit = card.extractedLimitPaise ?? null;
      const utilizationPct =
        limit && limit > 0 ? Math.min(100, Math.round((estimatedOutstandingPaise / limit) * 100)) : null;

      return {
        sourceKey: card.sourceKey,
        label: card.nickname,
        unbilledSpendPaise,
        refundsPaise,
        paymentsSettledPaise,
        estimatedOutstandingPaise,
        extractedLimitPaise: limit,
        utilizationPct,
      };
    });
}
