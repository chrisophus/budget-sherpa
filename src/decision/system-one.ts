import type { Decider, Probabilities, Questions } from './decider.js';

export interface SystemOneOptions {
  url: string;
  apiKey: string;
  /** Model name (for example a Jev model); left out of the request when unset. */
  model?: string;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * TypeSafe System One ("Jev") adapter.
 * Request:  POST <url>  { model?, text, questions: { name: question } }  with a Bearer key.
 * Response: { probabilities: { name: number } }
 * NOTE: this shape is an assumption — check it against the provider's documentation.
 */
export class SystemOneDecider implements Decider {
  constructor(private readonly opts: SystemOneOptions) {}

  async decide(text: string, questions: Questions): Promise<Probabilities> {
    const res = await fetch(this.opts.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.opts.apiKey}`,
      },
      body: JSON.stringify({
        ...(this.opts.model && { model: this.opts.model }),
        text,
        questions,
      }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`System One returned HTTP ${res.status}`);

    const body = await res.json() as { probabilities?: Record<string, unknown> };
    const raw = body?.probabilities;
    if (!raw || typeof raw !== 'object') throw new Error('System One response has no "probabilities"');

    // Keep only asked-for questions with a valid probability; the rest count as "no answer".
    const out: Probabilities = {};
    for (const name of Object.keys(questions)) {
      const p = raw[name];
      if (typeof p === 'number' && p >= 0 && p <= 1) out[name] = p;
    }
    return out;
  }
}

/** Builds the decider from SYSTEM_ONE_URL / SYSTEM_ONE_KEY / SYSTEM_ONE_MODEL, or undefined when not configured. */
export function systemOneFromEnv(env: NodeJS.ProcessEnv = process.env): SystemOneDecider | undefined {
  const url = env.SYSTEM_ONE_URL?.trim();
  const apiKey = env.SYSTEM_ONE_KEY?.trim();
  if (!url && !apiKey) return undefined;
  if (!url) throw new Error('SYSTEM_ONE_KEY is set but SYSTEM_ONE_URL is not');
  if (!apiKey) throw new Error('SYSTEM_ONE_URL is set but SYSTEM_ONE_KEY is not');
  return new SystemOneDecider({ url, apiKey, model: env.SYSTEM_ONE_MODEL?.trim() || undefined });
}
