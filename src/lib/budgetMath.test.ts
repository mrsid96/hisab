import { describe, expect, it } from 'vitest';
import { calculateBudgetPulse, calculateSourceBreakdowns } from './budgetMath';
import { rupeesToPaise } from './finance/money';
import type { PaymentSource, Transaction } from './types';

const nowMs = new Date(2026, 11, 20, 22, 0).getTime(); // Dec 20, 2026 (31 days, 12 remaining incl today)

function makeTx(partial: Partial<Transaction> & { amountRupees?: number }): Transaction {
  const { amountRupees, ...rest } = partial;
  return {
    id: `tx_${Math.random()}`,
    amount: amountRupees !== undefined ? rupeesToPaise(amountRupees) : 10000,
    direction: 'debit',
    type: 'expense',
    isFixed: false,
    merchant: 'Test',
    rawMerchant: 'Test',
    category: 'food',
    accountId: 'HDFC-4821',
    bankName: 'HDFC',
    accountLast4: '4821',
    paymentRail: 'UPI',
    source: 'sms',
    rawMessageIds: ['sms_1'],
    transactionDate: nowMs,
    confirmedAt: nowMs,
    updatedAt: nowMs,
    ...rest,
  };
}

describe('budgetMath (canonical V2 ledger wrapper)', () => {
  it('excludes transfers and CC payments, subtracts refunds, and computes projections', () => {
    const txs: Transaction[] = [
      makeTx({ amountRupees: 5000, type: 'expense', accountId: 'ICICI-CC-9012', merchant: 'Swiggy' }),
      makeTx({ amountRupees: 15000, type: 'expense', isFixed: true, accountId: 'HDFC-4821', merchant: 'Rent' }),
      makeTx({ amountRupees: 5000, type: 'cc_payment', accountId: 'HDFC-4821' }),
      makeTx({ amountRupees: 500, direction: 'credit', type: 'refund', accountId: 'ICICI-CC-9012' }),
    ];

    const allIn = calculateBudgetPulse(txs, 35000, false, nowMs);
    expect(allIn.netTrackedSpend).toBe(19500);
    expect(allIn.transfersTotal).toBe(5000);
    expect(allIn.remainingBudget).toBe(15500);
    expect(allIn.daysRemaining).toBe(12);
    expect(allIn.safePerDay).toBe(Math.floor(15500 / 12));
    expect(allIn.projectedMonthEnd).toBe(Math.round((19500 / 20) * 31));

    const excludeFixed = calculateBudgetPulse(txs, 35000, true, nowMs);
    expect(excludeFixed.netTrackedSpend).toBe(4500);
  });

  it('tracks micro-spends, splits, and repeat merchants', () => {
    const txs: Transaction[] = [
      makeTx({ amountRupees: 65, merchant: 'Chai Point' }),
      makeTx({ amountRupees: 85, merchant: 'Chai Point' }),
      makeTx({ amountRupees: 1200, merchant: 'Dinner Club', vibe: 'split' }),
    ];

    const pulse = calculateBudgetPulse(txs, 31000, false, nowMs);
    expect(pulse.microSpendCount).toBe(2);
    expect(pulse.microSpendTotal).toBe(150);
    expect(pulse.splitTotal).toBe(1200);
    expect(pulse.recurringMerchants).toHaveLength(1);
    expect(pulse.recurringMerchants[0]).toEqual({ payee: 'Chai Point', count: 2, total: 150 });
  });

  it('aggregates net spent per bank account and credit card', () => {
    const sources: PaymentSource[] = [
      {
        sourceKey: 'HDFC-4821',
        bankName: 'HDFC',
        accountLast4: '4821',
        type: 'bank',
        nickname: 'HDFC Salary',
        monthlyLimit: 20000,
        color: '#10B981',
      },
      {
        sourceKey: 'ICICI-CC-9012',
        bankName: 'ICICI',
        accountLast4: '9012',
        type: 'credit_card',
        nickname: 'ICICI Amazon CC',
        monthlyLimit: 15000,
        color: '#38BDF8',
      },
    ];
    const txs: Transaction[] = [
      makeTx({ amountRupees: 1200, accountId: 'HDFC-4821' }),
      makeTx({ amountRupees: 3000, accountId: 'ICICI-CC-9012' }),
      makeTx({ amountRupees: 400, direction: 'credit', type: 'refund', accountId: 'ICICI-CC-9012' }),
      makeTx({ amountRupees: 3000, type: 'cc_payment', accountId: 'HDFC-4821' }),
    ];

    const breakdowns = calculateSourceBreakdowns(txs, sources, '2026-12');
    expect(breakdowns).toHaveLength(2);
    expect(breakdowns[0].sourceKey).toBe('ICICI-CC-9012');
    expect(breakdowns[0].netSpent).toBe(2600);
    expect(breakdowns[1].sourceKey).toBe('HDFC-4821');
    expect(breakdowns[1].netSpent).toBe(1200);
  });
});
