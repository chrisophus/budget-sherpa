import { extractTag, type ReportTransaction } from './report.js';

export type Interval = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

interface IntervalSpec {
  days: number;
  tolerance: number;       // days a gap may be early or late
  perYear: number;
}

const INTERVALS: Record<Interval, IntervalSpec> = {
  weekly:    { days: 7,   tolerance: 2,  perYear: 52 },
  monthly:   { days: 30,  tolerance: 4,  perYear: 12 },
  quarterly: { days: 91,  tolerance: 7,  perYear: 4 },
  yearly:    { days: 365, tolerance: 10, perYear: 1 },
};

const ORDER: Interval[] = ['weekly', 'monthly', 'quarterly', 'yearly'];

export const MIN_CHARGES = 3;
/** Two years: the least history in which a yearly charge can show up three times. */
export const YEARLY_HISTORY_MONTHS = 25;
/** A new amount counts as a different price when it moves more than this. */
const SAME_AMOUNT = 0.05;
/** A price change larger than this ratio is not treated as the same subscription. */
const MAX_PRICE_RATIO = 1.5;
/** A tagged subscription with no charge for this many intervals has stopped. */
export const STOPPED_AFTER_INTERVALS = 1.5;

export interface Charge {
  date: string;     // YYYY-MM-DD
  amount: number;   // positive cents spent
}

export type Detection =
  | {
      kind: 'recurring';
      interval: Interval;
      latestAmount: number;
      lastDate: string;
      count: number;
      /** Set when the price changed at one of the last two charges. */
      priceChange?: { from: number; to: number };
    }
  | { kind: 'insufficient-history'; interval: Interval }
  | { kind: 'none' };

const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/** How many intervals a gap spans (1, or 2 when one charge was missed), or 0 when it fits neither. */
function gapMultiple(gap: number, spec: IntervalSpec): number {
  for (const k of [1, 2]) {
    if (Math.abs(gap - spec.days * k) <= spec.tolerance * k) return k;
  }
  return 0;
}

/**
 * Decides whether charges to one payee form a steady subscription: three or more
 * charges at a weekly, monthly, quarterly or yearly interval (a few days early or
 * late, at most one missed charge between two others) with at most one price step.
 */
export function detectRecurring(charges: Charge[]): Detection {
  const sorted = [...charges].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return { kind: 'none' };

  const days = sorted.map(c => day(c.date));

  let tooLittle: Interval | undefined;
  for (const interval of ORDER) {
    const spec = INTERVALS[interval];
    // Only the most recent steady run counts: walk back while gaps fit the interval.
    let start = sorted.length - 1;
    const multiples: number[] = [];
    while (start > 0) {
      const m = gapMultiple(days[start] - days[start - 1], spec);
      if (m === 0) break;
      multiples.unshift(m);
      start--;
    }
    let run = sorted.slice(start);
    if (run.length < 2) continue;

    // Within the run, a price step larger than allowed ends the run.
    for (let i = run.length - 1; i > 0; i--) {
      const ratio = run[i].amount / run[i - 1].amount;
      if (Math.abs(run[i].amount - run[i - 1].amount) > run[i - 1].amount * SAME_AMOUNT &&
          (ratio > MAX_PRICE_RATIO || ratio < 1 / MAX_PRICE_RATIO)) {
        run = run.slice(i);
        multiples.splice(0, i);
        break;
      }
    }

    if (run.length < MIN_CHARGES) {
      // Two charges one year apart: could be yearly, but we cannot tell from two.
      if (interval === 'yearly' && run.length === 2 && multiples[0] === 1) tooLittle = interval;
      continue;
    }
    // At most one missed charge per three gaps; otherwise it is not steady.
    if (multiples.filter(m => m === 2).length * 2 > multiples.length) continue;

    // Price levels within the run; the latest step is the one reported.
    const levels: { start: number; amount: number }[] = [];
    run.forEach((c, i) => {
      const level = levels[levels.length - 1];
      if (!level || Math.abs(c.amount - level.amount) > level.amount * SAME_AMOUNT) {
        levels.push({ start: i, amount: c.amount });
      }
    });

    const last = run[run.length - 1];
    const result: Detection = {
      kind: 'recurring',
      interval,
      latestAmount: last.amount,
      lastDate: last.date,
      count: run.length,
    };
    const latest = levels[levels.length - 1];
    if (levels.length >= 2 && latest.start >= run.length - 2) {
      result.priceChange = { from: run[latest.start - 1].amount, to: last.amount };
    }
    return result;
  }
  return tooLittle ? { kind: 'insufficient-history', interval: tooLittle } : { kind: 'none' };
}

export interface SubscriptionContext {
  payeeById: Map<string, string>;
  transferPayeeIds: Set<string>;
  incomeCategoryIds: Set<string>;
  now: Date;
  /** Tags from the vetted store (clean payee -> tag); they count as tags alongside notes. */
  vettedTags?: Record<string, string | null>;
  /** Months of history the transactions cover; used to say when yearly charges cannot be judged. */
  historyMonths: number;
}

export interface SubscriptionRow {
  payee: string;
  interval: Interval;
  latestAmount: number;   // cents
  perMonth: number;       // cents
  perYear: number;        // cents
  lastDate: string;
  tag?: string;
}

export interface PriceChange {
  payee: string;
  from: number;
  to: number;
}

export interface SubscriptionReport {
  subscriptions: SubscriptionRow[];
  untagged: SubscriptionRow[];
  stopped: SubscriptionRow[];
  priceChanges: PriceChange[];
  /** Payees with two charges a year apart: maybe yearly, too early to say. */
  tooLittleHistory: string[];
  /** Set when the history is too short to see any yearly subscription. */
  historyNote?: string;
}

function toRow(payee: string, d: Extract<Detection, { kind: 'recurring' }>, tag?: string): SubscriptionRow {
  const perYear = Math.round(d.latestAmount * INTERVALS[d.interval].perYear);
  return {
    payee,
    interval: d.interval,
    latestAmount: d.latestAmount,
    perMonth: Math.round(perYear / 12),
    perYear,
    lastDate: d.lastDate,
    tag,
  };
}

/** Finds subscriptions in spending transactions and compares them with the `#subscription` tag. */
export function buildSubscriptionReport(txs: ReportTransaction[], ctx: SubscriptionContext): SubscriptionReport {
  const byPayee = new Map<string, { charges: Charge[]; tag?: string; tagDate: string }>();
  for (const tx of txs) {
    if (tx.amount >= 0 || !tx.payee) continue;
    if (ctx.transferPayeeIds.has(tx.payee)) continue;
    if (tx.category && ctx.incomeCategoryIds.has(tx.category)) continue;
    const name = ctx.payeeById.get(tx.payee);
    if (!name) continue;
    const entry = byPayee.get(name) ?? { charges: [], tagDate: '' };
    entry.charges.push({ date: tx.date, amount: -tx.amount });
    const tag = extractTag(tx.notes);
    if (tag && tx.date >= entry.tagDate) {
      entry.tag = tag;
      entry.tagDate = tx.date;
    }
    byPayee.set(name, entry);
  }

  const today = day(ctx.now.toISOString().slice(0, 10));
  const report: SubscriptionReport = {
    subscriptions: [], untagged: [], stopped: [], priceChanges: [], tooLittleHistory: [],
  };

  for (const [payee, entry] of [...byPayee.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const tag = ctx.vettedTags?.[payee] ?? entry.tag;
    const d = detectRecurring(entry.charges);
    if (d.kind === 'insufficient-history') {
      if (tag !== 'fixed') report.tooLittleHistory.push(payee);
      continue;
    }
    if (d.kind !== 'recurring' || tag === 'fixed') continue;

    const row = toRow(payee, d, tag);
    const sinceLast = today - day(d.lastDate);
    const stopped = sinceLast > STOPPED_AFTER_INTERVALS * INTERVALS[d.interval].days;
    if (stopped) {
      if (tag === 'subscription') report.stopped.push(row);
      continue;
    }
    report.subscriptions.push(row);
    if (tag !== 'subscription') report.untagged.push(row);
    if (d.priceChange) report.priceChanges.push({ payee, ...d.priceChange });
  }

  report.subscriptions.sort((a, b) => b.perMonth - a.perMonth || a.payee.localeCompare(b.payee));
  if (ctx.historyMonths < YEARLY_HISTORY_MONTHS) {
    report.historyNote =
      `Only ${ctx.historyMonths} month(s) of history were read; yearly subscriptions need about ` +
      `${YEARLY_HISTORY_MONTHS} months to show up (three charges), so none could be detected.`;
  }
  return report;
}

/** Records the subscription tag for each payee in the vetted store (the existing tag path). */
export function tagAsSubscription(store: { setTag(payee: string, tag: string | null): void }, payees: string[]): void {
  for (const p of payees) store.setTag(p, 'subscription');
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function formatSubscriptionReport(r: SubscriptionReport): string {
  const out: string[] = [];
  if (r.subscriptions.length === 0) {
    out.push('No subscriptions found.');
  } else {
    const rows = [
      ['Payee', 'Interval', 'Latest', 'Per month', 'Per year', 'Last charge'],
      ...r.subscriptions.map(s => [
        s.payee, s.interval, dollars(s.latestAmount), dollars(s.perMonth), dollars(s.perYear), s.lastDate,
      ]),
    ];
    const widths = rows[0].map((_, i) => Math.max(...rows.map(x => x[i].length)));
    const line = (x: string[]) =>
      x.map((c, i) => (i === 0 || i === 1 || i === 5 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
    out.push(...rows.map(line));
    const totalMonth = r.subscriptions.reduce((s, x) => s + x.perMonth, 0);
    const totalYear = r.subscriptions.reduce((s, x) => s + x.perYear, 0);
    out.push('', `Total: ${dollars(totalMonth)} per month, ${dollars(totalYear)} per year`);
  }
  if (r.historyNote) out.push('', r.historyNote);

  const list = (title: string, items: string[]) => {
    out.push('', title);
    if (items.length === 0) out.push('  (none)');
    for (const i of items) out.push(`  ${i}`);
  };
  list('Recurring but not tagged #subscription:',
    r.untagged.map(s => `${s.payee} (${s.interval}, ${dollars(s.latestAmount)})`));
  list('Tagged #subscription but stopped:',
    r.stopped.map(s => `${s.payee} (${s.interval}, last charge ${s.lastDate})`));
  list('Price changes:',
    r.priceChanges.map(p => `${p.payee}: ${dollars(p.from)} → ${dollars(p.to)}`));
  if (r.tooLittleHistory.length > 0) {
    list('Too little history to tell (two charges a year apart, maybe yearly):', r.tooLittleHistory);
  }
  return out.join('\n');
}
