import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, migrateLegacyTransactionsInTx } from '../db';
import { calculateCashHoldings } from './balances';
import { calculateMonthlyCashflow } from './cashflow';
import { calculateBudgetPulseFromLedger } from './insights';
import {
  addManualLedgerTransaction,
  confirmCandidate,
  editLedgerTransaction,
  exportTransactionsCsv,
  ignoreCandidate,
  ingestSmsBatch,
  mergePaymentSources,
  reprocessStoredRawMessages,
  resolveDuplicateCandidate,
} from './ledger';
import { calculateMonthlySpending } from './spending';

describe('V2 Ledger, Migration, Reconciliation Integration, and Financial Engine', () => {
  beforeEach(async () => {
    await db.transaction(
      'rw',
      [
        db.transactions,
        db.rawMessages,
        db.candidates,
        db.ledger,
        db.events,
        db.sources,
        db.merchantRules,
        db.customPatterns,
      ],
      async () => {
        await db.transactions.clear();
        await db.rawMessages.clear();
        await db.candidates.clear();
        await db.ledger.clear();
        await db.events.clear();
        await db.sources.clear();
        await db.merchantRules.clear();
        await db.customPatterns.clear();
      },
    );
  });

  it('migrates legacy v1 transactions non-destructively into integer-paise candidates, ledger, rawMessages, and events', async () => {
    await db.transactions.add({
      smsId: 'legacy-1',
      timestamp: new Date(2026, 11, 10, 14, 0).getTime(),
      dateKey: '2026-12-10',
      monthKey: '2026-12',
      amount: 489.5,
      direction: 'debit',
      kind: 'expense',
      sourceKey: 'HDFC-4821',
      bankName: 'HDFC',
      accountLast4: '4821',
      rail: 'UPI',
      rawPayee: 'SWIGGY',
      displayPayee: 'Swiggy',
      vpa: 'swiggy@axis',
      category: 'food',
      vibe: null,
      note: '',
      rawBody: 'Rs 489.50 debited from A/c *4821 to Swiggy',
      sender: 'VM-HDFCBK',
      status: 'confirmed',
      isLateNight: false,
      createdAt: 1000,
    });

    const firstPass = await migrateLegacyTransactionsInTx(
      db.transactions,
      db.rawMessages,
      db.candidates,
      db.ledger,
      db.events,
    );
    const secondPass = await migrateLegacyTransactionsInTx(
      db.transactions,
      db.rawMessages,
      db.candidates,
      db.ledger,
      db.events,
    );

    expect(firstPass.migrated).toBe(1);
    expect(secondPass.migrated).toBe(0); // Idempotent!

    const ledgerRows = await db.ledger.toArray();
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0].amount).toBe(48950); // Integer paise!
    expect(await db.rawMessages.count()).toBe(1);
    expect(await db.events.count()).toBe(2);
  });

  it('prevents duplicate ingestion, links cross-source SMSs, and enforces confirm idempotency', async () => {
    const t = new Date(2026, 11, 29, 14, 0).getTime();

    const batch1 = await ingestSmsBatch([
      {
        id: 'sms_hdfc_1',
        address: 'VM-HDFCBK',
        date: t,
        body: 'Sent Rs.1,500.00 From HDFC Bank A/C *4821 To ZOMATO On 29/12/26 Ref 436120981234',
      },
      {
        id: 'sms_gpay_1',
        address: 'AX-GPAY',
        date: t + 10_000,
        body: 'Paid Rs.1,500.00 to Zomato via UPI Ref 436120981234',
      },
    ]);

    expect(batch1.imported).toBe(1);
    expect(batch1.mergedDuplicates).toBe(1);

    // Re-importing same SMS produces zero new candidates
    const batch2 = await ingestSmsBatch([
      {
        id: 'sms_hdfc_1',
        address: 'VM-HDFCBK',
        date: t,
        body: 'Sent Rs.1,500.00 From HDFC Bank A/C *4821 To ZOMATO On 29/12/26 Ref 436120981234',
      },
    ]);
    expect(batch2.imported).toBe(0);
    expect(batch2.duplicates).toBe(1);

    const cands = await db.candidates.toArray();
    expect(cands).toHaveLength(1);
    expect(cands[0].rawMessageIds).toEqual(['sms_hdfc_1', 'sms_gpay_1']);

    // Pending candidate does NOT count in monthly confirmed spending yet
    const preConfirmPulse = calculateBudgetPulseFromLedger(
      await db.ledger.toArray(),
      cands,
      35000,
      false,
      t,
    );
    expect(preConfirmPulse.netTrackedSpend).toBe(0);
    expect(preConfirmPulse.pendingCount).toBe(1);

    // Confirming candidate twice creates exactly ONE ledger entry
    const tx1 = await confirmCandidate(cands[0].id, { merchant: 'Zomato Dinner' }, true);
    const tx2 = await confirmCandidate(cands[0].id, { merchant: 'Should Ignore' }, false);
    expect(tx1?.id).toBe(tx2?.id);
    expect(await db.ledger.count()).toBe(1);

    // Reprocessing raw SMS does NOT overwrite user's confirmed merchant edit
    await reprocessStoredRawMessages();
    const afterReprocess = await db.ledger.get(tx1!.id);
    expect(afterReprocess?.merchant).toBe('Zomato Dinner');
  });

  it('records audit events on edit and handles ATM cash vs cash expenses without double counting', async () => {
    const t = new Date(2026, 11, 20, 18, 0).getTime();

    await ingestSmsBatch(
      [
        {
          id: 'atm_1',
          address: 'VM-HDFCBK',
          date: t,
          body: 'Rs 5,000.00 withdrawn at ATM from HDFC Bank A/c *4821 on 20-12-26.',
        },
        {
          id: 'sal_1',
          address: 'VM-HDFCBK',
          date: t - 3600_000,
          body: 'INR 80,000.00 credited to HDFC Bank A/c *4821 via NEFT CR Salary Dec 2026.',
        },
      ],
      true,
    );

    const cashSpend = await addManualLedgerTransaction({
      amountRupees: 500,
      merchant: 'Street Snacks',
      direction: 'debit',
      type: 'expense',
      category: 'food',
      accountId: 'CASH-WALLET',
      transactionDate: t + 3600_000,
    });

    await editLedgerTransaction(cashSpend.id, { merchant: 'Evening Snacks', amount: 55000 });
    const events = await db.events.where('transactionId').equals(cashSpend.id).toArray();
    expect(events.some((e) => e.action === 'edited')).toBe(true);

    const ledger = await db.ledger.toArray();
    const spending = calculateMonthlySpending(ledger, '2026-12', false, t);
    const cashflow = calculateMonthlyCashflow(ledger, '2026-12');
    const cashHoldings = calculateCashHoldings(ledger);

    expect(spending.netTrackedSpendPaise).toBe(55000); // ₹550 cash spend only; ₹5,000 ATM excluded!
    expect(spending.cashWithdrawalsExcludedPaise).toBe(500000);
    expect(cashflow.incomePaise).toBe(8000000); // ₹80,000 salary
    expect(cashHoldings.cashInHandPaise).toBe(500000 - 55000);
  });

  it('resolves potential duplicates via merge or keep_separate and ignores candidates cleanly', async () => {
    const t = new Date(2026, 11, 29, 15, 0).getTime();

    await ingestSmsBatch([
      {
        id: 'd1',
        address: 'VM-HDFCBK',
        date: t,
        body: 'Sent Rs.450.00 From HDFC Bank A/C *4821 To BLINKIT STORE On 29/12/26',
      },
      {
        id: 'd2',
        address: 'AX-PAYTM',
        date: t + 3 * 60 * 1000,
        body: 'Paid Rs.450.00 to BLINKIT GROCERY via UPI',
      },
    ]);

    const cands = await db.candidates.toArray();
    const dupCand = cands.find((c) => c.reconciliationOutcome === 'potential_duplicate');
    expect(dupCand).toBeDefined();

    await resolveDuplicateCandidate(dupCand!.id, 'merge');
    const afterMerge = await db.candidates.toArray();
    const active = afterMerge.filter((c) => c.status === 'pending');
    expect(active).toHaveLength(1);
    expect(active[0].rawMessageIds).toEqual(['d1', 'd2']);

    await ignoreCandidate(active[0].id);
    expect(await db.ledger.count()).toBe(0);

    const csv = exportTransactionsCsv(await db.ledger.toArray());
    expect(csv).toContain('Event Type');
  });

  it('merges duplicate payment sources and preserves alias for future SMS ingestion', async () => {
    const t = new Date(2026, 11, 29, 10, 0).getTime();

    await ingestSmsBatch(
      [
        {
          id: 'm_src1',
          address: 'VM-HDFCBK',
          date: t,
          body: 'Sent Rs.100.00 From HDFC Bank A/C *4821 To SWIGGY On 29/12/26',
        },
        {
          id: 'm_src2',
          address: 'VM-HDFCBK',
          date: t + 60_000,
          body: 'Rs.250.00 paid via HDFC Bank UPI to ZOMATO',
        },
      ],
      true,
    );

    const res = await mergePaymentSources('HDFC-MAIN', 'HDFC-4821');
    expect(res.movedLedger).toBe(1);

    const target = await db.sources.get('HDFC-4821');
    expect(target?.aliases).toContain('HDFC-MAIN');
    const hiddenOld = await db.sources.get('HDFC-MAIN');
    expect(hiddenOld?.hidden).toBe(true);

    // Future SMS that would resolve to HDFC-MAIN automatically maps to HDFC-4821
    await ingestSmsBatch(
      [
        {
          id: 'm_src3',
          address: 'VM-HDFCBK',
          date: t + 120_000,
          body: 'Rs.300.00 paid via HDFC Bank UPI to UBER',
        },
      ],
      true,
    );
    const ledger = await db.ledger.toArray();
    expect(ledger.every((tx) => tx.accountId === 'HDFC-4821')).toBe(true);
  });
});
