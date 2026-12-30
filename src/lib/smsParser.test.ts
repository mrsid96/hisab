import { describe, expect, it } from 'vitest';
import {
  parseCreditCardBillStatement,
  parseLoanEmiReminder,
  parseSmsMessage,
} from './smsParser';
import type { CustomPattern, MerchantRule } from './types';

describe('parseSmsMessage (Indian banks, UPI, cards, and event types)', () => {
  it('parses HDFC UPI SMS with account last4, UTR, and payee', () => {
    const res = parseSmsMessage({
      id: '1',
      address: 'VM-HDFCBK',
      date: new Date(2026, 11, 29, 10, 15).getTime(),
      body: 'Sent Rs.65.00 From HDFC Bank A/C *4821 To RAMESH KUMAR On 29/12/26 Ref 436120981234',
    });

    expect(res.isTransaction).toBe(true);
    expect(res.direction).toBe('debit');
    expect(res.amountPaise).toBe(6500);
    expect(res.bankName).toBe('HDFC');
    expect(res.accountLast4).toBe('4821');
    expect(res.sourceKey).toBe('HDFC-4821');
    expect(res.rawPayee).toBe('RAMESH KUMAR');
    expect(res.utr).toBe('436120981234');
  });

  it('parses ICICI Credit Card spend and extracts available credit limit', () => {
    const res = parseSmsMessage({
      id: '2',
      address: 'AX-ICICIB',
      date: new Date(2026, 11, 29, 16, 45).getTime(),
      body: 'INR 1,840.50 spent on ICICI Bank Credit Card XX9012 on 29-Dec-26 at BLINKIT GROCERIES. Avl Limit: INR 1,45,000.00.',
    });

    expect(res.isTransaction).toBe(true);
    expect(res.amountPaise).toBe(184050);
    expect(res.bankName).toBe('ICICI');
    expect(res.accountLast4).toBe('9012');
    expect(res.sourceKey).toBe('ICICI-CC-9012');
    expect(res.rail).toBe('Credit Card');
    expect(res.category).toBe('groceries');
    expect(res.creditLimitPaise).toBe(14500000);
  });

  it('parses SBI UPI SMS without Rs prefix and ignores Avl Bal', () => {
    const res = parseSmsMessage({
      id: '3',
      address: 'VM-SBIINB',
      date: new Date(2026, 11, 29, 18, 10).getTime(),
      body: 'Dear UPI user A/C X1104 debited by 320.00 on date 29Dec26 trf to UBER INDIA SYSTEMS Refno 436199881122. Avl Bal Rs 22,500.00 -SBI',
    });

    expect(res.isTransaction).toBe(true);
    expect(res.amountPaise).toBe(32000);
    expect(res.sourceKey).toBe('SBI-1104');
    expect(res.rail).toBe('UPI');
    expect(res.category).toBe('transport');
    expect(res.utr).toBe('436199881122');
    expect(res.availableBalancePaise).toBe(2250000);
  });

  it('parses Kotak, IDFC First, and Amex formats with ₹ and INR', () => {
    const kotak = parseSmsMessage({
      id: 'k1',
      address: 'AD-KOTAKB',
      date: Date.now(),
      body: '₹1,250.00 debited from Kotak Bank A/c X5520 on 29-12-26 via UPI to VPA zepto@ybl (Zepto). Avl Bal Rs.18,400.',
    });
    const idfc = parseSmsMessage({
      id: 'i1',
      address: 'VM-IDFCFB',
      date: Date.now(),
      body: 'Your IDFC FIRST Bank Credit Card ending 6611 has been charged INR 2,499.00 at AMAZON PAY on 29-12-26.',
    });
    const amex = parseSmsMessage({
      id: 'a1',
      address: 'AX-AMEXIN',
      date: Date.now(),
      body: 'Alert: You have spent INR 4,200.00 on your American Express Card ending 1004 at STARBUCKS on 29 Dec.',
    });

    expect(kotak.bankName).toBe('Kotak');
    expect(kotak.amountPaise).toBe(125000);
    expect(kotak.category).toBe('groceries');
    expect(kotak.availableBalancePaise).toBe(1840000);

    expect(idfc.bankName).toBe('IDFC First');
    expect(idfc.sourceKey).toBe('IDFCFIRST-CC-6611');
    expect(idfc.amountPaise).toBe(249900);

    expect(amex.bankName).toBe('Amex');
    expect(amex.sourceKey).toBe('AMEX-CC-1004');
    expect(amex.category).toBe('food');
  });

  it('classifies credit card bill payment, ATM withdrawal, salary income, refund, and reversal', () => {
    const ccBill = parseSmsMessage({
      id: '4',
      address: 'JK-AXISBK',
      date: Date.now(),
      body: 'INR 12,500.00 debited from A/c no. XX7731 on 29-12-26 towards ICICI Credit Card Bill Payment via CRED.',
    });
    const ccReceived = parseSmsMessage({
      id: '4b',
      address: 'VM-HDFCBK',
      date: Date.now(),
      body: 'Payment of Rs. 24,500.00 received towards your HDFC Bank Credit Card XX4821 on 29-12-26.',
    });
    expect(ccReceived.isTransaction).toBe(true);
    expect(ccReceived.eventType).toBe('cc_payment');
    expect(ccReceived.displayPayee).toContain('HDFC Bank Credit Card');
    const atm = parseSmsMessage({
      id: '4b',
      address: 'VM-HDFCBK',
      date: Date.now(),
      body: 'Rs 5,000.00 withdrawn at ATM from HDFC Bank A/c *4821 on 29-12-26.',
    });
    const salary = parseSmsMessage({
      id: '4c',
      address: 'VM-HDFCBK',
      date: Date.now(),
      body: 'INR 85,000.00 credited to HDFC Bank A/c *4821 via NEFT CR Salary Dec 2026.',
    });
    const refund = parseSmsMessage({
      id: '5',
      address: 'AD-ICICIB',
      date: Date.now(),
      body: 'INR 149.00 refunded to ICICI Bank Credit Card XX9012 on 29-Dec-26 from BLINKIT GROCERIES.',
    });
    const reversal = parseSmsMessage({
      id: '5b',
      address: 'VM-SBIINB',
      date: Date.now(),
      body: 'INR 500.00 reversed to SBI A/c X1104 for failed UPI txn Refno 436199881122.',
    });

    expect(ccBill.eventType).toBe('cc_payment');
    expect(atm.eventType).toBe('cash_withdrawal');
    expect(salary.eventType).toBe('income');
    expect(refund.eventType).toBe('refund');
    expect(reversal.eventType).toBe('reversal');
  });

  it('ignores OTP, failed payments, promos, and statement notices', () => {
    const otp = parseSmsMessage({
      id: '6',
      address: 'VM-HDFCBK',
      date: Date.now(),
      body: '482910 is your OTP for transaction of Rs. 620.00 at ZOMATO.',
    });
    const failed = parseSmsMessage({
      id: '7',
      address: 'VM-HDFCBK',
      date: Date.now(),
      body: 'Your UPI transaction of Rs. 500.00 failed due to insufficient balance.',
    });
    const statement = parseSmsMessage({
      id: '8',
      address: 'AX-ICICIB',
      date: Date.now(),
      body: 'Your ICICI Credit Card XX9012 statement is generated. Total due Rs 18,400.00.',
    });
    const promo = parseSmsMessage({
      id: '8b',
      address: 'AX-ICICIB',
      date: Date.now(),
      body: 'Congratulations! Pre-approved loan of Rs 5,00,000. Apply now.',
    });

    expect(otp.isTransaction).toBe(false);
    expect(failed.isTransaction).toBe(false);
    expect(statement.isTransaction).toBe(false);
    expect(promo.isTransaction).toBe(false);
  });

  it('applies personal merchant dictionary rules with normalized aliases', () => {
    const rules: MerchantRule[] = [
      {
        id: 1,
        pattern: 'ramesh kumar',
        displayName: 'Office Auto (Ramesh)',
        category: 'transport',
        kind: 'expense',
        enabled: true,
        createdAt: Date.now(),
      },
    ];
    const res = parseSmsMessage(
      {
        id: '9',
        address: 'VM-HDFCBK',
        date: new Date(2026, 11, 29, 22, 10).getTime(),
        body: 'Sent Rs.65.00 From HDFC Bank A/C *4821 To RAMESH  KUMAR On 29/12/26',
      },
      rules,
    );

    expect(res.displayPayee).toBe('Office Auto (Ramesh)');
    expect(res.category).toBe('transport');
    expect(res.isLateNight).toBe(true);
  });

  it('supports user-defined custom regex rules from SMS Lab', () => {
    const custom: CustomPattern[] = [
      {
        id: 1,
        name: 'Co-op Bank Format',
        senderContains: 'COOP',
        regexPattern: 'Amt:(?<amount>[0-9.,]+)\\s+PaidTo:(?<payee>[A-Za-z0-9 ]+)\\s+Ac:(?<last4>[0-9]{4})',
        direction: 'debit',
        bankName: 'Saraswat',
        sourceType: 'bank',
        rail: 'UPI',
        createdAt: Date.now(),
      },
    ];

    const res = parseSmsMessage(
      {
        id: '10',
        address: 'VM-COOPBK',
        date: Date.now(),
        body: 'Alert Amt:750.00 PaidTo:Metro Mart Ac:3321',
      },
      [],
      custom,
    );

    expect(res.isTransaction).toBe(true);
    expect(res.amountPaise).toBe(75000);
    expect(res.displayPayee).toBe('Metro Mart');
    expect(res.sourceKey).toBe('SARASWAT-3321');
  });

  it('extracts SBI, Axis, Kotak, and ICICI credit card bill statements without counting as expense', () => {
    const samples = [
      {
        id: 'cc1',
        address: 'AD-SBICRD',
        body: 'Dear SBI Cardholder, outstanding of Rs. 9003.00, on your credit card ending 1034 is due on 31-DEC-26. Min. Amount Due: Rs. 8693.00. Please ignore if already paid. Click here: https://sbicard.com/quickpaynet to make online payment.',
        bank: 'SBI',
        last4: '1034',
        totalPaise: 900300,
        minPaise: 869300,
        due: '31 Dec 2026',
      },
      {
        id: 'cc2',
        address: 'AD-SBICRD',
        body: 'Dear SBI Cardholder, outstanding of Rs. 1492.00, on your credit card ending 1946 is due on 31-DEC-26. Min. Amount Due: Rs. 789.00. Please ignore if already paid. Click here: https://sbicard.com/quickpaynet to make online payment.',
        bank: 'SBI',
        last4: '1946',
        totalPaise: 149200,
        minPaise: 78900,
        due: '31 Dec 2026',
      },
      {
        id: 'cc3',
        address: 'AX-AXISBK',
        body: 'Your statement for Axis Bank Credit Card no. XX8557 is generated.\nDue on: 12-12-26\nTotal amt: INR  Dr. 19171.00\nMin amt due: INR  Dr. 4625.00\nPay at axis.bank.in/ccpaynow',
        bank: 'Axis',
        last4: '8557',
        totalPaise: 1917100,
        minPaise: 462500,
        due: '12 Dec 2026',
      },
      {
        id: 'cc4',
        address: 'AD-KOTAKB',
        body: 'Oct-2026 statement for Kotak Credit Card X1125 Total Due: INR 6298.12 Min Due: INR 6231.99 Due date: 07-Nov-2026. Pay at https://kotakapp.onelink.me/Xoqo/ccpaybill',
        bank: 'Kotak',
        last4: '1125',
        totalPaise: 629812,
        minPaise: 623199,
        due: '7 Nov 2026',
      },
      {
        id: 'cc5',
        address: 'AX-ICICIB',
        body: 'ICICI Bank Credit Card XX9001 Statement is sent to pa*********96@gmail.com. Total of Rs 9,428.09 or minimum of Rs 9,428.09 is due by 20-OCT-26.',
        bank: 'ICICI',
        last4: '9001',
        totalPaise: 942809,
        minPaise: 942809,
        due: '20 Oct 2026',
      },
    ];

    for (const s of samples) {
      const txnParsed = parseSmsMessage({
        id: s.id,
        address: s.address,
        body: s.body,
        date: new Date(2026, 11, 15).getTime(),
      });
      expect(txnParsed.isTransaction).toBe(false);

      const bill = parseCreditCardBillStatement({
        id: s.id,
        address: s.address,
        body: s.body,
        date: new Date(2026, 11, 15).getTime(),
      });
      expect(bill).not.toBeNull();
      expect(bill?.bankName).toBe(s.bank);
      expect(bill?.cardLast4).toBe(s.last4);
      expect(bill?.totalDuePaise).toBe(s.totalPaise);
      expect(bill?.minDuePaise).toBe(s.minPaise);
      expect(bill?.dueDateText).toBe(s.due);
    }
  });

  it('extracts HDFC Loan, CanFinHomes NACH, and IndianBank EMI reminders without counting as expense', () => {
    const loans = [
      {
        id: 'l1',
        address: 'VM-HDFCBK',
        body: 'Alert: EMI of Rs. 56621 is due on 07-Nov-2026, for HDFC Bank Loan A/c 167460089. Please ensure sufficient balance to avoid bounce and delayed interest charges.',
        lender: 'HDFC',
        last4: '0089',
        amountPaise: 5662100,
        due: '7 Nov 2026',
      },
      {
        id: 'l2',
        address: 'AD-CANFIN',
        body: 'Dear Customer, A gentle reminder now. NACH debit towards your EMI Rs. 5941  will be debited on 05.11.2026 to your bank A/c. Pls ensure sufficient balance in your account. Dishonor will attract Rs.750/- + applicable GST. CanFinHomes Ltd',
        lender: 'CanFin Homes',
        last4: null,
        amountPaise: 594100,
        due: '5 Nov 2026',
      },
      {
        id: 'l3',
        address: 'AD-INDBNK',
        body: 'Loan A/c *7093,Instalment Rs.17806 due on 07-12-26. Pl pay before due date to avoid overdue & penal charges.Ignore if paid-IndianBank',
        lender: 'Indian Bank',
        last4: '7093',
        amountPaise: 1780600,
        due: '7 Dec 2026',
      },
    ];

    for (const s of loans) {
      const txnParsed = parseSmsMessage({
        id: s.id,
        address: s.address,
        body: s.body,
        date: new Date(2026, 10, 1).getTime(),
      });
      expect(txnParsed.isTransaction).toBe(false);

      const loan = parseLoanEmiReminder({
        id: s.id,
        address: s.address,
        body: s.body,
        date: new Date(2026, 10, 1).getTime(),
      });
      expect(loan).not.toBeNull();
      expect(loan?.lenderName).toBe(s.lender);
      expect(loan?.loanLast4).toBe(s.last4);
      expect(loan?.amountPaise).toBe(s.amountPaise);
      expect(loan?.dueDateText).toBe(s.due);
    }
  });
});
