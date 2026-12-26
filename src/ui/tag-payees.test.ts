import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@inquirer/prompts', () => ({ checkbox: vi.fn(), confirm: vi.fn(), input: vi.fn() }));
import { checkbox, confirm, input } from '@inquirer/prompts';
import { parseTagName, runTagPayees } from './tag-payees.js';

const now = new Date('2026-12-26T00:00:00Z');
const tagRule = (payee: string, tag: string) => ({
  stage: null, conditionsOp: 'and',
  conditions: [{ op: 'is', field: 'payee', value: payee, type: 'id' }],
  actions: [{ op: 'append-notes', field: 'notes', value: ` #${tag}`, type: 'string' }],
});

function client(rules: any[] = []) {
  return {
    getAccounts: vi.fn(async () => [{ id: 'a', name: 'Card' }, { id: 'b', name: 'Broker', offbudget: true }]),
    getPayees: vi.fn(async () => [{ id: 'rent', name: 'Rent' }, { id: 'cafe', name: 'Cafe' }]),
    getCategoryGroups: vi.fn(async () => [{ is_income: false, categories: [{ id: 'c', name: 'Things' }] }]),
    getRules: vi.fn(async () => rules),
    getTransactions: vi.fn(async (_account: string, _start?: string) => [
      { id: 't1', date: '2026-12-01', payee: 'rent', amount: -200000, category: 'c', notes: 'unit 4' },
      { id: 't2', date: '2026-12-02', payee: 'cafe', amount: -500, category: 'c', notes: null },
      { id: 't3', date: '2026-12-03', payee: 'cafe', amount: -600, category: 'c', notes: '#oneoff' },
    ] as any[]),
    createRule: vi.fn(async (_rule: any) => 'r'),
    updateTransaction: vi.fn(async (_id: string, _fields: any) => {}),
  };
}
const known = (tags: Record<string, string> = {}, clean?: string) => ({
  getTag: (p: string) => tags[p] ?? null,
  findPayeeRule: () => (clean ? { actionValue: clean } : undefined),
});
/** Answers each "Which payees are #tag?" by tag; others pick nothing. */
const pick = (byTag: Record<string, string[]>) =>
  vi.mocked(checkbox).mockImplementation((async (o: any) => byTag[/#([\w-]+)/.exec(o.message)![1]] ?? []) as any);
const asked = () => vi.mocked(checkbox).mock.calls.map(c => c[0] as any);

describe('runTagPayees', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.mocked(input).mockResolvedValue('');
    vi.mocked(confirm).mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('creates a rule and tags the untagged transactions, keeping their notes', async () => {
    const c = client();
    pick({ fixed: ['rent'], discretionary: ['cafe'] });
    expect(await runTagPayees(c, known(), 6, false, now)).toEqual({ payees: 2, rules: 2, transactions: 2 });
    expect(c.createRule.mock.calls.map(x => x[0])).toEqual([tagRule('rent', 'fixed'), tagRule('cafe', 'discretionary')]);
    expect(c.updateTransaction.mock.calls).toEqual([
      ['t1', { notes: 'unit 4 #fixed' }], ['t2', { notes: '#discretionary' }], // t3 is #oneoff: left alone
    ]);
    expect(c.getTransactions.mock.calls).toEqual([['a', '2026-06-01']]); // on-budget only, same start as report
  });

  it('does not offer a payee again once it has a tag', async () => {
    pick({ fixed: ['rent'] });
    await runTagPayees(client(), known(), 6, false, now);
    expect(asked().map(o => o.choices.map((x: any) => x.value))).toEqual([['rent', 'cafe'], ['cafe'], ['cafe']]);
  });

  it.each([['dry run', true, true], ['answering no', false, false]])('changes nothing on %s', async (_n, dry, yes) => {
    const c = client();
    pick({ fixed: ['rent'] });
    vi.mocked(confirm).mockResolvedValue(yes);
    expect(await runTagPayees(c, known(), 6, dry, now)).toEqual({ payees: 0, rules: 0, transactions: 0 });
    expect(c.createRule).not.toHaveBeenCalled();
    expect(c.updateTransaction).not.toHaveBeenCalled();
  });

  it('keeps an existing tag rule: no second rule, not offered, old transactions tagged', async () => {
    const c = client([tagRule('rent', 'fixed')]);
    pick({});
    expect(await runTagPayees(c, known(), 6, false, now)).toEqual({ payees: 1, rules: 0, transactions: 1 });
    expect(asked()[0].choices.map((x: any) => x.value)).toEqual(['cafe']);
    expect(c.updateTransaction.mock.calls).toEqual([['t1', { notes: 'unit 4 #fixed' }]]);
  });

  it('preselects recorded tags, by name or through a payee rule, and asks for recorded custom tags', async () => {
    pick({});
    await runTagPayees(client(), known({ Cafe: 'treats' }), 6, false, now);
    expect(asked().map(o => /#([\w-]+)/.exec(o.message)![1])).toEqual(['fixed', 'subscription', 'discretionary', 'treats']);
    expect(asked()[3].choices.find((x: any) => x.value === 'cafe').checked).toBe(true);
    expect(asked()[0].choices.some((x: any) => x.checked)).toBe(false);

    vi.mocked(checkbox).mockClear();
    await runTagPayees(client(), known({ Clean: 'fixed' }, 'Clean'), 6, false, now);
    expect(asked()[0].choices.every((x: any) => x.checked)).toBe(true);
  });

  it('takes a typed tag', async () => {
    const c = client();
    vi.mocked(input).mockResolvedValueOnce('Eating Out').mockResolvedValue('');
    pick({ 'eating-out': ['cafe'] });
    await runTagPayees(c, known(), 6, false, now);
    expect(c.updateTransaction.mock.calls).toEqual([['t2', { notes: '#eating-out' }]]);
  });
});

describe('parseTagName', () => {
  it('accepts only tags the report can read back', () => {
    expect(parseTagName(' #Eating Out ')).toBe('eating-out');
    for (const bad of ['', '4runner', 'a.b', 'a #b', '#']) expect(parseTagName(bad)).toBeUndefined();
  });
});
