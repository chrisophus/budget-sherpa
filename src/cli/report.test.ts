import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fake = vi.hoisted(() => ({
  init: vi.fn(async () => {}),
  shutdown: vi.fn(async () => {}),
}));

vi.mock('../actual/client.js', () => ({
  ActualClient: class {
    init = fake.init;
    shutdown = fake.shutdown;
    getAccounts = async () => [{ id: 'a1', name: 'Checking', offbudget: false }];
    getPayees = async () => [{ id: 'p1', name: 'Cafe' }];
    getCategoryGroups = async () => [];
    getTransactions = async () => {
      const d = new Date();
      const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
      return [{ date, amount: -2000, payee: 'p1', category: 'c1', notes: '#hobby' }];
    };
  },
}));

import { runReportCommand, loadActualSettings } from './report.js';

const actualEnv = {
  ACTUAL_SERVER_URL: 'http://localhost:5006',
  ACTUAL_PASSWORD: 'pw',
  ACTUAL_BUDGET_ID: 'b1',
};

describe('runReportCommand', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fake.init.mockClear();
    fake.shutdown.mockClear();
  });
  afterEach(() => log.mockRestore());

  it('prints the table without any LLM key', async () => {
    await runReportCommand(1, { ...actualEnv });
    expect(fake.init).toHaveBeenCalledWith('http://localhost:5006', 'pw', 'b1');
    expect(fake.shutdown).toHaveBeenCalled();
    const out = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(out).toContain('hobby');
  });

  it('prints the subscriptions view without an LLM key and skips tagging in dry-run', async () => {
    await runReportCommand(36, { ...actualEnv }, { vettedRulesPath: '/nonexistent/vetted.json', dryRun: true });
    const out = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(out).toContain('Subscriptions (last 36 month(s))');
    expect(fake.shutdown).toHaveBeenCalled();
  });

  it.each(Object.keys(actualEnv))('fails naming %s when it is missing', async key => {
    const env: NodeJS.ProcessEnv = { ...actualEnv };
    delete env[key];
    await expect(runReportCommand(1, env)).rejects.toThrow(key);
    expect(fake.init).not.toHaveBeenCalled();
  });
});

describe('loadActualSettings', () => {
  it('does not require an LLM key', () => {
    expect(loadActualSettings({ ...actualEnv }).actualBudgetId).toBe('b1');
  });
});
