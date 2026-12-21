/** A decision model: a text and named yes/no questions in, a probability of "yes" per question out. */
export type Questions = Record<string, string>;
export type Probabilities = Record<string, number>;

export interface Decider {
  /**
   * Returns a probability (0..1) for each question the model answered. A question the model
   * left out is absent from the result. Rejects when the model cannot be reached.
   */
  decide(text: string, questions: Questions): Promise<Probabilities>;
}
