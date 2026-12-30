import Dexie, { type Table } from 'dexie';
import { rupeesToPaise } from './finance/money';
import type {
  AppSettings,
  CreditCardBill,
  CustomPattern,
  FinancialEventType,
  LegacyV1Transaction,
  LoanEmiBill,
  MerchantRule,
  PaymentSource,
  RawMessage,
  Transaction,
  TransactionCandidate,
  TransactionEvent,
} from './types';

class RupeePulseDB extends Dexie {
  /** Legacy V1 table preserved for non-destructive migration & recovery */
  transactions!: Table<LegacyV1Transaction, number>;

  /** V2 Unified Transaction Architecture */
  rawMessages!: Table<RawMessage, string>;
  candidates!: Table<TransactionCandidate, string>;
  ledger!: Table<Transaction, string>;
  events!: Table<TransactionEvent, string>;

  sources!: Table<PaymentSource, string>;
  merchantRules!: Table<MerchantRule, number>;
  customPatterns!: Table<CustomPattern, number>;
  ccBills!: Table<CreditCardBill, string>;
  loanBills!: Table<LoanEmiBill, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('rupee_pulse_db');

    this.version(1).stores({
      transactions: '++id, &smsId, timestamp, dateKey, monthKey, sourceKey, category, status, kind',
      sources: '&sourceKey, type, bankName',
      merchantRules: '++id, pattern, category',
      customPatterns: '++id, name',
      settings: '&id',
    });

    this.version(2)
      .stores({
        transactions: '++id, &smsId, timestamp, dateKey, monthKey, sourceKey, category, status, kind',
        rawMessages: '&id, fingerprint, receivedAt, processedAt',
        candidates: '&id, source, status, transactionDate, accountId, utr, cardRef, createdAt',
        ledger: '&id, candidateId, source, type, category, accountId, transactionDate, confirmedAt, linkedTransactionId',
        events: '&id, transactionId, candidateId, action, createdAt',
        sources: '&sourceKey, type, bankName',
        merchantRules: '++id, pattern, category, enabled',
        customPatterns: '++id, name',
        settings: '&id',
      })
      .upgrade(async (tx) => {
        await migrateLegacyTransactionsInTx(
          tx.table('transactions'),
          tx.table('rawMessages'),
          tx.table('candidates'),
          tx.table('ledger'),
          tx.table('events'),
        );
      });

    this.version(3).stores({
      transactions: '++id, &smsId, timestamp, dateKey, monthKey, sourceKey, category, status, kind',
      rawMessages: '&id, fingerprint, receivedAt, processedAt',
      candidates: '&id, source, status, transactionDate, accountId, utr, cardRef, createdAt',
      ledger: '&id, candidateId, source, type, category, accountId, transactionDate, confirmedAt, linkedTransactionId',
      events: '&id, transactionId, candidateId, action, createdAt',
      sources: '&sourceKey, type, bankName',
      merchantRules: '++id, pattern, category, enabled',
      customPatterns: '++id, name',
      ccBills: '&id, sourceKey, monthKey, statementDate',
      settings: '&id',
    });

    this.version(4).stores({
      transactions: '++id, &smsId, timestamp, dateKey, monthKey, sourceKey, category, status, kind',
      rawMessages: '&id, fingerprint, receivedAt, processedAt',
      candidates: '&id, source, status, transactionDate, accountId, utr, cardRef, createdAt',
      ledger: '&id, candidateId, source, type, category, accountId, transactionDate, confirmedAt, linkedTransactionId',
      events: '&id, transactionId, candidateId, action, createdAt',
      sources: '&sourceKey, type, bankName',
      merchantRules: '++id, pattern, category, enabled',
      customPatterns: '++id, name',
      ccBills: '&id, sourceKey, monthKey, statementDate',
      loanBills: '&id, sourceKey, monthKey, noticeDate',
      settings: '&id',
    });
  }
}

export const db = new RupeePulseDB();

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  userName: '',
  monthlyIncome: 0,
  salaryDay: 1,
  monthlyBudget: 35000,
  fixedBillsBudget: 15000,
  excludeFixedFromDailyPace: false,
  bedtimeHour: 22,
  bedtimeMinute: 30,
  reminderEnabled: true,
  lastImportAt: null,
  theme: 'midnight',
  onboarded: false,
  tourCompleted: false,
  migrationV2Completed: true,
};

export function computeSmsFingerprint(address: string, receivedAt: number, body: string): string {
  const norm = `${address.trim().toUpperCase()}|${Math.floor(receivedAt / 1000)}|${body.trim().replace(/\s+/g, ' ')}`;
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp_${(hash >>> 0).toString(16)}`;
}

function mapLegacyKindToEventType(v1: LegacyV1Transaction): FinancialEventType {
  if (v1.kind === 'ignored') return 'failed';
  if (v1.kind === 'refund' || v1.direction === 'credit') return 'refund';
  if (v1.kind === 'transfer') {
    return /credit\s*card|cc\s*bill|cred/i.test(`${v1.displayPayee} ${v1.rawBody}`)
      ? 'cc_payment'
      : v1.category === 'cash'
        ? 'cash_withdrawal'
        : 'transfer';
  }
  if (v1.rail === 'ATM' || v1.category === 'cash') return 'cash_withdrawal';
  return 'expense';
}

export async function migrateLegacyTransactionsInTx(
  legacyTable: Table<LegacyV1Transaction, number>,
  rawTable: Table<RawMessage, string>,
  candTable: Table<TransactionCandidate, string>,
  ledgerTable: Table<Transaction, string>,
  eventsTable: Table<TransactionEvent, string>,
): Promise<{ migrated: number }> {
  const legacyRows = await legacyTable.toArray();
  let migrated = 0;

  for (const row of legacyRows) {
    const stableCandId = `mig_cand_${row.smsId}`;
    const stableLedgerId = `mig_tx_${row.smsId}`;
    const existingCand = await candTable.get(stableCandId);
    const existingLedger = await ledgerTable.get(stableLedgerId);
    if (existingCand || existingLedger) continue;

    const isManual = row.sender === 'MANUAL' || row.smsId.startsWith('manual-');
    const rawIds: string[] = [];

    if (!isManual && row.smsId) {
      const existingRaw = await rawTable.get(row.smsId);
      if (!existingRaw) {
        await rawTable.put({
          id: row.smsId,
          address: row.sender || 'BANK',
          receivedAt: row.timestamp,
          body: row.rawBody || '',
          fingerprint: computeSmsFingerprint(row.sender || 'BANK', row.timestamp, row.rawBody || ''),
          processedAt: row.createdAt || Date.now(),
          parserVersion: 'v1-migrated',
        });
      }
      rawIds.push(row.smsId);
    }

    const amountPaise = rupeesToPaise(row.amount);
    const eventType = mapLegacyKindToEventType(row);
    const isFixed = row.kind === 'fixed';

    const candStatus =
      row.kind === 'ignored'
        ? 'ignored'
        : row.status === 'confirmed'
          ? 'confirmed'
          : 'pending';

    const candidate: TransactionCandidate = {
      id: stableCandId,
      source: isManual ? 'manual' : 'sms',
      rawMessageIds: rawIds,
      amount: amountPaise,
      direction: row.direction,
      type: eventType,
      isFixed,
      merchant: row.displayPayee,
      rawMerchant: row.rawPayee,
      vpa: row.vpa,
      category: row.category,
      accountId: row.sourceKey,
      bankName: row.bankName,
      accountLast4: row.accountLast4,
      paymentRail: row.rail,
      confidence: 0.85,
      confidenceLevel: 'high',
      reviewBucket: row.kind === 'refund' ? 'refund_reversal' : 'normal',
      vibe: row.vibe,
      isLateNight: row.isLateNight,
      status: candStatus,
      transactionDate: row.timestamp,
      createdAt: row.createdAt || row.timestamp,
      updatedAt: Date.now(),
    };

    await candTable.put(candidate);
    await eventsTable.put({
      id: `mig_ev_create_${row.smsId}`,
      candidateId: stableCandId,
      transactionId: candStatus === 'confirmed' ? stableLedgerId : undefined,
      action: 'created',
      changes: { migratedFromV1: true },
      createdAt: row.createdAt || row.timestamp,
    });

    if (candStatus === 'confirmed') {
      const ledgerEntry: Transaction = {
        id: stableLedgerId,
        amount: amountPaise,
        direction: row.direction,
        type: eventType,
        isFixed,
        merchant: row.displayPayee,
        rawMerchant: row.rawPayee,
        vpa: row.vpa,
        category: row.category,
        accountId: row.sourceKey,
        bankName: row.bankName,
        accountLast4: row.accountLast4,
        paymentRail: row.rail,
        source: isManual ? 'manual' : 'sms',
        candidateId: stableCandId,
        rawMessageIds: rawIds,
        vibe: row.vibe,
        note: row.note || '',
        isLateNight: row.isLateNight,
        transactionDate: row.timestamp,
        confirmedAt: row.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await ledgerTable.put(ledgerEntry);
      await eventsTable.put({
        id: `mig_ev_conf_${row.smsId}`,
        transactionId: stableLedgerId,
        candidateId: stableCandId,
        action: 'confirmed',
        changes: { migratedFromV1: true },
        createdAt: row.createdAt || Date.now(),
      });
    }

    migrated += 1;
  }

  return { migrated };
}

export async function ensureSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('singleton');
  if (existing) {
    const rawTheme = existing.theme as string;
    if (rawTheme === 'daylight') {
      const migrated = { ...existing, theme: 'paper' as const };
      await db.settings.put(migrated);
      return migrated;
    }
    return existing;
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function updateSettings(patch: Partial<Omit<AppSettings, 'id'>>): Promise<AppSettings> {
  const current = await ensureSettings();
  const next: AppSettings = { ...current, ...patch, id: 'singleton' };
  await db.settings.put(next);
  return next;
}

// Re-export legacy helper names cleanly so existing imports stay compatible
export {
  importSmsBatch,
  saveMerchantRuleFromTx,
  exportTransactionsCsv,
} from './finance/ledger';
