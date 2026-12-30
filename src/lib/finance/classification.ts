import { CATEGORIES } from '../categories';
import type {
  CategoryId,
  FinancialEventType,
  MerchantRule,
  PaymentRail,
  TransactionDirection,
  TransactionKind,
} from '../types';

export function normalizeMerchantToken(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9@._\s-]/g, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingMerchantRule(
  rawPayee: string,
  vpa: string | null,
  rules: MerchantRule[],
): MerchantRule | undefined {
  const normPayee = normalizeMerchantToken(rawPayee);
  const rawLower = rawPayee.trim().toLowerCase();
  const vpaLower = (vpa || '').trim().toLowerCase();
  const normVpaHandle = vpaLower ? normalizeMerchantToken(vpaLower.split('@')[0]) : '';

  return rules.find((r) => {
    if (r.enabled === false) return false;
    const candidates = [r.pattern, ...(r.aliases || [])]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    return candidates.some((token) => {
      const normToken = normalizeMerchantToken(token);
      if (!normToken) return false;
      return (
        rawLower.includes(token) ||
        normPayee.includes(normToken) ||
        (vpaLower && vpaLower.includes(token)) ||
        (normVpaHandle && normVpaHandle.includes(normToken))
      );
    });
  });
}

export interface ClassificationResult {
  eventType: FinancialEventType;
  category: CategoryId;
  kind: TransactionKind;
  isFixed: boolean;
  confidenceDelta: number;
}

export function isCreditCardBillPaymentText(haystack: string): boolean {
  return /\b(?:credit\s*card\s*(?:bill|payment|pymt|repayment)|card\s*bill\s*payment|cred\.club|cred\s*pay|cred\s*card|cheq|bbps\s*(?:cc|card)|billdesk\s*cc|cc\s*bill|cc\s*pymt|cc\s*payment|sbi\s*card\s*pay|hdfc\s*card\s*pay|icici\s*card\s*pay|axis\s*card\s*pay)\b/i.test(
    haystack,
  ) ||
  /\b(?:received|credited)\s+(?:towards|for|on)\s+(?:your\s+)?(?:[a-z]+\s+){0,3}(?:credit\s*)?card\b/i.test(
    haystack,
  ) ||
  /\bcred\b/i.test(haystack) && /\b(?:upi|bill|pay|card|bank)\b/i.test(haystack);
}

export function classifyFinancialEvent(params: {
  body: string;
  payee: string;
  direction: TransactionDirection;
  rail: PaymentRail;
  isPendingAuth?: boolean;
  matchedRule?: MerchantRule;
}): ClassificationResult {
  const { body, payee, direction, rail, isPendingAuth, matchedRule } = params;
  const haystack = `${payee} ${body}`.toLowerCase();

  // 1. Credit-side events: refund, reversal, cashback, loan disbursement, or earned income
  if (direction === 'credit') {
    if (/\b(?:reversal|reversed|chargeback)\b/i.test(body)) {
      return {
        eventType: 'reversal',
        category: matchedRule?.category ?? inferCategoryFromKeywords(haystack),
        kind: 'refund',
        isFixed: false,
        confidenceDelta: 0.15,
      };
    }
    if (/\b(?:refund|refunded)\b/i.test(body)) {
      return {
        eventType: 'refund',
        category: matchedRule?.category ?? inferCategoryFromKeywords(haystack),
        kind: 'refund',
        isFixed: false,
        confidenceDelta: 0.15,
      };
    }
    if (/\b(?:cashback|cash\s*back|reward\s*credit)\b/i.test(body)) {
      return {
        eventType: 'cashback',
        category: 'other',
        kind: 'refund',
        isFixed: false,
        confidenceDelta: 0.15,
      };
    }
    if (/\b(?:loan\s*disburs|disbursed|personal\s*loan|loan\s*credited)\b/i.test(body)) {
      return {
        eventType: 'loan_disbursement',
        category: 'transfers',
        kind: 'transfer',
        isFixed: false,
        confidenceDelta: 0.15,
      };
    }
    if (isCreditCardBillPaymentText(haystack)) {
      return {
        eventType: 'cc_payment',
        category: 'transfers',
        kind: 'transfer',
        isFixed: false,
        confidenceDelta: 0.2,
      };
    }
    if (
      /\b(?:salary|sal\s*cr|payroll|dividend|interest\s*credited|neft\s*cr|imps\s*cr|received\s*from)\b/i.test(
        body,
      )
    ) {
      return {
        eventType: 'income',
        category: 'income',
        kind: 'transfer', // legacy kind never counts as expense
        isFixed: false,
        confidenceDelta: 0.1,
      };
    }
    // Generic credit without clear salary/refund signal -> transfer unless user reclassifies in Nightly
    return {
      eventType: matchedRule?.eventType ?? 'transfer',
      category: matchedRule?.category ?? 'transfers',
      kind: 'transfer',
      isFixed: false,
      confidenceDelta: -0.1,
    };
  }

  // 2. Failed / declined debit must never be counted as completed expense
  if (
    /\b(?:failed|declined|unsuccessful|could not be processed|insufficient balance|bounced)\b/i.test(
      body,
    )
  ) {
    return {
      eventType: 'failed',
      category: 'other',
      kind: 'ignored',
      isFixed: false,
      confidenceDelta: 0.2,
    };
  }

  // 3. Explicit user merchant rule precedence
  if (matchedRule) {
    const resolvedType: FinancialEventType =
      matchedRule.eventType ??
      (matchedRule.kind === 'transfer'
        ? 'transfer'
        : matchedRule.kind === 'refund'
          ? 'refund'
          : 'expense');
    return {
      eventType: resolvedType,
      category: matchedRule.category,
      kind: matchedRule.kind,
      isFixed: matchedRule.kind === 'fixed',
      confidenceDelta: 0.25,
    };
  }

  // 4. Credit card bill payment -> cc_payment (excluded from consumption)
  if (isCreditCardBillPaymentText(haystack)) {
    return {
      eventType: 'cc_payment',
      category: 'transfers',
      kind: 'transfer',
      isFixed: false,
      confidenceDelta: 0.2,
    };
  }

  // 5. Self transfer / own account transfer -> transfer
  if (/\b(?:self\s*transfer|own\s*account|trf\s*to\s*self)\b/i.test(haystack)) {
    return {
      eventType: 'transfer',
      category: 'transfers',
      kind: 'transfer',
      isFixed: false,
      confidenceDelta: 0.15,
    };
  }

  // 6. ATM / cash withdrawal -> cash_withdrawal (transfer to cash holdings, NOT consumption)
  if (rail === 'ATM' || /\b(?:atm\s*cash|cash\s*withdrawal|withdrawn\s*at\s*atm|nfs\/cash)\b/i.test(haystack)) {
    return {
      eventType: 'cash_withdrawal',
      category: 'cash',
      kind: 'transfer',
      isFixed: false,
      confidenceDelta: 0.2,
    };
  }

  // 7. EMI principal vs EMI interest
  if (/\bemi\s*interest|interest\s*component\b/i.test(haystack)) {
    return {
      eventType: 'emi_interest',
      category: 'bills',
      kind: 'fixed',
      isFixed: true,
      confidenceDelta: 0.1,
    };
  }
  if (/\bemi\s*principal|loan\s*emi|emi\s*deducted|auto[- ]?debit\s*emi\b/i.test(haystack)) {
    return {
      eventType: 'emi_principal',
      category: 'bills',
      kind: 'fixed',
      isFixed: true,
      confidenceDelta: 0.1,
    };
  }

  // 8. Standard expense categorization via keywords
  const category = inferCategoryFromKeywords(haystack);
  const isFixed =
    category === 'bills' &&
    /\b(?:rent|emi|sip|airtel|jio|electricity|broadband|fibernet|insurance)\b/i.test(haystack);

  return {
    eventType: 'expense',
    category,
    kind: isFixed ? 'fixed' : 'expense',
    isFixed,
    confidenceDelta: isPendingAuth ? -0.15 : category === 'other' ? -0.1 : 0.1,
  };
}

export function inferCategoryFromKeywords(haystack: string): CategoryId {
  for (const cat of CATEGORIES) {
    if (cat.keywords.some((kw) => haystack.includes(kw))) {
      return cat.id;
    }
  }
  return 'other';
}

export function eventCountsAsExpense(type: FinancialEventType): boolean {
  return type === 'expense' || type === 'emi_interest';
}

export function eventCountsAsIncome(type: FinancialEventType): boolean {
  return type === 'income';
}

export function eventReducesExpense(type: FinancialEventType): boolean {
  return type === 'refund' || type === 'reversal';
}
