import { describe, expect, it } from 'vitest';

import { sameBlocks, type BlockText } from '../../src/document/same-blocks';

/** The blocks written as `text` or `text:name`, with spaces between them. */
function blocks(written: string): BlockText[] {
  return written.split(' ').filter(Boolean).map((block) => {
    const [text = '', name = null] = block.split(':');
    return { text, name };
  });
}

/** For each block of `now`, the text of the block of `before` it is, or `-` for a new one. */
function told(before: string, now: string): string {
  const were = blocks(before);
  return sameBlocks(were, blocks(now)).map((index) => (index === null ? '-' : were[index]?.text)).join(' ');
}

describe('sameBlocks', () => {
  it.each([
    ['nothing changed', 'a b c', 'a b c', 'a b c'],
    ['the first preview', '', 'a b', '- -'],
    ['every block taken out', 'a b', '', ''],
    ['one edited', 'a b c', 'a B c', 'a b c'],
    ['the only one edited', 'a', 'A', 'a'],
    ['all edited at once', 'a b c', 'A B C', 'a b c'],
    ['one written first', 'a b', 'x a b', '- a b'],
    ['one written between', 'a b', 'a x b', 'a - b'],
    ['one written last', 'a b', 'a b x', 'a b -'],
    ['the first taken out', 'a b c', 'b c', 'b c'],
    ['one between taken out', 'a b c', 'a c', 'a c'],
    ['two swapped', 'a b', 'b a', 'b a'],
    ['one moved down', 'a b c d', 'b c a d', 'b c a d'],
    ['one written first, another edited', 'a b c', 'x a B c', '- a b c'],
    ['one taken out, another edited', 'a b c', 'b C', 'b c'],
    ['two swapped around one that is edited', 'a b c', 'c B a', 'c b a'],
    ['the same text twice', 'a a b', 'a b a', 'a b a'],
    ['one written again', 'a b', 'a b a', 'a b -'],
    ['one edited to the text of another', 'a b c', 'a a c', 'a b c'],
  ])('%s: %s → %s', (_what, before, now, expected) => {
    expect(told(before, now)).toBe(expected);
  });

  it('takes no block for another where one is new and one is edited, side by side', () => {
    expect(told('a b c', 'a x B c')).toBe('a - - c');
    expect(told('a b c d', 'a X d')).toBe('a - d');
  });

  it('tells edited blocks by their names, where they are given as often as before', () => {
    expect(told('a:one b:two', 'x:new A:one B:two')).toBe('- a b');
    expect(told('a:one b:two', 'B:two A:one')).toBe('b a');
    expect(told('a:one b:one c', 'A:one c')).toBe('- c');
    expect(told('a:one b:one c', 'c A:one B:one')).toBe('c a b');
    // A name being typed is another at each letter, in the same place.
    expect(told('a:one b:tw c', 'a:one b:two c')).toBe('a b c');
    expect(told('a:one b:two c', 'a:one B:other c')).toBe('a b c');
  });

  it('gives each block of before to one block only', () => {
    // A generator of its own, so that each run checks the same edits.
    let seed = 1;
    const pick = (below: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let round = 0; round < 500; round++) {
      const list = (): BlockText[] =>
        Array.from({ length: pick(7) }, () => ({ text: String(pick(5)), name: pick(3) === 0 ? String(pick(3)) : null }));
      const before = list();
      const now = list();
      const was = sameBlocks(before, now);
      expect(was).toHaveLength(now.length);
      const known = was.filter((index) => index !== null);
      expect(new Set(known).size).toBe(known.length);
      expect(known.every((index) => index >= 0 && index < before.length)).toBe(true);
      expect(sameBlocks(now, now)).toEqual([...now.keys()]);
    }
  });
});
