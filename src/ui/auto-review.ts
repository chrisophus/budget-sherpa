import { checkbox } from '@inquirer/prompts';
import chalk from 'chalk';
import type { AutoDecisionLog } from '../decision/assist.js';
import type { VettedRuleStore } from '../rules/vetted.js';
import { promptTag } from './tag-prompt.js';

const pct = (p: number) => `${Math.round(p * 100)}%`;

/**
 * Lists the tags the decision model applied without a prompt and lets the person change any.
 * A reversed tag is asked again with the model's pick no longer applied. Returns how many changed.
 */
export async function reviewAutoTags(log: AutoDecisionLog, vetted: VettedRuleStore): Promise<number> {
  // Skip entries changed since (for example edited in the session review).
  const tags = log.list('tag').filter(d => vetted.getTag(d.subject) === d.value);
  if (tags.length === 0) return 0;

  console.log('\n' + chalk.bold('── Tags applied without asking ───────────────'));
  for (const d of tags) {
    console.log(`  ${chalk.cyan(d.subject)}  #${d.value}  ${chalk.dim(pct(d.probability))}`);
  }

  const reverse = await checkbox<string>({
    message: 'Select any to change (none to keep all):',
    choices: tags.map(d => ({ name: `${d.subject}  #${d.value}`, value: d.subject })),
  });

  for (const subject of reverse) {
    const tag = await promptTag(`Tag "${subject}":`);
    vetted.setTag(subject, tag);
    log.remove('tag', subject);
    console.log(chalk.green(`✓ "${subject}" — ${tag ? `#${tag}` : 'no tag'}`));
  }
  return reverse.length;
}
