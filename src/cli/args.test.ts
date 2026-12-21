import { describe, it, expect } from 'vitest';
import { parseCliArgs } from './args.js';

// Simulate how Node sets process.argv: ['node', 'script.js', ...userArgs]
function argv(...args: string[]): string[] {
  return ['node', '/path/to/index.js', ...args];
}

describe('parseCliArgs', () => {
  it('defaults dir to "." when --dir is absent', () => {
    expect(parseCliArgs(argv()).dir).toBe('.');
  });

  it('parses --dir with space-separated value', () => {
    expect(parseCliArgs(argv('--dir', '/tmp/files')).dir).toBe('/tmp/files');
  });

  it('parses --dir=value syntax', () => {
    expect(parseCliArgs(argv('--dir=/tmp/files')).dir).toBe('/tmp/files');
  });

  it('defaults skipTransfers to false', () => {
    expect(parseCliArgs(argv()).skipTransfers).toBe(false);
  });

  it('sets skipTransfers when --skip-transfers is present', () => {
    expect(parseCliArgs(argv('--skip-transfers')).skipTransfers).toBe(true);
  });

  it('defaults dryRun to false', () => {
    expect(parseCliArgs(argv()).dryRun).toBe(false);
  });

  it('sets dryRun when --dry-run is present', () => {
    expect(parseCliArgs(argv('--dry-run')).dryRun).toBe(true);
  });

  it('handles multiple flags together', () => {
    const result = parseCliArgs(argv('--dir', '/data', '--skip-transfers', '--dry-run'));
    expect(result.dir).toBe('/data');
    expect(result.skipTransfers).toBe(true);
    expect(result.dryRun).toBe(true);
  });

  it('defaults report to false and months to 6', () => {
    const r = parseCliArgs(argv());
    expect(r.report).toBe(false);
    expect(r.months).toBe(6);
  });

  it('detects the report command and parses --months', () => {
    const r = parseCliArgs(argv('report', '--months', '12'));
    expect(r.report).toBe(true);
    expect(r.months).toBe(12);
  });

  it('rejects an invalid --months', () => {
    expect(() => parseCliArgs(argv('report', '--months', 'abc'))).toThrow(/--months/);
    expect(() => parseCliArgs(argv('report', '--months', '0'))).toThrow(/--months/);
  });
});

describe('parseCliArgs subscriptions', () => {
  it('parses report --subscriptions', () => {
    const a = parseCliArgs(argv('report', '--subscriptions'));
    expect(a.report).toBe(true);
    expect(a.subscriptions).toBe(true);
    expect(a.monthsGiven).toBe(false);
  });

  it('knows when --months was given', () => {
    expect(parseCliArgs(argv('report', '--months', '12')).monthsGiven).toBe(true);
    expect(parseCliArgs(argv('report', '--months=12')).monthsGiven).toBe(true);
    expect(parseCliArgs(argv('report')).subscriptions).toBe(false);
  });
});

describe('parseCliArgs one-off flags', () => {
  it('parses --oneoff with filters', () => {
    const a = parseCliArgs(argv('--oneoff', '--payee', 'ikea', '--month=2026-03', '--min-amount', '250'));
    expect(a.oneoff).toBe(true);
    expect(a.payee).toBe('ikea');
    expect(a.month).toBe('2026-03');
    expect(a.minAmount).toBe(250);
  });
  it('defaults to off with no filters', () => {
    const a = parseCliArgs(argv());
    expect(a.oneoff).toBe(false);
    expect(a.minAmount).toBeUndefined();
  });
  it('rejects value-less filters', () => {
    expect(() => parseCliArgs(argv('--oneoff', '--min-amount'))).toThrow(/--min-amount/);
    expect(() => parseCliArgs(argv('--payee', '--oneoff'))).toThrow(/--payee/);
    expect(() => parseCliArgs(argv('--month'))).toThrow(/--month/);
  });
  it('rejects a non-numeric --min-amount', () => {
    expect(() => parseCliArgs(argv('--min-amount', 'abc'))).toThrow(/number/);
  });
  it('rejects a malformed --month', () => {
    expect(() => parseCliArgs(argv('--month', '2026-0'))).toThrow(/YYYY-MM/);
    expect(() => parseCliArgs(argv('--month', '2026-13'))).toThrow(/YYYY-MM/);
  });
});

describe('find-oneoffs options', () => {
  it('parses the flag and thresholds', () => {
    const a = parseCliArgs(argv('--find-oneoffs', '--threshold', '150', '--multiplier', '2.5', '--min-history', '3'));
    expect(a).toMatchObject({ findOneoffs: true, threshold: 150, multiplier: 2.5, minHistory: 3 });
  });
  it('leaves them unset by default', () => {
    expect(parseCliArgs(argv())).toMatchObject({ findOneoffs: false, threshold: undefined });
  });
  it('rejects bad values', () => {
    expect(() => parseCliArgs(argv('--threshold', 'abc'))).toThrow(/--threshold/);
    expect(() => parseCliArgs(argv('--min-history', '2.5'))).toThrow(/--min-history/);
  });
});
