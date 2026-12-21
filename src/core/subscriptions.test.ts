import { describe, it, expect } from 'vitest';
import {
  buildSubscriptionReport, detectRecurring, formatSubscriptionReport, tagAsSubscription,
  type Charge, type SubscriptionContext,
} from './subscriptions.js';

const c = (date: string, amount = 1500): Charge => ({ date, amount });

describe('detectRecurring', () => {
  it('detects monthly charges', () => {
    const d = detectRecurring([c('2026-08-05'), c('2026-09-05'), c('2026-10-05'), c('2026-11-05')]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly', latestAmount: 1500, lastDate: '2026-11-05', count: 4 });
  });

  it('detects weekly and quarterly charges', () => {
    expect(detectRecurring([c('2026-11-01'), c('2026-11-08'), c('2026-11-15')])).toMatchObject({ interval: 'weekly' });
    expect(detectRecurring([c('2026-01-10'), c('2026-04-10'), c('2026-07-10')])).toMatchObject({ interval: 'quarterly' });
  });

  it('detects yearly charges with three years of history', () => {
    const d = detectRecurring([c('2024-03-01', 9900), c('2025-03-02', 9900), c('2026-03-01', 9900)]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'yearly' });
  });

  it('allows charges a few days early or late', () => {
    const d = detectRecurring([c('2026-08-05'), c('2026-09-02'), c('2026-10-06'), c('2026-11-04')]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly' });
  });

  it('tolerates one missed month', () => {
    const d = detectRecurring([c('2026-06-05'), c('2026-07-05'), c('2026-09-05'), c('2026-10-05'), c('2026-11-05')]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly', count: 5 });
  });

  it('does not accept two missed months in one run', () => {
    const d = detectRecurring([
      c('2026-01-05'), c('2026-03-05'), c('2026-04-05'), c('2026-06-05'), c('2026-07-05'),
    ]);
    expect(d.kind).not.toBe('recurring');
  });

  it('reports a price increase with both amounts', () => {
    const d = detectRecurring([c('2026-08-05', 1500), c('2026-09-05', 1500), c('2026-10-05', 1500), c('2026-11-05', 1800)]);
    expect(d).toMatchObject({ kind: 'recurring', latestAmount: 1800, priceChange: { from: 1500, to: 1800 } });
  });

  it('detects a payee with two price rises and reports the latest', () => {
    const d = detectRecurring([
      c('2025-01-05', 1099), c('2025-02-05', 1099), c('2025-03-05', 1099),
      c('2025-04-05', 1549), c('2025-05-05', 1549), c('2025-06-05', 1549),
      c('2025-07-05', 1799),
    ]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly', latestAmount: 1799, priceChange: { from: 1549, to: 1799 } });
  });

  it('judges only the latest steady run after a pause', () => {
    const early = ['2024-01-10', '2024-02-09', '2024-03-10', '2024-04-09', '2024-05-09', '2024-06-08'];
    const late = ['2024-10-06', '2024-11-05', '2024-12-05', '2025-01-04', '2025-02-03', '2025-03-05', '2025-04-04', '2025-05-04'];
    const d = detectRecurring([...early, ...late].map(x => c(x)));
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly', count: 8 });
  });

  it('ignores one unrelated earlier charge', () => {
    const d = detectRecurring([c('2024-03-17'), c('2025-01-05'), c('2025-02-04'), c('2025-03-06'), c('2025-04-05')]);
    expect(d).toMatchObject({ kind: 'recurring', interval: 'monthly', count: 4 });
  });

  it('does not report a price change that settled long ago', () => {
    const d = detectRecurring([
      c('2026-05-05', 1500), c('2026-06-05', 1800), c('2026-07-05', 1800),
      c('2026-08-05', 1800), c('2026-09-05', 1800),
    ]);
    expect(d).toMatchObject({ kind: 'recurring' });
    expect((d as { priceChange?: unknown }).priceChange).toBeUndefined();
  });

  it('does not match irregular charges', () => {
    expect(detectRecurring([c('2026-08-03'), c('2026-08-20'), c('2026-10-12'), c('2026-10-15')])).toEqual({ kind: 'none' });
  });

  it('does not match steady dates with wildly varying amounts', () => {
    expect(detectRecurring([c('2026-08-05', 1000), c('2026-09-05', 4500), c('2026-10-05', 2200)])).toEqual({ kind: 'none' });
  });

  it('needs three charges', () => {
    expect(detectRecurring([c('2026-10-05'), c('2026-11-05')])).toEqual({ kind: 'none' });
    expect(detectRecurring([c('2026-11-05')])).toEqual({ kind: 'none' });
  });

  it('says there is too little history for two charges a year apart', () => {
    expect(detectRecurring([c('2025-11-05'), c('2026-11-05')])).toEqual({ kind: 'insufficient-history', interval: 'yearly' });
  });
});

const ctx: SubscriptionContext = {
  payeeById: new Map([
    ['p1', 'Netflix'], ['p2', 'Gym'], ['p3', 'Landlord'], ['p4', 'Old Mag'],
    ['p5', 'Cafe'], ['p6', 'Cloud'], ['p7', 'Insurer'], ['p8', 'Savings'],
  ]),
  transferPayeeIds: new Set(['p8']),
  incomeCategoryIds: new Set(),
  now: new Date(Date.UTC(2026, 11, 15)),
  historyMonths: 36,
};

const monthly = (payee: string, amounts: number[], notes: string | null = null, startMonth = 7) =>
  amounts.map((amount, i) => ({
    date: `2026-${String(startMonth + i).padStart(2, '0')}-05`, amount: -amount, payee, category: 'c', notes,
  }));

describe('buildSubscriptionReport', () => {
  const txs = [
    ...monthly('p1', [1500, 1500, 1500, 1500, 1500, 1500], '#subscription'),
    ...monthly('p2', [3000, 3000, 3000, 3000, 3000, 3000]),                      // untagged
    ...monthly('p3', [150000, 150000, 150000, 150000], '#fixed'),               // rent
    ...monthly('p4', [800, 800, 800, 800], '#subscription', 1),                  // stopped in May
    { date: '2026-12-01', amount: -400, payee: 'p5', category: 'c', notes: null },
    ...monthly('p6', [1000, 1000, 1000, 1000, 1000, 1200], '#subscription'),     // price rise
    { date: '2025-12-03', amount: -90000, payee: 'p7', category: 'c', notes: null },
    { date: '2026-12-03', amount: -90000, payee: 'p7', category: 'c', notes: null },
    ...monthly('p8', [10000, 10000, 10000, 10000, 10000, 10000]),               // transfers
  ];
  const r = buildSubscriptionReport(txs, ctx);

  it('lists active subscriptions with cost and last charge', () => {
    expect(r.subscriptions.map(s => s.payee)).toEqual(['Gym', 'Netflix', 'Cloud']);
    expect(r.subscriptions[0]).toMatchObject({
      interval: 'monthly', latestAmount: 3000, perMonth: 3000, perYear: 36000, lastDate: '2026-12-05',
    });
  });

  it('lists recurring payees without the tag', () => {
    expect(r.untagged.map(s => s.payee)).toEqual(['Gym']);
  });

  it('never offers #fixed payees or lists them as subscriptions', () => {
    expect(r.subscriptions.map(s => s.payee)).not.toContain('Landlord');
    expect(r.untagged.map(s => s.payee)).not.toContain('Landlord');
  });

  it('lists tagged payees with no charge for over one and a half intervals', () => {
    expect(r.stopped.map(s => s.payee)).toEqual(['Old Mag']);
    expect(r.subscriptions.map(s => s.payee)).not.toContain('Old Mag');
  });

  it('lists price changes with both amounts', () => {
    expect(r.priceChanges).toEqual([{ payee: 'Cloud', from: 1000, to: 1200 }]);
  });

  it('flags two charges a year apart as too little history, and ignores transfers', () => {
    expect(r.tooLittleHistory).toEqual(['Insurer']);
    expect(r.subscriptions.map(s => s.payee)).not.toContain('Savings');
    expect(r.historyNote).toBeUndefined();
  });

  it('uses tags from the vetted store', () => {
    const v = buildSubscriptionReport(txs, { ...ctx, vettedTags: { Gym: 'subscription' } });
    expect(v.untagged).toEqual([]);
  });

  it('says so when the history is too short for yearly charges', () => {
    const short = buildSubscriptionReport(txs, { ...ctx, historyMonths: 6 });
    expect(short.historyNote).toMatch(/yearly/);
  });

  it('does not change the transactions it reads', () => {
    const copy = JSON.stringify(txs);
    buildSubscriptionReport(txs, ctx);
    expect(JSON.stringify(txs)).toBe(copy);
  });
});

describe('formatSubscriptionReport and tagging', () => {
  const r = buildSubscriptionReport(
    [...monthly('p2', [3000, 3000, 3000, 3000, 3000, 3000]), ...monthly('p6', [1000, 1000, 1000, 1000, 1000, 1200], '#subscription')],
    ctx,
  );

  it('prints the table and the three lists', () => {
    const out = formatSubscriptionReport(r);
    expect(out).toContain('Gym');
    expect(out).toContain('30.00');
    expect(out).toContain('Recurring but not tagged #subscription:');
    expect(out).toContain('Tagged #subscription but stopped:');
    expect(out).toContain('Cloud: 10.00 → 12.00');
  });

  it('records the tag through the vetted store', () => {
    const calls: Array<[string, string | null]> = [];
    tagAsSubscription({ setTag: (p, t) => calls.push([p, t]) }, ['Gym']);
    expect(calls).toEqual([['Gym', 'subscription']]);
  });
});
