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
  /** Single-use rule: smallest spend, in cents, worth flagging. Default 10000 ($100). */
  singleUseMinCents: number;
  /** Outlier rule: flag when spend is more than this many times the payee's median. Default 3. */
  outlierMultiplier: number;
  /** Outlier rule: earlier transactions the payee needs before the median counts. Default 4. */
  outlierMinHistory: number;
  /** Months looked at (ending with the month of `now`); candidates come from this window. Default 6. */
  periodMonths: number;
}

export const DEFAULT_ONEOFF_OPTIONS: OneOffOptions = {
  singleUseMinCents: 10000,
  outlierMultiplier: 3,
  outlierMinHistory: 4,
  periodMonths: 6,
};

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
  /** The payee's usual (median) spend in cents; undefined for a single-use payee. */
  usual?: number;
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

/**
 * Picks transactions that are probably one-offs, by arithmetic only.
 * Pass transactions from before the period too, so the outlier rule has history.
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

  const byPayee = new Map<string, OneOffCandidateTx[]>();
  for (const t of spending) {
    if (!t.payee) continue; // without a payee there is no "usual" to compare to
    const list = byPayee.get(t.payee) ?? [];
    list.push(t);
    byPayee.set(t.payee, list);
  }

  const out: OneOffCandidate[] = [];
  for (const list of byPayee.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const regular = list.some(t => REGULAR_TAGS.some(tag => hasTag(t.notes, tag)));

    list.forEach((tx, i) => {
      if (tx.date < start) return;
      if (hasTag(tx.notes, ONEOFF_TAG) || ctx.notOneOffIds.has(tx.id)) return;
      const amount = -tx.amount;

      if (!regular && list.length === 1 && amount > opt.singleUseMinCents) {
        out.push({ tx, reason: 'single-use', amount });
        return;
      }

      // History: earlier transactions, leaving out ones already marked one-off.
      const earlier = list.slice(0, i).filter(t => !hasTag(t.notes, ONEOFF_TAG)).map(t => -t.amount);
      if (earlier.length < opt.outlierMinHistory) return;
      const usual = median(earlier);
      if (amount > opt.outlierMultiplier * usual) {
        out.push({ tx, reason: 'outlier', amount, usual });
      }
    });
  }
  return out.sort((a, b) => b.tx.date.localeCompare(a.tx.date) || b.amount - a.amount);
}
