import chalk from 'chalk';
import { checkbox } from '@inquirer/prompts';

import { ActualClient } from '../actual/client.js';
import { VettedRuleStore } from '../rules/vetted.js';
import { buildBudgetSummary, buildTagReport, formatBudgetSummary, formatTagReport } from '../core/report.js';
import { buildSubscriptionReport, formatSubscriptionReport, tagAsSubscription } from '../core/subscriptions.js';

export interface SubscriptionOptions {
  vettedRulesPath: string;
  dryRun: boolean;
}

export interface ActualSettings {
  actualServerUrl: string;
  actualPassword: string;
  actualBudgetId: string;
  actualCaCert?: string;
}

/** Reads only the ACTUAL_* settings; the report makes no LLM call, so no LLM key is needed. */
export function loadActualSettings(env: NodeJS.ProcessEnv = process.env): ActualSettings {
  const required = (key: string) => {
    const val = env[key];
    if (!val) throw new Error(`Missing required env var: ${key}`);
    return val;
  };
  return {
    actualServerUrl: required('ACTUAL_SERVER_URL'),
    actualPassword:  required('ACTUAL_PASSWORD'),
    actualBudgetId:  required('ACTUAL_BUDGET_ID'),
    actualCaCert:    env.ACTUAL_CA_CERT,
  };
}

export async function runReport(
  settings: ActualSettings,
  months: number,
  subscriptions?: SubscriptionOptions,
): Promise<void> {
  const actual = new ActualClient();
  await actual.init(settings.actualServerUrl, settings.actualPassword, settings.actualBudgetId);
  try {
    const [accounts, payees, groups] = await Promise.all([
      actual.getAccounts(), actual.getPayees(), actual.getCategoryGroups(),
    ]);
    const offBudgetIds = new Set(accounts.filter(a => a.offbudget).map(a => a.id));
    const now = new Date();
    // One month earlier than the table needs: the summary uses the N full months before this one.
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1))
      .toISOString().slice(0, 10);
    const txs = (await Promise.all(
      accounts.filter(a => !a.offbudget).map(a => actual.getTransactions(a.id, start)),
    )).flat();
    const ctx = {
      payeeById: new Map(payees.map(p => [p.id, p.name])),
      transferPayeeIds: new Set(
        payees.filter(p => p.transfer_acct && !offBudgetIds.has(p.transfer_acct)).map(p => p.id),
      ),
      incomeCategoryIds: new Set(groups.filter(g => g.is_income).flatMap(g => g.categories.map(c => c.id))),
      months,
      now,
    };
    if (subscriptions) {
      const vetted = new VettedRuleStore(subscriptions.vettedRulesPath);
      const vettedTags = Object.fromEntries(
        [...ctx.payeeById.values()].map(n => [n, vetted.getTag(n)]),
      );
      const sub = buildSubscriptionReport(txs, { ...ctx, vettedTags, historyMonths: months });
      console.log(chalk.bold(`\nSubscriptions (last ${months} month(s))\n`));
      console.log(formatSubscriptionReport(sub));
      if (sub.untagged.length > 0 && subscriptions.dryRun) {
        console.log(chalk.yellow('\n[dry-run] Not offering to tag: tagging writes the vetted rules file.'));
      } else if (sub.untagged.length > 0) {
        let chosen: string[] = [];
        try {
          chosen = await checkbox({
            message: 'Tag these payees #subscription? (space to select, enter to confirm)',
            choices: sub.untagged.map(s => ({ name: s.payee, value: s.payee })),
          });
        } catch (err: any) {
          if (err?.name !== 'ExitPromptError') throw err;
        }
        if (chosen.length > 0) {
          tagAsSubscription(vetted, chosen);
          console.log(chalk.green(`✓ Recorded #subscription for ${chosen.length} payee(s) in ${subscriptions.vettedRulesPath}`));
          console.log(chalk.yellow(
            'Note: this only records the tag in the vetted rules file. It reaches Actual (as a notes rule) ' +
            'when the payee next goes through rule creation; payees already covered by Actual rules may not get it, ' +
            'and their transactions will not show #subscription in Actual until then.',
          ));
        }
      }
      return;
    }
    const report = buildTagReport(txs, ctx);
    const summary = buildBudgetSummary(txs, ctx);
    console.log(chalk.bold(`\nSpending per month by tag (last ${months} month(s))\n`));
    console.log(formatTagReport(report));
    console.log(chalk.bold(`\nBase budget and discretionary, without one-offs\n`));
    console.log(formatBudgetSummary(summary, months));
  } finally {
    await actual.shutdown();
  }
}

/** Entry point for `--report`: validates ACTUAL_* settings, then runs the report. */
export async function runReportCommand(
  months: number,
  env: NodeJS.ProcessEnv = process.env,
  subscriptions?: SubscriptionOptions,
): Promise<void> {
  const settings = loadActualSettings(env);
  if (settings.actualCaCert) {
    process.env.NODE_EXTRA_CA_CERTS = settings.actualCaCert;
  }
  await runReport(settings, months, subscriptions);
}
