import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

vi.mock('@inquirer/prompts', () => ({
  select: vi.fn(),
  input: vi.fn(),
  confirm: vi.fn(),
  checkbox: vi.fn(),
}));

import { select, confirm, checkbox } from '@inquirer/prompts';
import { browseAndVet, describePayeeForDecision, type PayeeRow } from './browse.js';
import { reviewAutoTags } from './auto-review.js';
import { orderTagChoices } from './tag-prompt.js';
import { DecisionAssist } from '../decision/assist.js';
import { VettedRuleStore } from '../rules/vetted.js';
import type { LLMAdapter, RawTransaction } from '../types.js';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

let dir: string;
let vetted: VettedRuleStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bs-dec-'));
  vetted = new VettedRuleStore(join(dir, 'v.json'));
  vi.mocked(select).mockReset();
  vi.mocked(confirm).mockReset().mockResolvedValue(false as never);
  vi.mocked(checkbox).mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const llm: LLMAdapter = {
  proposePayee: async () => 'Netflix',
  proposeCategory: async () => 'Streaming',
  reviewGroupings: async () => [],
  suggestConsolidation: async () => [],
};
const txs: RawTransaction[] = [
  { id: '1', date: '20260101', amount: -15.49, rawPayee: 'NETFLIX.COM 123', account: 'A' },
  { id: '2', date: '20260201', amount: -15.49, rawPayee: 'NETFLIX.COM 123', account: 'A' },
];
const categoryGroups = [{ id: 'g', name: 'G', hidden: false, is_income: false, categories: [] }];

function run(assist?: DecisionAssist) {
  return browseAndVet(
    ['NETFLIX.COM 123'], new Map([['NETFLIX.COM 123', txs]]), [], vetted, llm,
    [], categoryGroups, new Map(), assist,
  );
}

const subscription = { is_fixed: 0.3, is_subscription: 0.97, is_discretionary: 0.1 };

describe('browseAndVet with a decision model', () => {
  it('applies a confident tag without a prompt and logs it', async () => {
    vi.mocked(select).mockResolvedValue('__done__' as never);
    const assist = new DecisionAssist({ decide: async () => subscription }, 0.9);
    await run(assist);
    expect(vetted.getTag('Netflix')).toBe('subscription');
    expect(assist.log.list('tag')).toEqual([
      { kind: 'tag', subject: 'Netflix', value: 'subscription', probability: 0.97 },
    ]);
  });

  it('clears the log entry when the person renames the payee and decides the tag', async () => {
    vi.mocked(select)
      .mockResolvedValueOnce('0' as never).mockResolvedValueOnce('edit-name' as never)
      .mockResolvedValueOnce('accept' as never).mockResolvedValueOnce('accept' as never)
      .mockResolvedValueOnce('fixed' as never).mockResolvedValueOnce('__done__' as never);
    vi.mocked(await import('@inquirer/prompts')).input.mockResolvedValueOnce('Netflix Intl' as never);
    const assist = new DecisionAssist({ decide: async () => subscription }, 0.9);
    await run(assist);
    expect(vetted.getTag('Netflix Intl')).toBe('fixed');
    expect(assist.log.list('tag')).toEqual([]);
  });

  it('only suggests the tag (offered first) when no cutoff is set', async () => {
    vi.mocked(select)
      .mockResolvedValueOnce('0' as never).mockResolvedValueOnce('accept' as never)
      .mockResolvedValueOnce('accept' as never).mockResolvedValueOnce('subscription' as never)
      .mockResolvedValueOnce('__done__' as never);
    const assist = new DecisionAssist({ decide: async () => subscription });
    await run(assist);
    const tagPrompt = vi.mocked(select).mock.calls[3][0] as unknown as { choices: Array<{ value: string }> };
    expect(tagPrompt.choices[0].value).toBe('subscription');
    expect(assist.log.list()).toEqual([]);
  });

  it('prompts as today when the model is unreachable, warning once', async () => {
    const warn = vi.fn();
    vi.mocked(select).mockResolvedValue('__done__' as never);
    await run(new DecisionAssist({ decide: async () => { throw new Error('down'); } }, 0.9, warn));
    expect(vetted.hasTag('Netflix')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('works without a decision model', async () => {
    vi.mocked(select).mockResolvedValue('__done__' as never);
    await run();
    expect(vetted.hasTag('Netflix')).toBe(false);
  });
});

describe('reviewAutoTags', () => {
  it('lists nothing and asks nothing when no tag was applied', async () => {
    expect(await reviewAutoTags(new DecisionAssist({ decide: async () => ({}) }).log, vetted)).toBe(0);
    expect(checkbox).not.toHaveBeenCalled();
  });

  it('changes a tag the person picks and keeps the rest', async () => {
    const assist = new DecisionAssist({ decide: async () => ({}) }, 0.9);
    for (const subject of ['Netflix', 'Rent']) {
      vetted.setTag(subject, 'fixed');
      assist.log.add({ kind: 'tag', subject, value: 'fixed', probability: 0.95 });
    }
    vi.mocked(checkbox).mockResolvedValue(['Netflix'] as never);
    vi.mocked(select).mockResolvedValue('subscription' as never);
    expect(await reviewAutoTags(assist.log, vetted)).toBe(1);
    expect(vetted.getTag('Netflix')).toBe('subscription');
    expect(vetted.getTag('Rent')).toBe('fixed');
    expect(assist.log.list('tag').map(d => d.subject)).toEqual(['Rent']);
  });
});

describe('helpers', () => {
  it('puts the best guess first in the tag choices', () => {
    expect(orderTagChoices('discretionary')[0].value).toBe('discretionary');
    expect(orderTagChoices().map(c => c.value)[0]).toBe('');
  });

  it('describes a payee with its names and amounts', () => {
    const row = { rawPayees: ['NETFLIX.COM 123'], cleanPayee: 'Netflix' } as PayeeRow;
    const text = describePayeeForDecision(row, new Map([['NETFLIX.COM 123', txs]]));
    expect(text).toContain('Payee: Netflix');
    expect(text).toContain('NETFLIX.COM 123');
    expect(text).toContain('Transactions: 2, usual amount $15.49');
  });
});
