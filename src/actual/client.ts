import * as api from '@actual-app/api';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'fs';
import { join } from 'path';
import type { Rule } from '../types.js';

// Suppress verbose background-sync noise from @actual-app/api.
// The library logs these to stdout on every sync cycle; they're not useful to end users.
const SUPPRESSED = [
  /^Syncing since /,
  /^Got messages from server /,
  /^Making backup/,
  /^Loaded budget /,
];
const _log = console.log.bind(console);
console.log = (...args: any[]) => {
  if (args.length > 0 && typeof args[0] === 'string' && SUPPRESSED.some(r => r.test(args[0]))) return;
  _log(...args);
};

/** Moves the cached copy of one budget out of the data folder. Undefined when there is none. */
function setCacheAside(dataDir: string, budgetId: string): { from: string; to: string } | undefined {
  for (const name of readdirSync(dataDir)) {
    const from = join(dataDir, name);
    let groupId: unknown;
    try {
      groupId = JSON.parse(readFileSync(join(from, 'metadata.json'), 'utf-8')).groupId;
    } catch {
      continue; // not a budget folder
    }
    if (groupId !== budgetId) continue;
    // Beside the data folder, not in it: Actual would find the old copy there again.
    const asideDir = `${dataDir.replace(/\/+$/, '')}-set-aside`;
    mkdirSync(asideDir, { recursive: true });
    const to = join(asideDir, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    renameSync(from, to);
    return { from, to };
  }
  return undefined;
}

export class ActualClient {
  private initialized = false;

  async init(serverUrl: string, password: string, budgetId: string, dataDir = './data'): Promise<void> {
    mkdirSync(dataDir, { recursive: true });
    await api.init({ serverURL: serverUrl, password, dataDir });
    try {
      await api.downloadBudget(budgetId);
    } catch (err: any) {
      // The cached copy of this budget may be stale (e.g. the budget was reset on the
      // server), so retry once without it. Nothing is deleted: the copy is moved aside,
      // because it can be the only one left. Other budgets in the folder are not touched.
      const aside = setCacheAside(dataDir, budgetId);
      if (!aside) throw err;
      console.error(`Budget download failed. Retrying without the cached copy, which is now in ${aside.to}`);
      try {
        await api.shutdown();
        await api.init({ serverURL: serverUrl, password, dataDir });
        await api.downloadBudget(budgetId);
      } catch (retryErr) {
        // The cache was not the problem, so put it back.
        if (!existsSync(aside.from)) {
          renameSync(aside.to, aside.from);
          console.error('The retry failed too. The cached copy is back in place.');
        }
        throw retryErr;
      }
    }
    this.initialized = true;
  }

  async getRules(): Promise<Rule[]> {
    return (await api.getRules()) as unknown as Rule[];
  }

  async getPayees(): Promise<Array<{ id: string; name: string; transfer_acct?: string }>> {
    return api.getPayees();
  }

  async getCategories(): Promise<Array<{ id: string; name: string; group_id: string }>> {
    return api.getCategories() as any;
  }

  async getCategoryGroups(): Promise<Array<{ id: string; name: string; hidden: boolean; is_income: boolean; categories: Array<{ id: string; name: string; group_id: string; hidden: boolean }> }>> {
    return api.getCategoryGroups() as any;
  }

  async createRule(rule: Omit<Rule, 'id'>): Promise<string> {
    return api.createRule(rule as any) as any;
  }

  async getBudgets(): Promise<Array<{ groupId: string; name: string }>> {
    return api.getBudgets() as any;
  }

  async getAccounts(): Promise<Array<{ id: string; name: string; offbudget?: boolean; closed?: boolean }>> {
    return api.getAccounts() as any;
  }

  async createPayee(name: string): Promise<string> {
    return api.createPayee({ name }) as any;
  }

  async createAccount(account: { name: string; type: string }, initialBalance = 0): Promise<string> {
    return api.createAccount(account as any, initialBalance) as any;
  }

  async importTransactions(accountId: string, transactions: any[], opts?: { dryRun?: boolean }): Promise<{ added: string[]; updated: string[]; errors: any[] }> {
    return api.importTransactions(accountId, transactions, opts) as any;
  }

  async getTransactions(accountId: string, startDate = '2000-01-01', endDate = '2099-12-31'): Promise<any[]> {
    return api.getTransactions(accountId, startDate, endDate) as any;
  }

  async updateTransaction(id: string, fields: any): Promise<void> {
    return api.updateTransaction(id, fields) as any;
  }

  async sync(): Promise<void> {
    if (this.initialized) await api.sync();
  }

  async shutdown(): Promise<void> {
    if (this.initialized) {
      await api.sync();
      await api.shutdown();
    }
  }
}
