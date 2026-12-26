import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fake = vi.hoisted(() => ({
  init: vi.fn(async () => {}),
  shutdown: vi.fn(async () => {}),
}));

// Keep a developer's real .env (with LLM keys) out of the test.
vi.mock('dotenv/config', () => ({}));

vi.mock('./actual/client.js', () => ({
  ActualClient: class {
    init = fake.init;
    shutdown = fake.shutdown;
    getAccounts = async () => [{ id: 'a1', name: 'Checking', offbudget: false }];
    getPayees = async () => [{ id: 'p1', name: 'Cafe' }];
    getCategoryGroups = async () => [];
    getRules = async () => [];
    getTransactions = async () => {
      const d = new Date();
      const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
      return [{ date, amount: -2000, payee: 'p1', category: 'c1', notes: '#hobby' }];
    };
  },
}));

describe('main() — report subcommand', () => {
  const savedEnv = { ...process.env };
  const savedArgv = process.argv;

  beforeEach(() => {
    vi.resetModules();
    fake.init.mockClear();
    fake.shutdown.mockClear();
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.LLM_PROVIDER;
    process.env.ACTUAL_SERVER_URL = 'http://localhost:5006';
    process.env.ACTUAL_PASSWORD = 'pw';
    process.env.ACTUAL_BUDGET_ID = 'b1';
    process.argv = ['node', 'index.js', 'report'];
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    process.argv = savedArgv;
    vi.restoreAllMocks();
  });

  it('prints the table and does not fail when no LLM key is set', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('./index.js'); // runs main() on import

    await vi.waitFor(() => expect(fake.shutdown).toHaveBeenCalled());
    const out = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(out).toContain('hobby');
    expect(fake.init).toHaveBeenCalledWith('http://localhost:5006', 'pw', 'b1');
    expect(error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('runs report --subscriptions with no LLM key (dry-run: nothing written, no prompt)', async () => {
    process.argv = ['node', 'index.js', 'report', '--subscriptions', '--dry-run'];
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('./index.js');

    await vi.waitFor(() => expect(fake.shutdown).toHaveBeenCalled());
    const out = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(out).toContain('Subscriptions (last 36 month(s))');
    expect(error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('runs tag-payees with no LLM key', async () => {
    process.argv = ['node', 'index.js', 'tag-payees', '--dry-run'];
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('./index.js');

    await vi.waitFor(() => expect(fake.shutdown).toHaveBeenCalled());
    const out = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(out).toContain('No untagged payees'); // the fake's only transaction is tagged #hobby
    expect(error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });
});
