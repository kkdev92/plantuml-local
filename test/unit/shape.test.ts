import { describe, expect, it } from 'vitest';

import { diagramShape, forEachCodeLine } from '../../src/core/shape';

const md = (...lines: string[]): string => lines.join('\n');
/** The same lines with a lone CR as the line ending, as a classic Mac OS file has. */
const cr = (...lines: string[]): string => lines.join(String.fromCharCode(13));

describe('diagramShape', () => {
  it.each([
    ['!define BREAK newpage', 'BREAK'],
    ['!define BREAK @newpage: Next', 'BREAK'],
    ['!$cut = "newpage"', '$cut'],
    ['!$cut = "new" + "page"', '$cut'],
    ['!local $cut = "@"+"NEW"+"PAGE"', '$cut: Next'],
    ['!$cut = "@newpage"', '$cut: Next'],
  ])('marks the use of a page break given by %s', (definition, use) => {
    const text = md('@startuml', definition, 'A -> B : first', use, 'B -> A : second', '@enduml');
    expect(diagramShape(text)).toEqual({ kind: 'pages', line: 3 });
  });

  it('distinguishes a page break from an unused value, a message and an inactive line', () => {
    for (const body of [
      ['!if 0', 'newpage', '!endif'],
      ['!if 0', '!if 1', 'newpage', '!endif', '!endif'],
      ['!define NEXT newpage', 'A -> B : NEXT'],
      ['!define NEXT newpage', 'NEXT -> B : text'],
      ['!$next = "newpage"', '!$next = "Alice"', '$next -> B'],
      ['!$cut = "new"+"page"', 'A -> B : $cut'],
      ['!$cut = "new"+"page"', 'note over A', '$cut', 'end note'],
      ['!$cut = "new"+"page"', '!if 0', '$cut', '!endif'],
      ['!$cut = "new"+"page2"', '$cut -> B'],
      ['!$cut = "new" + $suffix + "page"', '$cut'],
      ['!define NEXT newpage', 'note over A', 'NEXT', 'end note'],
      ['ignore newpage', '!define NEXT newpage', 'NEXT'],
    ]) {
      const text = md('@startuml', ...body, 'A -> B : still here', '@enduml');
      expect(diagramShape(text), text).toMatchObject({ kind: 'drawable', source: text });
    }
    expect(diagramShape(md('!if 0', '!else', 'newpage', '!endif'))).toEqual({ kind: 'pages', line: 2 });
    expect(diagramShape(md('!if false', 'newpage', '!endif'))).toEqual({ kind: 'pages', line: 1 });
  });

  it('passes a single diagram through unchanged', () => {
    const source = md('@startuml', 'Alice -> Bob', '@enduml');
    expect(diagramShape(source)).toEqual({ kind: 'drawable', source, addedEnd: null, startLine: 0, before: null });
  });

  it('passes a block without start or end lines through, as before', () => {
    const source = 'Alice -> Bob';
    expect(diagramShape(source)).toEqual({ kind: 'drawable', source, addedEnd: null, startLine: null, before: null });
  });

  it('tells a block holding two diagrams, at the second start line', () => {
    expect(diagramShape(md('@startuml', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml'))).toEqual({
      kind: 'several',
      line: 3,
    });
  });

  it('tells the two diagrams apart however the lines end, as the engine and the editor do', () => {
    expect(diagramShape(cr('@startuml', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml'))).toEqual({
      kind: 'several',
      line: 3,
    });
  });

  it('does not count a diagram commented out, as the engine does not', () => {
    const blockComment = md('@startuml', 'A -> B', '@enduml', "/'", '@startuml', 'C -> D', '@enduml', "'/");
    const lineComments = md('@startuml', 'A -> B', '@enduml', "' @startuml", "' C -> D", "' @enduml");
    expect(diagramShape(blockComment).kind).toBe('drawable');
    expect(diagramShape(lineComments).kind).toBe('drawable');
  });

  it('tells a diagram split into pages, at the newpage line, but not newpage in a comment or as a word', () => {
    expect(diagramShape(md('@startuml', 'A -> B', 'newpage', 'C -> D', '@enduml'))).toEqual({ kind: 'pages', line: 2 });
    expect(diagramShape(md('@startuml', 'A -> B', 'newpage The second page', '@enduml'))).toEqual({
      kind: 'pages',
      line: 2,
    });
    expect(diagramShape(md('@startuml', "/'", 'newpage', "'/", 'A -> B : newpage', '@enduml')).kind).toBe(
      'drawable'
    );
  });

  it.each(['@newpage', 'newpage:Next', '  @NEWPAGE: 次', 'newpage : Second page'])(
    'spots the page break %s with or without start and end lines',
    (page) => {
      const body = md('A -> B : first', page, 'B -> A : second');
      expect(diagramShape(md('@startUML', body, '@endUML'))).toEqual({ kind: 'pages', line: 2 });
      expect(diagramShape(body)).toEqual({ kind: 'pages', line: 1 });
    }
  );

  it('lets a sequence diagram start by turning off page breaks', () => {
    const body = md("' comment", '', 'ignore newpage', 'A -> B', 'newpage', 'B -> C', '@newpage: Last', 'C -> D');
    for (const source of [body, md('@startuml', body, '@enduml')]) {
      expect(diagramShape(source)).toMatchObject({ kind: 'drawable', source });
    }
    // A command in a conditional, a note or outside the diagram may have no effect.
    for (const lines of [['!if 0', 'ignore newpage', '!endif'], ['note over A', 'ignore newpage', 'end note']]) {
      expect(diagramShape(md('@startuml', ...lines, 'newpage', '@enduml'))).toEqual({ kind: 'pages', line: 4 });
    }
    expect(diagramShape(md('ignore newpage', '@startuml', 'newpage', '@enduml'))).toEqual({ kind: 'pages', line: 2 });
    expect(diagramShape(md('@startuml', 'newpage', 'ignore newpage', '@enduml'))).toEqual({ kind: 'pages', line: 1 });
  });

  it('keeps page-like text in a diagram and disregards lines outside it', () => {
    for (const source of [
      md('@startyaml', 'newpage: Next', 'newpage : Title', '@endyaml'),
      md('@startcreole', '@newpage', '@endcreole'),
      md('newpage', '@startuml', 'A -> B', '@enduml', '@newpage'),
      md('@startuml', 'A -> B', 'newpage:', 'newpage: !!!', 'newpage2 -> C', '@enduml'),
      md('A -> B', 'note over A', '@newpage', 'end note', 'legend', 'newpage: Next', 'endlegend'),
      md('@startuml', 'note over "A:B"', 'newpage', 'end note', 'A -> B', '@enduml'),
      md('@startuml', 'title', 'newpage: Title', 'end title', 'A -> B', 'ref over A', '@newpage', 'end ref', '@enduml'),
    ]) {
      expect(diagramShape(source), source).toMatchObject({ kind: 'drawable', source });
    }
  });

  it('sees a page break after a closed comment on the same line or the one before', () => {
    const same = md('@startuml', 'A -> B', "/' a comment '/ @newpage", '@enduml');
    const next = md('@startuml', "/' a comment '/ A -> B", 'newpage', '@enduml');
    for (const source of [same, next]) {
      expect(diagramShape(source)).toEqual({ kind: 'pages', line: 2 });
    }
  });

  it('distinguishes a message from a page with an arrow in its title', () => {
    for (const line of ['newpage -> Bob : label', 'newpage <-- Alice', 'newpage -->> Bob']) {
      expect(diagramShape(md('@startuml', line, '@enduml')).kind).toBe('drawable');
    }
    for (const line of ['newpage -> next topic', 'newpage: -> Bob']) {
      expect(diagramShape(md('@startuml', line, '@enduml'))).toEqual({ kind: 'pages', line: 1 });
    }
  });

  it('adds the end line a diagram lacks, matching its start', () => {
    expect(diagramShape(md("' a title comment", '@startuml', 'A -> B'))).toEqual({
      kind: 'drawable',
      source: md("' a title comment", '@startuml', 'A -> B', '@enduml'),
      addedEnd: '@enduml',
      startLine: 1,
      before: null,
    });
    expect(diagramShape(md('@startmindmap', '* root'))).toMatchObject({ addedEnd: '@endmindmap' });
    expect(diagramShape(md('\\startuml', 'A -> B'))).toMatchObject({ addedEnd: '\\enduml' });
  });

  it('reads start, end and newpage lines in a multi-line note or legend as its text, as the engine does', () => {
    const note = md(
      '@startuml',
      'Alice -> Bob',
      'note over Alice',
      'Write a diagram as',
      '  @startuml',
      '  A -> B',
      '  @enduml',
      'end note',
      'Bob -> Alice',
      '@enduml'
    );
    expect(diagramShape(note)).toEqual({ kind: 'drawable', source: note, addedEnd: null, startLine: 0, before: null });
    expect(diagramShape(md('@startuml', 'A -> B', 'legend right', '@startuml', 'newpage', 'endlegend', '@enduml'))).toMatchObject({
      kind: 'drawable',
      addedEnd: null,
    });
    // Each way of writing a note that goes on to an end line of its own.
    for (const [first, last] of [
      ['hnote over Alice', 'endhnote'],
      ['rnote over Alice', 'end rnote'],
      ['note left of Alice #pink', '   End Note  '],
      ['& note over Bob', 'endnote'],
      ['floating note left', 'end note'],
      ['note as N1', 'end note'],
      ['note top of Foo {', '}'],
      ['legend top left', 'end legend'],
    ] as const) {
      expect(diagramShape(md('@startuml', 'Alice -> Bob', first, '@startuml', last, '@enduml')).kind, first).toBe('drawable');
    }
  });

  it('reads a note of one line as one line, so the lines after it still divide the diagrams', () => {
    for (const note of ['note over Alice : hi', 'note "floating" as N1', 'note right of Foo::bar : on a member']) {
      expect(diagramShape(md('@startuml', note, '@enduml', '@startuml', 'C -> D', '@enduml')), note).toEqual({
        kind: 'several',
        line: 3,
      });
    }
  });

  it('adds the end line a diagram lacks when its only end line is in a note', () => {
    const source = md('@startuml', 'note over Alice', '@enduml', 'end note', 'Alice -> Bob');
    expect(diagramShape(source)).toEqual({
      kind: 'drawable',
      source: `${source}\n@enduml`,
      addedEnd: '@enduml',
      startLine: 0,
      before: null,
    });
  });

  it('reads a note whose end line does not come before the next diagram as any other line', () => {
    // Left open by mistake, or not finished yet: the engine would read on
    // into the next diagram's note, taking that diagram in.
    expect(
      diagramShape(
        md('@startuml', 'note over Alice', 'unfinished', '@enduml', '@startuml', 'note over Bob', 'done', 'end note', '@enduml')
      )
    ).toEqual({ kind: 'several', line: 4 });
    expect(diagramShape(md('@startuml', 'note over Alice', '@startuml', '@enduml'))).toEqual({ kind: 'several', line: 2 });
    expect(
      diagramShape(md('@startuml', 'note over Alice', 'note over Bob', 'newpage', '@enduml', '@startuml', 'end note', '@enduml'))
    ).toEqual({ kind: 'several', line: 5 });
  });

  it('finds no note in a json or yaml diagram, whose lines are data', () => {
    expect(diagramShape(md('@startyaml', 'note', '@startuml', 'end note', '@endyaml'))).toEqual({ kind: 'several', line: 2 });
  });

  it('notes the first line above the start line, which the engine leaves out', () => {
    expect(diagramShape(md('title Before', '', '@startuml', 'A -> B', '@enduml'))).toMatchObject({
      kind: 'drawable',
      before: { line: 0, start: '@startuml' },
    });
    expect(diagramShape(md('', "' a comment", "/' a", "block '/", '!$x = 1', '@startmindmap', '* root'))).toMatchObject({
      before: { line: 4, start: '@startmindmap' },
    });
    // Blank lines and comments are nothing to leave out. Without a start line
    // the engine keeps every line, and it reads no start line with `\`.
    expect(diagramShape(md('', "' a comment", '@startuml', 'A -> B', '@enduml'))).toMatchObject({ before: null });
    expect(diagramShape(md('title Alone', 'A -> B'))).toMatchObject({ before: null });
    expect(diagramShape(md('title Before', '\\startuml', 'A -> B', '\\enduml'))).toMatchObject({ before: null });
  });
});

describe('forEachCodeLine', () => {
  it('keeps the column of the code following a leading comment', () => {
    const line = " /' note '/ A -> B";
    const seen: string[] = [];
    forEachCodeLine(md(line, 'B -> C'), (code) => {
      seen.push(code);
    });
    expect(seen).toEqual([' '.repeat(line.indexOf('A')) + 'A -> B', 'B -> C']);
  });

  it('ends a line at CR LF, at LF and at a lone CR, numbering the lines as the editor does', () => {
    const seen: [string, number][] = [];
    forEachCodeLine(['a', 'b', 'c', 'd'].join(String.fromCharCode(13, 10)) + cr('', 'e') + '\nf', (line, index) => {
      seen.push([line, index]);
    });

    expect(seen).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
      ['e', 4],
      ['f', 5],
    ]);
  });

  it('skips comment lines whatever the line ending', () => {
    const seen: string[] = [];
    forEachCodeLine(cr("' note", "/'", 'hidden', "'/", 'shown'), (line) => {
      seen.push(line);
    });

    expect(seen).toEqual(['shown']);
  });
});
