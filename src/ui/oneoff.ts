import chalk from 'chalk';
import { checkbox } from '@inquirer/prompts';
import { ONEOFF_TAG, addTag, hasTag, removeTag } from '../rules/notes-tags.js';

export interface OneOffFilters {
  payee?: string;      // case-insensitive substring of the payee name
  month?: string;      // YYYY-MM
  minAmount?: number;  // dollars, compared against the absolute amount
}

export interface OneOffTx {
  id: string;
  date: string;
  amount: number; // cents
  payee?: string | null;
  imported_payee?: string | null;
  notes?: string | null;
  account: string;
  payeeName: string;
}

export interface OneOffClient {
  getAccounts(): Promise<Array<{ id: string; name: string }>>;
  getPayees(): Promise<Array<{ id: string; name: string }>>;
  getTransactions(accountId: string, startDate?: string, endDate?: string): Promise<any[]>;
  updateTransaction(id: string, fields: any): Promise<void>;
}

const MAX_CHOICES = 50;

export function filterTransactions(txs: OneOffTx[], f: OneOffFilters): OneOffTx[] {
  const payee = f.payee?.toLowerCase();
  return txs
    .filter(t => !payee || `${t.payeeName} ${t.imported_payee ?? ''}`.toLowerCase().includes(payee))
    .filter(t => !f.month || t.date.startsWith(f.month))
    .filter(t => f.minAmount === undefined || Math.abs(t.amount) / 100 >= f.minAmount)
    .sort((a, b) => b.date.localeCompare(a.date));
}

function describeTx(t: OneOffTx): string {
  const amt = (t.amount / 100).toFixed(2);
  const mark = hasTag(t.notes, ONEOFF_TAG) ? ' [#oneoff]' : '';
  return `${t.date}  ${t.payeeName || t.imported_payee || '(no payee)'}  ${amt}  (${t.account})${mark}`;
}

/** Toggle #oneoff on the picked transactions. Returns the number changed. */
export async function runOneOff(
  actual: OneOffClient,
  filters: OneOffFilters,
  dryRun: boolean,
): Promise<number> {
  const [accounts, payees] = await Promise.all([actual.getAccounts(), actual.getPayees()]);
  const payeeNames = new Map(payees.map(p => [p.id, p.name]));

  const all: OneOffTx[] = [];
  for (const acct of accounts) {
    for (const t of await actual.getTransactions(acct.id)) {
      all.push({ ...t, account: acct.name, payeeName: payeeNames.get(t.payee) ?? '' });
    }
  }

  const matches = filterTransactions(all, filters).slice(0, MAX_CHOICES);
  if (matches.length === 0) {
    console.log(chalk.yellow('No transactions match those filters.'));
    return 0;
  }

  const picked = await checkbox<string>({
    message: 'Pick transactions to toggle #oneoff (tagged ones will be cleared):',
    choices: matches.map(t => ({ name: describeTx(t), value: t.id })),
  });

  let changed = 0;
  for (const t of matches.filter(m => picked.includes(m.id))) {
    const on = hasTag(t.notes, ONEOFF_TAG);
    const notes = on ? removeTag(t.notes, ONEOFF_TAG) : addTag(t.notes, ONEOFF_TAG);
    const verb = on ? 'remove #oneoff from' : 'add #oneoff to';
    if (dryRun) {
      console.log(chalk.yellow(`[dry-run] would ${verb} ${describeTx(t)} → notes: "${notes}"`));
    } else {
      await actual.updateTransaction(t.id, { notes });
      console.log(chalk.green(`✓ ${verb} ${describeTx(t)}`));
    }
    changed++;
  }
  return changed;
}
