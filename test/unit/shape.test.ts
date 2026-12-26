import { describe, expect, it } from 'vitest';

import { diagramShape, forEachCodeLine } from '../../src/core/shape';

const md = (...lines: string[]): string => lines.join('\n');
/** The same lines with a lone CR as the line ending, as a classic Mac OS file has. */
const cr = (...lines: string[]): string => lines.join(String.fromCharCode(13));

describe('diagramShape', () => {
  it.each([
    ['ref over "A:B", B', 'end ref'],
    ['ref over A, “B:C”', 'end ref'],
    ['ref over A [[https://example.org]]', 'end ref'],
    ['note over “A:B”, B', 'end note'],
    ['note over A [[https://example.org]]', 'end note'],
  ])('distinguishes a colon in %s from the start of a one-line label', (header, close) => {
    const diagram = (...lines: string[]) => md('@startuml', 'A -> B : first', ...lines, 'B -> A : last', '@enduml');
    expect(diagramShape(diagram(header, 'newpage', close)).kind).toBe('drawable');
    expect(diagramShape(diagram(header + ' : caption', 'newpage'))).toEqual({ kind: 'pages', line: 3 });
  });

  // Each of these is drawn whole by the bundled engine.
  it.each([
    ['caption', 'end caption'],
    ['caption', 'endcaption'],
    ['note over A #pink;line:blue', 'end note'],
    ['note left of A #back:pink;line.dashed;line:blue', 'end note'],
    ['NOTE left of A #Pink|Yellow;Line:Blue', 'END NOTE'],
    ['note left of A <<warn>> #pink;line:blue', 'end note'],
    ['rnote over A #line:blue;text:red', 'endrnote'],
    ['participant B [', ']'],
    ['participant B order 10 #pink [', 'last]'],
    ['component B [first', 'last]'],
    ['node B <<api>> #pink;line:blue [', ']'],
    ['database B [[https://example.org]] [', ']'],
    ['component B [see [x] and', ']'],
    ['usecase B as "first', 'last"'],
    ['component B <<api>> as “', '”'],
    ['class Printer {', '}'],
    ['+class Printer<T extends Paper> #pink;line:blue {', '  }  '],
    ['static class "A printer" as Printer <<device>> {', '}'],
    ['enum Key{', '}'],
    ['entity Printer {', '}'],
    ['record Printer {', '}'],
    ['object Printer {', '}'],
    ['map Printer {', '}'],
  ])('reads newpage between %s and %s as text', (open, close) => {
    const diagram = (...lines: string[]) => md('@startuml', open, ...lines, '@enduml');
    expect(diagramShape(diagram('newpage', close, 'A -> B : last')).kind).toBe('drawable');
    expect(diagramShape(diagram('newPage : boolean', close, 'A -> B : last')).kind).toBe('drawable');
    // The text ends at its last line: a break after it still counts.
    expect(diagramShape(diagram('text', close, 'newpage', 'A -> B : last'))).toEqual({ kind: 'pages', line: 4 });
    // One left open is no text, as the engine draws no such diagram.
    expect(diagramShape(diagram('newpage', 'A -> B : last'))).toEqual({ kind: 'pages', line: 2 });
  });

  it.each([
    'note over A #pink;line:blue : caption',
    'note over A #pink: caption',
    'caption one line',
    'component B',
    'component B as "one line"',
    'component [B] as C',
    'component B [[https://example.org]]',
    'database B [[https://example.org{a [tip}]]',
    'class Printer { }',
    'class Printer',
    'map -> B : {',
    'object -> B : payload {',
  ])('still finds the page after the one line %s', (line) => {
    expect(diagramShape(md('@startuml', line, 'newpage', 'A -> B : last', '}', 'end note', ']', '@enduml'))).toEqual({
      kind: 'pages',
      line: 2,
    });
  });

  it('finds no page in an activity diagram, which has none: its texts run over several lines', () => {
    for (const lines of [
      ['start', ':one', 'newpage', 'two;', 'stop'],
      [':one', 'newpage', 'two;', ':three;'],
      ['start', '#pink:one', 'newpage', 'two;', 'stop'],
      ['start', ':one;', '-> to the', 'newpage', 'printer;', ':two;', 'stop'],
      ['start', 'repeat', ':one;', 'repeat while (is it', 'newpage', 'done?)', 'stop'],
      ['(*) --> "one', 'newpage', 'two" as A', 'A --> (*)'],
      ['(*top) --> "one', 'newpage', 'two" as A'],
    ]) {
      expect(diagramShape(md('@startuml', ...lines, '@enduml')).kind).toBe('drawable');
    }
    // What a use case diagram writes between colons, and a label, are neither.
    for (const line of [':User: --> (Login)', ':Main Admin: as Admin', ':User: --> (Login) : signs in;', 'A -> B : count(*)', 'start -> B : go;']) {
      expect(diagramShape(md('@startuml', line, 'newpage', line, '@enduml'))).toEqual({ kind: 'pages', line: 2 });
    }
  });

  it('reads a legend placed by a variable as text only when it is closed', () => {
    const pos = ['@startuml', '!$pos = "left"', 'legend $pos', 'newpage'];
    expect(diagramShape(md(...pos, 'end legend', '@enduml')).kind).toBe('drawable');
    expect(diagramShape(md(...pos, 'A -> B', '@enduml'))).toEqual({ kind: 'pages', line: 3 });
  });

  it('finds a break at the call site through two procedures and a literal argument', () => {
    const nested = md('!procedure $cut()', 'newpage', '!endprocedure', '!procedure $go()', '$cut()', '!endprocedure');
    expect(diagramShape(md(nested, 'A -> B', '$go()', 'B -> A'))).toEqual({ kind: 'pages', line: 7 });
    expect(diagramShape(md(nested, 'A -> B', 'B -> A')).kind).toBe('drawable');
    const argument = md('!procedure $go($x)', '$x', '!endprocedure', 'A -> B', "$go('newpage')", 'B -> A');
    expect(diagramShape(argument)).toEqual({ kind: 'pages', line: 4 });
  });

  it.each([
    ['!$cut = "newpage"', '$cut'],
    ['!define CUT newpage', 'CUT'],
    ['!define CUT() newpage', 'CUT()'],
  ])('finds a global command in a nested procedure defined after %s', (definition, command) => {
    const nested = md(definition, '!procedure $inner()', command, '!endprocedure', '!procedure $outer()', '$inner()', '!endprocedure');
    expect(diagramShape(md(nested, 'A -> B', '$outer()', 'B -> A'))).toEqual({ kind: 'pages', line: 8 });
    expect(diagramShape(md(nested, 'A -> B', 'B -> A')).kind).toBe('drawable');
  });

  // A procedure receives arguments evaluated by its caller but does not
  // inherit that caller's locals. Assignments can change an existing global.
  it.each([
    [false, '!$cut=0', '!procedure $inner()', '!if $cut', 'newpage', '!endif', '!endprocedure', '!procedure $outer()', '!local $cut = 1', '$inner()', '!endprocedure', '$outer()'],
    [true, '!$cut = "newpage"', '!procedure $inner()', '$cut', '!endprocedure', '!procedure $outer()', '!local $cut="title ok"', '$inner()', '!endprocedure', '$outer()'],
    [false, '!$cut = "newpage"', '!procedure $inner()', '!local $cut="title ok"', '$cut', '!endprocedure', '!procedure $outer()', '$inner()', '!endprocedure', '$outer()'],
    [false, '!$cut = "newpage"', '!procedure $inner($x)', '$x', '!endprocedure', '!procedure $outer()', '!local $cut = "title ok"', '$inner($cut)', '!endprocedure', '$outer()'],
    [true, '!$cut = "newpage"', '!procedure $inner($x)', '$x', '!endprocedure', '!procedure $outer()', '$inner($cut)', '!endprocedure', '$outer()'],
    [true, '!$cut="title ok"', '!procedure $inner($x)', '$x', '!endprocedure', '!procedure $outer()', '!local $cut = "newpage"', '$inner($cut)', '!endprocedure', '$outer()'],
    [true, '!procedure $go($val)', '!global $x=$val', '!endprocedure', '$go("newpage")', '$x'],
    [false, '!$cut="newpage"', '!procedure $run()', '!$cut="title hi"', '!endprocedure', '$run()', '$cut'],
    [true, '!$cut="newpage"', '!procedure $run()', '!$cut ?= "title hi"', '$cut', '!endprocedure', '$run()'],
    [true, '!$cut="newpage"', '!procedure $run()', '!local $cut ?= "title hi"', '$cut', '!endprocedure', '$run()'],
    [false, '!$cut=0', '!procedure $run($arg)', '!if $arg', 'newpage', '!endif', '!endprocedure', '$run($cut)'],
  ] as const)('resolves procedure scope (break: %s) in %s, %s, %s', (breaks, ...lines) => {
    expect(diagramShape(md('A -> B', lines.join('\n'), 'B -> A')).kind).toBe(breaks ? 'pages' : 'drawable');
  });

  it.each([
    ['note over A', 'newpage', 'end note'],
    ['title', 'newpage', 'end title'],
    ['!if $x', 'newpage', '!endif'],
  ])('keeps text and inactive arms in a procedure (%s)', (...lines) => {
    const source = md('!procedure $go($x)', ...lines, '!endprocedure', 'A -> B', '$go(0)', 'B -> A');
    expect(diagramShape(source).kind).toBe('drawable');
  });

  it('does not report a page just because a short procedure has many calls', () => {
    const source = md('!procedure $go()', 'A -> B : ' + 'x'.repeat(2048), '!endprocedure', '$go()\n'.repeat(550));
    expect(diagramShape(source).kind).toBe('drawable');
  });

  it.each([
    ['!$n=0', '!ifdef n', 'newpage', '!endif'],
    ['!n=0', '!ifdef $n', 'newpage', '!endif'],
    ['!if 2==3', '!$foo=1', '!endif', '!ifndef $foo', 'newpage', '!endif'],
    ['!$a="newpage"', '!if 1==0', '!$a="title text"', '!endif', '$a'],
    ['!procedure $go()', 'newpage', '!endprocedure', '$go()'],
    ['!procedure $go()', '!$foo=1', '!endprocedure', '!ifndef $foo', 'newpage', '!endif'],
    ['!procedure $go()', '!$foo=1', '!endprocedure', '$go()', '!ifndef $foo', 'newpage', '!endif'],
    ['!procedure $go()', '!global $foo=1', '!endprocedure', '$go()', '!ifdef $foo', 'newpage', '!endif'],
  ])('preserves a break after a declaration or condition (%s)', (...lines) => {
    expect(diagramShape(md('@startuml', 'A -> B', ...lines, 'B -> A', '@enduml')).kind).toBe('pages');
  });

  it.each([
    ['!define BREAK newpage', 'BREAK'],
    ['!define BREAK() newpage', 'BREAK()'],
    ['!define BREAK( ) newpage', 'BREAK( )'],
    ['!define BREAK() newpage\n!undef BREAK', 'BREAK()'],
    ['!define BREAK(label) newpage label', 'BREAK(Next)'],
    ['!define SHOW(cmd) cmd', 'SHOW(newpage)'],
    ["!$cut = 'newpage' /' a page '/", '$cut'],
    ['!define BREAK() @newpage', 'BREAK(): More'],
    ["!$cut = 'newpage'", '$cut'],
    ['!$cut ?= "newpage"', '$cut'],
    ['!$cut = "newpage"\n!$cut ?= "Alice"', '$cut'],
    ['!$head = "new"\n!$cut = $head + "page"', '$cut'],
    ['!$head = "new"\n!$tail = "page"\n!$cut = $head + $tail', '$cut'],
    ["!$cut = 'new' + \"page\"", '$cut'],
    ['!define BREAK @newpage: Next', 'BREAK'],
    ['!$cut = "newpage"', '$cut'],
    ['!$cut = "new" + "page"', '$cut'],
    ['!local $cut = "@"+"NEW"+"PAGE"', '$cut: Next'],
    ['!$cut = "@newpage"', '$cut: Next'],
    ['! $cut = "newpage"', '$cut'],
    ["!\t$cut ?= 'newpage'", '$cut'],
    ["! global $cut = 'newpage'", '$cut'],
  ])('marks the use of a page break given by %s', (definition, use) => {
    const text = md('@startuml', definition, 'A -> B : first', use, 'B -> A : second', '@enduml');
    expect(diagramShape(text)).toEqual({ kind: 'pages', line: definition.split('\n').length + 2 });
  });

  it.each([
    ['!if 1', '!else', 'newpage', '!endif'],
    ['!if ( 0 )', 'newpage', '!endif'],
    ['!if -2', '!else', 'newpage', '!endif'],
    ["!if 1 /' comment '/", '!else', 'newpage', '!endif'],
    ['!$flag = 0', '!if $flag', 'newpage', '!endif'],
    ['!$flag = 1', '!if $flag', '!else', 'newpage', '!endif'],
    ['!if "0"', '!else', 'newpage', '!endif'],
    ['! $n = 0', '!if $n', 'newpage', '!endif'],
    ['!define CUT newpage', '!ifdef CUT', '!else', 'newpage', '!endif'],
    ['!define CUT() newpage', '!ifndef CUT', 'newpage', '!endif'],
    ['!$n = 0', '!ifndef $n', 'newpage', '!endif'],
    ['!define CUT newpage', '!undef CUT', '!ifdef CUT', 'newpage', '!endif'],
    ['!ifdef ABSENT', 'newpage', '!endif'],
    ['!if 2==3', '!$foo=1', '!endif', '!ifdef $foo', 'newpage', '!endif'],
    ['!$foo=0', '!if foo', 'newpage', '!endif'],
    ['!$foo=1', '!if $foo==0', 'newpage', '!endif'],
    ['!$foo=0', '!if $foo!=0', 'newpage', '!endif'],
    ['!if 3<2', 'newpage', '!endif'],
    ['!procedure $go()', 'newpage', '!endprocedure'],
    ['!procedure $go()', 'newpage', '!endprocedure', '!if 0', '$go()', '!endif'],
    ['!define BREAK(label) newpage label', 'BREAK(-> B : message)'],
    ['!$cut = "newpage"', 'note over A', '!$cut = "title OK"', 'end note', '$cut'],
    ['note over A', '!if 0', 'end note', '!endif', 'newpage', 'end note'],
    ['!if 0', 'newpage', '!elseif 0', 'newpage', '!endif'],
    ['!if 0', '!elseif 1', '!elseif 1', 'newpage', '!else', 'newpage', '!endif'],
    ['!if 0', '!if 0', '!else', 'newpage', '!endif', '!endif'],
    ['!$cut = "Alice"', '!$cut ?= "newpage"', '$cut'],
    ['!$cut = "Alice"', '!if 1', '!else', '!$cut = "newpage"', '!endif', '$cut'],
    ['!define BR() newpage', 'A -> B : BR()'],
    ['!define BR() newpage', 'BR -> B'],
    ['!$cut = "new"', '!$cut = $cut + "page2"', '$cut -> B'],
  ])('keeps the diagram when the break is unused (%s)', (...lines) => {
    expect(diagramShape(md('@startuml', 'A -> B', ...lines, 'B -> A', '@enduml')).kind).toBe('drawable');
  });

  it('bounds repeated doubling and keeps checking later definitions', () => {
    const doubling = Array<string>(40).fill('!$word = $word + $word');
    const text = md('!$word = "x"', ...doubling, 'A -> B : $word', '!$cut = "newpage"', '$cut');
    expect(diagramShape(text)).toEqual({ kind: 'pages', line: 43 });
  });

  it('reads directives before deciding whether a page command lies inside a note', () => {
    expect(diagramShape(md('!if 0', 'note over A', '!endif', 'newpage', '!if 0', 'end note', '!endif')))
      .toEqual({ kind: 'pages', line: 3 });
    expect(diagramShape(md('note over A', '!$cut = "newpage"', 'end note', '$cut'))).toEqual({ kind: 'pages', line: 3 });
  });

  it('resumes after inactive branches and tracks nested choices independently', () => {
    expect(diagramShape(md('!if 0', '!elseif 0', '!else', 'newpage', '!endif'))).toEqual({ kind: 'pages', line: 3 });
    expect(diagramShape(md('!if 1', '!if 0', '!else', 'newpage', '!endif', '!endif'))).toEqual({ kind: 'pages', line: 3 });
    expect(diagramShape(md('!if 1', '!else', '!if 1', '!endif', '!endif', 'newpage'))).toEqual({ kind: 'pages', line: 5 });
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
