import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import { addManualLedgerTransaction } from '../lib/finance/ledger';
import { rupeesToPaise } from '../lib/finance/money';
import { hapticConfirm } from '../lib/haptics';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';
import { CustomSelect } from './CustomSelect';
import type { CategoryId, FinancialEventType, PaymentSource } from '../lib/types';

interface Props {
  sources: PaymentSource[];
  initialDateMs?: number;
  onClose: () => void;
}

const MANUAL_TYPES: Array<{ id: FinancialEventType; label: string; direction: 'debit' | 'credit' }> = [
  { id: 'expense', label: 'Expense', direction: 'debit' },
  { id: 'income', label: 'Income', direction: 'credit' },
  { id: 'transfer', label: 'Transfer', direction: 'debit' },
  { id: 'refund', label: 'Refund', direction: 'credit' },
];

export function ManualEntryModal({ sources, initialDateMs, onClose }: Props) {
  useBodyScrollLock(true);
  useModalBackHandler(true, onClose);
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState<CategoryId>('food');
  const [accountId, setAccountId] = useState('CASH-WALLET');
  const [eventType, setEventType] = useState<FinancialEventType>('expense');
  const [isFixed, setIsFixed] = useState(false);
  const [note, setNote] = useState('');
  const [splitCategory, setSplitCategory] = useState<CategoryId | ''>('');
  const [splitAmount, setSplitAmount] = useState('');

  const selectedMeta = MANUAL_TYPES.find((t) => t.id === eventType) || MANUAL_TYPES[0];

  const handleAdd = async () => {
    const val = Number.parseFloat(amount);
    if (!Number.isFinite(val) || val <= 0) return;

    void hapticConfirm();
    const totalPaise = rupeesToPaise(val);
    const secondPaise = splitCategory ? rupeesToPaise(Number.parseFloat(splitAmount) || 0) : 0;
    const splits =
      splitCategory && secondPaise > 0 && secondPaise < totalPaise
        ? [
            { category, amount: totalPaise - secondPaise },
            { category: splitCategory, amount: secondPaise },
          ]
        : undefined;

    await addManualLedgerTransaction({
      amountRupees: val,
      merchant: merchant.trim() || `${selectedMeta.label} (${accountId === 'CASH-WALLET' ? 'Cash' : accountId})`,
      direction: selectedMeta.direction,
      type: eventType,
      category:
        eventType === 'income'
          ? 'income'
          : eventType === 'transfer'
            ? 'transfers'
            : category,
      accountId,
      isFixed,
      note,
      transactionDate: initialDateMs,
      splits,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
      <div className="cred-panel-sharp w-full max-w-md max-h-[90vh] overflow-y-auto overflow-x-hidden rounded-b-none sm:rounded-b-[20px] p-5 space-y-4 animate-sheet">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">Manual Entry</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {MANUAL_TYPES.map((t) => {
            const active = eventType === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setEventType(t.id)}
                className={`py-2 rounded-xl text-xs font-bold border transition ${
                  active
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)]'
                    : 'border-[var(--border)] bg-[var(--surface-tint)] text-[var(--text-muted)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 hisab-input px-4 py-3">
          <span className="font-display text-lg font-bold text-[var(--gold)]">₹</span>
          <input
            type="number"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="250"
            className="w-full bg-transparent font-display text-2xl font-extrabold tabular-nums focus:outline-none"
          />
        </div>

        <input
          type="text"
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          placeholder="Description / Merchant (e.g., Chai, Salary, Dinner)"
          className="hisab-input w-full px-3.5 py-2.5"
        />

        <div className="grid grid-cols-2 gap-2">
          <CustomSelect
            value={accountId}
            onChange={(val) => setAccountId(val)}
            sheetTitle="Account / Wallet"
            options={[
              { value: 'CASH-WALLET', label: 'Cash Wallet', sub: 'Offline cash' },
              ...sources
                .filter((s) => s.sourceKey !== 'CASH-WALLET')
                .map((s) => ({
                  value: s.sourceKey,
                  label: s.nickname,
                  sub: s.sourceKey,
                })),
            ]}
            className="px-3 py-2 text-xs"
          />
          <CustomSelect
            value={isFixed ? 'fixed' : 'variable'}
            onChange={(val) => setIsFixed(val === 'fixed')}
            sheetTitle="Budget Classification"
            options={[
              { value: 'variable', label: 'Daily Variable' },
              { value: 'fixed', label: 'Fixed Bill / EMI' },
            ]}
            className="px-3 py-2 text-xs"
          />
        </div>

        {eventType === 'expense' && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.filter((c) => c.id !== 'transfers' && c.id !== 'income').map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                    category === c.id
                      ? 'text-[#0B0C0F]'
                      : 'bg-[var(--surface-tint)] text-[var(--text-muted)] border border-[var(--border)]'
                  }`}
                  style={category === c.id ? { backgroundColor: c.color } : undefined}
                >
                  {c.shortLabel}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <CustomSelect
                value={splitCategory}
                onChange={(val) => setSplitCategory(val as CategoryId | '')}
                sheetTitle="Split 2nd Category"
                options={[
                  { value: '', label: 'No category split' },
                  ...CATEGORIES.filter((c) => c.id !== 'transfers' && c.id !== 'income').map((c) => ({
                    value: c.id,
                    label: `Split with: ${c.shortLabel}`,
                  })),
                ]}
                className="px-2.5 py-2 text-xs"
              />
              {splitCategory && (
                <input
                  type="number"
                  value={splitAmount}
                  onChange={(e) => setSplitAmount(e.target.value)}
                  placeholder="2nd part ₹"
                  className="hisab-input px-2.5 py-2 text-xs tabular-nums"
                />
              )}
            </div>
          </>
        )}

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          className="hisab-input w-full px-3.5 py-2 text-xs"
        />

        <button
          type="button"
          onClick={() => void handleAdd()}
          className="neopop-btn-accent w-full inline-flex items-center justify-center gap-2 py-3.5 font-bold text-xs uppercase tracking-wider"
        >
          <Check className="w-4 h-4" />
          Confirm to Ledger
        </button>
      </div>
    </div>
  );
}
