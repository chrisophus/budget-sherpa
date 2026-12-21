import { parseArgs } from 'node:util';

export interface CliArgs {
  dir: string;
  skipTransfers: boolean;
  dryRun: boolean;
  import: boolean;
  report: boolean;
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
      months:           { type: 'string',  default: '6' },
      subscriptions:    { type: 'boolean', default: false },
    },
    allowPositionals: true,
    strict: false,
  });

  const months = Number(values.months);
  if (!Number.isInteger(months) || months < 1) {
    throw new Error(`--months must be a positive whole number (got "${values.months}")`);
  }

  return {
    dir:           values.dir as string,
    skipTransfers: values['skip-transfers'] as boolean,
    dryRun:        values['dry-run'] as boolean,
    import:        values['import'] as boolean,
    report:        positionals[0] === 'report',
    months,
    monthsGiven:   argv.slice(2).some(a => a === '--months' || a.startsWith('--months=')),
    subscriptions: values.subscriptions as boolean,
  };
}
