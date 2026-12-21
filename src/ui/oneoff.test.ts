import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@inquirer/prompts', () => ({ checkbox: vi.fn() }));

import { checkbox } from '@inquirer/prompts';
import { runOneOff, filterTransactions, type OneOffClient } from './oneoff.js';

function fakeClient(): OneOffClient & { updateTransaction: ReturnType<typeof vi.fn> } {
  return {
    getAccounts: vi.fn(async () => [{ id: 'a1', name: 'Checking' }]),
    getPayees: vi.fn(async () => [{ id: 'p1', name: 'Furniture Store' }, { id: 'p2', name: 'Cafe' }]),
    getTransactions: vi.fn(async () => [
      { id: 't1', date: '2026-03-10', amount: -90000, payee: 'p1', notes: '#discretionary' },
      { id: 't2', date: '2026-03-12', amount: -500, payee: 'p2', notes: null },
      { id: 't3', date: '2026-02-01', amount: -80000, payee: 'p1', notes: 'sofa #oneoff' },
    ]),
    updateTransaction: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  vi.mocked(checkbox).mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('filterTransactions', () => {
  const base = { account: 'Checking', payeeName: '' };
  const txs = [
    { ...base, id: '1', date: '2026-03-10', amount: -90000, payeeName: 'Furniture Store' },
    { ...base, id: '2', date: '2026-02-10', amount: -500, payeeName: 'Cafe' },
  ];
  it('filters by payee, month and min amount', () => {
    expect(filterTransactions(txs, { payee: 'furn' }).map(t => t.id)).toEqual(['1']);
    expect(filterTransactions(txs, { month: '2026-02' }).map(t => t.id)).toEqual(['2']);
    expect(filterTransactions(txs, { minAmount: 100 }).map(t => t.id)).toEqual(['1']);
  });
  it('sorts newest first', () => {
    expect(filterTransactions(txs, {}).map(t => t.id)).toEqual(['1', '2']);
  });
});

describe('runOneOff', () => {
  it('adds the tag keeping the payee tag, and removes it from tagged ones', async () => {
    const actual = fakeClient();
    vi.mocked(checkbox).mockResolvedValue(['t1', 't3'] as never);
    const changed = await runOneOff(actual, {}, false);
    expect(changed).toBe(2);
    expect(actual.updateTransaction).toHaveBeenCalledWith('t1', { notes: '#discretionary #oneoff' });
    expect(actual.updateTransaction).toHaveBeenCalledWith('t3', { notes: 'sofa' });
  });

  it('writes nothing in dry-run', async () => {
    const actual = fakeClient();
    vi.mocked(checkbox).mockResolvedValue(['t1'] as never);
    const changed = await runOneOff(actual, {}, true);
    expect(changed).toBe(1);
    expect(actual.updateTransaction).not.toHaveBeenCalled();
  });

  it('does not prompt when nothing matches', async () => {
    const actual = fakeClient();
    expect(await runOneOff(actual, { payee: 'nope' }, false)).toBe(0);
    expect(checkbox).not.toHaveBeenCalled();
  });
});
