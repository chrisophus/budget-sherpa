import chalk from 'chalk';
import { select } from '@inquirer/prompts';
import { ONEOFF_TAG, addTag } from '../rules/notes-tags.js';
import {
  findOneOffCandidates,
  type OneOffCandidate,
  type OneOffOptions,
} from '../core/oneoff-candidates.js';

export interface OneOffReviewClient {
  getAccounts(): Promise<Array<{ id: string; name: string; offbudget?: boolean }>>;
  getPayees(): Promise<Array<{ id: string; name: string; transfer_acct?: string }>>;
  getCategoryGroups(): Promise<Array<{ is_income: boolean; categories: Array<{ id: string }> }>>;
  getTransactions(accountId: string, startDate?: string, endDate?: string): Promise<any[]>;
  updateTransaction(id: string, fields: any): Promise<void>;
}

export interface NotOneOffStore {
  getNotOneOffIds(): Set<string>;
  markNotOneOff(txId: string): void;
}

export interface OneOffReviewResult {
  marked: number;
  notOneOff: number;
  skipped: number;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function describeCandidate(c: OneOffCandidate, payeeName: string): string {
  const why = c.reason === 'single-use'
    ? 'only transaction at this payee in the period'
    : `well above the usual ${dollars(c.usual ?? 0)}`;
  return `${c.tx.date}  ${payeeName}  ${dollars(c.amount)}  — ${why}`;
}

/** Find likely one-offs in Actual and ask, one by one, whether to tag them #oneoff. */
export async function runOneOffReview(
  actual: OneOffReviewClient,
  store: NotOneOffStore,
  options: Partial<OneOffOptions>,
  dryRun: boolean,
  now = new Date(),
): Promise<OneOffReviewResult> {
  const [accounts, payees, groups] = await Promise.all([
    actual.getAccounts(), actual.getPayees(), actual.getCategoryGroups(),
  ]);
  const offBudgetIds = new Set(accounts.filter(a => a.offbudget).map(a => a.id));
  const payeeName = new Map(payees.map(p => [p.id, p.name]));

  // Fetch from a year before the period so the outlier rule has history.
  const months = options.periodMonths ?? 6;
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth() - (months - 1), 1))
    .toISOString().slice(0, 10);
  const txs = (await Promise.all(
    accounts.filter(a => !a.offbudget).map(a => actual.getTransactions(a.id, from)),
  )).flat();

  const candidates = findOneOffCandidates(txs, {
    transferPayeeIds: new Set(
      payees.filter(p => p.transfer_acct && !offBudgetIds.has(p.transfer_acct)).map(p => p.id),
    ),
    incomeCategoryIds: new Set(groups.filter(g => g.is_income).flatMap(g => g.categories.map(c => c.id))),
    notOneOffIds: store.getNotOneOffIds(),
    now,
  }, options);

  const result: OneOffReviewResult = { marked: 0, notOneOff: 0, skipped: 0 };
  if (candidates.length === 0) {
    console.log(chalk.yellow('No likely one-off transactions to review.'));
    return result;
  }
  console.log(chalk.bold(`${candidates.length} likely one-off transaction(s) to review.\n`));

  for (const c of candidates) {
    const name = (c.tx.payee && payeeName.get(c.tx.payee)) || '(no payee)';
    const answer = await select<'oneoff' | 'not' | 'skip'>({
      message: describeCandidate(c, name),
      choices: [
        { name: `Mark as #${ONEOFF_TAG}`, value: 'oneoff' },
        { name: 'Not a one-off (do not ask again)', value: 'not' },
        { name: 'Skip for now', value: 'skip' },
      ],
    });

    if (answer === 'oneoff') {
      const notes = addTag(c.tx.notes, ONEOFF_TAG);
      if (dryRun) {
        console.log(chalk.yellow(`[dry-run] would set notes to "${notes}" on ${c.tx.id}`));
      } else {
        await actual.updateTransaction(c.tx.id, { notes });
        console.log(chalk.green(`✓ tagged #${ONEOFF_TAG}`));
      }
      result.marked++;
    } else if (answer === 'not') {
      if (dryRun) console.log(chalk.yellow(`[dry-run] would remember ${c.tx.id} as not a one-off`));
      else store.markNotOneOff(c.tx.id);
      result.notOneOff++;
    } else {
      result.skipped++;
    }
  }
  return result;
}
