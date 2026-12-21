import { describe, it, expect } from 'vitest';
import { chooseTag, oneOffScore, isSureRoutine, orderByScore, parseCutoff } from './logic.js';

describe('chooseTag', () => {
  it('applies the tag at the cutoff and above it', () => {
    expect(chooseTag({ is_fixed: 0.9, is_subscription: 0.1, is_discretionary: 0.2 }, 0.9).auto)
      .toEqual({ tag: 'fixed', probability: 0.9 });
    expect(chooseTag({ is_fixed: 0.95, is_subscription: 0.1, is_discretionary: 0.2 }, 0.9).auto?.tag).toBe('fixed');
  });

  it('prompts just below the cutoff, with the best guess first', () => {
    const r = chooseTag({ is_fixed: 0.3, is_subscription: 0.89, is_discretionary: 0.2 }, 0.9);
    expect(r.auto).toBeNull();
    expect(r.ranked.map(x => x.tag)).toEqual(['subscription', 'fixed', 'discretionary']);
  });

  it('never applies a tag without a cutoff', () => {
    expect(chooseTag({ is_fixed: 0.999 }).auto).toBeNull();
  });

  it('leaves two confident tags to the person', () => {
    expect(chooseTag({ is_fixed: 0.95, is_subscription: 0.97, is_discretionary: 0 }, 0.9).auto).toBeNull();
  });

  it('ignores questions the model left out', () => {
    const r = chooseTag({ is_discretionary: 0.8 }, 0.9);
    expect(r.ranked).toEqual([{ tag: 'discretionary', probability: 0.8 }]);
    expect(chooseTag({}, 0.9)).toEqual({ ranked: [], auto: null });
  });
});

describe('one-off scoring', () => {
  it('reads the score, or undefined when left out', () => {
    expect(oneOffScore({ unlikely_to_recur: 0.7 })).toBe(0.7);
    expect(oneOffScore({})).toBeUndefined();
  });

  it('is sure of routine at or below 1 - cutoff, only with a cutoff and a score', () => {
    expect(isSureRoutine(0.1, 0.9)).toBe(true);
    expect(isSureRoutine(0.11, 0.9)).toBe(false);
    expect(isSureRoutine(0.01, undefined)).toBe(false);
    expect(isSureRoutine(undefined, 0.9)).toBe(false);
  });

  it('orders most likely first, unscored as 0.5, stable on ties', () => {
    expect(orderByScore(['a', 'b', 'c', 'd'], [0.2, undefined, 0.9, 0.5])).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('parseCutoff', () => {
  it('is off when unset or empty', () => {
    expect(parseCutoff(undefined)).toBeUndefined();
    expect(parseCutoff(' ')).toBeUndefined();
  });
  it('accepts values above 0.5 up to 1', () => {
    expect(parseCutoff('0.9')).toBe(0.9);
    expect(parseCutoff('1')).toBe(1);
  });
  it('rejects others', () => {
    for (const bad of ['0.5', '1.1', 'abc', '-1']) expect(() => parseCutoff(bad)).toThrow(/DECISION_CUTOFF/);
  });
});
