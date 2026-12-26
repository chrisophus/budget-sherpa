import chalk from 'chalk';
import { select } from '@inquirer/prompts';
import { ONEOFF_TAG, addTag } from '../rules/notes-tags.js';
import type { DecisionAssist } from '../decision/assist.js';
import { ONEOFF_QUESTIONS, oneOffScore, isSureRoutine, orderByScore } from '../decision/logic.js';
import { withConcurrency } from './browse.js';
import {
  findOneOffCandidates,
  median,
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
  /** Candidates the decision model was sure are routine and so were not asked (only with a decision model). */
  leftOut?: number;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function describeCandidate(c: OneOffCandidate, payeeName: string): string {
  const why = c.reason === 'single-use'
    ? 'only transaction at this payee, and a large one'
    : `far above the next largest here, ${dollars(c.largestOther ?? 0)}`;
  return `${c.tx.date}  ${payeeName}  ${dollars(c.amount)}  — ${why}`;
}

/** Find likely one-offs in Actual and ask, one by one, whether to tag them #oneoff. */
export async function runOneOffReview(
  actual: OneOffReviewClient,
  store: NotOneOffStore,
  options: Partial<OneOffOptions>,
  dryRun: boolean,
  now = new Date(),
  assist?: DecisionAssist,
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

  let toAsk = candidates;
  let routine: OneOffCandidate[] = [];
  if (assist) {
    const scores = await scoreCandidates(candidates, txs, payeeName, assist);
    toAsk = orderByScore(candidates, scores);
    const sure = new Set(candidates.filter((_, i) => isSureRoutine(scores[i], assist.cutoff)));
    routine = toAsk.filter(c => sure.has(c));
    toAsk = toAsk.filter(c => !sure.has(c));
    for (const c of routine) {
      const p = 1 - (scores[candidates.indexOf(c)] ?? 0);
      assist.log.add({ kind: 'oneoff', subject: c.tx.id, value: 'routine', probability: p });
    }
    result.leftOut = routine.length;
  }

  console.log(chalk.bold(`${candidates.length} likely one-off transaction(s) to review.\n`));

  const ask = async (list: OneOffCandidate[]) => {
    for (const c of list) {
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
  };

  await ask(toAsk);

  // Candidates the model is sure are routine were not asked; list them and let the person review them.
  if (routine.length > 0) {
    console.log('\n' + chalk.bold(`── ${routine.length} candidate(s) left out as routine ──────────`));
    for (const c of routine) {
      console.log('  ' + describeCandidate(c, (c.tx.payee && payeeName.get(c.tx.payee)) || '(no payee)'));
    }
    const again = await select<'review' | 'keep'>({
      message: 'Review these too?',
      choices: [
        { name: 'No, leave them out', value: 'keep' },
        { name: 'Yes, ask about each', value: 'review' },
      ],
    });
    if (again === 'review') await ask(routine);
  }
  return result;
}

/** Asks the decision model whether each candidate is unlikely to recur; undefined where it gave no answer. */
async function scoreCandidates(
  candidates: OneOffCandidate[],
  txs: Array<{ id: string; date: string; amount: number; payee?: string | null }>,
  payeeName: Map<string, string>,
  assist: DecisionAssist,
): Promise<Array<number | undefined>> {
  const scores: Array<number | undefined> = new Array(candidates.length).fill(undefined);
  await withConcurrency(candidates.map((c, i) => ({ c, i })), 5, async ({ c, i }) => {
    const earlier = txs.filter(t => t.payee === c.tx.payee && t.amount < 0 && t.date < c.tx.date && t.id !== c.tx.id);
    const text = describeOneOffForDecision(
      (c.tx.payee && payeeName.get(c.tx.payee)) || '(no payee)', c.amount, earlier.map(t => -t.amount),
    );
    const probs = await assist.decide(text, ONEOFF_QUESTIONS);
    if (probs) scores[i] = oneOffScore(probs);
  });
  return scores;
}

/** Text the decision model sees for a one-off candidate: payee, amount and the payee's history. */
export function describeOneOffForDecision(payee: string, amountCents: number, earlierCents: number[]): string {
  const history = earlierCents.length === 0
    ? 'no earlier purchases'
    : `${earlierCents.length} earlier purchase(s), usual ${dollars(median(earlierCents))}, largest ${dollars(Math.max(...earlierCents))}`;
  return `Payee: ${payee}\nAmount: ${dollars(amountCents)}\nHistory: ${history}`;
}
