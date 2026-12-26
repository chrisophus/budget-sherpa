import { ONEOFF_TAG, hasTag } from '../rules/notes-tags.js';

export interface OneOffCandidateTx {
  id: string;
  date: string;            // YYYY-MM-DD
  amount: number;          // integer cents, negative = spending
  payee?: string | null;   // payee id
  category?: string | null;
  notes?: string | null;
  transfer_id?: string | null;
}

export interface OneOffOptions {
  /** Smallest spend, in cents, worth flagging by either rule. Default 100000 ($1,000). */
  minCents: number;
  /** How many times larger than the comparison amount a spend must be. Default 2. */
  multiplier: number;
  /** Other transactions a payee needs before they are what it is compared with. Default 4. */
  minHistory: number;
  /** Months looked at (ending with the month of `now`); candidates come from this window. Default 6. */
  periodMonths: number;
}

export const DEFAULT_ONEOFF_OPTIONS: OneOffOptions = {
  minCents: 100000,
  multiplier: 2,
  minHistory: 4,
  periodMonths: 6,
};

/** Transactions by other payees a category needs before it says what is normal there. */
const CATEGORY_MIN_HISTORY = 10;

export interface OneOffContext {
  transferPayeeIds: Set<string>;
  incomeCategoryIds: Set<string>;
  /** Transaction ids already answered "not a one-off". */
  notOneOffIds: Set<string>;
  now: Date;
}

export interface OneOffCandidate {
  tx: OneOffCandidateTx;
  reason: 'single-use' | 'outlier';
  /** Cents spent (positive). */
  amount: number;
  /** The payee's largest other spend in cents; undefined for a single-use payee. */
  largestOther?: number;
}

/** Tags on the payee's transactions that make it a regular expense. */
const REGULAR_TAGS = ['fixed', 'subscription'];

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function periodStart(now: Date, months: number): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1))
    .toISOString().slice(0, 10);
}

/** The amount that 90% of the values do not exceed. */
function high(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.ceil(s.length * 0.9) - 1];
}

/**
 * Picks transactions that are probably one-offs, by arithmetic only.
 * A payee with history is compared with its largest other spend, not its usual one:
 * a big shop at a store with many small ones is still routine. A payee with no other
 * transaction is compared with what most purchases in its category cost at most.
 * Pass transactions from before the period too, so there is history to compare with.
 * Already-tagged #oneoff transactions, transfers, income, refunds and remembered
 * "not a one-off" answers are never candidates; payees tagged #fixed or
 * #subscription are candidates only by the outlier rule. A payee is single-use only
 * when it has no other transaction in the history passed in, before or in the period.
 */
export function findOneOffCandidates(
  txs: OneOffCandidateTx[],
  ctx: OneOffContext,
  options: Partial<OneOffOptions> = {},
): OneOffCandidate[] {
  const opt = { ...DEFAULT_ONEOFF_OPTIONS, ...options };
  const start = periodStart(ctx.now, opt.periodMonths);

  const spending = txs.filter(t =>
    t.amount < 0 &&
    !t.transfer_id &&
    !(t.payee && ctx.transferPayeeIds.has(t.payee)) &&
    !(t.category && ctx.incomeCategoryIds.has(t.category)),
  );
  const isOneOff = (t: OneOffCandidateTx) => hasTag(t.notes, ONEOFF_TAG);

  const byPayee = new Map<string, OneOffCandidateTx[]>();
  for (const t of spending) {
    if (!t.payee) continue; // without a payee there is nothing to compare to
    const list = byPayee.get(t.payee) ?? [];
    list.push(t);
    byPayee.set(t.payee, list);
  }

  const out: OneOffCandidate[] = [];
  for (const list of byPayee.values()) {
    const regular = list.some(t => REGULAR_TAGS.some(tag => hasTag(t.notes, tag)));

    for (const tx of list) {
      if (tx.date < start || isOneOff(tx) || ctx.notOneOffIds.has(tx.id)) continue;
      const amount = -tx.amount;
      if (amount < opt.minCents) continue;

      if (list.length === 1) {
        if (regular) continue;
        const inCategory = tx.category
          ? spending.filter(t => t.category === tx.category && t.id !== tx.id && !isOneOff(t)).map(t => -t.amount)
          : [];
        if (inCategory.length >= CATEGORY_MIN_HISTORY && amount <= opt.multiplier * high(inCategory)) continue;
        out.push({ tx, reason: 'single-use', amount });
        continue;
      }

      // Later transactions count too: a second large one shows that the first was routine.
      const others = list.filter(t => t.id !== tx.id && !isOneOff(t)).map(t => -t.amount);
      if (others.length < opt.minHistory) continue;
      const largestOther = Math.max(...others);
      if (amount > opt.multiplier * largestOther) out.push({ tx, reason: 'outlier', amount, largestOther });
    }
  }
  return out.sort((a, b) => b.tx.date.localeCompare(a.tx.date) || b.amount - a.amount);
}
