import type { RawSmsMessage } from './types';

export function getSimulatedTodaysSms(): RawSmsMessage[] {
  const now = Date.now();
  const todayAt = (hour: number, minute: number) => {
    const d = new Date(now);
    d.setHours(hour, minute, 0, 0);
    // Ensure timestamp is not in the future if tested earlier in the day
    if (d.getTime() > now) {
      d.setDate(d.getDate() - 1);
    }
    return d.getTime();
  };

  return [
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-1`,
      address: 'VM-HDFCBK',
      date: todayAt(9, 14),
      body: 'Sent Rs.65.00 From HDFC Bank A/C *4821 To RAMESH KUMAR On 29/12/26 Ref 436120981234 Not You? Call 18002586161',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-2`,
      address: 'AD-HDFCBK',
      date: todayAt(13, 22),
      body: 'Rs 489.00 debited from A/c **4821 on 29-12-26 to VPA swiggyupi@axisbank (Swiggy) via UPI. Avl Bal Rs 42,110.50.',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-3`,
      address: 'AX-ICICIB',
      date: todayAt(16, 45),
      body: 'INR 1,840.00 spent on ICICI Bank Credit Card XX9012 on 29-Dec-26 at BLINKIT GROCERIES. Avl Limit: INR 1,45,000.00.',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-4`,
      address: 'VM-SBIINB',
      date: todayAt(18, 10),
      body: 'Dear UPI user A/C X1104 debited by 320.00 on date 29Dec26 trf to UBER INDIA SYSTEMS Refno 436199881122 -SBI',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-5`,
      address: 'JK-AXISBK',
      date: todayAt(19, 30),
      body: 'INR 12,500.00 debited from A/c no. XX7731 on 29-12-26 towards ICICI Credit Card Bill Payment via CRED.Info: UPI/436188/CRED.',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-6`,
      address: 'AD-ICICIB',
      date: todayAt(20, 15),
      body: 'INR 149.00 refunded to ICICI Bank Credit Card XX9012 on 29-Dec-26 from BLINKIT GROCERIES.',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-7`,
      address: 'VM-HDFCBK',
      date: todayAt(22, 5),
      body: 'Rs.620.00 spent on HDFC Bank Card 4821 at ZOMATO LIMITED on 29-12-26. Avl bal Rs 41,490.50.',
    },
    {
      id: `sim-${new Date().toISOString().slice(0, 10)}-8`,
      address: 'VM-HDFCBK',
      date: todayAt(22, 6),
      body: '482910 is your OTP for transaction of Rs. 620.00 at ZOMATO. Do not share with anyone.',
    },
  ];
}

export const SAMPLE_LAB_MESSAGES: Array<{ label: string; sender: string; body: string }> = [
  {
    label: 'HDFC UPI',
    sender: 'VM-HDFCBK',
    body: 'Sent Rs.240.00 From HDFC Bank A/C *4821 To thirdwave@okicici On 29/12/26 Ref 436199001122',
  },
  {
    label: 'ICICI Credit Card',
    sender: 'AX-ICICIB',
    body: 'INR 3,499.00 spent on ICICI Bank Credit Card XX9012 on 29-Dec-26 at AMAZON PAY INDIA. Avl Limit: INR 1,41,500.',
  },
  {
    label: 'SBI UPI',
    sender: 'VM-SBIINB',
    body: 'Dear UPI user A/C X1104 debited by 180.00 on date 29Dec26 trf to CHAI POINT Refno 436155667788 -SBI',
  },
  {
    label: 'Kotak Debit',
    sender: 'AD-KOTAKB',
    body: 'Rs.1,250.00 debited from Kotak Bank A/c X5520 on 29-12-26 via UPI to VPA zepto@ybl (Zepto). Avl Bal Rs.18,400.',
  },
];
