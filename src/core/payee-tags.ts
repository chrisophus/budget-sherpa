import type { Rule } from '../types.js';
import { extractTag, type ReportTransaction } from './report.js';

export interface TaggableTransaction extends ReportTransaction {
  id: string;
}

export interface UntaggedPayeeGroup {
  id: string;
  name: string;
  total: number;                       // cents spent in untagged transactions
  category?: string;                   // name of the category most of them have
  transactions: TaggableTransaction[]; // only the untagged ones
  /** Tag that a rule in Actual already adds for this payee; new transactions get it without us. */
  ruleTag?: string;
}

export interface PayeeTagContext {
  payeeById: Map<string, string>;
  /** Payees for transfers between on-budget accounts. */
  transferPayeeIds: Set<string>;
  incomeCategoryIds: Set<string>;
  categoryById: Map<string, string>;
  rules: Rule[];
}

/** The tag that Actual's rules add to every transaction of a payee, if any. */
export function findRuleTag(rules: Rule[], payeeId: string, payeeName: string): string | undefined {
  for (const rule of rules) {
    // A rule with more conditions (say, an amount) covers only some transactions.
    if (rule.conditions.length !== 1) continue;
    const { field, op, value } = rule.conditions[0] as { field: string; op: string; value: unknown };
    if (field !== 'payee') continue;
    const matches =
      (op === 'is' && typeof value === 'string' &&
        (value === payeeId || value.toLowerCase() === payeeName.toLowerCase())) ||
      (op === 'oneOf' && Array.isArray(value) && value.includes(payeeId));
    if (!matches) continue;
    for (const action of rule.actions) {
      const tag = action.op === 'append-notes' || action.op === 'prepend-notes'
        ? extractTag(String(action.value))
        : undefined;
      if (tag) return tag;
    }
  }
  return undefined;
}

/**
 * Payees with spending that has no tag, largest first. Counts what `report` counts:
 * transfers, income and uncategorized deposits are left out. A transaction with any
 * tag, `#oneoff` included, is left alone.
 */
export function findUntaggedPayees(txs: TaggableTransaction[], ctx: PayeeTagContext): UntaggedPayeeGroup[] {
  const byPayee = new Map<string, TaggableTransaction[]>();
  for (const tx of txs) {
    if (!tx.payee || ctx.transferPayeeIds.has(tx.payee)) continue;
    if (tx.category && ctx.incomeCategoryIds.has(tx.category)) continue;
    if (tx.amount > 0 && !tx.category) continue;
    if (extractTag(tx.notes)) continue;
    const list = byPayee.get(tx.payee);
    if (list) list.push(tx);
    else byPayee.set(tx.payee, [tx]);
  }

  return [...byPayee.entries()]
    .map(([id, transactions]) => {
      const name = ctx.payeeById.get(id) ?? '(unknown payee)';
      return {
        id,
        name,
        total: -transactions.reduce((sum, t) => sum + t.amount, 0),
        category: mostCommonCategory(transactions, ctx.categoryById),
        transactions,
        ruleTag: findRuleTag(ctx.rules, id, name),
      };
    })
    .filter(p => p.total > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

function mostCommonCategory(txs: TaggableTransaction[], names: Map<string, string>): string | undefined {
  const counts = new Map<string, number>();
  for (const t of txs) {
    const name = t.category ? names.get(t.category) : undefined;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
