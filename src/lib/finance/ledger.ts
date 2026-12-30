import { SOURCE_COLORS } from '../categories';
import { computeSmsFingerprint, db, updateSettings } from '../db';
import {
  PARSER_VERSION,
  parseCreditCardBillStatement,
  parseLoanEmiReminder,
  parseSmsMessage,
} from '../smsParser';
import { findMatchingMerchantRule, normalizeMerchantToken } from './classification';
import { makeId, paiseToRupees, rupeesToPaise } from './money';
import { findRefundOrReversalTarget, reconcileParsedAgainstCandidates } from './reconciliation';
import type {
  CategoryId,
  CreditCardBill,
  FinancialEventType,
  LoanEmiBill,
  MerchantRule,
  ParsedSmsResult,
  PaymentRail,
  PaymentSource,
  RawMessage,
  RawSmsMessage,
  ReviewBucket,
  Transaction,
  TransactionCandidate,
  TransactionEvent,
  TransactionSplit,
  VibeTag,
} from '../types';

function determineReviewBucket(
  parsed: ParsedSmsResult,
  reconcileOutcome: string,
  recurringMerchantTokens: Set<string>,
): ReviewBucket {
  if (reconcileOutcome === 'potential_duplicate') return 'duplicate';
  if (parsed.eventType === 'refund' || parsed.eventType === 'reversal') return 'refund_reversal';
  if (parsed.rawPayee === 'Unknown Merchant' && !parsed.matchedRuleId) return 'unrecognised_merchant';
  if (parsed.confidence === 'low' || parsed.uncertainFields.length > 0) return 'uncertain';
  const norm = normalizeMerchantToken(parsed.displayPayee);
  if (norm && recurringMerchantTokens.has(norm)) return 'unusual_recurring';
  return 'normal';
}

function resolveCanonicalSourceKey(
  rawSourceKey: string,
  sourceMap: Map<string, PaymentSource>,
): string {
  for (const src of sourceMap.values()) {
    if (!src.hidden && src.aliases?.includes(rawSourceKey)) {
      return src.sourceKey;
    }
  }
  return rawSourceKey;
}

async function ensureSourceForParsed(
  parsed: ParsedSmsResult,
  sourceMap: Map<string, PaymentSource>,
  colorIndexRef: { current: number },
): Promise<string> {
  const canonicalKey = resolveCanonicalSourceKey(parsed.sourceKey, sourceMap);
  const existing = sourceMap.get(canonicalKey);
  if (existing && !existing.hidden) {
    const patch: Partial<PaymentSource> = {};
    if (parsed.availableBalancePaise !== null) {
      patch.extractedBalancePaise = parsed.availableBalancePaise;
    }
    if (parsed.creditLimitPaise !== null) {
      patch.extractedLimitPaise = parsed.creditLimitPaise;
    }
    if (Object.keys(patch).length > 0) {
      await db.sources.update(existing.sourceKey, patch);
      sourceMap.set(existing.sourceKey, { ...existing, ...patch });
    }
    return existing.sourceKey;
  }

  const niceLabel = parsed.accountLast4
    ? `${parsed.bankName} ${parsed.sourceTypeHint === 'credit_card' ? 'Card ' : ''}••${parsed.accountLast4}`
    : `${parsed.bankName} ${parsed.sourceTypeHint === 'wallet' ? 'Wallet' : 'Account'}`;

  const newSource: PaymentSource = {
    sourceKey: canonicalKey,
    bankName: parsed.bankName,
    accountLast4: parsed.accountLast4,
    type: parsed.sourceTypeHint,
    nickname: niceLabel,
    monthlyLimit: null,
    extractedBalancePaise: parsed.availableBalancePaise,
    extractedLimitPaise: parsed.creditLimitPaise,
    color: SOURCE_COLORS[colorIndexRef.current % SOURCE_COLORS.length],
  };
  colorIndexRef.current += 1;
  await db.sources.put(newSource);
  sourceMap.set(canonicalKey, newSource);
  return canonicalKey;
}

export interface IngestBatchResult {
  scanned: number;
  imported: number;
  mergedDuplicates: number;
  potentialDuplicates: number;
  skippedNonTxn: number;
  duplicates: number; // already-ingested raw SMS count
}

export async function ingestSmsBatch(
  messages: RawSmsMessage[],
  autoConfirmHighConfidenceTransfersAndBackfill = false,
): Promise<IngestBatchResult> {
  const [rules, patterns, existingSources, existingRaw, existingCandidates, existingLedger] =
    await Promise.all([
      db.merchantRules.toArray(),
      db.customPatterns.toArray(),
      db.sources.toArray(),
      db.rawMessages.toArray(),
      db.candidates.toArray(),
      db.ledger.toArray(),
    ]);

  const rawIdSet = new Set(existingRaw.map((r) => r.id));
  const sourceMap = new Map(existingSources.map((s) => [s.sourceKey, s]));
  const colorIndexRef = { current: existingSources.length };
  const candidatePool = [...existingCandidates];

  // Build set of merchants seen 3+ times to highlight recurring patterns if needed
  const merchantCounts = new Map<string, number>();
  for (const tx of existingLedger) {
    const n = normalizeMerchantToken(tx.merchant);
    if (n) merchantCounts.set(n, (merchantCounts.get(n) || 0) + 1);
  }
  const recurringTokens = new Set(
    Array.from(merchantCounts.entries())
      .filter(([, cnt]) => cnt >= 3)
      .map(([k]) => k),
  );

  let imported = 0;
  let mergedDuplicates = 0;
  let potentialDuplicates = 0;
  let skippedNonTxn = 0;
  let alreadySeenRaw = 0;

  await db.transaction(
    'rw',
    [db.rawMessages, db.candidates, db.ledger, db.events, db.sources, db.ccBills, db.loanBills],
    async () => {
      for (const sms of messages) {
        if (rawIdSet.has(sms.id)) {
          alreadySeenRaw += 1;
          continue;
        }

        const fingerprint = computeSmsFingerprint(sms.address, sms.date, sms.body);
        const parsed = parseSmsMessage(sms, rules, patterns);
        const ccBill = parseCreditCardBillStatement(sms);
        const loanBill = parseLoanEmiReminder(sms);

        // Preserve immutable raw SMS record
        const rawRecord: RawMessage = {
          id: sms.id,
          address: sms.address,
          receivedAt: sms.date,
          body: sms.body,
          fingerprint,
          processedAt: Date.now(),
          parserVersion: PARSER_VERSION,
        };
        await db.rawMessages.put(rawRecord);
        rawIdSet.add(sms.id);

        if (ccBill) {
          await db.ccBills.put(ccBill);
        }
        if (loanBill) {
          await db.loanBills.put(loanBill);
        }

        if (!parsed.isTransaction || parsed.eventType === 'failed') {
          skippedNonTxn += 1;
          continue;
        }

        const resolvedSourceKey = await ensureSourceForParsed(parsed, sourceMap, colorIndexRef);
        const normalizedParsed: ParsedSmsResult =
          resolvedSourceKey === parsed.sourceKey
            ? parsed
            : { ...parsed, sourceKey: resolvedSourceKey };

        const rec = reconcileParsedAgainstCandidates(normalizedParsed, candidatePool);

        if (rec.outcome === 'confirmed_duplicate' && rec.matchedCandidateId) {
          const target = candidatePool.find((c) => c.id === rec.matchedCandidateId);
          if (target) {
            const updatedRawIds = Array.from(new Set([...target.rawMessageIds, sms.id]));
            const nextIsPendingAuth = target.isPendingAuth && parsed.isPendingAuth;
            const nextUtr = target.utr || parsed.utr;
            const nextCardRef = target.cardRef || parsed.cardRef;
            const now = Date.now();

            await db.candidates.update(target.id, {
              rawMessageIds: updatedRawIds,
              isPendingAuth: nextIsPendingAuth,
              utr: nextUtr,
              cardRef: nextCardRef,
              updatedAt: now,
            });
            target.rawMessageIds = updatedRawIds;
            target.isPendingAuth = nextIsPendingAuth;
            target.utr = nextUtr;
            target.cardRef = nextCardRef;

            // Also attach evidence to confirmed ledger entry if already confirmed
            const linkedLedger = await db.ledger.where('candidateId').equals(target.id).first();
            if (linkedLedger) {
              await db.ledger.update(linkedLedger.id, {
                rawMessageIds: updatedRawIds,
                utr: linkedLedger.utr || nextUtr,
                cardRef: linkedLedger.cardRef || nextCardRef,
                updatedAt: now,
              });
            }

            await db.events.add({
              id: makeId('ev'),
              candidateId: target.id,
              transactionId: linkedLedger?.id,
              action: 'merged',
              changes: {
                addedRawMessageId: sms.id,
                reason: rec.reason,
              },
              createdAt: now,
            });

            mergedDuplicates += 1;
            continue;
          }
        }

        const matchedRule = findMatchingMerchantRule(parsed.rawPayee, parsed.vpa, rules);
        const now = Date.now();
        const candidateId = makeId('cand');

        // Link refunds / reversals to original confirmed expense when identifiable
        const refundTarget = findRefundOrReversalTarget(
          {
            amount: normalizedParsed.amountPaise,
            type: normalizedParsed.eventType,
            merchant: normalizedParsed.displayPayee,
            rawMerchant: normalizedParsed.rawPayee,
            accountId: normalizedParsed.sourceKey,
            transactionDate: normalizedParsed.timestamp,
          },
          existingLedger,
        );

        const reviewBucket = determineReviewBucket(normalizedParsed, rec.outcome, recurringTokens);
        if (rec.outcome === 'potential_duplicate') {
          potentialDuplicates += 1;
        }

        const shouldAutoConfirm =
          rec.outcome !== 'potential_duplicate' &&
          (autoConfirmHighConfidenceTransfersAndBackfill ||
            normalizedParsed.eventType === 'cc_payment' ||
            normalizedParsed.eventType === 'cash_withdrawal');

        const candidate: TransactionCandidate = {
          id: candidateId,
          source: 'sms',
          rawMessageIds: [sms.id],
          amount: normalizedParsed.amountPaise,
          direction: normalizedParsed.direction,
          type: normalizedParsed.eventType,
          isFixed: normalizedParsed.isFixed,
          merchant: normalizedParsed.displayPayee,
          rawMerchant: normalizedParsed.rawPayee,
          vpa: normalizedParsed.vpa,
          category: normalizedParsed.category,
          accountId: normalizedParsed.sourceKey,
          bankName: normalizedParsed.bankName,
          accountLast4: normalizedParsed.accountLast4,
          paymentRail: normalizedParsed.rail,
          utr: normalizedParsed.utr,
          cardRef: normalizedParsed.cardRef,
          availableBalancePaise: normalizedParsed.availableBalancePaise,
          creditLimitPaise: normalizedParsed.creditLimitPaise,
          isPendingAuth: normalizedParsed.isPendingAuth,
          confidence: normalizedParsed.confidenceScore,
          confidenceLevel: normalizedParsed.confidence,
          uncertainFields: normalizedParsed.uncertainFields,
          reviewBucket,
          duplicateOfCandidateId: rec.matchedCandidateId ?? null,
          reconciliationOutcome: rec.outcome,
          reconciliationReason: rec.reason,
          linkedTransactionId: refundTarget?.id ?? null,
          vibe: matchedRule?.vibe ?? null,
          isLateNight: normalizedParsed.isLateNight,
          status: shouldAutoConfirm ? 'confirmed' : 'pending',
          transactionDate: normalizedParsed.timestamp,
          createdAt: now,
          updatedAt: now,
        };

        await db.candidates.put(candidate);
        candidatePool.push(candidate);

        await db.events.add({
          id: makeId('ev'),
          candidateId,
          action: 'created',
          changes: {
            source: 'sms',
            confidence: parsed.confidenceScore,
            reconciliationOutcome: rec.outcome,
          },
          createdAt: now,
        });

        if (shouldAutoConfirm) {
          const txId = makeId('tx');
          const ledgerEntry: Transaction = {
            id: txId,
            amount: candidate.amount,
            direction: candidate.direction,
            type: candidate.type,
            isFixed: candidate.isFixed,
            merchant: candidate.merchant,
            rawMerchant: candidate.rawMerchant,
            vpa: candidate.vpa,
            category: candidate.category || 'other',
            accountId: candidate.accountId,
            bankName: candidate.bankName,
            accountLast4: candidate.accountLast4,
            paymentRail: candidate.paymentRail,
            utr: candidate.utr,
            cardRef: candidate.cardRef,
            source: 'sms',
            candidateId,
            rawMessageIds: [...candidate.rawMessageIds],
            linkedTransactionId: candidate.linkedTransactionId,
            vibe: candidate.vibe ?? null,
            note: '',
            isLateNight: candidate.isLateNight,
            transactionDate: candidate.transactionDate,
            confirmedAt: now,
            updatedAt: now,
          };
          await db.ledger.put(ledgerEntry);
          existingLedger.push(ledgerEntry);

          await db.events.add({
            id: makeId('ev'),
            transactionId: txId,
            candidateId,
            action: 'confirmed',
            changes: { autoConfirmed: true },
            createdAt: now,
          });
        }

        imported += 1;
      }
    },
  );

  await updateSettings({ lastImportAt: Date.now() });

  return {
    scanned: messages.length,
    imported,
    mergedDuplicates,
    potentialDuplicates,
    skippedNonTxn,
    duplicates: alreadySeenRaw,
  };
}

/** Legacy alias for backward compatibility */
export const importSmsBatch = ingestSmsBatch;

export interface ConfirmCandidateOverrides {
  merchant?: string;
  amountPaise?: number;
  category?: CategoryId;
  type?: FinancialEventType;
  isFixed?: boolean;
  accountId?: string;
  vibe?: VibeTag;
  note?: string;
  linkedTransactionId?: string | null;
  splits?: TransactionSplit[];
}

export async function confirmCandidate(
  candidateId: string,
  overrides: ConfirmCandidateOverrides = {},
  rememberMerchant = false,
): Promise<Transaction | null> {
  return db.transaction(
    'rw',
    [db.candidates, db.ledger, db.events, db.merchantRules],
    async () => {
      const cand = await db.candidates.get(candidateId);
      if (!cand) return null;

      // Idempotency guard: if already confirmed, return existing ledger entry without duplicating!
      const existingLedger = await db.ledger.where('candidateId').equals(candidateId).first();
      if (cand.status === 'confirmed' && existingLedger) {
        return existingLedger;
      }

      const now = Date.now();
      const finalMerchant = (overrides.merchant ?? cand.merchant).trim() || cand.rawMerchant;
      const finalType = overrides.type ?? cand.type;
      const finalCategory: CategoryId =
        overrides.category ??
        (finalType === 'transfer' || finalType === 'cc_payment'
          ? 'transfers'
          : finalType === 'cash_withdrawal'
            ? 'cash'
            : finalType === 'income'
              ? 'income'
              : cand.category || 'other');
      const finalAmount = overrides.amountPaise ?? cand.amount;
      const finalAccountId = overrides.accountId ?? cand.accountId;
      const finalIsFixed = overrides.isFixed ?? cand.isFixed ?? false;
      const finalVibe = overrides.vibe !== undefined ? overrides.vibe : cand.vibe ?? null;
      const finalLinked =
        overrides.linkedTransactionId !== undefined
          ? overrides.linkedTransactionId
          : cand.linkedTransactionId ?? null;

      await db.candidates.update(candidateId, {
        merchant: finalMerchant,
        amount: finalAmount,
        category: finalCategory,
        type: finalType,
        isFixed: finalIsFixed,
        accountId: finalAccountId,
        vibe: finalVibe,
        linkedTransactionId: finalLinked,
        status: 'confirmed',
        updatedAt: now,
      });

      const txId = existingLedger?.id || makeId('tx');
      const ledgerEntry: Transaction = {
        id: txId,
        amount: finalAmount,
        direction: cand.direction,
        type: finalType,
        isFixed: finalIsFixed,
        merchant: finalMerchant,
        rawMerchant: cand.rawMerchant,
        vpa: cand.vpa,
        category: finalCategory,
        accountId: finalAccountId,
        bankName: cand.bankName,
        accountLast4: cand.accountLast4,
        paymentRail: cand.paymentRail,
        utr: cand.utr,
        cardRef: cand.cardRef,
        source: cand.source,
        candidateId,
        rawMessageIds: [...cand.rawMessageIds],
        linkedTransactionId: finalLinked,
        splits: overrides.splits,
        vibe: finalVibe,
        note: overrides.note?.trim() || '',
        isLateNight: cand.isLateNight,
        transactionDate: cand.transactionDate,
        confirmedAt: now,
        updatedAt: now,
      };

      await db.ledger.put(ledgerEntry);

      await db.events.add({
        id: makeId('ev'),
        transactionId: txId,
        candidateId,
        action: 'confirmed',
        changes: {
          merchant: finalMerchant !== cand.merchant ? { from: cand.merchant, to: finalMerchant } : undefined,
          category: finalCategory !== cand.category ? { from: cand.category, to: finalCategory } : undefined,
          type: finalType !== cand.type ? { from: cand.type, to: finalType } : undefined,
        },
        createdAt: now,
      });

      if (rememberMerchant && finalType !== 'failed') {
        await upsertMerchantRule({
          rawToken: cand.vpa || cand.rawMerchant || finalMerchant,
          displayName: finalMerchant,
          category: finalCategory,
          eventType: finalType,
          isFixed: finalIsFixed,
          vibe: finalVibe,
        });
      }

      return ledgerEntry;
    },
  );
}

export async function ignoreCandidate(candidateId: string, reason = 'user_ignored'): Promise<void> {
  await db.transaction('rw', [db.candidates, db.events], async () => {
    const cand = await db.candidates.get(candidateId);
    if (!cand) return;
    const now = Date.now();
    await db.candidates.update(candidateId, {
      status: 'ignored',
      updatedAt: now,
    });
    await db.events.add({
      id: makeId('ev'),
      candidateId,
      action: 'ignored',
      changes: { previousStatus: cand.status, reason },
      createdAt: now,
    });
  });
}

export async function resolveDuplicateCandidate(
  candidateId: string,
  action: 'merge' | 'keep_separate',
): Promise<void> {
  await db.transaction('rw', [db.candidates, db.ledger, db.events], async () => {
    const cand = await db.candidates.get(candidateId);
    if (!cand) return;
    const now = Date.now();

    if (action === 'merge' && cand.duplicateOfCandidateId) {
      const target = await db.candidates.get(cand.duplicateOfCandidateId);
      if (target) {
        const mergedRawIds = Array.from(new Set([...target.rawMessageIds, ...cand.rawMessageIds]));
        await db.candidates.update(target.id, {
          rawMessageIds: mergedRawIds,
          updatedAt: now,
        });
        const linkedLedger = await db.ledger.where('candidateId').equals(target.id).first();
        if (linkedLedger) {
          await db.ledger.update(linkedLedger.id, {
            rawMessageIds: mergedRawIds,
            updatedAt: now,
          });
        }
        await db.candidates.update(candidateId, {
          status: 'duplicate',
          updatedAt: now,
        });
        await db.events.add({
          id: makeId('ev'),
          candidateId,
          transactionId: linkedLedger?.id,
          action: 'merged',
          changes: { mergedIntoCandidateId: target.id, addedRawIds: cand.rawMessageIds },
          createdAt: now,
        });
        return;
      }
    }

    // Keep separate: clear duplicate warning so user can review/confirm normally
    await db.candidates.update(candidateId, {
      duplicateOfCandidateId: null,
      reconciliationOutcome: 'separate_transaction',
      reconciliationReason: 'Confirmed separate by user',
      reviewBucket: 'normal',
      updatedAt: now,
    });
    await db.events.add({
      id: makeId('ev'),
      candidateId,
      action: 'edited',
      changes: { duplicateCleared: true },
      createdAt: now,
    });
  });
}

export interface ManualTransactionInput {
  amountRupees: number;
  merchant: string;
  direction: 'debit' | 'credit';
  type: FinancialEventType;
  category: CategoryId;
  accountId: string;
  paymentRail?: PaymentRail;
  isFixed?: boolean;
  vibe?: VibeTag;
  note?: string;
  transactionDate?: number;
  splits?: TransactionSplit[];
}

export async function addManualLedgerTransaction(
  input: ManualTransactionInput,
): Promise<Transaction> {
  const now = input.transactionDate ?? Date.now();
  const amountPaise = rupeesToPaise(input.amountRupees);
  const txId = makeId('tx');

  return db.transaction('rw', [db.ledger, db.events, db.sources], async () => {
    if (input.accountId === 'CASH-WALLET') {
      const existingCash = await db.sources.get('CASH-WALLET');
      if (!existingCash) {
        await db.sources.put({
          sourceKey: 'CASH-WALLET',
          bankName: 'Cash',
          accountLast4: null,
          type: 'cash',
          nickname: 'Cash Wallet',
          monthlyLimit: null,
          color: '#FBBF24',
        });
      }
    }

    const tx: Transaction = {
      id: txId,
      amount: amountPaise,
      direction: input.direction,
      type: input.type,
      isFixed: input.isFixed ?? false,
      merchant: input.merchant.trim() || 'Manual Entry',
      rawMerchant: input.merchant.trim() || 'Manual Entry',
      category: input.category,
      accountId: input.accountId,
      bankName: input.accountId.split('-')[0] || 'Manual',
      accountLast4: null,
      paymentRail: input.paymentRail ?? (input.accountId === 'CASH-WALLET' ? 'Cash' : 'Other'),
      source: 'manual',
      rawMessageIds: [],
      splits: input.splits,
      vibe: input.vibe ?? null,
      note: input.note?.trim() || '',
      isLateNight: new Date(now).getHours() >= 21,
      transactionDate: now,
      confirmedAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.ledger.put(tx);
    await db.events.add({
      id: makeId('ev'),
      transactionId: txId,
      action: 'created',
      changes: { source: 'manual', type: tx.type, amountPaise },
      createdAt: Date.now(),
    });
    await db.events.add({
      id: makeId('ev'),
      transactionId: txId,
      action: 'confirmed',
      changes: { source: 'manual' },
      createdAt: Date.now(),
    });

    return tx;
  });
}

export async function editLedgerTransaction(
  txId: string,
  patch: Partial<
    Pick<
      Transaction,
      | 'merchant'
      | 'amount'
      | 'category'
      | 'type'
      | 'isFixed'
      | 'accountId'
      | 'vibe'
      | 'note'
      | 'linkedTransactionId'
      | 'splits'
    >
  >,
  rememberMerchant = false,
): Promise<Transaction | null> {
  return db.transaction('rw', [db.ledger, db.events, db.merchantRules], async () => {
    const prev = await db.ledger.get(txId);
    if (!prev) return null;

    const now = Date.now();
    const diff: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(patch)) {
      const oldVal = prev[k as keyof Transaction];
      if (oldVal !== v) {
        diff[k] = { from: oldVal, to: v };
      }
    }

    const updated: Transaction = {
      ...prev,
      ...patch,
      updatedAt: now,
    };
    await db.ledger.put(updated);

    const action: TransactionEvent['action'] =
      patch.type && patch.type !== prev.type ? 'reclassified' : 'edited';

    await db.events.add({
      id: makeId('ev'),
      transactionId: txId,
      candidateId: prev.candidateId,
      action,
      changes: diff,
      createdAt: now,
    });

    if (rememberMerchant) {
      await upsertMerchantRule({
        rawToken: prev.vpa || prev.rawMerchant || updated.merchant,
        displayName: updated.merchant,
        category: updated.category,
        eventType: updated.type,
        isFixed: Boolean(updated.isFixed),
        vibe: updated.vibe ?? null,
      });
    }

    return updated;
  });
}

export async function deleteLedgerTransaction(txId: string): Promise<void> {
  await db.transaction('rw', [db.ledger, db.candidates, db.events], async () => {
    const prev = await db.ledger.get(txId);
    if (!prev) return;
    const now = Date.now();

    if (prev.candidateId) {
      await db.candidates.update(prev.candidateId, {
        status: 'ignored',
        updatedAt: now,
      });
    }
    await db.ledger.delete(txId);
    await db.events.add({
      id: makeId('ev'),
      transactionId: txId,
      candidateId: prev.candidateId,
      action: 'reversed',
      changes: { deletedFromLedger: true, previousAmountPaise: prev.amount, merchant: prev.merchant },
      createdAt: now,
    });
  });
}

/**
 * Re-runs the parser against stored rawMessages to refresh unresolved pending candidates
 * without ever overwriting user-confirmed ledger entries or creating duplicates.
 */
export async function reprocessStoredRawMessages(): Promise<{
  reprocessed: number;
  updatedPending: number;
}> {
  const [raws, rules, patterns, existingCands] = await Promise.all([
    db.rawMessages.toArray(),
    db.merchantRules.toArray(),
    db.customPatterns.toArray(),
    db.candidates.toArray(),
  ]);

  const candByRawId = new Map<string, TransactionCandidate>();
  for (const cand of existingCands) {
    for (const rid of cand.rawMessageIds) {
      candByRawId.set(rid, cand);
    }
  }

  let updatedPending = 0;
  const now = Date.now();
  const updatedRaws: RawMessage[] = [];

  await db.transaction('rw', [db.candidates, db.rawMessages], async () => {
    for (const raw of raws) {
      const parsed = parseSmsMessage(
        { id: raw.id, address: raw.address, body: raw.body, date: raw.receivedAt },
        rules,
        patterns,
      );
      if (raw.parserVersion !== PARSER_VERSION) {
        updatedRaws.push({ ...raw, processedAt: now, parserVersion: PARSER_VERSION });
      }

      if (!parsed.isTransaction) continue;

      const cand = candByRawId.get(raw.id);
      if (!cand || cand.status !== 'pending') continue;

      await db.candidates.update(cand.id, {
        merchant: parsed.displayPayee,
        category: parsed.category,
        type: parsed.eventType,
        utr: cand.utr || parsed.utr,
        cardRef: cand.cardRef || parsed.cardRef,
        confidence: parsed.confidenceScore,
        confidenceLevel: parsed.confidence,
        updatedAt: now,
      });
      updatedPending += 1;
    }

    if (updatedRaws.length > 0) {
      await db.rawMessages.bulkPut(updatedRaws);
    }
  });

  return { reprocessed: raws.length, updatedPending };
}

/**
 * Retroactively detects unedited SMS-imported credit card bill payments in ledger & pending
 * candidates and reclassifies them to 'cc_payment' with an audit event.
 */
export async function detectCreditCardBillsFromHistory(): Promise<number> {
  const [raws, rules, patterns, ledgerRows, candRows, events, existingCcBills, existingLoanBills] =
    await Promise.all([
      db.rawMessages.toArray(),
      db.merchantRules.toArray(),
      db.customPatterns.toArray(),
      db.ledger.toArray(),
      db.candidates.toArray(),
      db.events.toArray(),
      db.ccBills.toArray(),
      db.loanBills.toArray(),
    ]);

  const rawMap = new Map(raws.map((r) => [r.id, r]));
  const ccBillMap = new Map(existingCcBills.map((b) => [b.id, b]));
  const loanBillMap = new Map(existingLoanBills.map((b) => [b.id, b]));
  const manuallyEditedTxIds = new Set(
    events
      .filter((e) => e.transactionId && (e.action === 'edited' || e.action === 'reclassified'))
      .map((e) => e.transactionId!),
  );

  let updated = 0;
  const now = Date.now();
  const ccToPut: CreditCardBill[] = [];
  const loansToPut: LoanEmiBill[] = [];

  for (const raw of raws) {
    const smsObj = {
      id: raw.id,
      address: raw.address,
      body: raw.body,
      date: raw.receivedAt,
    };
    const ccBill = parseCreditCardBillStatement(smsObj);
    if (ccBill) {
      const existing = ccBillMap.get(ccBill.id);
      if (!existing?.dismissed && (!existing || existing.rawMessageId !== ccBill.rawMessageId)) {
        ccToPut.push(ccBill);
        ccBillMap.set(ccBill.id, ccBill);
        updated += 1;
      }
    }
    const loanBill = parseLoanEmiReminder(smsObj);
    if (loanBill) {
      const existingLoan = loanBillMap.get(loanBill.id);
      if (
        !existingLoan?.dismissed &&
        (!existingLoan || existingLoan.rawMessageId !== loanBill.rawMessageId)
      ) {
        loansToPut.push(loanBill);
        loanBillMap.set(loanBill.id, loanBill);
        updated += 1;
      }
    }
  }

  await db.transaction('rw', [db.ledger, db.candidates, db.events, db.ccBills, db.loanBills], async () => {
    if (ccToPut.length > 0) await db.ccBills.bulkPut(ccToPut);
    if (loansToPut.length > 0) await db.loanBills.bulkPut(loansToPut);

    for (const tx of ledgerRows) {
      if (tx.source !== 'sms' || manuallyEditedTxIds.has(tx.id)) {
        continue;
      }

      const isMisimportedNotice = tx.rawMessageIds.some((rid) => {
        const raw = rawMap.get(rid);
        if (!raw) return false;
        const smsObj = {
          id: raw.id,
          address: raw.address,
          body: raw.body,
          date: raw.receivedAt,
        };
        return (
          parseCreditCardBillStatement(smsObj) !== null ||
          parseLoanEmiReminder(smsObj) !== null
        );
      });

      if (isMisimportedNotice) {
        await db.ledger.delete(tx.id);
        if (tx.candidateId) {
          await db.candidates.delete(tx.candidateId);
        }
        updated += 1;
        continue;
      }

      if (tx.type === 'cc_payment') continue;
      const hasCcBillRaw = tx.rawMessageIds.some((rid) => {
        const raw = rawMap.get(rid);
        if (!raw) return false;
        const parsed = parseSmsMessage(
          { id: raw.id, address: raw.address, body: raw.body, date: raw.receivedAt },
          rules,
          patterns,
        );
        return parsed.isTransaction && parsed.eventType === 'cc_payment';
      });

      if (hasCcBillRaw) {
        await db.ledger.update(tx.id, {
          type: 'cc_payment',
          category: 'transfers',
          isFixed: false,
          updatedAt: now,
        });
        await db.events.add({
          id: makeId('evt'),
          transactionId: tx.id,
          action: 'reclassified',
          changes: { previousType: tx.type, newType: 'cc_payment', reason: 'CC bill SMS match' },
          createdAt: now,
        });
        updated += 1;
      }
    }

    for (const cand of candRows) {
      if (cand.status !== 'pending') continue;

      const isStatementCand = cand.rawMessageIds.some((rid) => {
        const raw = rawMap.get(rid);
        if (!raw) return false;
        const smsObj = {
          id: raw.id,
          address: raw.address,
          body: raw.body,
          date: raw.receivedAt,
        };
        return (
          parseCreditCardBillStatement(smsObj) !== null ||
          parseLoanEmiReminder(smsObj) !== null
        );
      });

      if (isStatementCand) {
        await db.candidates.delete(cand.id);
        updated += 1;
        continue;
      }

      if (cand.type === 'cc_payment') continue;
      const hasCcBillRaw = cand.rawMessageIds.some((rid) => {
        const raw = rawMap.get(rid);
        if (!raw) return false;
        const parsed = parseSmsMessage(
          { id: raw.id, address: raw.address, body: raw.body, date: raw.receivedAt },
          rules,
          patterns,
        );
        return parsed.isTransaction && parsed.eventType === 'cc_payment';
      });

      if (hasCcBillRaw) {
        await db.candidates.update(cand.id, {
          type: 'cc_payment',
          category: 'transfers',
          isFixed: false,
          updatedAt: now,
        });
        updated += 1;
      }
    }
  });

  return updated;
}

export async function dismissBillOrLoanNotice(kind: 'cc' | 'loan', id: string): Promise<void> {
  if (kind === 'cc') {
    await db.ccBills.update(id, { dismissed: true, updatedAt: Date.now() });
  } else {
    await db.loanBills.update(id, { dismissed: true, updatedAt: Date.now() });
  }
}

export async function convertBillOrLoanToExpense(kind: 'cc' | 'loan', id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.ccBills, db.loanBills, db.ledger, db.events], async () => {
    let txFields: Omit<Transaction, 'id' | 'confirmedAt' | 'updatedAt'> | null = null;

    if (kind === 'cc') {
      const bill = await db.ccBills.get(id);
      if (!bill) return;
      await db.ccBills.update(id, { dismissed: true, updatedAt: now });
      txFields = {
        amount: bill.totalDuePaise,
        direction: 'debit',
        type: 'expense',
        merchant: bill.cardLast4 ? `${bill.bankName} Card ··${bill.cardLast4}` : `${bill.bankName} Card`,
        category: 'bills',
        accountId: bill.sourceKey,
        bankName: bill.bankName,
        accountLast4: bill.cardLast4,
        paymentRail: 'Credit Card',
        source: 'sms',
        rawMessageIds: [bill.rawMessageId],
        transactionDate: bill.statementDate,
      };
    } else {
      const loan = await db.loanBills.get(id);
      if (!loan) return;
      await db.loanBills.update(id, { dismissed: true, updatedAt: now });
      txFields = {
        amount: loan.amountPaise,
        direction: 'debit',
        type: 'expense',
        merchant: loan.loanLast4 ? `${loan.lenderName} Loan ··${loan.loanLast4}` : `${loan.lenderName} EMI`,
        category: 'bills',
        accountId: loan.sourceKey,
        bankName: loan.lenderName,
        accountLast4: loan.loanLast4,
        paymentRail: 'AutoPay',
        source: 'sms',
        rawMessageIds: [loan.rawMessageId],
        transactionDate: loan.noticeDate,
      };
    }

    const txId = makeId('tx');
    await db.ledger.put({
      ...txFields,
      id: txId,
      confirmedAt: now,
      updatedAt: now,
    });
    await db.events.add({
      id: makeId('evt'),
      transactionId: txId,
      action: 'created',
      changes: { convertedFrom: kind === 'cc' ? 'cc_bill' : 'loan_bill', noticeId: id },
      createdAt: now,
    });
  });
}

export async function convertLedgerTxToBillOrLoan(
  txId: string,
  kind: 'cc' | 'loan',
): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.ledger, db.ccBills, db.loanBills, db.events], async () => {
    const tx = await db.ledger.get(txId);
    if (!tx) return;

    const d = new Date(tx.transactionDate);
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const rawMessageId = tx.rawMessageIds?.[0] || tx.id;

    if (kind === 'cc') {
      const billId = makeId('cc');
      await db.ccBills.put({
        id: billId,
        rawMessageId,
        sourceKey: tx.accountId || 'OTHER',
        bankName: tx.bankName || tx.merchant,
        cardLast4: tx.accountLast4 ?? null,
        totalDuePaise: tx.amount,
        minDuePaise: null,
        dueDateText: null,
        dueDateMs: null,
        statementDate: tx.transactionDate,
        monthKey,
        dismissed: false,
        updatedAt: now,
      });
      await db.events.add({
        id: makeId('evt'),
        transactionId: tx.id,
        action: 'reclassified',
        changes: { convertedTo: 'cc_bill', billId },
        createdAt: now,
      });
    } else {
      const loanId = makeId('loan');
      await db.loanBills.put({
        id: loanId,
        rawMessageId,
        sourceKey: tx.accountId || 'OTHER',
        lenderName: tx.bankName || tx.merchant,
        loanLast4: tx.accountLast4 ?? null,
        amountPaise: tx.amount,
        dueDateText: null,
        dueDateMs: null,
        noticeDate: tx.transactionDate,
        monthKey,
        dismissed: false,
        updatedAt: now,
      });
      await db.events.add({
        id: makeId('evt'),
        transactionId: tx.id,
        action: 'reclassified',
        changes: { convertedTo: 'loan_bill', loanId },
        createdAt: now,
      });
    }

    await db.ledger.delete(txId);
  });
}

export async function upsertMerchantRule(params: {
  rawToken: string;
  displayName: string;
  category: CategoryId;
  eventType: FinancialEventType;
  isFixed?: boolean;
  vibe?: VibeTag;
}): Promise<void> {
  const token = params.rawToken.trim().toLowerCase();
  if (!token || token === 'unknown merchant') return;

  const legacyKind: MerchantRule['kind'] =
    params.isFixed
      ? 'fixed'
      : params.eventType === 'refund' || params.eventType === 'reversal' || params.eventType === 'cashback'
        ? 'refund'
        : params.eventType === 'transfer' || params.eventType === 'cc_payment' || params.eventType === 'cash_withdrawal'
          ? 'transfer'
          : 'expense';

  const existing = await db.merchantRules.where('pattern').equals(token).first();
  if (existing?.id) {
    const aliases = Array.from(new Set([...(existing.aliases || []), token]));
    await db.merchantRules.update(existing.id, {
      displayName: params.displayName,
      category: params.category,
      eventType: params.eventType,
      kind: legacyKind,
      vibe: params.vibe,
      aliases,
      enabled: true,
      updatedAt: Date.now(),
    });
  } else {
    await db.merchantRules.add({
      pattern: token,
      aliases: [token],
      displayName: params.displayName,
      category: params.category,
      eventType: params.eventType,
      kind: legacyKind,
      vibe: params.vibe,
      enabled: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
}

/** Legacy helper alias kept for compatibility */
export async function saveMerchantRuleFromTx(
  tx: { vpa?: string | null; rawMerchant?: string; merchant: string },
  displayName: string,
  category: CategoryId,
  eventType: FinancialEventType,
  vibe?: VibeTag,
): Promise<void> {
  await upsertMerchantRule({
    rawToken: tx.vpa || tx.rawMerchant || tx.merchant,
    displayName,
    category,
    eventType,
    vibe,
  });
}

export async function mergePaymentSources(
  fromSourceKey: string,
  intoSourceKey: string,
): Promise<{ movedLedger: number; movedCandidates: number }> {
  if (!fromSourceKey || !intoSourceKey || fromSourceKey === intoSourceKey) {
    return { movedLedger: 0, movedCandidates: 0 };
  }

  return db.transaction(
    'rw',
    [db.sources, db.ledger, db.candidates, db.events],
    async () => {
      const fromSrc = await db.sources.get(fromSourceKey);
      const intoSrc = await db.sources.get(intoSourceKey);
      if (!fromSrc || !intoSrc) return { movedLedger: 0, movedCandidates: 0 };

      const now = Date.now();
      const mergedAliases = Array.from(
        new Set([...(intoSrc.aliases || []), fromSourceKey, ...(fromSrc.aliases || [])]),
      ).filter((a) => a !== intoSourceKey);

      await db.sources.update(intoSourceKey, {
        aliases: mergedAliases,
        hidden: false,
      });
      await db.sources.update(fromSourceKey, {
        hidden: true,
      });

      const ledgerToMove = await db.ledger.where('accountId').equals(fromSourceKey).toArray();
      for (const tx of ledgerToMove) {
        await db.ledger.update(tx.id, {
          accountId: intoSourceKey,
          bankName: intoSrc.bankName,
          accountLast4: intoSrc.accountLast4 ?? tx.accountLast4,
          updatedAt: now,
        });
        await db.events.add({
          id: makeId('ev'),
          transactionId: tx.id,
          action: 'edited',
          changes: { accountMerged: { from: fromSourceKey, to: intoSourceKey } },
          createdAt: now,
        });
      }

      const candsToMove = await db.candidates.where('accountId').equals(fromSourceKey).toArray();
      for (const cand of candsToMove) {
        await db.candidates.update(cand.id, {
          accountId: intoSourceKey,
          bankName: intoSrc.bankName,
          accountLast4: intoSrc.accountLast4 ?? cand.accountLast4,
          updatedAt: now,
        });
      }

      return {
        movedLedger: ledgerToMove.length,
        movedCandidates: candsToMove.length,
      };
    },
  );
}

export async function deletePaymentSource(
  sourceKey: string,
): Promise<{ clearedLedger: number; clearedCandidates: number }> {
  if (!sourceKey) return { clearedLedger: 0, clearedCandidates: 0 };

  return db.transaction(
    'rw',
    [db.sources, db.ledger, db.candidates],
    async () => {
      const now = Date.now();
      await db.sources.delete(sourceKey);

      const ledgerRows = await db.ledger.where('accountId').equals(sourceKey).toArray();
      for (const tx of ledgerRows) {
        await db.ledger.update(tx.id, {
          accountId: undefined,
          updatedAt: now,
        });
      }

      const candRows = await db.candidates.where('accountId').equals(sourceKey).toArray();
      for (const cand of candRows) {
        await db.candidates.update(cand.id, {
          accountId: undefined,
          updatedAt: now,
        });
      }

      return {
        clearedLedger: ledgerRows.length,
        clearedCandidates: candRows.length,
      };
    },
  );
}

export function exportTransactionsCsv(transactions: Transaction[]): string {
  const headers = [
    'Date',
    'Time',
    'Merchant',
    'Raw Merchant',
    'Amount (INR)',
    'Direction',
    'Event Type',
    'Category',
    'Account',
    'Payment Rail',
    'UTR / Ref',
    'Source',
    'Vibe',
    'Note',
  ];
  const escape = (val: string | number | null | undefined) => {
    const s = String(val ?? '');
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = transactions.map((tx) => {
    const d = new Date(tx.transactionDate);
    return [
      d.toISOString().slice(0, 10),
      d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      tx.merchant,
      tx.rawMerchant ?? '',
      paiseToRupees(tx.amount).toFixed(2),
      tx.direction,
      tx.type,
      tx.category,
      tx.accountId ?? '',
      tx.paymentRail ?? '',
      tx.utr ?? tx.cardRef ?? '',
      tx.source,
      tx.vibe ?? '',
      tx.note ?? '',
    ]
      .map(escape)
      .join(',');
  });
  return [headers.join(','), ...rows].join('\n');
}
