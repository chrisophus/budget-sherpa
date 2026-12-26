import { describe, it, expect } from 'vitest';
import { findOneOffCandidates, type OneOffCandidateTx, type OneOffContext, type OneOffOptions } from './oneoff-candidates.js';

const ctx = (over: Partial<OneOffContext> = {}): OneOffContext => ({
  transferPayeeIds: new Set(['xfer']),
  incomeCategoryIds: new Set(['inc']),
  notOneOffIds: new Set(),
  now: new Date('2026-06-15T00:00:00Z'),
  ...over,
});

const tx = (id: string, date: string, dollars: number, payee: string, extra: Partial<OneOffCandidateTx> = {}): OneOffCandidateTx =>
  ({ id, date, amount: Math.round(-dollars * 100), payee, ...extra });

// Four earlier $50 visits, then the transaction under test.
const history = (payee: string, notes?: string) =>
  ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-05'].map((d, i) => tx(`${payee}-h${i}`, d, 50, payee, { notes }));

// The comparison rules are tested with a lower minimum, so the amounts stay simple.
const find = (txs: OneOffCandidateTx[], c: OneOffContext, options: Partial<OneOffOptions> = {}) =>
  findOneOffCandidates(txs, c, { minCents: 30000, ...options });

describe('findOneOffCandidates', () => {
  it('offers nothing under $1,000 by default', () => {
    const txs = [tx('a', '2026-05-01', 1000, 'sofa'), tx('b', '2026-05-02', 999, 'deli'), ...history('shop'), tx('c', '2026-05-03', 999, 'shop')];
    expect(findOneOffCandidates(txs, ctx()).map(c => c.tx.id)).toEqual(['a']);
  });

  it('flags a single-use payee from the threshold up', () => {
    const out = find([tx('a', '2026-05-01', 300, 'sofa'), tx('b', '2026-05-02', 299, 'deli')], ctx());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reason: 'single-use', amount: 30000 });
    expect(out[0].largestOther).toBeUndefined();
  });

  it('honours a custom threshold', () => {
    expect(find([tx('a', '2026-05-01', 60, 'cafe')], ctx(), { minCents: 5000 })).toHaveLength(1);
  });

  it('compares a single-use payee with its category when that has enough transactions', () => {
    const meals = (n: number) => Array.from({ length: n }, (_, i) =>
      tx(`m${i}`, '2026-04-10', 100 + i * 10, `cafe${i % 3}`, { category: 'dining' }));
    const dinner = tx('new', '2026-05-01', 350, 'bistro', { category: 'dining' });
    const party = tx('party', '2026-05-02', 900, 'hall', { category: 'dining' });
    expect(find([...meals(10), dinner, party], ctx()).map(c => c.tx.id)).toEqual(['party']);
    expect(find([...meals(5), dinner], ctx()).map(c => c.tx.id)).toEqual(['new']);
  });

  it('does not call a payee single-use when it appears twice in the period', () => {
    const txs = [tx('a', '2026-05-01', 450, 'sofa'), tx('b', '2026-05-20', 460, 'sofa')];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('does not call a payee single-use when it has earlier history', () => {
    const txs = [...history('rent'), tx('now', '2026-06-01', 90, 'rent')];
    expect(find(txs, ctx(), { periodMonths: 1, minCents: 5000 })).toEqual([]);
  });

  it('flags an outlier against the largest other transaction', () => {
    const out = find([...history('shop'), tx('big', '2026-05-10', 400, 'shop')], ctx());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reason: 'outlier', amount: 40000, largestOther: 5000 });
    expect(out[0].tx.id).toBe('big');
  });

  it('does not flag an amount within the multiplier', () => {
    const txs = [...history('shop'), tx('x', '2026-05-10', 100, 'shop')];
    expect(find(txs, ctx(), { minCents: 5000 })).toEqual([]);
  });

  it('does not flag a big shop at a store with many small ones and another big one', () => {
    const txs = [...history('grocer'), tx('big1', '2026-04-20', 320, 'grocer'), tx('big2', '2026-05-10', 400, 'grocer')];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('does not flag a repeated charge hidden among small ones, not even the first', () => {
    const txs = [...history('api'), ...['2026-03-25', '2026-04-25', '2026-05-25'].map((d, i) => tx(`p${i}`, d, 400, 'api'))];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('does not let a purchase already marked #oneoff hide another', () => {
    const txs = [...history('shop'), tx('old', '2026-04-20', 900, 'shop', { notes: '#oneoff' }), tx('big', '2026-05-10', 400, 'shop')];
    expect(find(txs, ctx()).map(c => c.tx.id)).toEqual(['big']);
  });

  it('needs enough history for the outlier rule', () => {
    const txs = [...history('shop').slice(0, 3), tx('big', '2026-05-10', 400, 'shop')];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('uses earlier history from before the period', () => {
    const old = ['2025-08-01', '2025-09-01', '2025-10-01', '2025-11-01'].map((d, i) => tx(`o${i}`, d, 50, 'shop'));
    const out = find([...old, tx('big', '2026-05-10', 400, 'shop')], ctx());
    expect(out.map(c => c.tx.id)).toEqual(['big']);
  });

  it('skips transactions already tagged #oneoff', () => {
    const txs = [...history('shop'), tx('big', '2026-05-10', 400, 'shop', { notes: 'x #oneoff' }), tx('s', '2026-05-11', 500, 'sofa', { notes: '#oneoff' })];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('skips transfers and income', () => {
    const txs = [
      tx('t1', '2026-05-01', 500, 'xfer'),
      tx('t2', '2026-05-02', 500, 'bank', { transfer_id: 'other' }),
      tx('i1', '2026-05-03', 500, 'job', { category: 'inc' }),
      { id: 'i2', date: '2026-05-04', amount: 50000, payee: 'refund' },
    ];
    expect(find(txs, ctx())).toEqual([]);
  });

  it('skips a remembered "not a one-off"', () => {
    const txs = [tx('a', '2026-05-01', 450, 'sofa')];
    expect(find(txs, ctx({ notOneOffIds: new Set(['a']) }))).toEqual([]);
  });

  it('flags #fixed and #subscription payees only by the outlier rule', () => {
    const single = tx('s', '2026-05-01', 500, 'rent', { notes: '#fixed' });
    expect(find([single], ctx())).toEqual([]);
    const out = find([...history('sub', '#subscription'), tx('big', '2026-05-10', 400, 'sub', { notes: '#subscription' })], ctx());
    expect(out.map(c => [c.tx.id, c.reason])).toEqual([['big', 'outlier']]);
  });

  it('ignores transactions before the period as candidates', () => {
    expect(find([tx('a', '2025-12-01', 500, 'sofa')], ctx())).toEqual([]);
  });
});
