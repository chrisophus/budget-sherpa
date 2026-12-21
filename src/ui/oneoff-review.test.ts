import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@inquirer/prompts', () => ({ select: vi.fn() }));

import { select } from '@inquirer/prompts';
import { runOneOffReview, type OneOffReviewClient, type NotOneOffStore } from './oneoff-review.js';

function fakeClient() {
  return {
    getAccounts: vi.fn(async () => [{ id: 'a1', name: 'Checking' }]),
    getPayees: vi.fn(async () => [{ id: 'p1', name: 'Furniture Store' }, { id: 'p2', name: 'Boat Shop' }]),
    getCategoryGroups: vi.fn(async () => []),
    getTransactions: vi.fn(async () => [
      { id: 't1', date: '2026-05-10', amount: -90000, payee: 'p1', notes: '#discretionary' },
      { id: 't2', date: '2026-05-12', amount: -70000, payee: 'p2', notes: null },
      { id: 't3', date: '2026-05-13', amount: -80000, payee: 'p3', notes: null },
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
    expect(msg).toContain('800.00');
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
