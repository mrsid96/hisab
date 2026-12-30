import { normalizeMerchantToken } from './classification';
import type { ParsedSmsResult, Transaction, TransactionCandidate } from '../types';

export type ReconciliationOutcome =
  | 'confirmed_duplicate'
  | 'potential_duplicate'
  | 'related_notification'
  | 'separate_transaction'
  | 'insufficient_info';

export interface ReconciliationDecision {
  outcome: ReconciliationOutcome;
  matchedCandidateId?: string;
  reason?: string;
  autoAttachEvidence: boolean;
}

export interface ReconciliationWindowsMs {
  sameAccountWindowMs: number;
  crossSourceWindowMs: number;
  pendingAuthToCaptureWindowMs: number;
  fuzzyWindowMs: number;
}

export const DEFAULT_RECONCILIATION_WINDOWS: ReconciliationWindowsMs = {
  sameAccountWindowMs: 5 * 60 * 1000, // 5 minutes
  crossSourceWindowMs: 3 * 60 * 1000, // 3 minutes (e.g., Bank SMS + GPay SMS)
  pendingAuthToCaptureWindowMs: 48 * 60 * 60 * 1000, // 48 hours
  fuzzyWindowMs: 10 * 60 * 1000, // 10 minutes
};

const GENERIC_MERCHANTS = new Set(['', 'unknown merchant', 'upi', 'card', 'bank']);

function merchantsTokenOverlap(a: string, b: string): 'exact' | 'fuzzy' | 'none' | 'unknown' {
  const na = normalizeMerchantToken(a);
  const nb = normalizeMerchantToken(b);
  if (GENERIC_MERCHANTS.has(na) || GENERIC_MERCHANTS.has(nb)) {
    return 'unknown';
  }
  if (na === nb) return 'exact';
  if (na.includes(nb) || nb.includes(na)) return 'fuzzy';

  const wordsA = new Set(na.split(' ').filter((w) => w.length >= 3));
  const wordsB = new Set(nb.split(' ').filter((w) => w.length >= 3));
  if (wordsA.size === 0 || wordsB.size === 0) return 'none';

  let overlap = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) overlap += 1;
  }
  if (overlap > 0) return 'fuzzy';
  return 'none';
}

export function reconcileParsedAgainstCandidates(
  parsed: ParsedSmsResult,
  existingCandidates: TransactionCandidate[],
  windows: ReconciliationWindowsMs = DEFAULT_RECONCILIATION_WINDOWS,
): ReconciliationDecision {
  // Only compare against active candidates (not already ignored or merged away as duplicate)
  const pool = existingCandidates.filter(
    (c) => c.status !== 'duplicate' && c.status !== 'ignored',
  );

  // 1. Exact UTR / RRN match
  if (parsed.utr) {
    const match = pool.find(
      (c) =>
        c.utr &&
        c.utr === parsed.utr &&
        c.amount === parsed.amountPaise &&
        c.direction === parsed.direction,
    );
    if (match) {
      return {
        outcome: 'confirmed_duplicate',
        matchedCandidateId: match.id,
        reason: `Exact UTR ${parsed.utr} match`,
        autoAttachEvidence: true,
      };
    }
  }

  // 2. Exact Card Transaction Reference match
  if (parsed.cardRef) {
    const match = pool.find(
      (c) =>
        c.cardRef &&
        c.cardRef === parsed.cardRef &&
        c.amount === parsed.amountPaise &&
        c.direction === parsed.direction,
    );
    if (match) {
      return {
        outcome: 'confirmed_duplicate',
        matchedCandidateId: match.id,
        reason: `Exact card ref ${parsed.cardRef} match`,
        autoAttachEvidence: true,
      };
    }
  }

  for (const cand of pool) {
    if (cand.amount !== parsed.amountPaise || cand.direction !== parsed.direction) {
      continue;
    }

    const dt = Math.abs(cand.transactionDate - parsed.timestamp);
    const sameAccount =
      Boolean(cand.accountId) &&
      Boolean(parsed.sourceKey) &&
      cand.accountId === parsed.sourceKey;
    const merchantMatch = merchantsTokenOverlap(cand.merchant, parsed.displayPayee);
    const rawMatch = merchantsTokenOverlap(cand.rawMerchant, parsed.rawPayee);
    const bestMerchantMatch =
      merchantMatch === 'exact' || rawMatch === 'exact'
        ? 'exact'
        : merchantMatch === 'fuzzy' || rawMatch === 'fuzzy'
          ? 'fuzzy'
          : merchantMatch === 'unknown' || rawMatch === 'unknown'
            ? 'unknown'
            : 'none';

    // Pending card authorisation followed by posted capture (up to 48h)
    if (
      sameAccount &&
      (cand.isPendingAuth || parsed.isPendingAuth) &&
      cand.isPendingAuth !== parsed.isPendingAuth &&
      dt <= windows.pendingAuthToCaptureWindowMs &&
      bestMerchantMatch !== 'none'
    ) {
      return {
        outcome: 'confirmed_duplicate',
        matchedCandidateId: cand.id,
        reason: 'Pending card authorization matched with posted transaction',
        autoAttachEvidence: true,
      };
    }

    // 3. Same account + amount + compatible timestamp
    if (sameAccount && dt <= windows.sameAccountWindowMs) {
      if (bestMerchantMatch === 'exact') {
        return {
          outcome: 'confirmed_duplicate',
          matchedCandidateId: cand.id,
          reason: 'Same account, amount, merchant & time window',
          autoAttachEvidence: true,
        };
      }
      if (bestMerchantMatch === 'fuzzy' || bestMerchantMatch === 'unknown') {
        return {
          outcome: 'potential_duplicate',
          matchedCandidateId: cand.id,
          reason: 'Same account, amount & timestamp — verify in Nightly',
          autoAttachEvidence: false,
        };
      }
      // Explicitly different known merchants on same account & amount -> separate legitimate transactions!
      continue;
    }

    // 4. Same amount + merchant + payment rail (cross-source: e.g., HDFC bank SMS + GPay SMS)
    if (dt <= windows.crossSourceWindowMs && bestMerchantMatch === 'exact') {
      if (cand.paymentRail === parsed.rail || parsed.rail === 'UPI' || cand.paymentRail === 'UPI') {
        return {
          outcome: 'confirmed_duplicate',
          matchedCandidateId: cand.id,
          reason: `Cross-source match for ${parsed.displayPayee} (${cand.accountId ?? cand.paymentRail} + ${parsed.sourceKey})`,
          autoAttachEvidence: true,
        };
      }
    }

    // 5. Fuzzy merchant + compatible timestamp (ambiguous -> send to Nightly, never auto-merge!)
    if (dt <= windows.fuzzyWindowMs && (bestMerchantMatch === 'fuzzy' || bestMerchantMatch === 'exact')) {
      return {
        outcome: 'potential_duplicate',
        matchedCandidateId: cand.id,
        reason: `Similar ${cand.merchant} payment within ${Math.ceil(dt / 60000)}m`,
        autoAttachEvidence: false,
      };
    }
  }

  return {
    outcome: 'separate_transaction',
    autoAttachEvidence: false,
  };
}

export function findRefundOrReversalTarget(
  candidate: Pick<TransactionCandidate, 'amount' | 'type' | 'merchant' | 'rawMerchant' | 'accountId' | 'transactionDate'>,
  confirmedLedger: Transaction[],
): Transaction | undefined {
  if (candidate.type !== 'refund' && candidate.type !== 'reversal') {
    return undefined;
  }

  const maxLookbackMs = 60 * 24 * 60 * 60 * 1000; // 60 days
  const expenses = confirmedLedger
    .filter(
      (tx) =>
        tx.type === 'expense' &&
        tx.direction === 'debit' &&
        tx.transactionDate <= candidate.transactionDate + 60_000 &&
        candidate.transactionDate - tx.transactionDate <= maxLookbackMs &&
        tx.amount >= candidate.amount, // supports full and partial refunds
    )
    .sort((a, b) => b.transactionDate - a.transactionDate);

  // Prefer exact amount + same account + merchant match
  const exact = expenses.find(
    (tx) =>
      tx.amount === candidate.amount &&
      (!candidate.accountId || !tx.accountId || tx.accountId === candidate.accountId) &&
      merchantsTokenOverlap(tx.merchant, candidate.merchant) !== 'none',
  );
  if (exact) return exact;

  // Next: partial refund on same merchant & account
  const merchantMatch = expenses.find(
    (tx) =>
      (!candidate.accountId || !tx.accountId || tx.accountId === candidate.accountId) &&
      (merchantsTokenOverlap(tx.merchant, candidate.merchant) === 'exact' ||
        merchantsTokenOverlap(tx.merchant, candidate.merchant) === 'fuzzy'),
  );
  if (merchantMatch) return merchantMatch;

  // Reversal with exact same amount & account within 24 hours
  if (candidate.type === 'reversal') {
    return expenses.find(
      (tx) =>
        tx.amount === candidate.amount &&
        tx.accountId === candidate.accountId &&
        candidate.transactionDate - tx.transactionDate <= 24 * 60 * 60 * 1000,
    );
  }

  return undefined;
}
