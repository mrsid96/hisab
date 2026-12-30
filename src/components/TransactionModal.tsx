import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeftRight, Check, ChevronDown, CreditCard, History, Landmark, MessageSquareText, Trash2, X } from 'lucide-react';
import { CATEGORIES, VIBE_OPTIONS } from '../lib/categories';
import { db } from '../lib/db';
import {
  convertLedgerTxToBillOrLoan,
  deleteLedgerTransaction,
  editLedgerTransaction,
} from '../lib/finance/ledger';
import { formatPaise, paiseToRupees, rupeesToPaise } from '../lib/finance/money';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';
import { CustomSelect } from './CustomSelect';
import { ToggleSwitch } from './ToggleSwitch';
import type {
  CategoryId,
  FinancialEventType,
  PaymentSource,
  Transaction,
  VibeTag,
} from '../lib/types';

interface Props {
  transaction: Transaction;
  sources: PaymentSource[];
  onClose: () => void;
}

const EVENT_TYPE_OPTIONS: Array<{ id: FinancialEventType; label: string }> = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'refund', label: 'Refund' },
  { id: 'cashback', label: 'Cashback' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'cc_payment', label: 'CC Bill' },
  { id: 'cash_withdrawal', label: 'ATM Cash' },
  { id: 'emi_principal', label: 'EMI Principal' },
  { id: 'emi_interest', label: 'EMI Interest' },
];

export function TransactionModal({ transaction, sources, onClose }: Props) {
  useBodyScrollLock(true);
  useModalBackHandler(true, onClose);
  const [merchant, setMerchant] = useState(transaction.merchant);
  const [amountRupees, setAmountRupees] = useState(String(paiseToRupees(transaction.amount)));
  const [category, setCategory] = useState<CategoryId>(transaction.category);
  const [eventType, setEventType] = useState<FinancialEventType>(transaction.type);
  const [isFixed, setIsFixed] = useState(Boolean(transaction.isFixed));
  const [vibe, setVibe] = useState<VibeTag>(transaction.vibe ?? null);
  const [accountId, setAccountId] = useState(transaction.accountId || '');
  const [note, setNote] = useState(transaction.note || '');
  const [rememberRule, setRememberRule] = useState(false);
  const [showRawSms, setShowRawSms] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [classificationOpen, setClassificationOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const selectedCategoryMeta = CATEGORIES.find((c) => c.id === category);
  const selectedEventLabel =
    EVENT_TYPE_OPTIONS.find((k) => k.id === eventType)?.label || eventType;
  const selectedVibeMeta = VIBE_OPTIONS.find((v) => v.id === vibe);
  const extrasSummaryParts: string[] = [];
  if (isFixed) extrasSummaryParts.push('Fixed Bill');
  if (selectedVibeMeta) extrasSummaryParts.push(selectedVibeMeta.label);
  if (note.trim()) extrasSummaryParts.push('Note');
  const extrasSummary = extrasSummaryParts.length > 0 ? extrasSummaryParts.join(' · ') : 'Optional';

  const rawEvidence = useLiveQuery(
    async () => {
      if (!transaction.rawMessageIds?.length) return [];
      const rows = await db.rawMessages.bulkGet(transaction.rawMessageIds);
      return rows.filter((r): r is NonNullable<typeof r> => Boolean(r));
    },
    [transaction.id],
  ) ?? [];

  const auditEvents = useLiveQuery(
    async () => {
      const list = await db.events.where('transactionId').equals(transaction.id).toArray();
      return list.sort((a, b) => b.createdAt - a.createdAt);
    },
    [transaction.id],
  ) ?? [];

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedAmount = Number.parseFloat(amountRupees);
      const nextPaise =
        Number.isFinite(parsedAmount) && parsedAmount > 0
          ? rupeesToPaise(parsedAmount)
          : transaction.amount;

      await editLedgerTransaction(
        transaction.id,
        {
          merchant: merchant.trim() || transaction.merchant,
          amount: nextPaise,
          category,
          type: eventType,
          isFixed,
          vibe,
          accountId: accountId || transaction.accountId,
          note: note.trim(),
        },
        rememberRule,
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleMoveToType = async (
    nextType: 'expense' | 'cc_payment' | 'emi_principal',
    nextCategory: CategoryId,
  ) => {
    setSaving(true);
    try {
      if (nextType === 'cc_payment') {
        await convertLedgerTxToBillOrLoan(transaction.id, 'cc');
      } else if (nextType === 'emi_principal') {
        await convertLedgerTxToBillOrLoan(transaction.id, 'loan');
      } else {
        await editLedgerTransaction(
          transaction.id,
          {
            merchant: merchant.trim() || transaction.merchant,
            type: nextType,
            category: nextCategory,
            isFixed: false,
            accountId: accountId || transaction.accountId,
            note: note.trim(),
          },
          rememberRule,
        );
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await deleteLedgerTransaction(transaction.id);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center">
      <div className="cred-panel-sharp w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-b-none sm:rounded-b-[20px] animate-sheet">
        {/* Sticky Top Header with Delete icon next to Close */}
        <div className="shrink-0 px-5 pt-5 pb-3 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div>
            <p className="font-mono-card text-[11px] text-[var(--text-muted)]">
              {new Date(transaction.transactionDate).toLocaleString('en-IN', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })}{' '}
              · {transaction.paymentRail || 'Other'} · {transaction.source.toUpperCase()}
            </p>
            <h3 className="font-display text-2xl font-extrabold tabular-nums mt-0.5">
              {transaction.direction === 'credit' ? '+' : ''}
              {formatPaise(transaction.amount)}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={handleDelete}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center bg-[var(--rose-soft)] border border-[var(--rose)]/30 text-[var(--rose-text)] disabled:opacity-60"
              aria-label="Delete transaction"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center bg-[var(--surface-tint)] border border-[var(--border)] text-[var(--text-muted)]"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Middle Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-5 space-y-4">

        {/* Core Transaction Details Card */}
        <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] p-3.5 space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block eyebrow mb-1.5">Merchant / Payee</label>
              <input
                type="text"
                value={merchant}
                onChange={(e) => {
                  setMerchant(e.target.value);
                  if (e.target.value.trim() !== transaction.merchant) {
                    setRememberRule(true);
                  }
                }}
                className="hisab-input w-full px-3.5 py-2.5 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block eyebrow mb-1.5">Amount (₹)</label>
              <input
                type="number"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="hisab-input w-full px-3 py-2.5 text-sm font-display font-bold tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block eyebrow mb-1.5">Account / Card</label>
            <CustomSelect
              value={accountId}
              onChange={(val) => setAccountId(val)}
              sheetTitle="Account / Card"
              options={[
                ...sources.map((s) => ({
                  value: s.sourceKey,
                  label: s.nickname,
                  sub: s.sourceKey,
                })),
                ...(accountId && !sources.some((s) => s.sourceKey === accountId)
                  ? [{ value: accountId, label: accountId }]
                  : []),
              ]}
              className="px-3 py-2.5 text-sm"
            />
          </div>
        </div>

        {/* Unified Collapsible Properties Card */}
        <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden">
          {/* Category */}
          <div>
            <button
              type="button"
              onClick={() => setCategoryOpen((o) => !o)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--surface-tint)]/40 transition"
              aria-expanded={categoryOpen}
            >
              <span className="text-xs font-semibold text-[var(--text-muted)]">Category</span>
              <span className="inline-flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)] truncate">
                  {selectedCategoryMeta && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: selectedCategoryMeta.color }}
                    />
                  )}
                  {selectedCategoryMeta?.shortLabel || category}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-faint)] transition-transform duration-200 ${
                    categoryOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {categoryOpen && (
              <div className="p-3.5 flex flex-wrap gap-1.5 bg-[var(--surface-tint)]/40 border-t border-[var(--border)]/60">
                {CATEGORIES.map((c) => {
                  const active = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCategory(c.id)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                        active
                          ? 'text-[#0B0C0F]'
                          : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                      }`}
                      style={active ? { backgroundColor: c.color } : undefined}
                    >
                      {c.shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Financial Classification */}
          <div>
            <button
              type="button"
              onClick={() => setClassificationOpen((o) => !o)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--surface-tint)]/40 transition"
              aria-expanded={classificationOpen}
            >
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Financial Classification
              </span>
              <span className="inline-flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-[var(--gold-text)] truncate">
                  {selectedEventLabel}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-faint)] transition-transform duration-200 ${
                    classificationOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {classificationOpen && (
              <div className="p-3.5 flex flex-wrap gap-1.5 bg-[var(--surface-tint)]/40 border-t border-[var(--border)]/60">
                {EVENT_TYPE_OPTIONS.map((k) => {
                  const active = eventType === k.id;
                  return (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => setEventType(k.id)}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition ${
                        active
                          ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold-text)]'
                          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {k.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fixed Bill, Tags & Note */}
          <div>
            <button
              type="button"
              onClick={() => setExtrasOpen((o) => !o)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--surface-tint)]/40 transition"
              aria-expanded={extrasOpen}
            >
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Fixed Bill, Tags &amp; Note
              </span>
              <span className="inline-flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-[var(--text)] truncate">
                  {extrasSummary}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-faint)] transition-transform duration-200 ${
                    extrasOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>
            {extrasOpen && (
              <div className="p-3.5 space-y-3 bg-[var(--surface-tint)]/40 border-t border-[var(--border)]/60">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                  <span className="text-xs text-[var(--text-muted)]">
                    Count as Fixed Bill (Rent/EMI)
                  </span>
                  <ToggleSwitch checked={isFixed} onChange={setIsFixed} label="Fixed bill" />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {VIBE_OPTIONS.map((v) => {
                    const active = vibe === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setVibe(active ? null : v.id)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                          active
                            ? 'text-[#0B0C0F]'
                            : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                        }`}
                        style={active ? { backgroundColor: v.color } : undefined}
                      >
                        {v.label}
                      </button>
                    );
                  })}
                </div>

                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="hisab-input w-full px-3.5 py-2 text-sm"
                  placeholder="Add a note (optional)"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-tint)]">
          <span className="text-xs text-[var(--text-muted)]">
            Remember <strong className="text-[var(--text)]">{merchant || transaction.rawMerchant}</strong> for future SMSs
          </span>
          <ToggleSwitch checked={rememberRule} onChange={setRememberRule} label="Remember merchant" />
        </div>

        <div className="flex items-center justify-between pt-1">
          {rawEvidence.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowRawSms((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-[var(--text-faint)]"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              {showRawSms ? 'Hide SMS' : `Source SMS (${rawEvidence.length})`}
            </button>
          ) : (
            <span className="text-[11px] text-[var(--text-faint)]">Manual entry</span>
          )}
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--gold-text)]"
          >
            <History className="w-3.5 h-3.5" />
            Audit ({auditEvents.length})
          </button>
        </div>

        {showRawSms && rawEvidence.length > 0 && (
          <div className="space-y-1.5">
            {rawEvidence.map((r) => (
              <pre
                key={r.id}
                className="p-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] whitespace-pre-wrap break-words font-mono-card"
              >
                [{r.address}] {r.body}
              </pre>
            ))}
          </div>
        )}

        {showAudit && (
          <div className="p-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] space-y-1.5 max-h-36 overflow-y-auto">
            {auditEvents.map((ev) => (
              <div key={ev.id} className="text-[11px] flex items-center justify-between gap-2">
                <span className="font-mono-card uppercase text-[var(--gold-text)]">{ev.action}</span>
                <span className="text-[var(--text-faint)] tabular-nums">
                  {new Date(ev.createdAt).toLocaleString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
        </div>

        {/* Sticky Footer: Quick Reclassify + Full-Width Save Changes */}
        <div className="shrink-0 px-5 pt-3 pb-5 border-t border-[var(--border)] bg-[var(--surface)] space-y-2.5 safe-bottom">
          <div
            className={`grid gap-2 ${
              transaction.type !== 'cc_payment' && transaction.type !== 'emi_principal'
                ? 'grid-cols-2'
                : 'grid-cols-1'
            }`}
          >
            {transaction.type !== 'cc_payment' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleMoveToType('cc_payment', 'transfers')}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-[var(--sky-soft)] border border-[var(--sky)]/30 text-[var(--sky-text)] text-[11px] font-bold uppercase tracking-wider disabled:opacity-60"
              >
                <CreditCard className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">To CC Bill</span>
              </button>
            )}
            {transaction.type !== 'emi_principal' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleMoveToType('emi_principal', 'bills')}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-[var(--gold-soft)] border border-[var(--gold)]/30 text-[var(--gold-text)] text-[11px] font-bold uppercase tracking-wider disabled:opacity-60"
              >
                <Landmark className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">To Loan / EMI</span>
              </button>
            )}
            {(transaction.type === 'cc_payment' || transaction.type === 'emi_principal') && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleMoveToType('expense', 'other')}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-[var(--surface-tint)] border border-[var(--border)] text-[var(--text)] text-[11px] font-bold uppercase tracking-wider disabled:opacity-60"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Back to Expense</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="neopop-btn-accent w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 font-bold text-xs uppercase tracking-wider disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
