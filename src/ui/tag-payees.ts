import chalk from 'chalk';
import { checkbox, confirm, input } from '@inquirer/prompts';
import type { Rule } from '../types.js';
import { addTag } from '../rules/notes-tags.js';
import { extractTag } from '../core/report.js';
import { findUntaggedPayees, type UntaggedPayeeGroup } from '../core/payee-tags.js';

export interface TagPayeesClient {
  getAccounts(): Promise<Array<{ id: string; name: string; offbudget?: boolean }>>;
  getPayees(): Promise<Array<{ id: string; name: string; transfer_acct?: string }>>;
  getCategoryGroups(): Promise<Array<{ is_income: boolean; categories: Array<{ id: string; name: string }> }>>;
  getRules(): Promise<Rule[]>;
  getTransactions(accountId: string, startDate?: string, endDate?: string): Promise<any[]>;
  createRule(rule: Omit<Rule, 'id'>): Promise<string>;
  updateTransaction(id: string, fields: any): Promise<void>;
}

/** The part of the vetted rules store that knows tags from earlier sessions. Only read. */
export interface KnownTags {
  getTag(cleanPayee: string): string | null;
  findPayeeRule(rawPayee: string): { actionValue: string } | undefined;
}

export interface TagPayeesResult {
  payees: number;
  rules: number;
  transactions: number;
}

/** Asked in this order, so that the largest group, discretionary, comes when the list is shortest. */
const TAG_ORDER = ['fixed', 'subscription', 'discretionary'];

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function describePayee(p: UntaggedPayeeGroup): string {
  const n = p.transactions.length;
  return `${dollars(p.total).padStart(10)}  ${p.name}  ${chalk.dim(`(${n} transaction${n === 1 ? '' : 's'}${p.category ? `, ${p.category}` : ''})`)}`;
}

/** Turns typed text into a tag that `report` can read back, or undefined. */
export function parseTagName(raw: string): string | undefined {
  const name = raw.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
  return extractTag(`#${name}`) === name ? name : undefined;
}

/**
 * Tags payees that are already in Actual, however their transactions got there.
 * Each chosen payee gets a rule, so new transactions are tagged, and its untagged
 * transactions in the period get the tag in their notes.
 */
export async function runTagPayees(
  actual: TagPayeesClient,
  known: KnownTags,
  months: number,
  dryRun: boolean,
  now = new Date(),
): Promise<TagPayeesResult> {
  const result: TagPayeesResult = { payees: 0, rules: 0, transactions: 0 };
  const [accounts, payees, groups, rules] = await Promise.all([
    actual.getAccounts(), actual.getPayees(), actual.getCategoryGroups(), actual.getRules(),
  ]);
  const offBudgetIds = new Set(accounts.filter(a => a.offbudget).map(a => a.id));
  // The same period as `report --months`, so what it shows as untagged is what is offered here.
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1))
    .toISOString().slice(0, 10);
  const txs = (await Promise.all(
    accounts.filter(a => !a.offbudget).map(a => actual.getTransactions(a.id, start)),
  )).flat();

  const found = findUntaggedPayees(txs, {
    payeeById: new Map(payees.map(p => [p.id, p.name])),
    transferPayeeIds: new Set(
      payees.filter(p => p.transfer_acct && !offBudgetIds.has(p.transfer_acct)).map(p => p.id),
    ),
    incomeCategoryIds: new Set(groups.filter(g => g.is_income).flatMap(g => g.categories.map(c => c.id))),
    categoryById: new Map(groups.flatMap(g => g.categories.map(c => [c.id, c.name] as const))),
    rules,
  });
  if (found.length === 0) {
    console.log(chalk.green(`No untagged payees with spending since ${start}.`));
    return result;
  }
  console.log(`${found.length} payee(s) with untagged spending since ${start}: ${dollars(found.reduce((s, p) => s + p.total, 0))}\n`);

  const chosen = new Map<UntaggedPayeeGroup, string>();

  // A payee whose rule already adds a tag only needs its older transactions brought in line.
  // It is not offered for another tag, because Actual would then add both.
  const ruled = found.filter(p => p.ruleTag);
  for (const p of ruled) chosen.set(p, p.ruleTag!);
  if (ruled.length > 0) {
    console.log(`${ruled.length} already have a tag rule in Actual. Their untagged transactions will get the same tag.\n`);
  }

  const suggested = new Map(found.map(p => {
    const clean = known.findPayeeRule(p.name)?.actionValue;
    return [p, known.getTag(p.name) ?? (clean ? known.getTag(clean) : null)] as const;
  }));
  const ask = async (tag: string) => {
    const left = found.filter(p => !chosen.has(p));
    if (left.length === 0) return;
    const picked = await checkbox({
      message: `Which payees are #${tag}? (space to select, a for all, enter for next)`,
      choices: left.map(p => ({ name: describePayee(p), short: p.name, value: p.id, checked: suggested.get(p) === tag })),
      pageSize: 20,
      loop: false,
    });
    for (const p of left) if (picked.includes(p.id)) chosen.set(p, tag);
  };

  const customSuggested = [...new Set([...suggested.values()])]
    .filter((t): t is string => !!t && !TAG_ORDER.includes(t));
  for (const tag of [...TAG_ORDER, ...customSuggested]) await ask(tag);
  while (chosen.size < found.length) {
    const raw = await input({
      message: `${found.length - chosen.size} payee(s) left. Another tag to use (empty to finish):`,
      validate: v => v.trim() === '' || parseTagName(v) !== undefined || 'Start with a letter; use letters, digits, - and _',
    });
    const tag = parseTagName(raw);
    if (!tag) break;
    await ask(tag);
  }

  if (chosen.size === 0) {
    console.log(chalk.yellow('\nNothing selected.'));
    return result;
  }

  const plan = [...chosen.entries()];
  const newRules = plan.filter(([p]) => !p.ruleTag).length;
  const txCount = plan.reduce((n, [p]) => n + p.transactions.length, 0);
  console.log(chalk.bold('\n── To tag ────────────────────────────────────'));
  for (const tag of new Set(chosen.values())) {
    console.log(chalk.bold(`#${tag}`));
    for (const [p] of plan.filter(([, t]) => t === tag)) console.log(describePayee(p));
  }
  console.log(`\n${newRules} new rule(s), ${txCount} transaction(s) to tag.`);

  if (dryRun) {
    console.log(chalk.yellow('[dry-run] Nothing was changed.'));
    return result;
  }
  if (!await confirm({ message: 'Make these changes in Actual?', default: false })) {
    console.log(chalk.yellow('Nothing was changed.'));
    return result;
  }

  for (const [p, tag] of plan) {
    // Rule first: if this stops part way, the next run sees the rule and finishes the transactions.
    if (!p.ruleTag) {
      await actual.createRule({
        stage: null,
        conditionsOp: 'and',
        conditions: [{ op: 'is', field: 'payee', value: p.id, type: 'id' }],
        // The space matters: Actual joins this straight onto the bank's own note.
        actions: [{ op: 'append-notes', field: 'notes', value: ` #${tag}`, type: 'string' }],
      });
      result.rules++;
    }
    for (const tx of p.transactions) {
      await actual.updateTransaction(tx.id, { notes: addTag(tx.notes, tag) });
      result.transactions++;
    }
    result.payees++;
  }
  console.log(chalk.green(`\n✓ Tagged ${result.payees} payee(s): ${result.rules} rule(s) created, ${result.transactions} transaction(s) updated.`));
  return result;
}
