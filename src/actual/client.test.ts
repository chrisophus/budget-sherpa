import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

vi.mock('@actual-app/api', () => ({ init: vi.fn(), shutdown: vi.fn(), sync: vi.fn(), downloadBudget: vi.fn() }));
import * as api from '@actual-app/api';
import { ActualClient } from './client.js';

let root: string, data: string;
const aside = () => (existsSync(`${data}-set-aside`) ? readdirSync(`${data}-set-aside`) : []);
function budget(name: string, groupId: string) {
  mkdirSync(join(data, name), { recursive: true });
  writeFileSync(join(data, name, 'metadata.json'), JSON.stringify({ groupId }));
  writeFileSync(join(data, name, 'db.sqlite'), `rules of ${name}`);
}
const init = (id: string) => new ActualClient().init('http://x', 'pw', id, data);

describe('ActualClient.init when the download fails', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    root = mkdtempSync(join(tmpdir(), 'sherpa-'));
    data = join(root, 'data');
    budget('Old', 'old-id');
    budget('New', 'new-id');
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });

  it('touches nothing when the budget has no cached copy (e.g. a mistyped id)', async () => {
    vi.mocked(api.downloadBudget).mockRejectedValue(new Error('not found'));
    await expect(init('typo')).rejects.toThrow('not found');
    expect(readdirSync(data).sort()).toEqual(['New', 'Old']);
    expect(aside()).toEqual([]);
    expect(api.downloadBudget).toHaveBeenCalledTimes(1);
  });

  it('moves only that budget aside, keeps its files, and retries', async () => {
    vi.mocked(api.downloadBudget).mockRejectedValueOnce(new Error('stale')).mockResolvedValue(undefined as any);
    await init('new-id');
    expect(readdirSync(data)).toEqual(['Old']);
    expect(aside()).toHaveLength(1);
    expect(readFileSync(join(`${data}-set-aside`, aside()[0], 'db.sqlite'), 'utf-8')).toBe('rules of New');
  });

  it('puts the copy back when the retry fails too', async () => {
    vi.mocked(api.downloadBudget).mockRejectedValue(new Error('offline'));
    await expect(init('new-id')).rejects.toThrow('offline');
    expect(readdirSync(data).sort()).toEqual(['New', 'Old']);
    expect(readFileSync(join(data, 'New', 'db.sqlite'), 'utf-8')).toBe('rules of New');
    expect(aside()).toEqual([]);
  });
});
