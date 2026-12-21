import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SystemOneDecider, systemOneFromEnv } from './system-one.js';
import { DecisionAssist } from './assist.js';

let server: Server | undefined;
let lastRequest: { headers: IncomingMessage['headers']; body: any } | undefined;

async function serve(handler: (res: ServerResponse) => void): Promise<string> {
  server = createServer((req, res) => {
    let data = '';
    req.on('data', c => (data += c));
    req.on('end', () => {
      lastRequest = { headers: req.headers, body: JSON.parse(data) };
      handler(res);
    });
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/decide`;
}

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>(r => (server ? server.close(() => r()) : r()));
  server = undefined;
});

const questions = { is_fixed: 'Fixed?', is_subscription: 'Subscription?' };

describe('SystemOneDecider', () => {
  it('sends text, questions, model and key, and returns the probabilities', async () => {
    const url = await serve(res => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ probabilities: { is_fixed: 0.2, is_subscription: 0.95 } }));
    });
    const out = await new SystemOneDecider({ url, apiKey: 'k', model: 'jev-1' }).decide('Netflix', questions);
    expect(out).toEqual({ is_fixed: 0.2, is_subscription: 0.95 });
    expect(lastRequest?.headers.authorization).toBe('Bearer k');
    expect(lastRequest?.body).toEqual({ model: 'jev-1', text: 'Netflix', questions });
  });

  it('leaves out a question the model did not answer', async () => {
    const url = await serve(res => res.end(JSON.stringify({ probabilities: { is_fixed: 0.4, extra: 0.9 } })));
    const out = await new SystemOneDecider({ url, apiKey: 'k' }).decide('x', questions);
    expect(out).toEqual({ is_fixed: 0.4 });
    expect(lastRequest?.body.model).toBeUndefined();
  });

  it('rejects on an error status', async () => {
    const url = await serve(res => { res.statusCode = 500; res.end('boom'); });
    await expect(new SystemOneDecider({ url, apiKey: 'k' }).decide('x', questions)).rejects.toThrow(/HTTP 500/);
  });

  it('rejects when the response has no probabilities', async () => {
    const url = await serve(res => res.end('{}'));
    await expect(new SystemOneDecider({ url, apiKey: 'k' }).decide('x', questions)).rejects.toThrow(/probabilities/);
  });

  it('rejects on a timeout', async () => {
    const url = await serve(() => { /* never answer */ });
    await expect(new SystemOneDecider({ url, apiKey: 'k', timeoutMs: 50 }).decide('x', questions)).rejects.toThrow();
  });
});

describe('systemOneFromEnv', () => {
  it('is undefined when not configured', () => {
    expect(systemOneFromEnv({})).toBeUndefined();
  });
  it('builds from URL and key', () => {
    expect(systemOneFromEnv({ SYSTEM_ONE_URL: 'http://x', SYSTEM_ONE_KEY: 'k' })).toBeInstanceOf(SystemOneDecider);
  });
  it('rejects a half configuration', () => {
    expect(() => systemOneFromEnv({ SYSTEM_ONE_URL: 'http://x' })).toThrow(/SYSTEM_ONE_KEY/);
    expect(() => systemOneFromEnv({ SYSTEM_ONE_KEY: 'k' })).toThrow(/SYSTEM_ONE_URL/);
  });
});

describe('DecisionAssist', () => {
  it('falls back to null and warns once when the model fails', async () => {
    const warnings: string[] = [];
    const assist = new DecisionAssist({ decide: async () => { throw new Error('down'); } }, 0.9, m => warnings.push(m));
    expect(await assist.decide('a', questions)).toBeNull();
    expect(await assist.decide('b', questions)).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('down');
  });

  it('passes answers through', async () => {
    const assist = new DecisionAssist({ decide: async () => ({ is_fixed: 1 }) });
    expect(await assist.decide('a', questions)).toEqual({ is_fixed: 1 });
  });
});
