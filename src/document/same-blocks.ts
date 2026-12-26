/** What tells a diagram of a document from the others. */
export interface BlockText {
  /** Its contents, without the fence lines of a Markdown block. */
  readonly text: string;
  /** What the document names it, or null for one without a name. */
  readonly name: string | null;
}

/**
 * Which block of `before` each block of `now` is, by its index there, or null
 * for one written since. Both are the blocks of one document, in order, as
 * two readings of it find them.
 *
 * markdown-it hands over the blocks of a document with nothing that says
 * which one was where before, no more than a file does that is opened again,
 * and counting them tells only until one is written, taken out or moved
 * above another. So a block is known by its text, and an edited one by its
 * name, or by the blocks around it: where as many blocks as there were are
 * between two that are known, they are those, edited. Where there are more or
 * fewer, which of them is new cannot be told, and none is taken for another.
 */
export function sameBlocks(before: readonly BlockText[], now: readonly BlockText[]): (number | null)[] {
  const was = new Array<number | null>(now.length).fill(null);
  const left = new Set(before.keys());
  const pair = (at: number, index: number): void => {
    was[at] = index;
    left.delete(index);
  };

  // What is above an edit, and what is below it, most often stays as it is.
  const shorter = Math.min(before.length, now.length);
  let above = 0;
  while (above < shorter && now[above]?.text === before[above]?.text) {
    pair(above, above);
    above++;
  }
  for (
    let at = now.length - 1, index = before.length - 1;
    at >= above && index >= above && now[at]?.text === before[index]?.text;
    at--, index--
  ) {
    pair(at, index);
  }

  // Of the same text, each is as good as another: in order.
  pairBy(({ text }) => text, () => true);
  // Of the same name, only as many as there were.
  pairBy(({ name }) => name, (places, indexes) => places.length === indexes.length);

  for (let at = 0; at < now.length; at++) {
    if (was[at] !== null) {
      continue;
    }
    const start = at;
    while (at + 1 < now.length && was[at + 1] === null) {
      at++;
    }
    // The two known blocks around these can have changed places themselves.
    const one = was[start - 1] ?? -1;
    const other = was[at + 1] ?? before.length;
    const between = [...left].filter((index) => index > Math.min(one, other) && index < Math.max(one, other));
    if (between.length === at - start + 1) {
      between.forEach((index, i) => {
        pair(start + i, index);
      });
    }
  }
  return was;

  /** Pairs the blocks not told yet that `key` gives the same, where `alike` allows it for them. */
  function pairBy(
    key: (block: BlockText) => string | null,
    alike: (places: readonly number[], indexes: readonly number[]) => boolean
  ): void {
    const group = (blocks: readonly BlockText[], indexes: Iterable<number>): Map<string, number[]> => {
      const groups = new Map<string, number[]>();
      for (const index of indexes) {
        const found = key(blocks[index]!);
        const others = found === null ? undefined : groups.get(found);
        if (others !== undefined) {
          others.push(index);
        } else if (found !== null) {
          groups.set(found, [index]);
        }
      }
      return groups;
    };
    const known = group(before, left);
    const open = [...now.keys()].filter((at) => was[at] === null);
    for (const [found, places] of group(now, open)) {
      const indexes = known.get(found);
      if (indexes !== undefined && alike(places, indexes)) {
        places.slice(0, indexes.length).forEach((at, i) => {
          pair(at, indexes[i]!);
        });
      }
    }
  }
}
