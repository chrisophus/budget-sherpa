import { hasTag, ONEOFF_TAG } from '../rules/notes-tags.js';

export interface ReportTransaction {
  date: string;            // YYYY-MM-DD
  amount: number;          // integer cents, negative = spending
  payee?: string | null;   // payee id
  category?: string | null;
  notes?: string | null;
  transfer_id?: string | null;
}

export interface ReportContext {
  /** Payee id -> name. */
  payeeById: Map<string, string>;
  /** Ids of payees for transfers between on-budget accounts; transfers to off-budget accounts are spending. */
  transferPayeeIds: Set<string>;
  /** Ids of categories in income groups. */
  incomeCategoryIds: Set<string>;
  /** Number of months to report, ending with the month of `now`. */
  months: number;
  now: Date;
  /** How many untagged payees to list (default 10). */
  topUntagged?: number;
}

export interface MonthRow {
  month: string;                       // YYYY-MM
  byTag: Record<string, number>;       // cents spent, per tag
  untagged: number;
  total: number;
}

export interface UntaggedPayee {
  payee: string;
  total: number;                       // cents
}

export interface TagReport {
  tags: string[];                      // column order
  rows: MonthRow[];                    // oldest month first
  totals: MonthRow;                    // month = 'Total'
  untaggedPayees: UntaggedPayee[];
  /** Cents of positive, uncategorized transactions (likely deposits); kept out of spending. */
  uncategorizedInflows: number;
}

const KNOWN_TAGS = ['fixed', 'discretionary', 'subscription'];

export function extractTag(notes: string | null | undefined): string | undefined {
  if (!notes) return undefined;
  const found = [...notes.matchAll(/(?:^|\s)#([a-z][\w-]*)/gi)].map(m => m[1].toLowerCase());
  return found.find(t => KNOWN_TAGS.includes(t)) ?? found[0];
}

function monthKeys(now: Date, count: number): string[] {
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Adds up spending per month and tag. Transfers and income are ignored;
 * refunds (positive amounts in non-income categories) reduce spending.
 */
export function buildTagReport(txs: ReportTransaction[], ctx: ReportContext): TagReport {
  const keys = monthKeys(ctx.now, ctx.months);
  const rowsByMonth = new Map<string, MonthRow>(
    keys.map(month => [month, { month, byTag: {}, untagged: 0, total: 0 }]),
  );
  const payeeTotals = new Map<string, number>();
  const seenTags = new Set<string>();
  let uncategorizedInflows = 0;

  for (const tx of txs) {
    const row = rowsByMonth.get(tx.date.slice(0, 7));
    if (!row) continue;
    if (tx.payee && ctx.transferPayeeIds.has(tx.payee)) continue;
    if (tx.category && ctx.incomeCategoryIds.has(tx.category)) continue;

    if (tx.amount > 0 && !tx.category) {
      uncategorizedInflows += tx.amount;
      continue;
    }

    const spent = -tx.amount;
    const tag = extractTag(tx.notes);
    row.total += spent;
    if (tag) {
      seenTags.add(tag);
      row.byTag[tag] = (row.byTag[tag] ?? 0) + spent;
    } else {
      row.untagged += spent;
      const name = (tx.payee && ctx.payeeById.get(tx.payee)) || '(no payee)';
      payeeTotals.set(name, (payeeTotals.get(name) ?? 0) + spent);
    }
  }

  const tags = [
    ...KNOWN_TAGS,
    ...[...seenTags].filter(t => !KNOWN_TAGS.includes(t)).sort(),
  ];
  const rows = keys.map(k => rowsByMonth.get(k)!);
  const totals: MonthRow = { month: 'Total', byTag: {}, untagged: 0, total: 0 };
  for (const r of rows) {
    for (const [t, v] of Object.entries(r.byTag)) totals.byTag[t] = (totals.byTag[t] ?? 0) + v;
    totals.untagged += r.untagged;
    totals.total += r.total;
  }

  const untaggedPayees = [...payeeTotals.entries()]
    .filter(([, total]) => total > 0)
    .map(([payee, total]) => ({ payee, total }))
    .sort((a, b) => b.total - a.total || a.payee.localeCompare(b.payee))
    .slice(0, ctx.topUntagged ?? 10);

  return { tags, rows, totals, untaggedPayees, uncategorizedInflows };
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function formatTagReport(report: TagReport): string {
  const header = ['Month', ...report.tags.map(t => `#${t}`), 'untagged', 'total'];
  const cell = (r: MonthRow) => [
    r.month,
    ...report.tags.map(t => dollars(r.byTag[t] ?? 0)),
    dollars(r.untagged),
    dollars(r.total),
  ];
  const table = [header, ...report.rows.map(cell), cell(report.totals)];
  const widths = header.map((_, i) => Math.max(...table.map(r => r[i].length)));
  const line = (r: string[]) =>
    r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  const out = [line(table[0]), ...table.slice(1).map(line)];
  if (report.untaggedPayees.length > 0) {
    out.push('', 'Largest untagged payees:');
    for (const p of report.untaggedPayees) out.push(`  ${dollars(p.total).padStart(10)}  ${p.payee}`);
  }
  if (report.uncategorizedInflows > 0) {
    out.push('', `Uncategorized deposits excluded from spending: ${dollars(report.uncategorizedInflows)}`);
  }
  return out.join('\n');
}

export interface MonthStat {
  average: number;                     // cents per month
  lowest: { month: string; amount: number };
  highest: { month: string; amount: number };
}

export interface OneOff {
  date: string;
  payee: string;
  amount: number;                      // cents spent
}

export interface BudgetSummary {
  /** Full months averaged, oldest first; starts at the first month with any spending. */
  months: string[];
  base: MonthStat | null;              // #fixed + #subscription
  discretionary: MonthStat | null;
  untagged: MonthStat | null;
  other: MonthStat | null;             // custom tags
  oneOffs: OneOff[];                   // oldest first
  oneOffTotal: number;
}

function hasOneOffTag(notes: string | null | undefined): boolean {
  return hasTag(notes, ONEOFF_TAG);
}

function stat(values: Map<string, number>, months: string[]): MonthStat | null {
  if (months.length === 0) return null;
  const entries = months.map(m => ({ month: m, amount: values.get(m) ?? 0 }));
  const lowest = entries.reduce((a, b) => (b.amount < a.amount ? b : a));
  const highest = entries.reduce((a, b) => (b.amount > a.amount ? b : a));
  const sum = entries.reduce((s, e) => s + e.amount, 0);
  return { average: Math.round(sum / entries.length), lowest, highest };
}

/**
 * Base budget, discretionary and untagged monthly averages over the last
 * `ctx.months` full calendar months (the month of `ctx.now` is left out).
 * `#oneoff` transactions are listed apart and counted in no average, whatever
 * their other tag. If data starts later than the window, only months from the
 * first month with spending are averaged. A month with nothing in a tag counts as 0.
 */
export function buildBudgetSummary(txs: ReportTransaction[], ctx: ReportContext): BudgetSummary {
  const window = monthKeys(ctx.now, ctx.months + 1).slice(0, -1);
  const inWindow = new Set(window);
  const base = new Map<string, number>();
  const disc = new Map<string, number>();
  const untagged = new Map<string, number>();
  const other = new Map<string, number>();
  const oneOffs: OneOff[] = [];
  const withData = new Set<string>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

  for (const tx of txs) {
    const month = tx.date.slice(0, 7);
    if (!inWindow.has(month)) continue;
    if (tx.payee && ctx.transferPayeeIds.has(tx.payee)) continue;
    if (tx.category && ctx.incomeCategoryIds.has(tx.category)) continue;
    if (tx.amount > 0 && !tx.category) continue;

    const spent = -tx.amount;
    withData.add(month);
    if (hasOneOffTag(tx.notes)) {
      oneOffs.push({
        date: tx.date,
        payee: (tx.payee && ctx.payeeById.get(tx.payee)) || '(no payee)',
        amount: spent,
      });
      continue;
    }
    const tag = extractTag(tx.notes);
    if (tag === 'fixed' || tag === 'subscription') add(base, month, spent);
    else if (tag === 'discretionary') add(disc, month, spent);
    else if (!tag) add(untagged, month, spent);
    else add(other, month, spent);
  }

  const first = window.findIndex(m => withData.has(m));
  const months = first < 0 ? [] : window.slice(first);
  oneOffs.sort((a, b) => a.date.localeCompare(b.date));
  return {
    months,
    base: stat(base, months),
    discretionary: stat(disc, months),
    untagged: stat(untagged, months),
    other: stat(other, months),
    oneOffs,
    oneOffTotal: oneOffs.reduce((s, o) => s + o.amount, 0),
  };
}

export function formatBudgetSummary(summary: BudgetSummary, requestedMonths: number): string {
  if (summary.months.length === 0) return 'No spending in the last full months.';
  const n = summary.months.length;
  const span = `${summary.months[0]} to ${summary.months[n - 1]}`;
  const note = n < requestedMonths ? ` (only ${n} of ${requestedMonths} requested)` : '';
  const out = [`Monthly averages over ${n} full month(s), ${span}${note}:`];
  const row = (label: string, s: MonthStat | null) => {
    if (!s) return;
    out.push(
      `  ${label.padEnd(15)} ${dollars(s.average).padStart(10)}` +
      `   low ${dollars(s.lowest.amount)} (${s.lowest.month})` +
      `   high ${dollars(s.highest.amount)} (${s.highest.month})`,
    );
  };
  row('Base budget', summary.base);
  row('Discretionary', summary.discretionary);
  row('Untagged', summary.untagged);
  row('Other tags', summary.other);
  out.push('  (#oneoff transactions are in none of these; base = #fixed + #subscription; other tags = any custom tag)');
  out.push('', `One-offs: ${dollars(summary.oneOffTotal)} total`);
  for (const o of summary.oneOffs) out.push(`  ${o.date}  ${dollars(o.amount).padStart(10)}  ${o.payee}`);
  return out.join('\n');
}
