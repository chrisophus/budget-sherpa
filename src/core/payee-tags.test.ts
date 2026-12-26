import { describe, it, expect } from 'vitest';
import { findRuleTag, findUntaggedPayees, type PayeeTagContext } from './payee-tags.js';
import type { Rule } from '../types.js';

const tagRule = (value: unknown, op = 'is', notes = '#fixed', extra: any[] = []): Rule => ({
  stage: null, conditionsOp: 'and',
  conditions: [{ op, field: 'payee', value, type: 'id' }, ...extra],
  actions: [{ op: 'append-notes', field: 'notes', value: notes, type: 'string' }],
} as any);

const ctx: PayeeTagContext = {
  payeeById: new Map([['gym', 'Gym'], ['shop', 'Shop'], ['xfer', 'Transfer'], ['work', 'Work']]),
  transferPayeeIds: new Set(['xfer']),
  incomeCategoryIds: new Set(['pay']),
  categoryById: new Map([['food', 'Food'], ['home', 'Home']]),
  rules: [],
};
let n = 0;
const tx = (payee: string | null, amount: number, more: any = {}) =>
  ({ id: `t${++n}`, date: '2026-12-01', payee, amount, category: 'food', ...more });

describe('findUntaggedPayees', () => {
  it('groups untagged spending by payee, largest first, refunds subtracted', () => {
    const out = findUntaggedPayees([
      tx('gym', -5000), tx('shop', -9000, { category: 'home' }), tx('shop', -9000), tx('shop', 1000),
    ], ctx);
    expect(out.map(p => [p.name, p.total, p.category, p.transactions.length]))
      .toEqual([['Shop', 17000, 'Food', 3], ['Gym', 5000, 'Food', 1]]);
  });

  it('leaves out what the report leaves out, and anything already tagged', () => {
    expect(findUntaggedPayees([
      tx('xfer', -100), tx('work', 9000, { category: 'pay' }), tx('gym', 500, { category: null }),
      tx(null, -100), tx('gym', -100, { notes: 'x #hobby' }), tx('gym', -100, { notes: '#oneoff' }),
    ], ctx)).toEqual([]);
  });

  it('leaves out payees whose refunds cancel the spending', () => {
    expect(findUntaggedPayees([tx('shop', -100), tx('shop', 100)], ctx)).toEqual([]);
  });
});

describe('findRuleTag', () => {
  it('finds the tag by payee id, by name, and in a list', () => {
    expect(findRuleTag([tagRule('gym')], 'gym', 'Gym')).toBe('fixed');
    expect(findRuleTag([tagRule('GYM')], 'id1', 'Gym')).toBe('fixed');
    expect(findRuleTag([tagRule(['a', 'gym'], 'oneOf')], 'gym', 'Gym')).toBe('fixed');
  });

  it('ignores other payees, untagged notes, and rules with more conditions', () => {
    const amount = { op: 'is', field: 'amount', value: 5, type: 'number' };
    expect(findRuleTag(
      [tagRule('shop'), tagRule('gym', 'is', 'plain'), tagRule('gym', 'is', '#fixed', [amount])], 'gym', 'Gym',
    )).toBeUndefined();
  });
});
