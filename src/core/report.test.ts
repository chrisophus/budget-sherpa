import { describe, it, expect } from 'vitest';
import { buildTagReport, extractTag, formatTagReport, type ReportContext } from './report.js';

const ctx: ReportContext = {
  payeeById: new Map([['p1', 'Landlord'], ['p2', 'Netflix'], ['p3', 'Cafe'], ['p4', 'Savings'], ['p5', 'Employer']]),
  transferPayeeIds: new Set(['p4']),
  incomeCategoryIds: new Set(['inc']),
  months: 3,
  now: new Date(Date.UTC(2026, 11, 15)),
};

const txs = [
  { date: '2026-10-01', amount: -150000, payee: 'p1', category: 'c1', notes: 'rent #fixed' },
  { date: '2026-10-05', amount: -1500, payee: 'p2', category: 'c2', notes: '#subscription' },
  { date: '2026-10-09', amount: -2000, payee: 'p3', category: 'c3', notes: '#hobby' },
  { date: '2026-12-02', amount: -4000, payee: 'p3', category: 'c3', notes: null },
  { date: '2026-12-03', amount: -3000, payee: 'p3', category: 'c3', notes: '' },
  { date: '2026-12-04', amount: -50000, payee: 'p4', category: null, notes: '#fixed' },
  { date: '2026-12-05', amount: 300000, payee: 'p5', category: 'inc', notes: null },
  { date: '2026-12-06', amount: 1000, payee: 'p3', category: 'c3', notes: '#discretionary' },
  { date: '2026-12-07', amount: -2500, payee: 'p3', category: 'c3', notes: '#discretionary' },
  { date: '2026-09-30', amount: -9999, payee: 'p3', category: 'c3', notes: '#fixed' },
];

describe('extractTag', () => {
  it('finds a tag anywhere in notes', () => {
    expect(extractTag('rent #Fixed')).toBe('fixed');
    expect(extractTag('no tag here')).toBeUndefined();
    expect(extractTag(null)).toBeUndefined();
  });

  it('ignores numeric hashes and prefers known tags', () => {
    expect(extractTag('Invoice #4521')).toBeUndefined();
    expect(extractTag('#hobby rent #fixed')).toBe('fixed');
    expect(extractTag('Apt #5 #hobby')).toBe('hobby');
  });
});

describe('buildTagReport', () => {
  const report = buildTagReport(txs, ctx);

  it('has one row per month including empty ones, oldest first', () => {
    expect(report.rows.map(r => r.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(report.rows[1]).toMatchObject({ byTag: {}, untagged: 0, total: 0 });
  });

  it('sums several tags, with custom tags as extra columns', () => {
    expect(report.rows[0].byTag).toEqual({ fixed: 150000, subscription: 1500, hobby: 2000 });
    expect(report.tags).toEqual(['fixed', 'discretionary', 'subscription', 'hobby']);
  });

  it('collects untagged spending', () => {
    expect(report.rows[2].untagged).toBe(7000);
  });

  it('leaves out transfers and income', () => {
    expect(report.rows[2].byTag.fixed).toBeUndefined();
    expect(report.rows[2].total).toBe(7000 - 1000 + 2500);
  });

  it('counts a transfer to an off-budget account as spending', () => {
    const r = buildTagReport(
      [{ date: '2026-12-04', amount: -200000, payee: 'pm', category: 'c1', notes: '#fixed', transfer_id: 't1' }],
      { ...ctx, payeeById: new Map([['pm', 'Mortgage']]), transferPayeeIds: new Set() },
    );
    expect(r.rows[2].byTag.fixed).toBe(200000);
  });

  it('nets refunds against spending', () => {
    expect(report.rows[2].byTag.discretionary).toBe(1500);
  });

  it('ignores transactions outside the window', () => {
    expect(report.totals.byTag.fixed).toBe(150000);
  });

  it('lists top untagged payees', () => {
    expect(report.untaggedPayees).toEqual([{ payee: 'Cafe', total: 7000 }]);
  });

  it('formats dollars', () => {
    const out = formatTagReport(report);
    expect(out).toContain('1500.00');
    expect(out).toContain('70.00  Cafe');
  });
});

describe('uncategorized deposits', () => {
  it('keeps them out of spending and reports them separately', () => {
    const r = buildTagReport(
      [
        { date: '2026-12-01', amount: 300000, payee: 'p1', category: null },
        { date: '2026-12-02', amount: -200000, payee: 'p1', category: 'c1' },
      ],
      ctx,
    );
    expect(r.rows[2].total).toBe(200000);
    expect(r.uncategorizedInflows).toBe(300000);
    expect(formatTagReport(r)).toContain('3000.00');
  });
});
