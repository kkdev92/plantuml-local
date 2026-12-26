import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';

import { findPlantUmlBlocks } from '../../src/document/blocks';
import { managedReferenceOf, planReferenceEdits } from '../../src/export/references';
import { TEMPLATES } from '../../src/language/completion';
import { templatePlace } from '../../src/language/templates';

const { kind, diagram } = TEMPLATES[0]!;
const fenced = `\`\`\`plantuml \${1:${kind}-diagram}\n${diagram}\n\`\`\``;
const markdown = (text: string, line: number): ReturnType<typeof templatePlace> =>
  templatePlace(text, line, false, kind, diagram);
const plantUml = (text: string, line: number): ReturnType<typeof templatePlace> =>
  templatePlace(text, line, true, kind, diagram);

describe('templatePlace in a Markdown document', () => {
  function insert(text: string, line: number): string {
    const edit = markdown(text, line);
    if (edit.kind === 'refused') {
      throw new Error('Expected a template');
    }
    const rows = text.split('\n');
    const original = rows[edit.line]!;
    const snippet = edit.text.replace(/\$\{\d+:([^}]+)\}/g, '$1');
    rows[edit.line] = original.slice(0, edit.character) + snippet + original.slice(edit.character);
    return rows.join('\n');
  }

  it.each([1, 2, 3])('keeps an exported image with its diagram when inserting from line %i', (cursor) => {
    const image = '![Order flow](images/orders.svg#plantuml-local "Keep this")';
    const text = ['~~~plantuml orders', 'A -> B', '~~~', '', image].join('\n');
    const result = insert(text, cursor);
    const blocks = findPlantUmlBlocks(result);
    expect(blocks.map((block) => block.name)).toEqual(['orders', 'sequence-diagram']);
    expect(managedReferenceOf(result.split('\n'), blocks[0]!)).toEqual({
      line: 4, alt: 'Order flow', target: 'images/orders.svg#plantuml-local', path: 'images/orders.svg',
    });
    expect(result.startsWith(text)).toBe(true);
    expect(planReferenceEdits(result, new Set(['orders', 'sequence-diagram']), 'images')).toEqual([
      expect.objectContaining({ kind: 'insert-after', line: blocks[1]!.closeLine }),
    ]);
  });

  it.each(['![Caption](images/orders.svg)', '![Long\n> caption](images/orders.svg#plantuml-local)'])(
    'preserves a quoted image paragraph %j in place',
    (image) => {
      const text = ['> ~~~plantuml orders', '> A -> B', '> ~~~', '>', '> ' + image].join('\n');
      const result = insert(text, 1);
      expect(result.startsWith(text + '\n')).toBe(true);
      expect(findPlantUmlBlocks(result)).toMatchObject([{ container: '> ' }, { container: '> ' }]);
    }
  );

  it.each([
    ['100. > Text', ['list_item_open', 'blockquote_open']],
    ['- - Text', ['list_item_open', 'list_item_open']],
    ['> 1. > Text', ['blockquote_open', 'list_item_open', 'blockquote_open']],
    ['> Quote\nlazy continuation', ['blockquote_open']],
    ['1. List\nlazy continuation', ['list_item_open']],
    ['-     example\n   more', ['list_item_open']],
    ['-     - example\n   more', ['list_item_open']],
    ['>     > example\n> more', ['blockquote_open']],
    ['- ', ['list_item_open']],
    ['-   ', ['list_item_open']],
    ['> 10.', ['blockquote_open', 'list_item_open']],
    ['100. > 1.', ['list_item_open', 'blockquote_open', 'list_item_open']],
    ['1.\t   example\n   more', ['list_item_open']],
    ['Text\n    more', []],
    ['- - > Text\n    > more', ['list_item_open', 'list_item_open', 'blockquote_open']],
  ] as const)('puts the fence in the same containers as the paragraph %j', (text, expected) => {
    const result = insert(text, text.split('\n').length - 1);
    const containers: string[] = [];
    for (const token of new MarkdownIt().parse(result, {})) {
      if (token.type === 'fence') {
        expect(containers).toEqual(expected);
        expect(token.content).toContain('@enduml');
        return;
      }
      if (token.type === 'blockquote_open' || token.type === 'list_item_open') {
        containers.push(token.type);
      } else if (token.type === 'blockquote_close' || token.type === 'list_item_close') {
        containers.pop();
      }
    }
    throw new Error('No fence in the rendered document');
  });

  it.each([
    ['    ', 0, ''],
    ['\t', 0, ''],
    ['>      ', 0, '> '],
    ['100. item\n\n     ', 2, '     '],
  ] as const)('inserts a visible diagram on the indented blank line of %j', (text, line, container) => {
    const edit = markdown(text, line);
    if (edit.kind !== 'insert') {
      throw new Error('Expected a template');
    }
    const lines = text.split('\n');
    lines[edit.line] = edit.text + (lines[edit.line] ?? '');
    expect(findPlantUmlBlocks(lines.join('\n'))).toMatchObject([{ closed: true, container }]);
  });

  it('puts a whole block on the empty line of the cursor, or on the line after its line, apart from the text', () => {
    const text = '# Title\n\nSome text\n';

    expect(markdown(text, 1)).toEqual({ kind: 'insert', line: 1, character: 0, text: `\n${fenced}\n` });
    expect(markdown(text, 2)).toEqual({ kind: 'insert', line: 3, character: 0, text: `\n${fenced}\n` });
    expect(markdown('# Title\n\n\nSome text\n', 2)).toEqual({ kind: 'insert', line: 2, character: 0, text: `${fenced}\n` });
    // After the last line, when the document does not end with a line break.
    expect(markdown('Some text', 0)).toEqual({ kind: 'insert', line: 0, character: 9, text: `\n\n${fenced}` });
  });

  it.each([
    ['a heading over its underline', 'Title\n=====\nText'],
    ['a heading of two lines', 'Long\ntitle\n---\nText'],
    ['a table', '| a | b |\n|---|---|\n| 1 | 2 |\n\nText'],
    ['a paragraph', 'One\ntwo\nthree\n\nText'],
    ['a heading in a quote', '> Title\n> ---\n> Text'],
    ['a paragraph that goes on without the marker of its list item', '1. One\ntwo\n2. Next'],
  ])('leaves %s whole', (_what, text) => {
    const read = (markdownText: string): unknown[] =>
      new MarkdownIt()
        .parse(markdownText, {})
        .filter(({ type }) => type !== 'fence')
        .map(({ type, tag, content }) => [type, tag, content]);

    text.split('\n').forEach((_line, line) => {
      const result = insert(text, line);
      expect(findPlantUmlBlocks(result), String(line)).toMatchObject([{ name: `${kind}-diagram`, closed: true }]);
      expect(read(result), String(line)).toEqual(read(text));
    });
  });

  it('keeps a template out of an HTML block, which goes on over the marker of an empty quote', () => {
    // Markdown ends such a block at an empty line, which a `>` alone is not.
    for (const [text, line] of [
      ['<div>\n>\n', 2],
      ['Text\n\n<div>\n>\n\nMore', 4],
    ] as const) {
      expect(findPlantUmlBlocks(insert(text, line)), text).toMatchObject([{ name: `${kind}-diagram`, closed: true, container: '' }]);
    }
  });

  it('keeps a template in the quote the cursor is in', () => {
    const place = markdown('> quoted\n> \n', 1);

    expect(place).toMatchObject({ kind: 'insert', line: 1, character: 0 });
    const lines = (place as { text: string }).text.split('\n').slice(0, -1);
    expect(lines.every((line) => line.startsWith('>'))).toBe(true);
    // Apart from the quoted text, by a line of the quote.
    expect(lines.slice(0, 2)).toEqual(['>', '> ```plantuml ${1:sequence-diagram}']);
  });

  it('keeps a template in the list item the cursor is in, lined up with its text', () => {
    const inItem = (prefix: string): string => fenced.replace(/^/gm, prefix);

    // On an item's first line, its marker counts as indentation.
    expect(markdown('- item\n', 0)).toEqual({ kind: 'insert', line: 1, character: 0, text: `\n${inItem('  ')}\n` });
    expect(markdown('1. one\n', 0)).toEqual({ kind: 'insert', line: 1, character: 0, text: `\n${inItem('   ')}\n` });
    expect(markdown('1. one\n   - two\n', 1)).toEqual({ kind: 'insert', line: 2, character: 0, text: `\n${inItem('     ')}\n` });
    expect(markdown('> - item\n', 0)).toEqual({ kind: 'insert', line: 1, character: 0, text: `>\n${inItem('>   ')}\n` });
    // Five spaces after the marker make the item's text code, where no diagram starts.
    expect(markdown('-     code\n', 0)).toEqual({ kind: 'refused', reason: 'elsewhere' });
  });

  it('fills an empty block with the diagram alone', () => {
    expect(markdown('```plantuml\n```\n', 0)).toEqual({ kind: 'insert', line: 1, character: 0, text: `${diagram}\n` });
    expect(markdown('```plantuml\n\n```\n', 1)).toEqual({ kind: 'insert', line: 2, character: 0, text: `${diagram}\n` });
  });

  it('goes on with a block left open on the empty last line of the document', () => {
    const inItem = diagram.replace(/^/gm, '  ');

    expect(markdown('Text\n\n```plantuml\n', 3)).toEqual({ kind: 'insert', line: 3, character: 0, text: `${diagram}\n` });
    expect(markdown('Text\r\n\r\n```plantuml\r\n\r\n', 4)).toMatchObject({ kind: 'insert', line: 4, text: `${diagram}\n` });
    expect(markdown('- ```plantuml\n', 1)).toEqual({ kind: 'insert', line: 1, character: 0, text: `${inItem}\n` });
    expect(markdown('```plantuml\nA -> B\n', 2)).toEqual({ kind: 'refused', reason: 'diagram' });
    // A quote ends at a line without its marker, and the block in it too.
    expect(markdown('> ```plantuml\n> A -> B\n', 2)).toEqual({ kind: 'insert', line: 2, character: 0, text: `\n${fenced}\n` });
    expect(markdown('```plantuml\nA -> B\n```\n', 3)).toEqual({ kind: 'insert', line: 3, character: 0, text: `\n${fenced}\n` });
  });

  it('offers a block that holds a diagram a new block after it', () => {
    expect(markdown('```plantuml\nA -> B\n```\nafter\n', 1)).toEqual({
      kind: 'after',
      line: 3,
      character: 0,
      text: `\n${fenced}\n\n`,
    });
  });

  it('refuses a block without its end, another language and an HTML comment', () => {
    expect(markdown('```plantuml\nA -> B\n', 1)).toEqual({ kind: 'refused', reason: 'diagram' });
    expect(markdown('```js\nlet a;\n```\n', 1)).toEqual({ kind: 'refused', reason: 'elsewhere' });
    expect(markdown('<!--\ncomment\n-->\n', 1)).toEqual({ kind: 'refused', reason: 'elsewhere' });
    // Left open, they go on to the empty last line of the document.
    expect(markdown('```js\nlet a;\n', 2)).toEqual({ kind: 'refused', reason: 'elsewhere' });
    expect(markdown('<!--\ncomment\n', 2)).toEqual({ kind: 'refused', reason: 'elsewhere' });
  });
});

describe('templatePlace in a PlantUML file', () => {
  const file = '@startuml\nA -> B\n@enduml\n\n@startuml\nC -> D\n@enduml\n';

  it('puts the diagram between diagrams, apart from them', () => {
    expect(plantUml(file, 3)).toEqual({ kind: 'insert', line: 3, character: 0, text: `\n${diagram}\n` });
    expect(plantUml('', 0)).toEqual({ kind: 'insert', line: 0, character: 0, text: `${diagram}\n` });
  });

  it('refuses a diagram and a comment', () => {
    expect(plantUml(file, 0)).toEqual({ kind: 'refused', reason: 'diagram' });
    expect(plantUml('A -> B : only diagram\n', 0)).toEqual({ kind: 'refused', reason: 'diagram' });
    expect(plantUml('A -> B : only diagram\n', 1)).toEqual({ kind: 'refused', reason: 'diagram' });
    expect(plantUml(file, 1)).toEqual({ kind: 'refused', reason: 'diagram' });
    expect(plantUml("' a comment\n", 0)).toEqual({ kind: 'refused', reason: 'elsewhere' });
  });
});
