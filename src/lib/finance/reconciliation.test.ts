import { describe, expect, it } from 'vitest';
import { parseSmsMessage } from '../smsParser';
import { findRefundOrReversalTarget, reconcileParsedAgainstCandidates } from './reconciliation';
import type { Transaction, TransactionCandidate } from '../types';

const baseTime = new Date(2026, 11, 29, 14, 0, 0).getTime();

function candidateFromSms(id: string, address: string, body: string, date = baseTime): TransactionCandidate {
  const parsed = parseSmsMessage({ id, address, body, date });
  return {
    id: `cand_${id}`,
    source: 'sms',
    rawMessageIds: [id],
    amount: parsed.amountPaise,
    direction: parsed.direction,
    type: parsed.eventType,
    merchant: parsed.displayPayee,
    rawMerchant: parsed.rawPayee,
    vpa: parsed.vpa,
    category: parsed.category,
    accountId: parsed.sourceKey,
    paymentRail: parsed.rail,
    utr: parsed.utr,
    cardRef: parsed.cardRef,
    isPendingAuth: parsed.isPendingAuth,
    confidence: parsed.confidenceScore,
    confidenceLevel: parsed.confidence,
    reviewBucket: 'normal',
    status: 'pending',
    transactionDate: date,
    createdAt: date,
    updatedAt: date,
  };
}

describe('reconciliation engine', () => {
  it('1 & 7. merges exact UTR match even with different merchant descriptions', () => {
    const existing = candidateFromSms(
      'sms1',
      'VM-HDFCBK',
      'Rs 1500.00 debited from A/c *4821 on 29-12-26 to ZOMATO ORDER Ref 436120981234',
    );
    const incoming = parseSmsMessage({
      id: 'sms2',
      address: 'AX-GPAY',
      date: baseTime + 20_000,
      body: 'Paid Rs.1,500.00 to Zomato Ltd via UPI Ref 436120981234',
    });

    const decision = reconcileParsedAgainstCandidates(incoming, [existing]);
    expect(decision.outcome).toBe('confirmed_duplicate');
    expect(decision.matchedCandidateId).toBe(existing.id);
    expect(decision.autoAttachEvidence).toBe(true);
  });

  it('2. reconciles cross-source bank SMS + UPI app SMS without UTR when merchant and window match', () => {
    const hdfc = candidateFromSms(
      'sms_hdfc',
      'VM-HDFCBK',
      'Sent Rs.1,500.00 From HDFC Bank A/C *4821 To SWIGGY On 29/12/26',
    );
    const gpay = parseSmsMessage({
      id: 'sms_gpay',
      address: 'AX-GPAY',
      date: baseTime + 45_000,
      body: 'Paid Rs. 1,500.00 to SWIGGY via UPI',
    });

    const decision = reconcileParsedAgainstCandidates(gpay, [hdfc]);
    expect(decision.outcome).toBe('confirmed_duplicate');
    expect(decision.autoAttachEvidence).toBe(true);
  });

  it('3. keeps same amount paid to two different merchants as separate transactions', () => {
    const first = candidateFromSms(
      's1',
      'VM-HDFCBK',
      'Sent Rs.200.00 From HDFC Bank A/C *4821 To SWIGGY On 29/12/26',
    );
    const second = parseSmsMessage({
      id: 's2',
      address: 'VM-HDFCBK',
      date: baseTime + 60_000,
      body: 'Sent Rs.200.00 From HDFC Bank A/C *4821 To UBER INDIA On 29/12/26',
    });

    const decision = reconcileParsedAgainstCandidates(second, [first]);
    expect(decision.outcome).toBe('separate_transaction');
  });

  it('4. keeps multiple transactions at the same merchant outside time window separate', () => {
    const morning = candidateFromSms(
      'm1',
      'VM-HDFCBK',
      'Sent Rs.65.00 From HDFC Bank A/C *4821 To CHAI POINT On 29/12/26',
      baseTime,
    );
    const evening = parseSmsMessage({
      id: 'm2',
      address: 'VM-HDFCBK',
      date: baseTime + 6 * 60 * 60 * 1000, // 6 hours later
      body: 'Sent Rs.65.00 From HDFC Bank A/C *4821 To CHAI POINT On 29/12/26',
    });

    const decision = reconcileParsedAgainstCandidates(evening, [morning]);
    expect(decision.outcome).toBe('separate_transaction');
  });

  it('5 & 6. sends fuzzy merchant + compatible timestamp without UTR to Nightly as potential_duplicate', () => {
    const existing = candidateFromSms(
      'f1',
      'VM-HDFCBK',
      'Sent Rs.450.00 From HDFC Bank A/C *4821 To BLINKIT STORE On 29/12/26',
    );
    const incoming = parseSmsMessage({
      id: 'f2',
      address: 'AX-PAYTM',
      date: baseTime + 4 * 60 * 1000,
      body: 'Paid Rs.450.00 to BLINKIT GROCERY via UPI',
    });

    const decision = reconcileParsedAgainstCandidates(incoming, [existing]);
    expect(decision.outcome).toBe('potential_duplicate');
    expect(decision.autoAttachEvidence).toBe(false);
  });

  it('10. merges pending card authorization with subsequent posted card transaction', () => {
    const auth = candidateFromSms(
      'auth1',
      'AX-ICICIB',
      'INR 2,500.00 pre-auth blocked on ICICI Bank Credit Card XX9012 at AMAZON PAY on 29-Dec-26',
      baseTime,
    );
    const posted = parseSmsMessage({
      id: 'post1',
      address: 'AX-ICICIB',
      date: baseTime + 2 * 60 * 60 * 1000, // 2 hours later
      body: 'INR 2,500.00 spent on ICICI Bank Credit Card XX9012 on 29-Dec-26 at AMAZON PAY.',
    });

    const decision = reconcileParsedAgainstCandidates(posted, [auth]);
    expect(decision.outcome).toBe('confirmed_duplicate');
    expect(decision.autoAttachEvidence).toBe(true);
  });

  it('8 & 9. links full/partial refunds and reversals to original confirmed expense', () => {
    const original: Transaction = {
      id: 'tx_orig',
      amount: 184000, // ₹1,840
      direction: 'debit',
      type: 'expense',
      merchant: 'BLINKIT GROCERIES',
      category: 'groceries',
      accountId: 'ICICI-CC-9012',
      source: 'sms',
      rawMessageIds: ['sms_o'],
      transactionDate: baseTime - 3600_000,
      confirmedAt: baseTime - 3500_000,
      updatedAt: baseTime - 3500_000,
    };

    const target = findRefundOrReversalTarget(
      {
        amount: 14900, // partial refund ₹149
        type: 'refund',
        merchant: 'BLINKIT GROCERIES',
        rawMerchant: 'BLINKIT GROCERIES',
        accountId: 'ICICI-CC-9012',
        transactionDate: baseTime,
      },
      [original],
    );

    expect(target?.id).toBe('tx_orig');
  });
});
