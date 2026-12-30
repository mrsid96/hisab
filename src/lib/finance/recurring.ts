import { eventCountsAsExpense, normalizeMerchantToken } from './classification';
import type { PaymentRail, Transaction } from '../types';

export type RecurrenceFrequency = 'weekly' | 'monthly' | 'quarterly' | 'annual';

export interface RecurringCommitment {
  key: string;
  merchant: string;
  averageAmountPaise: number;
  frequency: RecurrenceFrequency;
  occurrences: number;
  lastDate: number;
  nextExpectedDate: number;
  accountId?: string;
  paymentRail?: PaymentRail;
  isEstimated: true;
}

export function detectRecurringCommitments(ledger: Transaction[]): RecurringCommitment[] {
  const groups = new Map<string, Transaction[]>();

  for (const tx of ledger) {
    if (!eventCountsAsExpense(tx.type) && tx.type !== 'emi_principal') continue;
    const norm = normalizeMerchantToken(tx.merchant);
    if (!norm || norm === 'unknown merchant') continue;
    const key = `${norm}::${tx.accountId || ''}`;
    const list = groups.get(key) || [];
    list.push(tx);
    groups.set(key, list);
  }

  const results: RecurringCommitment[] = [];

  for (const [key, txs] of groups.entries()) {
    if (txs.length < 2) continue;
    const sorted = [...txs].sort((a, b) => a.transactionDate - b.transactionDate);
    const gapsDays: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      gapsDays.push((sorted[i].transactionDate - sorted[i - 1].transactionDate) / 86_400_000);
    }
    const avgGap = gapsDays.reduce((a, b) => a + b, 0) / gapsDays.length;

    let frequency: RecurrenceFrequency | null = null;
    let stepDays = 30;
    if (avgGap >= 5 && avgGap <= 9) {
      frequency = 'weekly';
      stepDays = 7;
    } else if (avgGap >= 25 && avgGap <= 35) {
      frequency = 'monthly';
      stepDays = 30;
    } else if (avgGap >= 80 && avgGap <= 100) {
      frequency = 'quarterly';
      stepDays = 90;
    } else if (avgGap >= 350 && avgGap <= 380) {
      frequency = 'annual';
      stepDays = 365;
    }

    if (!frequency) continue;

    const avgAmt = Math.round(
      sorted.reduce((sum, t) => sum + t.amount, 0) / sorted.length,
    );
    const maxVariance = sorted.every((t) => Math.abs(t.amount - avgAmt) <= Math.max(5000, avgAmt * 0.15));
    if (!maxVariance) continue;

    const last = sorted[sorted.length - 1];
    results.push({
      key,
      merchant: last.merchant,
      averageAmountPaise: avgAmt,
      frequency,
      occurrences: sorted.length,
      lastDate: last.transactionDate,
      nextExpectedDate: last.transactionDate + stepDays * 86_400_000,
      accountId: last.accountId,
      paymentRail: last.paymentRail,
      isEstimated: true,
    });
  }

  return results.sort((a, b) => a.nextExpectedDate - b.nextExpectedDate);
}
