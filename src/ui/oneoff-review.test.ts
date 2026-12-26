import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@inquirer/prompts', () => ({ select: vi.fn() }));

import { select } from '@inquirer/prompts';
import { DecisionAssist } from '../decision/assist.js';
import type { Probabilities } from '../decision/decider.js';
import { runOneOffReview, type OneOffReviewClient, type NotOneOffStore } from './oneoff-review.js';

function fakeClient() {
  return {
    getAccounts: vi.fn(async () => [{ id: 'a1', name: 'Checking' }]),
    getPayees: vi.fn(async () => [{ id: 'p1', name: 'Furniture Store' }, { id: 'p2', name: 'Boat Shop' }]),
    getCategoryGroups: vi.fn(async () => []),
    getTransactions: vi.fn(async () => [
      { id: 't1', date: '2026-05-10', amount: -190000, payee: 'p1', notes: '#discretionary' },
      { id: 't2', date: '2026-05-12', amount: -170000, payee: 'p2', notes: null },
      { id: 't3', date: '2026-05-13', amount: -180000, payee: 'p3', notes: null },
    ]),
    updateTransaction: vi.fn(async () => {}),
  } satisfies OneOffReviewClient;
}

function fakeStore(ids: string[] = []) {
  return { getNotOneOffIds: vi.fn(() => new Set(ids)), markNotOneOff: vi.fn() } satisfies NotOneOffStore;
}

const now = new Date('2026-06-15T00:00:00Z');

beforeEach(() => {
  vi.mocked(select).mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('runOneOffReview', () => {
  it('tags, remembers and skips according to the answers', async () => {
    const actual = fakeClient();
    const store = fakeStore();
    // candidates come newest first: t3, t2, t1
    vi.mocked(select).mockResolvedValueOnce('skip' as never).mockResolvedValueOnce('not' as never).mockResolvedValueOnce('oneoff' as never);
    const r = await runOneOffReview(actual, store, {}, false, now);
    expect(r).toEqual({ marked: 1, notOneOff: 1, skipped: 1 });
    expect(actual.updateTransaction).toHaveBeenCalledTimes(1);
    expect(actual.updateTransaction).toHaveBeenCalledWith('t1', { notes: '#discretionary #oneoff' });
    expect(store.markNotOneOff).toHaveBeenCalledWith('t2');
  });

  it('shows the reason, amount and usual amount', async () => {
    vi.mocked(select).mockResolvedValue('skip' as never);
    await runOneOffReview(fakeClient(), fakeStore(), {}, false, now);
    const msg = vi.mocked(select).mock.calls[0][0].message;
    expect(msg).toContain('1800.00');
    expect(msg).toContain('only transaction at this payee');
  });

  it('does not offer remembered answers', async () => {
    vi.mocked(select).mockResolvedValue('skip' as never);
    await runOneOffReview(fakeClient(), fakeStore(['t1', 't2', 't3']), {}, false, now);
    expect(select).not.toHaveBeenCalled();
  });

  it('writes nothing to Actual or the store in dry-run', async () => {
    const actual = fakeClient();
    const store = fakeStore();
    vi.mocked(select).mockResolvedValueOnce('oneoff' as never).mockResolvedValueOnce('not' as never).mockResolvedValueOnce('skip' as never);
    const r = await runOneOffReview(actual, store, {}, true, now);
    expect(r).toEqual({ marked: 1, notOneOff: 1, skipped: 1 });
    expect(actual.updateTransaction).not.toHaveBeenCalled();
    expect(store.markNotOneOff).not.toHaveBeenCalled();
  });
});

describe('runOneOffReview with a decision model', () => {
  // candidates by date, newest first: t3 (p3), t2 (p2), t1 (p1)
  const scoreByAmount = (scores: Record<string, number>, cutoff?: number) => new DecisionAssist({
    decide: async (text: string): Promise<Probabilities> => {
      const payee = /Payee: (.*)/.exec(text)![1];
      return payee in scores ? { unlikely_to_recur: scores[payee] } : {};
    },
  }, cutoff);

  it('orders by likelihood and drops nothing without a cutoff', async () => {
    vi.mocked(select).mockResolvedValue('skip' as never);
    const assist = scoreByAmount({ 'Furniture Store': 0.9, 'Boat Shop': 0.5 });
    const r = await runOneOffReview(fakeClient(), fakeStore(), {}, false, now, assist);
    const order = vi.mocked(select).mock.calls.map(c => c[0].message as string);
    expect(order[0]).toContain('Furniture Store');
    expect(order).toHaveLength(3);
    expect(r.leftOut).toBe(0);
  });

  it('leaves out candidates the model is sure are routine, lists them, and can review them', async () => {
    const withCutoff = scoreByAmount({ 'Furniture Store': 0.95, 'Boat Shop': 0.04 }, 0.9);
    // 2 asked (Furniture, unscored t3), then keep the routine one out
    vi.mocked(select).mockResolvedValue('skip' as never);
    vi.mocked(select).mockResolvedValueOnce('skip' as never).mockResolvedValueOnce('skip' as never).mockResolvedValueOnce('keep' as never);
    const r = await runOneOffReview(fakeClient(), fakeStore(), {}, false, now, withCutoff);
    expect(r).toEqual({ marked: 0, notOneOff: 0, skipped: 2, leftOut: 1 });
    expect(withCutoff.log.list('oneoff')).toHaveLength(1);
    expect(withCutoff.log.list('oneoff')[0]).toMatchObject({ subject: 't2', value: 'routine' });
  });

  it('asks about the left-out ones when the person chooses to review them', async () => {
    const withCutoff = new DecisionAssist(
      { decide: async (t: string): Promise<Probabilities> => (t.includes('Boat Shop') ? { unlikely_to_recur: 0.02 } : {}) }, 0.9);
    const actual = fakeClient();
    vi.mocked(select)
      .mockResolvedValueOnce('skip' as never).mockResolvedValueOnce('skip' as never)
      .mockResolvedValueOnce('review' as never).mockResolvedValueOnce('oneoff' as never);
    const r = await runOneOffReview(actual, fakeStore(), {}, false, now, withCutoff);
    expect(r.marked).toBe(1);
    expect(actual.updateTransaction).toHaveBeenCalledWith('t2', { notes: '#oneoff' });
  });

  it('prompts in the usual order when the model is unreachable', async () => {
    const assist = new DecisionAssist({ decide: async () => { throw new Error('down'); } }, 0.9, () => {});
    vi.mocked(select).mockResolvedValue('skip' as never);
    const r = await runOneOffReview(fakeClient(), fakeStore(), {}, false, now, assist);
    expect(r).toMatchObject({ skipped: 3, leftOut: 0 });
  });
});
