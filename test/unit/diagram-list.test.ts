import { describe, expect, it } from 'vitest';

import { listDiagrams } from '../../src/language/diagram-list';

const md = (...lines: string[]): string => lines.join(String.fromCharCode(10));

describe('listDiagrams', () => {
  it('lists each block in source order, named or not, with its fence line and what tells it apart', () => {
    const text = md(
      '# Orders',
      '',
      '```plantuml orders',
      '@startuml',
      'title Placing an order',
      'Alice -> Bob : order',
      '@enduml',
      '```',
      '',
      '## Notes',
      '',
      '> ```puml',
      '> @startuml',
      '> Carol -> Dave : quoted',
      '> @enduml',
      '> ```',
      '',
      '- item',
      '  ```plantuml',
      '  @startmindmap',
      '  * Root',
      '  @endmindmap',
      '  ```',
      ''
    );
    expect(listDiagrams(text)).toEqual([
      { name: 'orders', line: 2, kind: null, heading: 'Orders', title: 'Placing an order', summary: 'Alice -> Bob : order' },
      { name: null, line: 11, kind: null, heading: 'Notes', title: null, summary: 'Carol -> Dave : quoted' },
      { name: null, line: 18, kind: 'mindmap', heading: 'Notes', title: null, summary: '* Root' },
    ]);
  });

  it('takes the kind from the start line, and none from @startuml or a block without one', () => {
    const kinds = (source: string): string | null => listDiagrams(md('```plantuml', ...source.split('\n'), '```'))[0]?.kind ?? null;
    expect(kinds('@startjson\n{}\n@endjson')).toBe('json');
    expect(kinds('@startgantt\n[a] lasts 1 day\n@endgantt')).toBe('gantt');
    expect(kinds("' a comment\n@startsalt\n{ x }\n@endsalt")).toBe('salt');
    expect(kinds('@startuml\nA -> B\n@enduml')).toBeNull();
    expect(kinds('A -> B')).toBeNull();
    // Named by the start line, not by a line inside a comment.
    expect(kinds("/'\n@startwbs\n'/\n@startuml\nA -> B\n@enduml")).toBeNull();
  });

  it('skips a heading that is a line of a code block, and a heading in the front matter', () => {
    const text = md('---', '# not a heading', '---', '```js', '# nor this', '```', '', '```plantuml', 'A -> B', '```');
    expect(listDiagrams(text)[0]).toMatchObject({ heading: null, summary: 'A -> B' });
    const headed = md('## Real', '', '```text', '# code', '```', '', '```plantuml', 'A -> B', '```');
    expect(listDiagrams(headed)[0]?.heading).toBe('Real');
  });

  it('takes a heading as Markdown reads it', () => {
    const under = (...lines: string[]) => listDiagrams(md(...lines, '', '~~~plantuml', 'A -> B', '~~~'))[0]?.heading;
    // A mark that is part of a word ends no heading.
    expect(under('## C#')).toBe('C#');
    expect(under('## Orders ##')).toBe('Orders');
    // A line under the text makes a heading too, of one line or more.
    expect(under('# First', '', 'Orders', '======')).toBe('Orders');
    expect(under('Orders', 'and payments', '---')).toBe('Orders and payments');
    expect(under('- item', '', '  ### In an item')).toBe('In an item');
    expect(under('    # code')).toBeNull();
    expect(under('text')).toBeNull();
  });

  it('takes the title the diagram shows', () => {
    const read = (...lines: string[]) => {
      const { title, summary } = listDiagrams(md('~~~plantuml', ...lines, '~~~'))[0]!;
      return { title, summary };
    };
    expect(read('@startuml', 'title : Placing an order', 'A -> B', '@enduml')).toEqual({ title: 'Placing an order', summary: 'A -> B' });
    expect(read('@startuml', 'title "Placing an order"', 'A -> B', '@enduml')).toEqual({ title: 'Placing an order', summary: 'A -> B' });
    // Over several lines, without what a comment holds.
    const several = ['title', '  Orders', "' not this", '  and payments', 'end title', 'A -> B'];
    expect(read('@startuml', ...several, '@enduml')).toEqual({ title: 'Orders and payments', summary: 'A -> B' });
    expect(read(...several)).toEqual({ title: 'Orders and payments', summary: 'A -> B' });
    // Text of a note is no title, and a title with nothing to show is none.
    expect(read('A -> B', 'note over A', 'title of a book', 'end note')).toEqual({ title: null, summary: 'A -> B' });
    expect(read('title ""', 'A -> B')).toEqual({ title: null, summary: 'A -> B' });
    // In data, only a title line without a colon is one.
    expect(read('@startyaml', 'title: Orders', '@endyaml')).toEqual({ title: null, summary: 'title: Orders' });
    expect(read('@startjson', 'title Orders', '{}', '@endjson')).toEqual({ title: 'Orders', summary: '{}' });
  });

  it('cuts a long summary between characters', () => {
    const text = md('~~~plantuml', 'A -> B : ' + 'x'.repeat(49) + String.fromCodePoint(0x1f600) + 'yyyy', '~~~');
    expect(listDiagrams(text)[0]?.summary).toBe('A -> B : ' + 'x'.repeat(49) + '…');
    const whole = 'A -> B : ' + 'x'.repeat(51);
    expect(listDiagrams(md('~~~plantuml', whole, '~~~'))[0]?.summary).toBe(whole);
  });

  it('summarises the first source line after the start line, shortened, and none for an empty block', () => {
    const long = `Alice -> Bob : ${'x'.repeat(80)}`;
    const text = md('```plantuml', '@startuml', '', long, '@enduml', '```', '', '```plantuml', '```');
    const [first, empty] = listDiagrams(text);
    expect(first?.summary).toHaveLength(60);
    expect(first?.summary?.endsWith('…')).toBe(true);
    expect(first?.title).toBeNull();
    expect(empty).toMatchObject({ name: null, line: 7, kind: null, title: null, summary: null });
  });
});
