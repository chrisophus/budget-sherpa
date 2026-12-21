import type { Decider, Probabilities, Questions } from './decider.js';

export interface SystemOneOptions {
  url: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_URL = 'https://api.typesafe.ai/v1/systemone';
export const DEFAULT_MODEL = 'jev-latest';

/**
 * TypeSafe System One ("Jev") adapter (https://docs.typesafe.ai/api.md).
 * Request:  POST <url>  { model, state: text, questions: { name: { type: "noul", instructions } } }
 *           with a Bearer key.
 * Response: { answers: { name: { type: "noul", noul: probabilityOfYes } } }
 */
export class SystemOneDecider implements Decider {
  constructor(private readonly opts: SystemOneOptions) {}

  async decide(text: string, questions: Questions): Promise<Probabilities> {
    const asked = Object.fromEntries(
      Object.entries(questions).map(([name, instructions]) => [name, { type: 'noul', instructions }]),
    );
    const res = await fetch(this.opts.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.opts.apiKey}`,
      },
      body: JSON.stringify({ model: this.opts.model, state: text, questions: asked }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`System One returned HTTP ${res.status}`);

    const body = await res.json() as { answers?: Record<string, { noul?: unknown } | undefined> };
    const raw = body?.answers;
    if (!raw || typeof raw !== 'object') throw new Error('System One response has no "answers"');

    // Keep only asked-for questions with a valid probability; the rest count as "no answer".
    const out: Probabilities = {};
    for (const name of Object.keys(questions)) {
      const p = raw[name]?.noul;
      if (typeof p === 'number' && p >= 0 && p <= 1) out[name] = p;
    }
    return out;
  }
}

/**
 * Builds the decider from the environment; undefined when SYSTEM_ONE_KEY is not set.
 * SYSTEM_ONE_URL and SYSTEM_ONE_MODEL default to the public API and jev-latest.
 */
export function systemOneFromEnv(env: NodeJS.ProcessEnv = process.env): SystemOneDecider | undefined {
  const apiKey = env.SYSTEM_ONE_KEY?.trim();
  if (!apiKey) {
    if (env.SYSTEM_ONE_URL?.trim()) throw new Error('SYSTEM_ONE_URL is set but SYSTEM_ONE_KEY is not');
    return undefined;
  }
  return new SystemOneDecider({
    url: env.SYSTEM_ONE_URL?.trim() || DEFAULT_URL,
    apiKey,
    model: env.SYSTEM_ONE_MODEL?.trim() || DEFAULT_MODEL,
  });
}
