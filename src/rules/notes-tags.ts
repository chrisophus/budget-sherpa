export const ONEOFF_TAG = 'oneoff';

function tagPattern(tag: string, flags: string, prefix = ''): RegExp {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${prefix}#${escaped}(?![\\w-])`, flags);
}

/** True when `#tag` appears as a whole tag in the notes (case-insensitive). */
export function hasTag(notes: string | null | undefined, tag: string): boolean {
  return tagPattern(tag, 'i', '(?<![\\w#-])').test(notes ?? '');
}

/** Append `#tag` to the notes unless it is already there. Other text is untouched. */
export function addTag(notes: string | null | undefined, tag: string): string {
  const current = notes ?? '';
  if (hasTag(current, tag)) return current;
  if (current.trim() === '') return `#${tag}`;
  return /\s$/.test(current) ? `${current}#${tag}` : `${current} #${tag}`;
}

/** Remove every `#tag` from the notes, leaving other text and tags as they were. */
export function removeTag(notes: string | null | undefined, tag: string): string {
  const current = notes ?? '';
  if (!hasTag(current, tag)) return current;
  // Same start boundary as hasTag, so every match it finds is removed.
  const boundary = '(?<![\\w#-])';
  // A tag at the start of a line also takes the spaces after it.
  const atLineStart = new RegExp(tagPattern(tag, 'gim', '^[ \\t]*').source + '[ \\t]*', 'gim');
  const inline = tagPattern(tag, 'gi', `[ \\t]*${boundary}`);
  const result = current.replace(atLineStart, '').replace(inline, '');
  return result.trim() === '' ? '' : result;
}
