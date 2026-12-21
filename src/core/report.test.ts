import { describe, it, expect } from 'vitest';
import { buildBudgetSummary, buildTagReport, extractTag, formatBudgetSummary, formatTagReport, type ReportContext } from './report.js';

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

describe('buildBudgetSummary', () => {
  const c: ReportContext = { ...ctx, months: 3 }; // now = Dec 2026 -> Sep, Oct, Nov
  const tx = (date: string, amount: number, notes: string | null, payee = 'p3') =>
    ({ date, amount, payee, category: 'c3', notes });

  it('averages tags over full months, with lowest and highest', () => {
    const s = buildBudgetSummary([
      tx('2026-09-01', -100000, '#fixed'),
      tx('2026-10-01', -100000, '#fixed'),
      tx('2026-10-05', -2000, '#subscription'),
      tx('2026-11-01', -100000, '#fixed'),
      tx('2026-09-10', -3000, '#discretionary'),
      tx('2026-11-10', -9000, '#discretionary'),
      tx('2026-10-10', -600, null),
    ], c);
    expect(s.months).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(s.base).toEqual({
      average: 100667,
      lowest: { month: '2026-09', amount: 100000 },
      highest: { month: '2026-10', amount: 102000 },
    });
    expect(s.discretionary?.average).toBe(4000);
    expect(s.discretionary?.lowest).toEqual({ month: '2026-10', amount: 0 });
    expect(s.untagged?.average).toBe(200);
  });

  it('keeps a one-off that also carries #discretionary out of the averages', () => {
    const s = buildBudgetSummary([
      tx('2026-10-01', -3000, '#discretionary'),
      tx('2026-10-02', -90000, '#discretionary #oneoff', 'p1'),
      tx('2026-10-03', -50000, '#oneoff'),
    ], c);
    expect(s.discretionary?.average).toBe(1500);
    expect(s.untagged?.average).toBe(0);
    expect(s.oneOffTotal).toBe(140000);
    expect(s.oneOffs).toEqual([
      { date: '2026-10-02', payee: 'Landlord', amount: 90000 },
      { date: '2026-10-03', payee: 'Cafe', amount: 50000 },
    ]);
  });

  it('leaves out the partial current month', () => {
    const s = buildBudgetSummary([
      tx('2026-11-01', -3000, '#discretionary'),
      tx('2026-12-02', -99999, '#discretionary'),
      tx('2026-12-03', -99999, '#oneoff'),
    ], c);
    expect(s.discretionary?.average).toBe(3000);
    expect(s.oneOffs).toEqual([]);
  });

  it('averages only from the first month with data when there are fewer than N months', () => {
    const s = buildBudgetSummary([tx('2026-10-01', -4000, '#discretionary'), tx('2026-11-01', -2000, '#discretionary')], c);
    expect(s.months).toEqual(['2026-10', '2026-11']);
    expect(s.discretionary?.average).toBe(3000);
    expect(formatBudgetSummary(s, 3)).toContain('only 2 of 3 requested');
  });

  it('counts a month with nothing in a tag as zero', () => {
    const s = buildBudgetSummary([
      tx('2026-09-01', -3000, '#discretionary'),
      tx('2026-10-01', -1000, '#fixed'),
      tx('2026-11-01', -1000, '#fixed'),
    ], c);
    expect(s.discretionary).toEqual({
      average: 1000,
      lowest: { month: '2026-10', amount: 0 },
      highest: { month: '2026-09', amount: 3000 },
    });
  });

  it('counts custom-tag spending in its own bucket', () => {
    const s = buildBudgetSummary([
      tx('2026-11-01', -100000, '#fixed'),
      tx('2026-11-02', -20000, '#hobby'),
    ], c);
    expect(s.base?.average).toBe(100000);
    expect(s.untagged?.average).toBe(0);
    expect(s.other?.average).toBe(20000);
    expect(formatBudgetSummary(s, 3)).toContain('Other tags');
  });

  it('handles no data', () => {
    const s = buildBudgetSummary([], c);
    expect(s.base).toBeNull();
    expect(formatBudgetSummary(s, 3)).toBe('No spending in the last full months.');
  });

  it('does not treat #oneoff-trip as a one-off (same rule as hasTag)', () => {
    const s = buildBudgetSummary([tx('2026-11-01', -5000, '#oneoff-trip')], c);
    expect(s.oneOffs).toEqual([]);
    expect(s.oneOffTotal).toBe(0);
  });

  it('formats a readable summary', () => {
    const s = buildBudgetSummary([tx('2026-11-01', -100000, '#fixed'), tx('2026-11-02', -5000, '#oneoff')], c);
    const out = formatBudgetSummary(s, 3);
    expect(out).toContain('Base budget');
    expect(out).toContain('1000.00');
    expect(out).toContain('One-offs: 50.00 total');
  });
});
