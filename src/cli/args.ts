import { parseArgs } from 'node:util';

export interface CliArgs {
  dir: string;
  skipTransfers: boolean;
  dryRun: boolean;
  import: boolean;
  oneoff: boolean;
  findOneoffs: boolean;
  threshold?: number;       // dollars
  multiplier?: number;
  minHistory?: number;
  payee?: string;
  month?: string;
  minAmount?: number;
  report: boolean;
  tagPayees: boolean;
  months: number;
  /** True when --months was passed explicitly. */
  monthsGiven: boolean;
  subscriptions: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const { values, positionals } = parseArgs({
    args: argv.slice(2),
    options: {
      dir:              { type: 'string',  default: '.' },
      'skip-transfers': { type: 'boolean', default: false },
      'dry-run':        { type: 'boolean', default: false },
      'import':         { type: 'boolean', default: false },
      'oneoff':         { type: 'boolean', default: false },
      'find-oneoffs':   { type: 'boolean', default: false },
      'threshold':      { type: 'string' },
      'multiplier':     { type: 'string' },
      'min-history':    { type: 'string' },
      'payee':          { type: 'string' },
      'month':          { type: 'string' },
      'min-amount':     { type: 'string' },
      months:           { type: 'string',  default: '6' },
      subscriptions:    { type: 'boolean', default: false },
    },
    allowPositionals: true,
    strict: false,
  });

  // With strict: false a value-less string flag arrives as `true`; reject it.
  const stringOpt = (name: string): string | undefined => {
    const v = values[name];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || v === '' || v.startsWith('--')) throw new Error(`--${name} needs a value`);
    return v;
  };

  const payee = stringOpt('payee');
  const month = stringOpt('month');
  const minRaw = stringOpt('min-amount');

  if (month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`--month must look like YYYY-MM (got "${month}")`);
  }
  let minAmount: number | undefined;
  if (minRaw !== undefined) {
    minAmount = Number(minRaw);
    if (minRaw.trim() === '' || !Number.isFinite(minAmount)) {
      throw new Error(`--min-amount must be a number (got "${minRaw}")`);
    }
  }

  const positive = (name: string, whole = false): number | undefined => {
    const raw = stringOpt(name);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n) || n <= 0 || (whole && !Number.isInteger(n))) {
      throw new Error(`--${name} must be a positive ${whole ? 'whole ' : ''}number (got "${raw}")`);
    }
    return n;
  };
  const threshold = positive('threshold');
  const multiplier = positive('multiplier');
  const minHistory = positive('min-history', true);

  const months = Number(values.months);
  if (!Number.isInteger(months) || months < 1) {
    throw new Error(`--months must be a positive whole number (got "${values.months}")`);
  }

  return {
    dir:           values.dir as string,
    skipTransfers: values['skip-transfers'] as boolean,
    dryRun:        values['dry-run'] as boolean,
    import:        values['import'] as boolean,
    oneoff:        values['oneoff'] as boolean,
    findOneoffs:   values['find-oneoffs'] as boolean,
    threshold,
    multiplier,
    minHistory,
    payee,
    month,
    minAmount,
    report:        positionals[0] === 'report',
    tagPayees:     positionals[0] === 'tag-payees',
    months,
    monthsGiven:   argv.slice(2).some(a => a === '--months' || a.startsWith('--months=')),
    subscriptions: values.subscriptions as boolean,
  };
}
