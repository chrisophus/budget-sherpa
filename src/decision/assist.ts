import chalk from 'chalk';
import type { Decider, Probabilities, Questions } from './decider.js';
import { parseCutoff } from './logic.js';
import { systemOneFromEnv } from './system-one.js';

export interface AutoDecision {
  kind: 'tag' | 'oneoff';
  /** Clean payee (tags) or transaction id (one-offs). */
  subject: string;
  /** What was decided, for display: the tag name, or "routine". */
  value: string;
  probability: number;
}

/** Decisions taken without a prompt, listed at the end of the session so they can be reversed. */
export class AutoDecisionLog {
  private items: AutoDecision[] = [];
  /** Stores and returns the entry, so a caller can keep its subject current if the name changes. */
  add(d: AutoDecision): AutoDecision { this.items.push(d); return d; }
  discard(d: AutoDecision): void { this.items = this.items.filter(x => x !== d); }
  remove(kind: AutoDecision['kind'], subject: string): void {
    this.items = this.items.filter(d => !(d.kind === kind && d.subject === subject));
  }
  list(kind?: AutoDecision['kind']): AutoDecision[] {
    return this.items.filter(d => !kind || d.kind === kind);
  }
}

/** A decider plus the cutoff and log. A failed call returns null and says so once. */
export class DecisionAssist {
  readonly log = new AutoDecisionLog();
  private warned = false;

  constructor(
    private readonly decider: Decider,
    /** Confidence needed to decide without a prompt; undefined = never decide silently. */
    readonly cutoff?: number,
    private readonly warn: (msg: string) => void = m => console.log(chalk.yellow(m)),
  ) {}

  async decide(text: string, questions: Questions): Promise<Probabilities | null> {
    try {
      return await this.decider.decide(text, questions);
    } catch (err: any) {
      if (!this.warned) {
        this.warned = true;
        this.warn(`Decision model unavailable (${err?.message ?? err}) — falling back to prompting.`);
      }
      return null;
    }
  }
}

/** Reads the decision model from the environment; undefined when none is configured. */
export function decisionAssistFromEnv(env: NodeJS.ProcessEnv = process.env): DecisionAssist | undefined {
  const decider = systemOneFromEnv(env);
  if (!decider) return undefined;
  return new DecisionAssist(decider, parseCutoff(env.DECISION_CUTOFF));
}
