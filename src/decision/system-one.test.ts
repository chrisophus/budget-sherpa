import { describe, it, expect, afterEach, vi } from 'vitest';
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
const answer = (p: number) => ({ type: 'noul', noul: p });

describe('SystemOneDecider', () => {
  it('sends state, typed questions, model and key, and returns the probabilities', async () => {
    const url = await serve(res => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ model: 'jev-1', answers: { is_fixed: answer(0.2), is_subscription: answer(0.95) }, usage: {} }));
    });
    const out = await new SystemOneDecider({ url, apiKey: 'k', model: 'jev-1' }).decide('Netflix', questions);
    expect(out).toEqual({ is_fixed: 0.2, is_subscription: 0.95 });
    expect(lastRequest?.headers.authorization).toBe('Bearer k');
    expect(lastRequest?.body).toEqual({
      model: 'jev-1',
      state: 'Netflix',
      questions: {
        is_fixed: { type: 'noul', instructions: 'Fixed?' },
        is_subscription: { type: 'noul', instructions: 'Subscription?' },
      },
    });
  });

  it('leaves out a question the model did not answer', async () => {
    const url = await serve(res => res.end(JSON.stringify({ answers: { is_fixed: answer(0.4), extra: answer(0.9) } })));
    const out = await new SystemOneDecider({ url, apiKey: 'k', model: 'm' }).decide('x', questions);
    expect(out).toEqual({ is_fixed: 0.4 });
  });

  it('rejects on an error status', async () => {
    const url = await serve(res => { res.statusCode = 422; res.end('{"detail":[]}'); });
    await expect(new SystemOneDecider({ url, apiKey: 'k', model: 'm' }).decide('x', questions)).rejects.toThrow(/HTTP 422/);
  });

  it('rejects when the response has no answers', async () => {
    const url = await serve(res => res.end('{}'));
    await expect(new SystemOneDecider({ url, apiKey: 'k', model: 'm' }).decide('x', questions)).rejects.toThrow(/answers/);
  });

  it('rejects on a timeout', async () => {
    const url = await serve(() => { /* never answer */ });
    await expect(new SystemOneDecider({ url, apiKey: 'k', model: 'm', timeoutMs: 50 }).decide('x', questions)).rejects.toThrow();
  });
});

describe('systemOneFromEnv', () => {
  it('is undefined when not configured', () => {
    expect(systemOneFromEnv({})).toBeUndefined();
  });
  it('builds from the key alone, using the default URL and model', () => {
    expect(systemOneFromEnv({ SYSTEM_ONE_KEY: 'k' })).toBeInstanceOf(SystemOneDecider);
  });
  it('posts to the public API with jev-latest by default', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ answers: { is_fixed: answer(0.5) } })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await systemOneFromEnv({ SYSTEM_ONE_KEY: 'k' })!.decide('x', { is_fixed: 'Fixed?' });
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
      expect(url).toBe('https://api.typesafe.ai/v1/systemone');
      expect(JSON.parse(init.body).model).toBe('jev-latest');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('rejects a URL without a key', () => {
    expect(() => systemOneFromEnv({ SYSTEM_ONE_URL: 'http://x' })).toThrow(/SYSTEM_ONE_KEY/);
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
