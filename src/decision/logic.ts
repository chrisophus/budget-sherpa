import type { Probabilities, Questions } from './decider.js';

// --- Tags ---

export const TAG_QUESTIONS: Questions = {
  is_fixed: 'Is this a fixed expense that costs about the same every period, such as rent, insurance or a loan payment?',
  is_subscription: 'Is this a subscription or membership billed on a regular schedule?',
  is_discretionary: 'Is this discretionary spending that the buyer could choose to skip?',
};

const QUESTION_TAG: Record<string, string> = {
  is_fixed: 'fixed',
  is_subscription: 'subscription',
  is_discretionary: 'discretionary',
};

export interface TagChoice {
  /** Tags, most likely first; only tags the model answered for. */
  ranked: Array<{ tag: string; probability: number }>;
  /** The tag to apply without a prompt, or null to prompt. */
  auto: { tag: string; probability: number } | null;
}

/**
 * Turns tag probabilities into a ranking and, when `cutoff` is set, a silent choice.
 * A tag is silent only when it is at or above the cutoff and it is the only one that is:
 * two confident tags (a subscription is often also fixed) are left to the person.
 * With no cutoff nothing is ever silent.
 */
export function chooseTag(probabilities: Probabilities, cutoff?: number): TagChoice {
  const ranked = Object.entries(QUESTION_TAG)
    .filter(([q]) => typeof probabilities[q] === 'number')
    .map(([q, tag]) => ({ tag, probability: probabilities[q] }))
    .sort((a, b) => b.probability - a.probability);

  const confident = cutoff === undefined ? [] : ranked.filter(r => r.probability >= cutoff);
  return { ranked, auto: confident.length === 1 ? confident[0] : null };
}

// --- One-offs ---

export const ONEOFF_QUESTIONS: Questions = {
  unlikely_to_recur: 'Is this purchase unlikely to happen again, a one-time expense rather than a routine one?',
};

/** Probability that the purchase is a one-off, or undefined when the model gave no answer. */
export function oneOffScore(probabilities: Probabilities): number | undefined {
  const p = probabilities.unlikely_to_recur;
  return typeof p === 'number' ? p : undefined;
}

/** True when, with a cutoff set, the model is sure the purchase is routine (one-off score at or below 1 - cutoff). */
export function isSureRoutine(score: number | undefined, cutoff?: number): boolean {
  // Epsilon: 1 - 0.9 is 0.0999…98 in floating point, which would wrongly exclude a score of exactly 0.1.
  return cutoff !== undefined && score !== undefined && score + cutoff <= 1 + 1e-9;
}

/** Most likely one-off first; candidates without a score keep their order and sort as 0.5. Stable. */
export function orderByScore<T>(items: T[], scores: Array<number | undefined>): T[] {
  return items
    .map((item, i) => ({ item, i, s: scores[i] ?? 0.5 }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(x => x.item);
}

/** Validates a cutoff given as text; empty means off. */
export function parseCutoff(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0.5 || n > 1) {
    throw new Error(`DECISION_CUTOFF must be a number above 0.5 and at most 1 (got "${raw}")`);
  }
  return n;
}
