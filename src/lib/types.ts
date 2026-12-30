export type TransactionDirection = 'debit' | 'credit';

export type FinancialEventType =
  | 'expense'
  | 'income'
  | 'refund'
  | 'cashback'
  | 'transfer'
  | 'cc_payment'
  | 'cash_withdrawal'
  | 'loan_disbursement'
  | 'emi_principal'
  | 'emi_interest'
  | 'failed'
  | 'reversal';

/** Legacy v1 classification kept for backward-compatible migration & UI mapping */
export type TransactionKind = 'expense' | 'fixed' | 'transfer' | 'refund' | 'ignored';

export type PaymentRail =
  | 'UPI'
  | 'Credit Card'
  | 'Debit Card'
  | 'NetBanking'
  | 'ATM'
  | 'AutoPay'
  | 'Wallet'
  | 'Cash'
  | 'Other';

export type VibeTag = 'necessary' | 'worth_it' | 'impulse' | 'split' | null;

export type CategoryId =
  | 'food'
  | 'groceries'
  | 'transport'
  | 'shopping'
  | 'bills'
  | 'health'
  | 'entertainment'
  | 'travel'
  | 'transfers'
  | 'cash'
  | 'income'
  | 'other';

export interface RawSmsMessage {
  id: string;
  address: string;
  body: string;
  date: number; // epoch ms
}

export interface RawMessage {
  id: string;
  address: string;
  receivedAt: number;
  body: string;
  fingerprint: string;
  processedAt?: number;
  parserVersion?: string;
}

export type CandidateStatus = 'pending' | 'confirmed' | 'ignored' | 'duplicate';

export type ReviewBucket =
  | 'normal'
  | 'uncertain'
  | 'duplicate'
  | 'refund_reversal'
  | 'unrecognised_merchant'
  | 'unusual_recurring';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface TransactionSplit {
  category: CategoryId;
  amount: number; // integer paise
  note?: string;
}

export interface TransactionCandidate {
  id: string;
  source: 'sms' | 'manual';
  rawMessageIds: string[];

  /** Integer paise */
  amount: number;
  direction: TransactionDirection;
  type: FinancialEventType;
  isFixed?: boolean;

  merchant: string;
  rawMerchant: string;
  vpa: string | null;
  category?: CategoryId;

  accountId?: string; // canonical sourceKey e.g. HDFC-4821
  bankName?: string;
  accountLast4?: string | null;
  paymentRail?: PaymentRail;

  utr?: string | null;
  cardRef?: string | null;
  availableBalancePaise?: number | null;
  creditLimitPaise?: number | null;
  isPendingAuth?: boolean;

  confidence: number; // 0..1
  confidenceLevel: ConfidenceLevel;
  uncertainFields?: string[];
  reviewBucket: ReviewBucket;

  duplicateOfCandidateId?: string | null;
  reconciliationOutcome?:
    | 'confirmed_duplicate'
    | 'potential_duplicate'
    | 'related_notification'
    | 'separate_transaction'
    | 'insufficient_info';
  reconciliationReason?: string;
  linkedTransactionId?: string | null;

  vibe?: VibeTag;
  isLateNight?: boolean;
  status: CandidateStatus;

  transactionDate: number;
  createdAt: number;
  updatedAt: number;
}

export interface Transaction {
  id: string;

  /** Integer paise */
  amount: number;
  direction: TransactionDirection;

  type: FinancialEventType;
  isFixed?: boolean;
  merchant: string;
  rawMerchant?: string;
  vpa?: string | null;
  category: CategoryId;

  accountId?: string;
  bankName?: string;
  accountLast4?: string | null;
  paymentRail?: PaymentRail;

  utr?: string | null;
  cardRef?: string | null;

  source: 'sms' | 'manual';
  candidateId?: string;
  rawMessageIds: string[];

  linkedTransactionId?: string | null; // for refunds/reversals linked to original expense
  splits?: TransactionSplit[];
  vibe?: VibeTag;
  note?: string;
  isLateNight?: boolean;

  transactionDate: number;
  confirmedAt: number;
  updatedAt: number;
}

export type TransactionEventAction =
  | 'created'
  | 'confirmed'
  | 'edited'
  | 'ignored'
  | 'merged'
  | 'reclassified'
  | 'reversed';

export interface TransactionEvent {
  id: string;
  transactionId?: string;
  candidateId?: string;
  action: TransactionEventAction;
  changes?: Record<string, unknown>;
  createdAt: number;
}

export interface LegacyV1Transaction {
  id?: number;
  smsId: string;
  timestamp: number;
  dateKey: string;
  monthKey: string;
  amount: number; // floating rupees in v1
  direction: TransactionDirection;
  kind: TransactionKind;
  sourceKey: string;
  bankName: string;
  accountLast4: string | null;
  rail: PaymentRail;
  rawPayee: string;
  displayPayee: string;
  vpa: string | null;
  category: CategoryId;
  vibe: VibeTag;
  note: string;
  rawBody: string;
  sender: string;
  status: 'pending' | 'confirmed';
  isLateNight: boolean;
  createdAt: number;
}

export interface ParsedSmsResult {
  smsId: string;
  sender: string;
  rawBody: string;
  timestamp: number;
  isTransaction: boolean;
  skipReason?: string;
  direction: TransactionDirection;
  eventType: FinancialEventType;
  kind: TransactionKind;
  isFixed: boolean;
  isPendingAuth: boolean;
  /** Integer paise */
  amountPaise: number;
  /** Legacy rupee float alias for parser consumers */
  amount: number;
  bankName: string;
  accountLast4: string | null;
  sourceKey: string;
  sourceTypeHint: 'bank' | 'credit_card' | 'wallet';
  rail: PaymentRail;
  rawPayee: string;
  displayPayee: string;
  vpa: string | null;
  utr: string | null;
  cardRef: string | null;
  availableBalancePaise: number | null;
  creditLimitPaise: number | null;
  category: CategoryId;
  confidenceScore: number; // 0..1
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  matchedRuleId?: string;
  isLateNight: boolean;
}

export interface PaymentSource {
  sourceKey: string;
  bankName: string;
  accountLast4: string | null;
  type: 'bank' | 'credit_card' | 'wallet' | 'cash';
  nickname: string;
  /** Integer rupees in UI settings or paise helper */
  monthlyLimit: number | null;
  openingBalancePaise?: number | null;
  extractedBalancePaise?: number | null;
  extractedLimitPaise?: number | null;
  aliases?: string[];
  color: string;
  hidden?: boolean;
}

export interface MerchantRule {
  id?: number;
  pattern: string;
  aliases?: string[];
  displayName: string;
  category: CategoryId;
  eventType?: FinancialEventType;
  kind: TransactionKind;
  vibe?: VibeTag;
  enabled?: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface CustomPattern {
  id?: number;
  name: string;
  senderContains: string;
  regexPattern: string;
  direction: TransactionDirection;
  bankName: string;
  sourceType: 'bank' | 'credit_card' | 'wallet';
  rail: PaymentRail;
  createdAt: number;
}

export interface AppSettings {
  id: 'singleton';
  userName?: string;
  monthlyIncome?: number; // rupees
  salaryDay?: number; // 1..31
  monthlyBudget: number; // rupees
  fixedBillsBudget: number; // rupees
  excludeFixedFromDailyPace: boolean;
  bedtimeHour: number;
  bedtimeMinute: number;
  reminderEnabled: boolean;
  lastImportAt: number | null;
  theme: 'midnight' | 'paper';
  onboarded: boolean;
  tourCompleted?: boolean;
  migrationV2Completed?: boolean;
}

export interface CreditCardBill {
  id: string; // deterministic: ccbill:<sourceKey>:<monthKey>
  rawMessageId: string;
  sourceKey: string;
  bankName: string;
  cardLast4: string | null;
  totalDuePaise: number;
  minDuePaise: number | null;
  dueDateText: string | null;
  dueDateMs: number | null;
  monthKey: string; // YYYY-MM
  statementDate: number;
  dismissed?: boolean;
  updatedAt: number;
}

export interface LoanEmiBill {
  id: string; // deterministic: loan:<sourceKey>:<monthKey>
  rawMessageId: string;
  sourceKey: string;
  lenderName: string;
  loanLast4: string | null;
  amountPaise: number;
  dueDateText: string | null;
  dueDateMs: number | null;
  monthKey: string; // YYYY-MM
  noticeDate: number;
  dismissed?: boolean;
  updatedAt: number;
}
