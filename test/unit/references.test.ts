import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';

import { findPlantUmlBlocks } from '../../src/document/blocks';
import {
  lineAfterEdits,
  managedReferenceOf,
  planReferenceEdits,
  unreadReferences,
  type ReferenceEdit,
} from '../../src/export/references';

const md = (...lines: string[]): string => lines.join('\n');
const exported = (...names: string[]): Set<string> => new Set(names);

/** Applies edits the way the extension does: line-based, back to front. */
function apply(text: string, edits: readonly ReferenceEdit[]): string {
  const lines = text.split('\n');
  for (const edit of [...edits].sort((a, b) => b.line - a.line)) {
    if (edit.kind === 'replace-line') {
      lines[edit.line] = edit.text;
    } else {
      lines[edit.line] = `${lines[edit.line] ?? ''}${edit.text}`;
    }
  }
  return lines.join('\n');
}

const BLOCK = ['```plantuml orders', '@startuml', 'A -> B', '@enduml', '```'];

describe('planReferenceEdits', () => {
  it.each(['fig#1', 'a%20b', 'a%ff', 'a&amp;b', 'a?b', '日本語 (1)/a#b', 'a\\b'])(
    'links to the literal folder %s when rendered as Markdown',
    (directory) => {
      const text = md(...BLOCK);
      const once = apply(text, planReferenceEdits(text, exported('orders'), directory));
      const rendered = new MarkdownIt().parse(once, {}).flatMap((token) => token.children ?? []);
      const src = rendered.find((token) => token.type === 'image')?.attrGet('src');
      expect(src).toBeTruthy();
      const url = new URL(src ?? '', 'https://example.org/docs/');
      const folder = process.platform === 'win32' ? directory.replaceAll('\\', '/') : directory;
      expect(decodeURIComponent(url.pathname)).toBe('/docs/' + folder + '/orders.svg');
      expect(url.hash).toBe('#plantuml-local');
      expect(planReferenceEdits(once, exported('orders'), directory)).toEqual([]);
      expect(unreadReferences(once, exported('orders'), directory)).toEqual([]);
    }
  );

  it('inserts a marked reference after the closing fence', () => {
    const text = md('# doc', '', ...BLOCK, '', 'after');
    const edits = planReferenceEdits(text, exported('orders'), 'images');

    expect(edits).toHaveLength(1);
    expect(apply(text, edits)).toBe(
      md('# doc', '', ...BLOCK, '', '![orders](images/orders.svg#plantuml-local)', '', 'after')
    );
  });

  it('is idempotent: planning against its own output yields no edits', () => {
    const text = md(...BLOCK, '', 'body');
    const once = apply(text, planReferenceEdits(text, exported('orders'), 'images'));

    expect(planReferenceEdits(once, exported('orders'), 'images')).toEqual([]);
  });

  it('adds a separating blank line when content follows the fence directly', () => {
    const text = md(...BLOCK, 'body right here');
    const result = apply(text, planReferenceEdits(text, exported('orders'), 'images'));

    expect(result).toBe(
      md(...BLOCK, '', '![orders](images/orders.svg#plantuml-local)', '', 'body right here')
    );
  });

  it('inserts at end of file without trailing padding', () => {
    const text = md(...BLOCK);
    const result = apply(text, planReferenceEdits(text, exported('orders'), 'images'));

    expect(result).toBe(md(...BLOCK, '', '![orders](images/orders.svg#plantuml-local)'));
  });

  it('rewrites a managed line whose name or directory moved', () => {
    // The block was renamed after the reference was inserted.
    const text = md(...BLOCK, '', '![old-name](images/old-name.svg#plantuml-local)');
    const edits = planReferenceEdits(text, exported('orders'), 'images');

    expect(edits).toEqual([
      {
        kind: 'replace-line',
        line: 6,
        text: '![orders](images/orders.svg#plantuml-local)',
      },
    ]);
  });

  it('rewrites managed lines when the export directory changes', () => {
    const text = md(...BLOCK, '', '![orders](images/orders.svg#plantuml-local)');
    const edits = planReferenceEdits(text, exported('orders'), 'diagrams/out');

    expect(apply(text, edits)).toContain('![orders](diagrams/out/orders.svg#plantuml-local)');
  });

  it.each([
    ['my images', 'my%20images'],
    ['images', './drafts/../images'],
    ['A&B', 'A&amp;B'],
    ['A&B', 'A&B'],
    ['A(B)', 'A\\(B\\)'],
    ['図', '%E5%9B%B3'],
  ])('recognizes a hand-written path to %s spelled %s as the Markdown reader does', (directory, written) => {
    const text = md(...BLOCK, '', '![author](' + written + '/orders.svg "Title")');
    const image = new MarkdownIt().parse(text, {}).flatMap((token) => token.children ?? []).find((token) => token.type === 'image');
    const url = new URL(image!.attrGet('src')!, 'https://example.org/docs/');
    expect(decodeURIComponent(url.pathname)).toBe('/docs/' + directory + '/orders.svg');
    expect(planReferenceEdits(text, exported('orders'), directory)).toEqual([]);
  });

  it.each([
    ['my%20images', 'my%20images'],
    ['A&amp;B', 'A&amp;B'],
    ['images', '../images'],
    ['images', 'https://example.org/images'],
    ['images', '/images'],
    ['images', 'images?copy'],
  ])('distinguishes %s from the destination %s', (directory, written) => {
    const text = md(...BLOCK, '', '![other](' + written + '/orders.svg)');
    expect(planReferenceEdits(text, exported('orders'), directory)).toHaveLength(1);
  });

  it('leaves a hand-written reference to the same file alone', () => {
    // No marker, but it already shows this very diagram; inserting a
    // managed line above it would render the image twice on GitHub.
    const text = md(...BLOCK, '', '![my caption](images/orders.svg)');

    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
  });

  it('does not treat an inline image inside prose as the reference', () => {
    const text = md(...BLOCK, '', 'see ![orders](images/orders.svg#plantuml-local) inline');
    const edits = planReferenceEdits(text, exported('orders'), 'images');

    expect(edits).toHaveLength(1);
    expect(edits[0]?.kind).toBe('insert-after');
  });

  it('only references blocks that were actually exported', () => {
    const text = md(...BLOCK, '', '```plantuml failed', 'x', '```');

    const edits = planReferenceEdits(text, exported('orders'), 'images');
    expect(edits).toHaveLength(1);
    expect(apply(text, edits)).not.toContain('failed.svg');
  });

  it('handles adjacent blocks, inserting between the fences', () => {
    const text = md('```plantuml one', 'a', '```', '```plantuml two', 'b', '```');
    const result = apply(text, planReferenceEdits(text, exported('one', 'two'), 'images'));

    expect(result).toBe(
      md(
        '```plantuml one',
        'a',
        '```',
        '',
        '![one](images/one.svg#plantuml-local)',
        '',
        '```plantuml two',
        'b',
        '```',
        '',
        '![two](images/two.svg#plantuml-local)'
      )
    );
  });

  it('uses the angle-bracket form when the path contains spaces', () => {
    const text = md(...BLOCK);
    const result = apply(text, planReferenceEdits(text, exported('orders'), 'my diagrams'));

    // CommonMark cannot parse a bare destination containing spaces.
    expect(result).toContain('![orders](<my diagrams/orders.svg#plantuml-local>)');
  });

  it('recognises its own angle-bracket form when re-planning', () => {
    const text = md(...BLOCK, '', '![orders](<my diagrams/orders.svg#plantuml-local>)');

    expect(planReferenceEdits(text, exported('orders'), 'my diagrams')).toEqual([]);
  });

  describe('a description written in place of the name', () => {
    const planned = (line: string, directory = 'images'): string => {
      const text = md(...BLOCK, '', line);
      return apply(text, planReferenceEdits(text, exported('orders'), directory)).split('\n').slice(6).join('\n');
    };

    it('is left as written while the link leads to the exported file', () => {
      for (const line of [
        '![How an order is placed](images/orders.svg#plantuml-local)',
        '![](images/orders.svg#plantuml-local)',
        '![How an order is placed](images/orders.svg#plantuml-local "Placing an order")',
        "![Orders](images/orders.svg#plantuml-local 'Placing an order')",
        '![Orders](images/orders.svg#plantuml-local (Placing an order))',
        '![Order [API] flow](images/orders.svg#plantuml-local)',
        '![Order \\[API flow](images/orders.svg#plantuml-local)',
        '![Orders](<images/orders.svg#plantuml-local> "Placing an order")  ',
      ]) {
        const text = md(...BLOCK, '', line);
        expect(planReferenceEdits(text, exported('orders'), 'images'), line).toEqual([]);
      }
    });

    it('stays when the diagram is renamed or the folder changes, with its title and the rest of the line', () => {
      expect(planned('![How an order is placed](images/old-name.svg#plantuml-local)')).toBe(
        '![How an order is placed](images/orders.svg#plantuml-local)'
      );
      expect(planned('  ![Order \\[API\\] flow](images/orders.svg#plantuml-local "Placing an order")  ', 'out')).toBe(
        '  ![Order \\[API\\] flow](out/orders.svg#plantuml-local "Placing an order")  '
      );
      expect(planned('![](images/orders.svg#plantuml-local)', 'out')).toBe('![](out/orders.svg#plantuml-local)');
      // The angle brackets come and go with what the path needs.
      expect(planned('![Orders](images/orders.svg#plantuml-local "Placing an order")', 'my diagrams')).toBe(
        '![Orders](<my diagrams/orders.svg#plantuml-local> "Placing an order")'
      );
      expect(planned('![Orders](<my diagrams/orders.svg#plantuml-local> "Placing an order")', 'images')).toBe(
        '![Orders](images/orders.svg#plantuml-local "Placing an order")'
      );
    });

    it('follows the diagram only while it is the name the export wrote', () => {
      expect(planned('![old-name](images/old-name.svg#plantuml-local "Placing an order")')).toBe(
        '![orders](images/orders.svg#plantuml-local "Placing an order")'
      );
      // Another diagram's name is a description like any other.
      expect(planned('![billing](images/old-name.svg#plantuml-local)')).toBe('![billing](images/orders.svg#plantuml-local)');
    });
  });

  it('leaves a hand-written reference to the same file alone when it has a title', () => {
    const text = md(...BLOCK, '', '![my caption](images/orders.svg "Placing an order")');

    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
  });

  it.each(['Use `values[0` here', 'Use `]` here', 'See <span title="[">orders</span>', 'See [the API](v[1)'])(
    'keeps brackets inside inline markup in the description "%s" when moving a marked image',
    (alt) => {
      const caption = (path: string): string => `> ![${alt}](  <${path}#plantuml-local> "Order [API]" )`;
      const quoted = BLOCK.map((line) => `> ${line}`);
      const text = md(...quoted, '>', caption('old folder/old.svg'));
      const once = apply(text, planReferenceEdits(text, exported('orders'), 'new folder'));
      expect(once).toBe(md(...quoted, '>', caption('new folder/orders.svg')));
      expect(unreadReferences(once, exported('orders'), 'new folder')).toEqual([]);
      expect(planReferenceEdits(once, exported('orders'), 'new folder')).toEqual([]);
    }
  );

  it('does not duplicate a hand-written image with a closing bracket in inline code', () => {
    const text = md(...BLOCK, '', '![Read `]`](images/orders.svg "Order")');
    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
  });

  it.each([
    '![Order][drawing]',
    '![drawing][]',
    '![drawing]',
    '![Order\nflow](images/orders.svg)',
    '![Order](images/orders.svg\n"Title")',
  ])('does not duplicate a hand-written image spanning lines or using a definition: %s', (image) => {
    const text = md(...BLOCK, '', image, '', '[drawing]: images/orders.svg "Title"');
    const rendered = new MarkdownIt().parse(text, {}).flatMap((token) => token.children ?? []);
    expect(rendered.map((token) => token.attrGet('src'))).toEqual(['images/orders.svg']);
    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
  });

  it('recognises a reference on its own line even if the paragraph continues', () => {
    const text = md(...BLOCK, '', '![Order][drawing]', 'Next line.', '', '[drawing]: images/orders.svg');
    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
  });

  it.each([
    ['a reference definition', '![Order][drawing]', '[drawing]: images/orders.svg#plantuml-local'],
    ['a definition named after the description', '![orders]', '[orders]: ./images/orders.svg#plantuml-local "Orders"'],
    ['a definition with the marker escaped', '![Order][drawing]', '[drawing]: images/orders.svg&#35;plantuml-local'],
  ])('leaves a marked image that leads to the file through %s alone', (_what, image, definition) => {
    const text = md(...BLOCK, '', image, '', definition);
    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
    expect(unreadReferences(text, exported('orders'), 'images')).toEqual([]);
  });

  it('adds no second reference where a definition leads a marked image to another file, and names its line', () => {
    for (const target of ['old/orders.svg#plantuml-local', 'images/former-name.svg#plantuml-local', 'images/orders.svg?raw#plantuml-local']) {
      const text = md(...BLOCK, '', '![Order][drawing]', '', `[drawing]: ${target}`);
      expect(planReferenceEdits(text, exported('orders'), 'images'), target).toEqual([]);
      expect(unreadReferences(text, exported('orders'), 'images'), target).toEqual([6]);
    }
  });

  it.each(['&#35;plantuml-local', '&#x23;plantuml-local', '&num;plantuml-local', '\\#plantuml-local', '#plantuml&#45;local', '#plantuml\\-local'])(
    'knows its marker spelled %s, as the Markdown reader does',
    (marker) => {
      const text = md(...BLOCK, '', `![orders](old/orders.svg${marker} "Title")`);
      const image = new MarkdownIt().parse(text, {}).flatMap((token) => token.children ?? []).find((token) => token.type === 'image');
      expect(image?.attrGet('src')).toBe('old/orders.svg#plantuml-local');

      const moved = apply(text, planReferenceEdits(text, exported('orders'), 'images'));
      expect(moved).toBe(md(...BLOCK, '', '![orders](images/orders.svg#plantuml-local "Title")'));
      // The name the export wrote is told from a description all the same.
      const renamed = text.replace('```plantuml orders', '```plantuml bookings');
      expect(apply(renamed, planReferenceEdits(renamed, exported('bookings'), 'images'))).toContain('![bookings](images/bookings.svg#plantuml-local "Title")');

      const captioned = text.replace('"Title")', ') and more');
      expect(planReferenceEdits(captioned, exported('orders'), 'images')).toEqual([]);
      expect(unreadReferences(captioned, exported('orders'), 'images')).toEqual([6]);
    }
  );

  it('uses the destination of a reference definition without decoding Markdown twice', () => {
    const text = md(...BLOCK, '', '![Order][drawing]', '', '[drawing]: A&amp;amp;B/orders.svg');
    expect(planReferenceEdits(text, exported('orders'), 'A&amp;B')).toEqual([]);
    expect(planReferenceEdits(text, exported('orders'), 'A&B')).toHaveLength(1);
    expect(planReferenceEdits(text, exported('orders'), 'images')).toHaveLength(1);
  });

  it('does not treat prose after an image as a marked destination', () => {
    const text = md(...BLOCK, '', '![`[`](manual.svg) ](images/old.svg#plantuml-local)');
    expect(planReferenceEdits(text, exported('orders'), 'images')).toEqual([]);
    expect(unreadReferences(text, exported('orders'), 'images')).toEqual([6]);
  });

  it('adds no second reference where a marked one cannot be read', () => {
    for (const lines of [
      ['![orders](images/orders.svg#plantuml-local) and more'],
      ['![orders](images/orders.svg#plantuml-local'],
      ['![orders](images/orders.svg#plantuml-local "Placing an order)'],
      ['![How an order', 'is placed](images/orders.svg#plantuml-local)'],
    ]) {
      const text = md(...BLOCK, '', ...lines, '', 'after');
      expect(planReferenceEdits(text, exported('orders'), 'images'), lines[0]).toEqual([]);
      expect(unreadReferences(text, exported('orders'), 'images'), lines[0]).toEqual([6]);
    }
  });

  describe('inside block quotes and list items', () => {
    /** The image's place in the parsed document: the containers around it. */
    function containersOfImage(text: string, name: string): string[] {
      const stack: string[] = [];
      for (const token of new MarkdownIt().parse(text, {})) {
        if (token.type === 'blockquote_open' || token.type === 'list_item_open') {
          stack.push(token.type);
        } else if (token.type === 'blockquote_close' || token.type === 'list_item_close') {
          stack.pop();
        } else if ((token.children ?? []).some((child) => child.type === 'image' && (child.attrGet('src') ?? '').includes(`${name}.svg`))) {
          return [...stack];
        }
      }
      throw new Error(`no image for ${name}`);
    }

    it.each([
      ['a block quote', md('> ```plantuml q', '> @startuml', '> @enduml', '> ```', '> more of the quote'), 'q', ['blockquote_open']],
      ['a list item', md('- item', '', '  ```plantuml l', '  @startuml', '  @enduml', '  ```', '- next'), 'l', ['list_item_open']],
      ['a nested list item', md('1. item', '', '    ```plantuml n', '    @startuml', '    @enduml', '    ```'), 'n', ['list_item_open']],
      ['a list item in a block quote', md('> - ```plantuml b', '>   @startuml', '>   ```'), 'b', ['blockquote_open', 'list_item_open']],
    ])('puts the reference inside %s, once', (_where, text, name, containers) => {
      const once = apply(text, planReferenceEdits(text, exported(name), 'images'));
      expect(containersOfImage(once, name)).toEqual(containers);
      expect(planReferenceEdits(once, exported(name), 'images')).toEqual([]);
    });

    it.each([5, 6, 7, 8])('finds an existing image with %i spaces before a nested quote', (width) => {
      const prefix = ' '.repeat(width) + '> ';
      const fence = md('100. > ~~~plantuml q', '     > A -> B', '     > ~~~', '     >');
      const text = md(fence, prefix + '![Caption](images/q.svg#plantuml-local "Title")');
      expect(containersOfImage(text, 'q')).toEqual(['list_item_open', 'blockquote_open']);
      const [block] = findPlantUmlBlocks(text);
      expect(managedReferenceOf(text.split('\n'), block!)).toEqual({
        line: 4, alt: 'Caption', target: 'images/q.svg#plantuml-local', path: 'images/q.svg',
      });
      expect(planReferenceEdits(text, exported('q'), 'images')).toEqual([]);
      const moved = apply(text, planReferenceEdits(text, exported('q'), 'pictures'));
      expect(moved).toBe(text.replace('images/q.svg', 'pictures/q.svg'));
      expect(planReferenceEdits(moved, exported('q'), 'pictures')).toEqual([]);
      const manual = md(fence, prefix + '![Caption](images/q.svg "Title")');
      expect(planReferenceEdits(manual, exported('q'), 'images')).toEqual([]);
      const split = md(fence, prefix + '![Caption', '       > continued](images/q.svg#plantuml-local)');
      expect(planReferenceEdits(split, exported('q'), 'images')).toEqual([]);
      expect(unreadReferences(split, exported('q'), 'images')).toEqual([4]);
    });

    it('does not reach across a reference definition omitted from the paragraph tokens', () => {
      const example = '![Example](other/example.svg#plantuml-local)';
      const text = md(...BLOCK, '', '[manual]: ./manual.md', '', example);
      const [block] = findPlantUmlBlocks(text);
      expect(managedReferenceOf(text.split('\n'), block!)).toBeNull();
      const once = apply(text, planReferenceEdits(text, exported('orders'), 'images'));
      expect(once.endsWith(md('[manual]: ./manual.md', '', example))).toBe(true);
      expect(planReferenceEdits(once, exported('orders'), 'images')).toEqual([]);
    });

    it('leaves an image in a separate quote outside the list alone', () => {
      const outside = '> ![Example](other/example.svg#plantuml-local)';
      const text = md('100. > ~~~plantuml q', '     > A -> B', '     > ~~~', '     >', outside);
      expect(containersOfImage(text, 'example')).toEqual(['blockquote_open']);
      const [block] = findPlantUmlBlocks(text);
      expect(managedReferenceOf(text.split('\n'), block!)).toBeNull();
      const once = apply(text, planReferenceEdits(text, exported('q'), 'images'));
      expect(once.endsWith(outside)).toBe(true);
      expect(containersOfImage(once, 'q')).toEqual(['list_item_open', 'blockquote_open']);
      expect(containersOfImage(once, 'example')).toEqual(['blockquote_open']);
      expect(planReferenceEdits(once, exported('q'), 'images')).toEqual([]);
    });

    it.each(['    ', '\t'])('preserves an image example in indented code starting with %j', (prefix) => {
      const example = prefix + '![Example](other/example.svg#plantuml-local)';
      const text = md(...BLOCK, '', example);
      expect(new MarkdownIt().parse(text, {}).some((token) => token.type === 'code_block')).toBe(true);
      const [block] = findPlantUmlBlocks(text);
      expect(managedReferenceOf(text.split('\n'), block!)).toBeNull();
      const once = apply(text, planReferenceEdits(text, exported('orders'), 'images'));
      expect(once.endsWith(example)).toBe(true);
      expect(containersOfImage(once, 'orders')).toEqual([]);
      expect(planReferenceEdits(once, exported('orders'), 'images')).toEqual([]);
    });

    it('updates a link exactly once in a quote inside a deeply indented list', () => {
      const text = md('100. item', '', '     > ~~~plantuml nested', '     > A -> B', '     > ~~~');
      const once = apply(text, planReferenceEdits(text, exported('nested'), 'images'));
      expect(containersOfImage(once, 'nested')).toEqual(['list_item_open', 'blockquote_open']);
      expect(planReferenceEdits(once, exported('nested'), 'images')).toEqual([]);
      const moved = apply(once, planReferenceEdits(once, exported('nested'), 'new'));
      expect(moved).toBe(once.replace('images/nested.svg', 'new/nested.svg'));
    });

    it('keeps the quote marker on the blank lines it adds', () => {
      const text = md('> ```plantuml q', '> @startuml', '> ```', '> after');
      expect(apply(text, planReferenceEdits(text, exported('q'), 'images'))).toBe(
        md('> ```plantuml q', '> @startuml', '> ```', '>', '> ![q](images/q.svg#plantuml-local)', '>', '> after')
      );
    });

    it('recognises a reference an earlier version put at the start of the line', () => {
      const text = md('- item', '', '  ```plantuml l', '  @startuml', '  ```', '', '![l](images/l.svg#plantuml-local)');
      expect(planReferenceEdits(text, exported('l'), 'images')).toEqual([]);
    });

    it('keeps a paragraph right after the quote out of it', () => {
      const text = md('> ```plantuml q', '> @startuml', '> ```', 'text');
      const once = apply(text, planReferenceEdits(text, exported('q'), 'images'));
      expect(once).toBe(md('> ```plantuml q', '> @startuml', '> ```', '>', '> ![q](images/q.svg#plantuml-local)', '', 'text'));
      const quoted = new MarkdownIt().parse(once, {}).findIndex((token) => token.type === 'blockquote_close');
      const paragraph = new MarkdownIt().parse(once, {}).findIndex((token) => token.content === 'text');
      expect(paragraph).toBeGreaterThan(quoted);
      expect(planReferenceEdits(once, exported('q'), 'images')).toEqual([]);
    });

    it.each([
      ['> > ', '> text', '> >', '>'],
      ['> > ', '>text', '> >', '>'],
      ['> - > ', '>   text', '>   >', '>'],
      ['> > ', 'text', '> >', ''],
    ])('keeps a quote around the one a block is in in one piece: %j before %j', (lead, next, inner, outer) => {
      const container = lead.replace('-', ' ');
      const text = md(`${lead}\`\`\`plantuml q`, `${container}A -> B`, `${container}\`\`\``, next);
      const once = apply(text, planReferenceEdits(text, exported('q'), 'images'));
      expect(once.split('\n').slice(3)).toEqual([inner, `${container}![q](images/q.svg#plantuml-local)`, outer, next]);
      const quotes = (source: string): number => new MarkdownIt().parse(source, {}).filter(({ type }) => type === 'blockquote_open').length;
      expect(quotes(once)).toBe(quotes(text));
      expect(planReferenceEdits(once, exported('q'), 'images')).toEqual([]);
    });

    it('does not take a line outside the quote as the slot', () => {
      const text = md('> ```plantuml q', '> @startuml', '> ```', '', '![q](images/q.svg#plantuml-local)');
      const once = apply(text, planReferenceEdits(text, exported('q'), 'images'));
      expect(containersOfImage(once, 'q')).toEqual(['blockquote_open']);
    });
  });

  it('gives an unclosed fence no reference, since a line after it would be code', () => {
    expect(planReferenceEdits(md('~~~plantuml open', 'A -> B', '    ~~~'), exported('open'), 'images')).toEqual([]);
    expect(planReferenceEdits(md('```plantuml open', '@startuml', 'A -> B'), exported('open'), 'images')).toEqual([]);
    expect(planReferenceEdits(md('> ```plantuml open', '> @startuml', '> A -> B', '>'), exported('open'), 'images')).toEqual([]);
  });

  it('writes next to the document when the directory is "."', () => {
    const text = md(...BLOCK);
    const result = apply(text, planReferenceEdits(text, exported('orders'), '.'));

    expect(result).toContain('![orders](orders.svg#plantuml-local)');
  });
});

describe('managedReferenceOf', () => {
  /** The marked reference of the first block of `text`. */
  function referenceOf(text: string): ReturnType<typeof managedReferenceOf> {
    const [block] = findPlantUmlBlocks(text);
    return managedReferenceOf(text.split('\n'), block!);
  }

  it('finds the line the export wrote, with its alt text and its target as written', () => {
    expect(referenceOf(md(...BLOCK, '', '![orders](images/orders.svg#plantuml-local)', '', 'after'))).toEqual({
      line: 6,
      alt: 'orders',
      target: 'images/orders.svg#plantuml-local',
      path: 'images/orders.svg',
    });
  });

  it('finds a marked image whose target is in a reference definition, or whose description runs over lines', () => {
    expect(referenceOf(md(...BLOCK, '', '![Order][drawing]', '', '[drawing]: my%20images/orders.svg&#35;plantuml-local'))).toEqual({
      line: 6,
      target: 'my%20images/orders.svg#plantuml-local',
      path: 'my images/orders.svg',
    });
    expect(referenceOf(md(...BLOCK, '', '![How an order', 'is placed](images/orders.svg#plantuml-local)'))).toEqual({
      line: 6,
      target: 'images/orders.svg#plantuml-local',
      path: 'images/orders.svg',
    });
    expect(referenceOf(md(...BLOCK, '', '![Order][drawing]', '', '[drawing]: images/orders.svg'))).toBeNull();
  });

  it('reads the angle-bracket form and a line a block quote holds', () => {
    expect(referenceOf(md(...BLOCK, '', '![orders](<my diagrams/orders.svg#plantuml-local>)'))).toMatchObject({
      target: 'my diagrams/orders.svg#plantuml-local',
    });
    expect(referenceOf(md('> ```plantuml q', '> @startuml', '> ```', '>', '> ![renamed](images/q.png#plantuml-local)'))).toEqual({
      line: 4,
      alt: 'renamed',
      target: 'images/q.png#plantuml-local',
      path: 'images/q.png',
    });
  });

  it('reads a description with brackets in it and a title after the target, each as written', () => {
    expect(
      referenceOf(md(...BLOCK, '', '  ![Order \\[API\\] [v2] flow](<my diagrams/orders.svg#plantuml-local> "Placing an order")'))
    ).toEqual({
      line: 6,
      alt: 'Order \\[API\\] [v2] flow',
      target: 'my diagrams/orders.svg#plantuml-local',
      path: 'my diagrams/orders.svg',
    });
  });

  it('reads a line as the Markdown parser does: the same description and target, or no image that is the whole line', () => {
    /** What the parser makes of a line that is one image and nothing else: its description as written, and where it leads. */
    function parsed(line: string): { alt: string; target: string } | null {
      const children = new MarkdownIt().parseInline(line.trim(), {})[0]?.children ?? [];
      const [image] = children;
      return children.length === 1 && image?.type === 'image'
        ? { alt: image.content, target: decodeURI(image.attrGet('src') ?? '') }
        : null;
    }
    const lines = [
      '![orders](images/orders.svg#plantuml-local)',
      '  ![orders](  images/orders.svg#plantuml-local  )  ',
      '![](images/orders.svg#plantuml-local)',
      '![Order [API] flow](images/orders.svg#plantuml-local)',
      '![Order \\[API flow](images/orders.svg#plantuml-local)',
      '![How *an order* is `placed`](images/orders.svg#plantuml-local)',
      '![Orders, with ![a mark](mark.png) and [a link](other.md)](images/orders.svg#plantuml-local)',
      '![Orders](images/orders.svg#plantuml-local "Placing an order")',
      '![Orders](images/orders.svg#plantuml-local "Placing \\"an\\" order (again)")',
      "![Orders](images/orders.svg#plantuml-local 'Placing an order')",
      '![Orders](images/orders.svg#plantuml-local (Placing an order))',
      '![Orders](<my diagrams/orders.svg#plantuml-local>)',
      '![Orders](<my diagrams/orders.svg#plantuml-local> "Placing an order")',
      '![Orders](images/or(de)rs.svg#plantuml-local)',
      // Not one image on a line of its own.
      '![Orders](images/orders.svg#plantuml-local) and more',
      '![Orders](images/orders.svg#plantuml-local',
      '![Orders](images/orders.svg#plantuml-local "Placing an order)',
      '![Orders](<images/orders.svg#plantuml-local "Placing an order")',
      '![Order [API flow](images/orders.svg#plantuml-local)',
      '![Orders](images/orders.svg#plantuml-local (Placing (an) order))',
      '![Orders] (images/orders.svg#plantuml-local)',
    ];

    for (const line of lines) {
      const read = referenceOf(md(...BLOCK, '', line));
      expect(read === null ? null : { alt: read.alt, target: read.target }, line).toEqual(parsed(line));
    }
    expect(lines.filter((line) => parsed(line) !== null)).toHaveLength(14);
  });

  it('takes no reference written by hand, inline in prose, past other text, outside the container, or after an unclosed fence', () => {
    expect(referenceOf(md(...BLOCK, '', '![my caption](images/orders.svg)'))).toBeNull();
    expect(referenceOf(md(...BLOCK, '', 'see ![orders](images/orders.svg#plantuml-local) inline'))).toBeNull();
    expect(referenceOf(md(...BLOCK, 'prose', '![orders](images/orders.svg#plantuml-local)'))).toBeNull();
    expect(referenceOf(md('> ```plantuml q', '> @startuml', '> ```', '', '![q](images/q.svg#plantuml-local)'))).toBeNull();
    expect(referenceOf(md(...BLOCK))).toBeNull();
    expect(referenceOf(md('```plantuml open', '@startuml', '', '![open](images/open.svg#plantuml-local)'))).toBeNull();
    // A fence the end of its quote closes, and a quote after it.
    expect(referenceOf(md('> ```plantuml q', '> @startuml', '', '> ![q](images/q.svg#plantuml-local)'))).toBeNull();
  });
});

describe('unreadReferences', () => {
  it('names no line the plan reads, writes or passes over', () => {
    for (const lines of [
      [],
      ['![orders](images/orders.svg#plantuml-local)'],
      ['![my caption](images/orders.svg)'],
      ['see ![orders](images/orders.svg#plantuml-local) inline'],
      ['![a photo](photos/desk.png) of the desk'],
      ['Prose about #plantuml-local.'],
    ]) {
      expect(unreadReferences(md(...BLOCK, '', ...lines), exported('orders'), 'images'), lines[0]).toEqual([]);
    }
  });

  it('names the line of a marked reference it cannot read, for the exported diagrams only, where its container holds it', () => {
    const broken = '![orders](images/orders.svg#plantuml-local) and more';

    expect(unreadReferences(md(...BLOCK, '', broken), exported('orders'), 'images')).toEqual([6]);
    expect(unreadReferences(md(...BLOCK, '', broken), exported('other'), 'images')).toEqual([]);
    expect(unreadReferences(md('> ```plantuml q', '> @startuml', '> ```', '>', `> ${broken}`), exported('q'), 'images')).toEqual([4]);
  });
});

describe('lineAfterEdits', () => {
  // A reference inserted with a separating blank line (content follows the
  // fence), a block that failed and gets none, a managed line rewritten in
  // place, and a reference inserted at the end of the file.
  const text = md(
    '# doc',
    ...BLOCK,
    'prose right after the fence',
    '',
    '```plantuml failed',
    '@startuml',
    'this is not valid ;;; [[[',
    '@enduml',
    '```',
    '',
    '```plantuml renamed',
    'A -> B',
    '```',
    '',
    '![old](images/old.svg#plantuml-local)',
    '',
    '```plantuml last',
    'A -> B',
    '```'
  );
  const edits = planReferenceEdits(text, exported('orders', 'renamed', 'last'), 'images');

  it('follows every line of the planned-from text into the edited text', () => {
    expect(edits.map((edit) => edit.kind)).toEqual(['insert-after', 'replace-line', 'insert-after']);
    const before = text.split('\n');
    const after = apply(text, edits).split('\n');

    for (const [index, content] of before.entries()) {
      const replaced = edits.find((edit) => edit.kind === 'replace-line' && edit.line === index);
      const moved = lineAfterEdits(edits, index + 1);
      expect(after[moved - 1], `line ${String(index + 1)}`).toBe(replaced?.text ?? content);
    }
  });

  it('moves a failed block down by the lines inserted above it', () => {
    const broken = text.split('\n').indexOf('this is not valid ;;; [[[') + 1;

    // The reference after `orders`, its blank line, and the blank line
    // that separates it from the prose.
    expect(lineAfterEdits(edits, broken)).toBe(broken + 3);
    expect(lineAfterEdits([], broken)).toBe(broken);
  });
});
