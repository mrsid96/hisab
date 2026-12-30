import { eventCountsAsIncome, eventReducesExpense } from './classification';
import type { PaymentSource, Transaction } from '../types';

export function isCreditTransaction(tx: Pick<Transaction, 'type' | 'direction'>): boolean {
  return (
    eventReducesExpense(tx.type) ||
    eventCountsAsIncome(tx.type) ||
    tx.type === 'cashback' ||
    tx.direction === 'credit'
  );
}

export function isExcludedTransaction(tx: Pick<Transaction, 'type'>): boolean {
  return (
    tx.type === 'transfer' ||
    tx.type === 'cc_payment' ||
    tx.type === 'cash_withdrawal' ||
    tx.type === 'emi_principal'
  );
}

export function shiftMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string, style: 'short' | 'long' = 'short'): string {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
    month: style,
    year: 'numeric',
  });
}

export function buildSourceMap(sources: PaymentSource[]): Map<string, PaymentSource> {
  return new Map(sources.map((s) => [s.sourceKey, s]));
}
