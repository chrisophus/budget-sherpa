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

  const min = values['min-amount'] === undefined ? NaN : Number(values['min-amount']);

  return {
    dir:           values.dir as string,
    skipTransfers: values['skip-transfers'] as boolean,
    dryRun:        values['dry-run'] as boolean,
    import:        values['import'] as boolean,
    oneoff:        values['oneoff'] as boolean,
    payee:         values['payee'] as string | undefined,
    month:         values['month'] as string | undefined,
    minAmount:     Number.isFinite(min) ? min : undefined,
  };
}
