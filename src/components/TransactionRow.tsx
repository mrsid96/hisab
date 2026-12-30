import { ArrowDownLeft } from 'lucide-react';
import { CATEGORY_MAP } from '../lib/categories';
import { isCreditTransaction, isExcludedTransaction } from '../lib/finance/display';
import { formatPaise, toDateKey } from '../lib/finance/money';
import { hapticTap } from '../lib/haptics';
import type { PaymentSource, Transaction } from '../lib/types';

interface Props {
  tx: Transaction;
  source?: PaymentSource;
  dateMode?: 'smart' | 'time';
  onSelect: (tx: Transaction) => void;
}

export function TransactionRow({ tx, source, dateMode = 'time', onSelect }: Props) {
  const cat = CATEGORY_MAP[tx.category] || CATEGORY_MAP.other;
  const isCredit = isCreditTransaction(tx);
  const isExcluded = isExcludedTransaction(tx);

  let subTime: string;
  if (dateMode === 'smart') {
    const todayKey = toDateKey(Date.now());
    const txKey = toDateKey(tx.transactionDate);
    subTime =
      txKey === todayKey
        ? new Date(tx.transactionDate).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })
        : new Date(tx.transactionDate).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
          });
  } else {
    subTime = new Date(tx.transactionDate).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  return (
    <button
      type="button"
      onClick={() => {
        void hapticTap();
        onSelect(tx);
      }}
      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-tint)]/60 transition"
    >
      <div className="flex items-center gap-3 min-w-0">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: isCredit ? 'var(--accent)' : cat.color }}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold truncate">{tx.merchant}</span>
            {tx.splits && tx.splits.length > 1 && (
              <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-[var(--surface-tint)] text-[var(--text-muted)]">
                Split
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--text-faint)] truncate mt-0.5">
            {source?.nickname || tx.accountId || 'Manual'} · {cat.shortLabel}
            {tx.type === 'cash_withdrawal'
              ? ' · ATM Transfer'
              : tx.type === 'cc_payment'
                ? ' · CC Bill'
                : tx.type === 'emi_principal'
                  ? ' · Loan EMI'
                  : isExcluded
                    ? ' · Excluded'
                    : ''}
          </div>
        </div>
      </div>

      <div className="text-right shrink-0">
        <div
          className={`font-display text-[15px] font-bold tabular-nums flex items-center justify-end gap-0.5 ${
            isCredit
              ? 'text-[var(--accent-text)]'
              : isExcluded
                ? 'text-[var(--text-faint)] line-through'
                : ''
          }`}
        >
          {isCredit && <ArrowDownLeft className="w-3.5 h-3.5" />}
          {formatPaise(tx.amount)}
        </div>
        <div className="font-mono-card text-[10px] text-[var(--text-faint)]">{subTime}</div>
      </div>
    </button>
  );
}
