import { parseArgs } from 'node:util';

export interface CliArgs {
  dir: string;
  skipTransfers: boolean;
  dryRun: boolean;
  import: boolean;
  oneoff: boolean;
  payee?: string;
  month?: string;
  minAmount?: number;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const { values } = parseArgs({
    args: argv.slice(2),
    options: {
      dir:              { type: 'string',  default: '.' },
      'skip-transfers': { type: 'boolean', default: false },
      'dry-run':        { type: 'boolean', default: false },
      'import':         { type: 'boolean', default: false },
      'oneoff':         { type: 'boolean', default: false },
      'payee':          { type: 'string' },
      'month':          { type: 'string' },
      'min-amount':     { type: 'string' },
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

  return {
    dir:           values.dir as string,
    skipTransfers: values['skip-transfers'] as boolean,
    dryRun:        values['dry-run'] as boolean,
    import:        values['import'] as boolean,
    oneoff:        values['oneoff'] as boolean,
    payee,
    month,
    minAmount,
  };
}
