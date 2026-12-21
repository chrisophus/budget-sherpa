import { input, select } from '@inquirer/prompts';
import { TAG_CHOICES } from './constants.js';

/** Puts the best-guess tag first in the choice list; the rest keep their order. */
export function orderTagChoices(best?: string): typeof TAG_CHOICES {
  const first = best ? TAG_CHOICES.filter(c => c.value === best) : [];
  return [...first, ...TAG_CHOICES.filter(c => !first.includes(c))];
}

/** Asks for a tag; returns null for "no tag". */
export async function promptTag(message: string, best?: string): Promise<string | null> {
  let tag = await select({ message, choices: orderTagChoices(best) }) as string;
  if (tag === '__new__') {
    tag = (await input({ message: 'Tag name (without #):' })).trim().toLowerCase().replace(/\s+/g, '-');
  }
  return tag === '' ? null : tag;
}
