export interface ReportTransaction {
  date: string;            // YYYY-MM-DD
  amount: number;          // integer cents, negative = spending
  payee?: string | null;   // payee id
  category?: string | null;
  notes?: string | null;
  transfer_id?: string | null;
}

export interface ReportContext {
  /** Payee id -> name. */
  payeeById: Map<string, string>;
  /** Ids of payees for transfers between on-budget accounts; transfers to off-budget accounts are spending. */
  transferPayeeIds: Set<string>;
  /** Ids of categories in income groups. */
  incomeCategoryIds: Set<string>;
  /** Number of months to report, ending with the month of `now`. */
  months: number;
  now: Date;
  /** How many untagged payees to list (default 10). */
  topUntagged?: number;
}

export interface MonthRow {
  month: string;                       // YYYY-MM
  byTag: Record<string, number>;       // cents spent, per tag
  untagged: number;
  total: number;
}

export interface UntaggedPayee {
  payee: string;
  total: number;                       // cents
}

export interface TagReport {
  tags: string[];                      // column order
  rows: MonthRow[];                    // oldest month first
  totals: MonthRow;                    // month = 'Total'
  untaggedPayees: UntaggedPayee[];
  /** Cents of positive, uncategorized transactions (likely deposits); kept out of spending. */
  uncategorizedInflows: number;
}

const KNOWN_TAGS = ['fixed', 'discretionary', 'subscription'];

export function extractTag(notes: string | null | undefined): string | undefined {
  if (!notes) return undefined;
  const found = [...notes.matchAll(/(?:^|\s)#([a-z][\w-]*)/gi)].map(m => m[1].toLowerCase());
  return found.find(t => KNOWN_TAGS.includes(t)) ?? found[0];
}

function monthKeys(now: Date, count: number): string[] {
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Adds up spending per month and tag. Transfers and income are ignored;
 * refunds (positive amounts in non-income categories) reduce spending.
 */
export function buildTagReport(txs: ReportTransaction[], ctx: ReportContext): TagReport {
  const keys = monthKeys(ctx.now, ctx.months);
  const rowsByMonth = new Map<string, MonthRow>(
    keys.map(month => [month, { month, byTag: {}, untagged: 0, total: 0 }]),
  );
  const payeeTotals = new Map<string, number>();
  const seenTags = new Set<string>();
  let uncategorizedInflows = 0;

  for (const tx of txs) {
    const row = rowsByMonth.get(tx.date.slice(0, 7));
    if (!row) continue;
    if (tx.payee && ctx.transferPayeeIds.has(tx.payee)) continue;
    if (tx.category && ctx.incomeCategoryIds.has(tx.category)) continue;

    if (tx.amount > 0 && !tx.category) {
      uncategorizedInflows += tx.amount;
      continue;
    }

    const spent = -tx.amount;
    const tag = extractTag(tx.notes);
    row.total += spent;
    if (tag) {
      seenTags.add(tag);
      row.byTag[tag] = (row.byTag[tag] ?? 0) + spent;
    } else {
      row.untagged += spent;
      const name = (tx.payee && ctx.payeeById.get(tx.payee)) || '(no payee)';
      payeeTotals.set(name, (payeeTotals.get(name) ?? 0) + spent);
    }
  }

  const tags = [
    ...KNOWN_TAGS,
    ...[...seenTags].filter(t => !KNOWN_TAGS.includes(t)).sort(),
  ];
  const rows = keys.map(k => rowsByMonth.get(k)!);
  const totals: MonthRow = { month: 'Total', byTag: {}, untagged: 0, total: 0 };
  for (const r of rows) {
    for (const [t, v] of Object.entries(r.byTag)) totals.byTag[t] = (totals.byTag[t] ?? 0) + v;
    totals.untagged += r.untagged;
    totals.total += r.total;
  }

  const untaggedPayees = [...payeeTotals.entries()]
    .filter(([, total]) => total > 0)
    .map(([payee, total]) => ({ payee, total }))
    .sort((a, b) => b.total - a.total || a.payee.localeCompare(b.payee))
    .slice(0, ctx.topUntagged ?? 10);

  return { tags, rows, totals, untaggedPayees, uncategorizedInflows };
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function formatTagReport(report: TagReport): string {
  const header = ['Month', ...report.tags.map(t => `#${t}`), 'untagged', 'total'];
  const cell = (r: MonthRow) => [
    r.month,
    ...report.tags.map(t => dollars(r.byTag[t] ?? 0)),
    dollars(r.untagged),
    dollars(r.total),
  ];
  const table = [header, ...report.rows.map(cell), cell(report.totals)];
  const widths = header.map((_, i) => Math.max(...table.map(r => r[i].length)));
  const line = (r: string[]) =>
    r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  const out = [line(table[0]), ...table.slice(1).map(line)];
  if (report.untaggedPayees.length > 0) {
    out.push('', 'Largest untagged payees:');
    for (const p of report.untaggedPayees) out.push(`  ${dollars(p.total).padStart(10)}  ${p.payee}`);
  }
  if (report.uncategorizedInflows > 0) {
    out.push('', `Uncategorized deposits excluded from spending: ${dollars(report.uncategorizedInflows)}`);
  }
  return out.join('\n');
}
