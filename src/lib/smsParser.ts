import {
  classifyFinancialEvent,
  findMatchingMerchantRule,
} from './finance/classification';
import { rupeesToPaise, toMonthKey } from './finance/money';
import type {
  CategoryId,
  ConfidenceLevel,
  CreditCardBill,
  CustomPattern,
  LoanEmiBill,
  MerchantRule,
  ParsedSmsResult,
  PaymentRail,
  RawSmsMessage,
  TransactionDirection,
  TransactionKind,
} from './types';

export const PARSER_VERSION = 'v2.0.0';

const SENDER_BANK_MAP: Array<[RegExp, string]> = [
  [/HDFC/i, 'HDFC'],
  [/ICICI/i, 'ICICI'],
  [/SBI|SBICRD|SBIINB/i, 'SBI'],
  [/AXIS/i, 'Axis'],
  [/KOTAK/i, 'Kotak'],
  [/IDFC/i, 'IDFC First'],
  [/AMEX/i, 'Amex'],
  [/INDUS/i, 'IndusInd'],
  [/YESB/i, 'Yes Bank'],
  [/BOB|BARODA/i, 'Bank of Baroda'],
  [/PNB/i, 'PNB'],
  [/CANARA/i, 'Canara'],
  [/UNION/i, 'Union Bank'],
  [/FEDER/i, 'Federal'],
  [/RBL/i, 'RBL'],
  [/HSBC/i, 'HSBC'],
  [/SCBANK|STAN/i, 'StanChart'],
  [/CITI/i, 'Citibank'],
  [/PAYTM|PYTM/i, 'Paytm'],
  [/PHONEPE|PHPE/i, 'PhonePe'],
  [/GPAY|GOOGLE/i, 'GPay'],
  [/CRED/i, 'CRED'],
  [/JUPITER/i, 'Jupiter'],
  [/FI\b|FIMONY/i, 'Fi'],
  [/SLICE/i, 'Slice'],
  [/ONECARD|FPL/i, 'OneCard'],
  [/CANFIN/i, 'CanFin Homes'],
  [/INDIAN\s*BANK|INDBNK/i, 'Indian Bank'],
];

const BODY_BANK_MAP: Array<[RegExp, string]> = [
  [/\bHDFC\s*Bank\b|\bHDFC\b/i, 'HDFC'],
  [/\bICICI\s*Bank\b|\bICICI\b/i, 'ICICI'],
  [/\bSBI\b|\bState Bank of India\b/i, 'SBI'],
  [/\bAxis\s*Bank\b|\bAXIS\b/i, 'Axis'],
  [/\bKotak\s*(?:Mahindra\s*)?Bank\b|\bKotak\b/i, 'Kotak'],
  [/\bIDFC\s*FIRST\b|\bIDFC\b/i, 'IDFC First'],
  [/\bAmerican Express\b|\bAmex\b/i, 'Amex'],
  [/\bIndusInd\b/i, 'IndusInd'],
  [/\bYes\s*Bank\b/i, 'Yes Bank'],
  [/\bFederal\s*Bank\b/i, 'Federal'],
  [/\bRBL\s*Bank\b/i, 'RBL'],
  [/\bOneCard\b/i, 'OneCard'],
  [/\bSlice\b/i, 'Slice'],
  [/\bJupiter\b/i, 'Jupiter'],
  [/\bCanFin\s*Homes?\b/i, 'CanFin Homes'],
  [/\bIndian\s*Bank\b/i, 'Indian Bank'],
];

const IGNORE_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:OTP|one[- ]time password|verification code|auth code)\b/i, 'OTP / auth code'],
  [
    /\b(?:statement is generated|bill generated|e-?statement|total due|min(?:imum)? amt due|due date)\b/i,
    'Statement / bill notice',
  ],
  [
    /\b(?:failed|declined|unsuccessful|could not be processed|insufficient balance|bounced)\b/i,
    'Failed / declined txn',
  ],
  [
    /\b(?:pre-?approved|congratulations|apply now|cashback offer|win up to|flat \d+% off|avail loan|credit limit increase|upgrade your card)\b/i,
    'Promotional message',
  ],
  [
    /\b(?:requested|has requested money|collect request|mandate created|autopay mandate registered|e-?mandate setup)\b/i,
    'Request / mandate notice',
  ],
  [/\b(?:is your login|logged in|password changed|mpin)\b/i, 'Security alert'],
];

const DEBIT_VERB_REGEX =
  /\b(?:debited|spent|paid|sent|withdrawn|deducted|charged|purchase of|txn of|used at|transferred|authorized|authorised|blocked|dr\.?)\b/i;

const CREDIT_VERB_REGEX =
  /\b(?:credited|received|refund|refunded|reversed|reversal|cashback|deposited|cr\.?)\b/i;

const CURRENCY_REGEX =
  /(?:Rs\.?|INR|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:INR|Rs\.?)/gi;

export function inferBankName(sender: string, body: string): string {
  const cleanSender = sender.replace(/^[A-Z]{2}-/, '');
  for (const [re, name] of SENDER_BANK_MAP) {
    if (re.test(cleanSender) || re.test(sender)) return name;
  }
  for (const [re, name] of BODY_BANK_MAP) {
    if (re.test(body)) return name;
  }
  return cleanSender.slice(0, 12) || 'Bank';
}

export function extractAmount(body: string): number | null {
  const cleaned = body.replace(
    /(?:avl\.?\s*bal|avail(?:able)?\s*(?:bal|balance|limit|lmt)|bal(?:ance)?(?:\s*is)?|total\s*bal)\s*(?::|is|rs\.?|inr|₹)?\s*(?:rs\.?|inr|₹)?\s*[0-9,]+(?:\.[0-9]{1,2})?/gi,
    ' ',
  );

  const matches: number[] = [];
  for (const m of cleaned.matchAll(CURRENCY_REGEX)) {
    const raw = (m[1] || m[2] || '').replace(/,/g, '');
    const val = Number.parseFloat(raw);
    if (Number.isFinite(val) && val > 0) {
      matches.push(val);
    }
  }
  if (matches.length > 0) return matches[0];

  const verbAmountMatch = cleaned.match(
    /\b(?:debited|credited|spent|paid|sent|withdrawn|deducted|charged|txn of)\s+(?:by|for|of|with)?\s*(?:Rs\.?|INR|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  if (verbAmountMatch?.[1]) {
    const val = Number.parseFloat(verbAmountMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) return val;
  }

  for (const m of body.matchAll(CURRENCY_REGEX)) {
    const raw = (m[1] || m[2] || '').replace(/,/g, '');
    const val = Number.parseFloat(raw);
    if (Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return null;
}

export function extractBalancesAndLimits(body: string): {
  availableBalancePaise: number | null;
  creditLimitPaise: number | null;
} {
  let availableBalancePaise: number | null = null;
  let creditLimitPaise: number | null = null;

  const balMatch = body.match(
    /(?:avl\.?\s*bal|avail(?:able)?\s*(?:bal|balance)|bal(?:ance)?(?:\s*is)?|total\s*bal)\s*(?::|is)?\s*(?:Rs\.?|INR|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  if (balMatch?.[1]) {
    const val = Number.parseFloat(balMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 0) {
      availableBalancePaise = rupeesToPaise(val);
    }
  }

  const limMatch = body.match(
    /(?:avl\.?\s*(?:limit|lmt)|available\s*credit\s*limit)\s*(?::|is)?\s*(?:Rs\.?|INR|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  if (limMatch?.[1]) {
    const val = Number.parseFloat(limMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 0) {
      creditLimitPaise = rupeesToPaise(val);
    }
  }

  return { availableBalancePaise, creditLimitPaise };
}

export function extractReferences(body: string): {
  utr: string | null;
  cardRef: string | null;
} {
  let utr: string | null = null;
  let cardRef: string | null = null;

  const utrPatterns = [
    /\b(?:UTR|RRN|UPI\s*Ref(?:\s*No)?|Ref(?:no|erence)?(?:\s*No)?)\s*(?::|is|#|-)?\s*([A-Z0-9]{8,22})\b/i,
    /\bUPI\/([0-9]{8,16})\//i,
    /\b(?:IMPS|NEFT)\/([A-Z0-9]{8,22})\//i,
  ];
  for (const re of utrPatterns) {
    const m = body.match(re);
    if (m?.[1] && /\d{6,}/.test(m[1])) {
      utr = m[1].toUpperCase();
      break;
    }
  }

  const cardRefMatch = body.match(
    /\b(?:auth(?:orisation|orization)?\s*(?:code|id|ref)|txn\s*(?:id|ref)|approval\s*code)\s*(?::|is|#|-)?\s*([A-Z0-9]{5,18})\b/i,
  );
  if (cardRefMatch?.[1]) {
    cardRef = cardRefMatch[1].toUpperCase();
  }

  return { utr, cardRef };
}

export function extractAccountOrCard(body: string): {
  last4: string | null;
  sourceTypeHint: 'bank' | 'credit_card' | 'wallet';
} {
  const acctPatterns = [
    /(?:a\/c|acct|account|ac)\s*(?:no\.?|number|ending(?:\s*in)?|is)?\s*[x*]*([0-9]{3,4})\b/i,
  ];
  for (const re of acctPatterns) {
    const m = body.match(re);
    if (m?.[1]) {
      return {
        last4: m[1].slice(-4),
        sourceTypeHint: 'bank',
      };
    }
  }

  const cardPatterns = [
    /(?:credit\s*card|cc|card)\s*(?:no\.?|number|ending(?:\s*in)?|xx+|\*+)?\s*[x*]*([0-9]{4})\b/i,
    /\b(?:credit\s*card|debit\s*card|card)\s*[x*]+([0-9]{4})\b/i,
    /\b([0-9]{4})\s*(?:credit\s*card|card)\b/i,
  ];
  for (const re of cardPatterns) {
    const m = body.match(re);
    if (m?.[1]) {
      const isDebitCard = /\bdebit\s*card\b/i.test(body) && !/\bcredit\s*card\b/i.test(body);
      return {
        last4: m[1],
        sourceTypeHint: isDebitCard ? 'bank' : 'credit_card',
      };
    }
  }

  const genericMasked = body.match(/\b[xX*]{2,}([0-9]{4})\b/);
  if (genericMasked?.[1]) {
    return {
      last4: genericMasked[1],
      sourceTypeHint: /\bcredit\s*card\b/i.test(body) ? 'credit_card' : 'bank',
    };
  }

  if (/\b(?:wallet|amazon pay|paytm wallet|fastag)\b/i.test(body)) {
    return { last4: null, sourceTypeHint: 'wallet' };
  }

  return {
    last4: null,
    sourceTypeHint: /\bcredit\s*card\b/i.test(body) ? 'credit_card' : 'bank',
  };
}

export function detectRail(body: string, sourceTypeHint: 'bank' | 'credit_card' | 'wallet'): PaymentRail {
  if (/\b(?:atm|cash withdrawal)\b/i.test(body)) return 'ATM';
  if (/\b(?:autopay|si|standing instruction|e-?mandate|nach)\b/i.test(body)) return 'AutoPay';
  if (/\bUPI\b|@[a-z]{2,}/i.test(body)) return 'UPI';
  if (/\bcredit\s*card\b/i.test(body) || sourceTypeHint === 'credit_card') return 'Credit Card';
  if (/\bdebit\s*card\b|\bpos\b/i.test(body)) return 'Debit Card';
  if (/\b(?:imps|neft|rtgs|netbanking|net banking)\b/i.test(body)) return 'NetBanking';
  if (sourceTypeHint === 'wallet') return 'Wallet';
  return 'Other';
}

export function extractPayee(body: string): { rawPayee: string; vpa: string | null } {
  const vpaMatch = body.match(/\b([a-zA-Z0-9._-]+@[a-zA-Z0-9]+)\b/);
  const vpa = vpaMatch ? vpaMatch[1].toLowerCase() : null;

  const payeePatterns = [
    /\bInfo\s*:\s*(?:UPI|IMPS|NEFT)\/[^/\s]+\/([A-Za-z0-9 *&._-]{2,38})/i,
    /\bUPI\/[0-9]+\/([A-Za-z0-9 *&._-]{2,38})/i,
    /\bVPA\s+[a-zA-Z0-9._-]+@[a-zA-Z0-9]+\s*\(([^)]{2,40})\)/i,
    /\b(?:to|towards|at|merchant|from)\s+(?:VPA\s+)?([A-Za-z0-9*@._ -]{2,42}?)(?=\s+(?:on|via|ref|upi|avl|bal|not|for|txn|if|dated|\.)|$)/i,
    /\bat\s+([A-Za-z0-9 *&._-]{2,40}?)(?=\s+(?:on|for|avl|bal|not|if|\.)|$)/i,
    /\btrf\s+to\s+([A-Za-z0-9 *&._-]{2,40}?)(?=\s+(?:ref|on|upi|\.)|$)/i,
  ];

  for (const re of payeePatterns) {
    const m = body.match(re);
    if (m?.[1]) {
      const candidate = cleanPayeeText(m[1]);
      if (candidate && !/^(?:your|the|bank|a\/c|acct|account|upi|ref|hdfc|icici|sbi|axis)$/i.test(candidate)) {
        return { rawPayee: candidate, vpa };
      }
    }
  }

  if (vpa) {
    const handle = vpa.split('@')[0].replace(/[._-]+/g, ' ');
    return { rawPayee: titleCase(handle), vpa };
  }

  if (/\b(?:atm|cash withdrawal)\b/i.test(body)) {
    return { rawPayee: 'ATM Cash Withdrawal', vpa: null };
  }

  return { rawPayee: 'Unknown Merchant', vpa };
}

function cleanPayeeText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[:\-/.\s]+|[:\-/.\s]+$/g, '')
    .replace(/^your\s+/i, '')
    .replace(/\bRef(?:no|erence)?\b.*$/i, '')
    .trim()
    .slice(0, 42);
}

function titleCase(str: string): string {
  return str
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''))
    .join(' ');
}

export function categorizePayee(
  payee: string,
  body: string,
  rail: PaymentRail,
): { category: CategoryId; kind: TransactionKind } {
  const res = classifyFinancialEvent({
    body,
    payee,
    direction: 'debit',
    rail,
  });
  return { category: res.category, kind: res.kind };
}

export function buildSourceKey(
  bankName: string,
  last4: string | null,
  sourceTypeHint: 'bank' | 'credit_card' | 'wallet',
): string {
  const bankSlug = bankName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'BANK';
  const suffix = last4 || (sourceTypeHint === 'wallet' ? 'WALLET' : 'MAIN');
  if (sourceTypeHint === 'credit_card') return `${bankSlug}-CC-${suffix}`;
  return `${bankSlug}-${suffix}`;
}

export function parseSmsMessage(
  sms: RawSmsMessage,
  merchantRules: MerchantRule[] = [],
  customPatterns: CustomPattern[] = [],
): ParsedSmsResult {
  const body = sms.body.trim();
  const dateObj = new Date(sms.date);
  const hour = dateObj.getHours();
  const minute = dateObj.getMinutes();
  const isLateNight = hour > 21 || (hour === 21 && minute >= 30) || hour < 4;

  // 1. User custom regex patterns first
  for (const cp of customPatterns) {
    if (cp.senderContains && !sms.address.toLowerCase().includes(cp.senderContains.toLowerCase())) {
      continue;
    }
    try {
      const re = new RegExp(cp.regexPattern, 'i');
      const match = body.match(re);
      if (match) {
        const amountRaw = (match.groups?.amount || match[1] || '').replace(/,/g, '');
        const amount = Number.parseFloat(amountRaw);
        if (Number.isFinite(amount) && amount > 0) {
          const amountPaise = rupeesToPaise(amount);
          const rawPayee = cleanPayeeText(match.groups?.payee || match[2] || 'Custom Match');
          const last4 = match.groups?.last4 || null;
          const sourceKey = buildSourceKey(cp.bankName, last4, cp.sourceType);
          const matchedRule = findMatchingMerchantRule(rawPayee, null, merchantRules);
          const cls = classifyFinancialEvent({
            body,
            payee: rawPayee,
            direction: cp.direction,
            rail: cp.rail,
            matchedRule,
          });
          const refs = extractReferences(body);
          const bals = extractBalancesAndLimits(body);
          return {
            smsId: sms.id,
            sender: sms.address,
            rawBody: body,
            timestamp: sms.date,
            isTransaction: true,
            direction: cp.direction,
            eventType: cls.eventType,
            kind: cls.kind,
            isFixed: cls.isFixed,
            isPendingAuth: false,
            amountPaise,
            amount,
            bankName: cp.bankName,
            accountLast4: last4,
            sourceKey,
            sourceTypeHint: cp.sourceType,
            rail: cp.rail,
            rawPayee,
            displayPayee: matchedRule?.displayName ?? rawPayee,
            vpa: null,
            utr: refs.utr,
            cardRef: refs.cardRef,
            availableBalancePaise: bals.availableBalancePaise,
            creditLimitPaise: bals.creditLimitPaise,
            category: matchedRule?.category ?? cls.category,
            confidenceScore: 0.9,
            confidence: 'high',
            uncertainFields: [],
            matchedRuleId: matchedRule?.id ? String(matchedRule.id) : undefined,
            isLateNight,
          };
        }
      }
    } catch {
      // Ignore invalid user regex gracefully
    }
  }

  // 2. Skip non-transaction alerts (OTPs, promos, failed txns unless it is a reversal/refund credit, bill statements, loan/EMI reminders)
  if (parseCreditCardBillStatement(sms)) {
    return emptySkipResult(sms, 'Statement / bill notice', isLateNight);
  }
  if (parseLoanEmiReminder(sms)) {
    return emptySkipResult(sms, 'Loan / EMI reminder', isLateNight);
  }
  const isReversalOrRefund = /\b(?:reversed|reversal|refund|refunded)\b/i.test(body);
  for (const [ignoreRe, reason] of IGNORE_PATTERNS) {
    if (reason === 'Failed / declined txn' && isReversalOrRefund) {
      continue;
    }
    if (ignoreRe.test(body)) {
      return emptySkipResult(sms, reason, isLateNight);
    }
  }

  // 3. Determine direction (debit vs credit)
  const hasDebit = DEBIT_VERB_REGEX.test(body);
  const hasCredit = CREDIT_VERB_REGEX.test(body);

  if (!hasDebit && !hasCredit) {
    return emptySkipResult(sms, 'No debit/credit verb', isLateNight);
  }

  let direction: TransactionDirection = 'debit';
  if (hasCredit && !hasDebit) {
    direction = 'credit';
  } else if (hasCredit && hasDebit) {
    const dIdx = body.search(DEBIT_VERB_REGEX);
    const cIdx = body.search(CREDIT_VERB_REGEX);
    direction = dIdx <= cIdx ? 'debit' : 'credit';
  }

  // 4. Extract amount
  const amount = extractAmount(body);
  if (!amount) {
    return emptySkipResult(sms, 'No rupee amount found', isLateNight);
  }
  const amountPaise = rupeesToPaise(amount);

  // 5. Infer bank, source account/card, rail, payee, references & balances
  const bankName = inferBankName(sms.address, body);
  const { last4, sourceTypeHint } = extractAccountOrCard(body);
  const rail = detectRail(body, sourceTypeHint);
  const { rawPayee, vpa } = extractPayee(body);
  const sourceKey = buildSourceKey(bankName, last4, sourceTypeHint);
  const { utr, cardRef } = extractReferences(body);
  const { availableBalancePaise, creditLimitPaise } = extractBalancesAndLimits(body);

  const isPendingAuth = /\b(?:pre[- ]?auth|pending\s*auth|blocked\s*on\s*card|hold\s*of|authori[sz]ed)\b/i.test(
    body,
  );

  const matchedRule = findMatchingMerchantRule(rawPayee, vpa, merchantRules);
  const cls = classifyFinancialEvent({
    body,
    payee: rawPayee,
    direction,
    rail,
    isPendingAuth,
    matchedRule,
  });

  const uncertainFields: string[] = [];
  if (!last4) uncertainFields.push('account');
  if (rawPayee === 'Unknown Merchant') uncertainFields.push('merchant');
  if (cls.category === 'other' && !matchedRule) uncertainFields.push('category');
  if (direction === 'credit' && cls.eventType === 'transfer') uncertainFields.push('type');

  let score = 0.55 + cls.confidenceDelta;
  if (last4) score += 0.15;
  if (rawPayee !== 'Unknown Merchant') score += 0.15;
  if (utr || cardRef) score += 0.1;
  const confidenceScore = Math.max(0.1, Math.min(0.99, Number(score.toFixed(2))));

  const confidence: ConfidenceLevel =
    confidenceScore >= 0.78 && uncertainFields.length === 0
      ? 'high'
      : confidenceScore >= 0.52
        ? 'medium'
        : 'low';

  return {
    smsId: sms.id,
    sender: sms.address,
    rawBody: body,
    timestamp: sms.date,
    isTransaction: true,
    direction,
    eventType: cls.eventType,
    kind: cls.kind,
    isFixed: cls.isFixed,
    isPendingAuth,
    amountPaise,
    amount,
    bankName,
    accountLast4: last4,
    sourceKey,
    sourceTypeHint,
    rail,
    rawPayee,
    displayPayee: matchedRule?.displayName ?? rawPayee,
    vpa,
    utr,
    cardRef,
    availableBalancePaise,
    creditLimitPaise,
    category: matchedRule?.category ?? cls.category,
    confidenceScore,
    confidence,
    uncertainFields,
    matchedRuleId: matchedRule?.id ? String(matchedRule.id) : undefined,
    isLateNight,
  };
}

function emptySkipResult(
  sms: RawSmsMessage,
  skipReason: string,
  isLateNight: boolean,
): ParsedSmsResult {
  return {
    smsId: sms.id,
    sender: sms.address,
    rawBody: sms.body,
    timestamp: sms.date,
    isTransaction: false,
    skipReason,
    direction: 'debit',
    eventType: 'failed',
    kind: 'ignored',
    isFixed: false,
    isPendingAuth: false,
    amountPaise: 0,
    amount: 0,
    bankName: inferBankName(sms.address, sms.body),
    accountLast4: null,
    sourceKey: 'UNKNOWN',
    sourceTypeHint: 'bank',
    rail: 'Other',
    rawPayee: '',
    displayPayee: '',
    vpa: null,
    utr: null,
    cardRef: null,
    availableBalancePaise: null,
    creditLimitPaise: null,
    category: 'other',
    confidenceScore: 0,
    confidence: 'low',
    uncertainFields: [],
    isLateNight,
  };
}

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseDueDateString(raw: string): { text: string; ms: number | null } {
  const clean = raw.trim();
  const m = clean.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9}|\d{1,2})[-/. ](\d{2,4})$/);
  if (!m) return { text: clean, ms: null };

  const day = Number.parseInt(m[1], 10);
  const monToken = m[2].toLowerCase();
  const monthIdx = /^\d+$/.test(monToken)
    ? Number.parseInt(monToken, 10) - 1
    : MONTH_MAP[monToken.slice(0, 3)];
  let year = Number.parseInt(m[3], 10);
  if (year < 100) year += 2000;

  if (!Number.isFinite(day) || monthIdx === undefined || monthIdx < 0 || monthIdx > 11) {
    return { text: clean, ms: null };
  }
  const d = new Date(year, monthIdx, day, 12, 0, 0);
  return {
    text: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
    ms: d.getTime(),
  };
}

/**
 * Parses credit card statement & bill-due reminder SMSs (e.g. SBI Cardholder, Axis, Kotak, ICICI, HDFC)
 * separately from expenditure transactions so bills can be tracked in Vault without inflating spend.
 */
export function parseCreditCardBillStatement(sms: RawSmsMessage): CreditCardBill | null {
  const body = sms.body.trim();
  if (!body) return null;

  const looksLikeCardStatement =
    /\b(?:credit\s*card|sbi\s*cardholder|card\s*ending|card\s*(?:no\.?|xx+|\*+)|e-?statement|statement\s+(?:is\s+)?(?:generated|sent)|statement\s+for)\b/i.test(
      body,
    );
  const hasDueSignal =
    /\b(?:total\s*(?:amt|amount)?\s*(?:due|payable)?|total\s+due|total\s+of\s+(?:rs\.?|inr|₹)|outstanding(?:\s+of)?|min(?:imum)?\.?\s*(?:amt|amount)?\s*due|due\s*(?:date|on|by))\b/i.test(
      body,
    );
  const isPromoOrFailed =
    /\b(?:pre-?approved|apply now|credit limit increase|upgrade your card|failed|declined|otp|one[- ]time password)\b/i.test(
      body,
    );

  if (!looksLikeCardStatement || !hasDueSignal || isPromoOrFailed) {
    return null;
  }

  const totalMatch = body.match(
    /(?:total\s*(?:amt|amount)?\s*(?:due|payable)?|outstanding(?:\s*balance)?(?:\s*of)?|total\s+of)\s*(?::|is|of)?\s*(?:Rs\.?|INR|₹)?\s*(?:Dr\.?\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  if (!totalMatch?.[1]) return null;
  const totalNum = Number.parseFloat(totalMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(totalNum) || totalNum <= 0) return null;

  const minMatch = body.match(
    /(?:min(?:imum)?\.?\s*(?:amt|amount)?\s*(?:due)?|minimum\s+of)\s*(?::|is|of)?\s*(?:Rs\.?|INR|₹)?\s*(?:Dr\.?\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  const minNum = minMatch?.[1] ? Number.parseFloat(minMatch[1].replace(/,/g, '')) : NaN;
  const minDuePaise = Number.isFinite(minNum) && minNum >= 0 ? rupeesToPaise(minNum) : null;

  const dueMatch = body.match(
    /(?:due\s*(?:date|on|by)|is\s+due\s+(?:on|by))\s*(?::|is)?\s*([0-9]{1,2}[-/ ](?:[A-Za-z]{3,9}|[0-9]{1,2})[-/ ][0-9]{2,4})/i,
  );
  const parsedDue = dueMatch?.[1] ? parseDueDateString(dueMatch[1]) : { text: null, ms: null };

  const bankName = inferBankName(sms.address, body);
  const { last4 } = extractAccountOrCard(body);
  const sourceKey = buildSourceKey(bankName, last4, 'credit_card');
  const monthKey = toMonthKey(sms.date);

  return {
    id: `ccbill:${sourceKey}:${monthKey}`,
    rawMessageId: sms.id,
    sourceKey,
    bankName,
    cardLast4: last4,
    totalDuePaise: rupeesToPaise(totalNum),
    minDuePaise,
    dueDateText: parsedDue.text,
    dueDateMs: parsedDue.ms,
    monthKey,
    statementDate: sms.date,
    updatedAt: Date.now(),
  };
}

/**
 * Parses upcoming Loan / EMI / NACH due reminder SMSs (HDFC Loan, CanFinHomes, IndianBank, etc.)
 * so they appear in Vault -> Loans & EMIs without entering monthly expenses.
 */
export function parseLoanEmiReminder(sms: RawSmsMessage): LoanEmiBill | null {
  const body = sms.body.trim();
  if (!body) return null;

  const hasLoanSignal =
    /\b(?:emi|instalment|installment|loan\s*a\/?c|nach\s*debit|housing\s*finance|home\s*loan|car\s*loan|personal\s*loan|canfin)\b/i.test(
      body,
    );
  const hasReminderSignal =
    /\b(?:is\s+due\s+on|due\s+on|will\s+be\s+debited|ensure\s+sufficient\s+balance|avoid\s+(?:bounce|overdue|penal)|gentle\s+reminder|ignore\s+if\s+paid|pl(?:s|ease)?\s+pay\s+before)\b/i.test(
      body,
    );
  const isPromoOrFailed =
    /\b(?:pre-?approved|apply now|avail loan|otp|one[- ]time password)\b/i.test(body);

  if (!hasLoanSignal || !hasReminderSignal || isPromoOrFailed) {
    return null;
  }

  const emiAmountMatch = body.match(
    /(?:emi|instalment|installment)\s*(?:of|:)?\s*(?:Rs\.?|INR|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  );
  const amountVal = emiAmountMatch?.[1]
    ? Number.parseFloat(emiAmountMatch[1].replace(/,/g, ''))
    : extractAmount(body);
  if (!amountVal || !Number.isFinite(amountVal) || amountVal <= 0) {
    return null;
  }

  const dueMatch = body.match(
    /(?:due\s*(?:date|on|by)|debited\s+on)\s*(?::|is)?\s*([0-9]{1,2}[-/. ](?:[A-Za-z]{3,9}|[0-9]{1,2})[-/. ][0-9]{2,4})/i,
  );
  const parsedDue = dueMatch?.[1] ? parseDueDateString(dueMatch[1]) : { text: null, ms: null };

  const loanAcctMatch = body.match(
    /(?:loan\s*a\/?c(?:\s*no\.?)?)\s*[*xX]*([0-9]{4,12})\b/i,
  );
  const loanLast4 = loanAcctMatch?.[1] ? loanAcctMatch[1].slice(-4) : null;
  const lenderName = inferBankName(sms.address, body);
  const bankToken = lenderName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'LOAN';
  const sourceKey = loanLast4 ? `${bankToken}-LOAN-${loanLast4}` : `${bankToken}-LOAN`;
  const monthKey = toMonthKey(sms.date);
  const amountPaise = rupeesToPaise(amountVal);

  return {
    id: loanLast4
      ? `loan:${sourceKey}:${monthKey}`
      : `loan:${sourceKey}:${monthKey}:${amountPaise}`,
    rawMessageId: sms.id,
    sourceKey,
    lenderName,
    loanLast4,
    amountPaise,
    dueDateText: parsedDue.text,
    dueDateMs: parsedDue.ms,
    monthKey,
    noticeDate: sms.date,
    updatedAt: Date.now(),
  };
}
