import { describe, it, expect } from 'vitest';
import { addTag, hasTag, removeTag } from './notes-tags.js';

describe('hasTag', () => {
  it('handles empty/null notes', () => {
    expect(hasTag('', 'oneoff')).toBe(false);
    expect(hasTag(null, 'oneoff')).toBe(false);
  });
  it('finds a whole tag only', () => {
    expect(hasTag('sofa #oneoff', 'oneoff')).toBe(true);
    expect(hasTag('#oneoffer', 'oneoff')).toBe(false);
    expect(hasTag('a#oneoff', 'oneoff')).toBe(false);
  });
});

describe('addTag', () => {
  it('adds to empty notes', () => {
    expect(addTag('', 'oneoff')).toBe('#oneoff');
    expect(addTag(undefined, 'oneoff')).toBe('#oneoff');
  });
  it('appends after other text and tags', () => {
    expect(addTag('couch', 'oneoff')).toBe('couch #oneoff');
    expect(addTag('#discretionary', 'oneoff')).toBe('#discretionary #oneoff');
  });
  it('is idempotent', () => {
    expect(addTag('couch #oneoff', 'oneoff')).toBe('couch #oneoff');
    expect(addTag(addTag('x', 'oneoff'), 'oneoff')).toBe('x #oneoff');
  });
});

describe('removeTag', () => {
  it('leaves notes alone when tag absent', () => {
    expect(removeTag('couch #discretionary', 'oneoff')).toBe('couch #discretionary');
    expect(removeTag('', 'oneoff')).toBe('');
  });
  it('empties notes that held only the tag', () => {
    expect(removeTag('#oneoff', 'oneoff')).toBe('');
  });
  it('keeps other text and tags', () => {
    expect(removeTag('couch #oneoff', 'oneoff')).toBe('couch');
    expect(removeTag('#oneoff #discretionary', 'oneoff')).toBe('#discretionary');
    expect(removeTag('#discretionary #oneoff note', 'oneoff')).toBe('#discretionary note');
  });
  it('removes a tag after any non-word start character, as hasTag matches', () => {
    expect(removeTag('chair,#oneoff', 'oneoff')).toBe('chair,');
    expect(removeTag('(#oneoff)', 'oneoff')).toBe('()');
  });
  it('leaves hasTag false for every notes string used here', () => {
    const notes = [
      '', 'sofa #oneoff', '#oneoff', 'couch #oneoff', '#oneoff #discretionary',
      '#discretionary #oneoff note', 'chair,#oneoff', '(#oneoff)', 'a #oneoff b #ONEOFF',
      'line one\n#oneoff two', 'couch #discretionary', '#oneoffer', 'a#oneoff',
    ];
    for (const n of notes) expect(hasTag(removeTag(n, 'oneoff'), 'oneoff')).toBe(false);
  });
});
