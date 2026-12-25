import { describe, expect, it } from 'vitest';

import { declarations, outlineOf, type Declaration } from '../../src/language/symbols';

interface Tree {
  name: string;
  detail?: string;
  keyword: string;
  lines: [number, number];
  children?: Tree[];
}

/** The declarations of a file given as lines, without the empty parts. */
function outline(lines: readonly string[]): Tree[] {
  const tree = (declared: Declaration): Tree => ({
    name: declared.name,
    ...(declared.detail === '' ? {} : { detail: declared.detail }),
    keyword: declared.keyword,
    lines: [declared.start, declared.end],
    ...(declared.children.length === 0 ? {} : { children: declared.children.map(tree) }),
  });
  return declarations(lines.join('\n')).map(tree);
}

describe('declarations', () => {
  it('lists a class after a closed leading comment', () => {
    expect(outline(["/' type '/ class Order"])).toEqual([{ name: 'Order', keyword: 'class', lines: [0, 0] }]);
  });

  it('lists each diagram, named by its id or by its start line, and not the data of a YAML one', () => {
    expect(
      outline([
        '@startuml(id=orders)',
        'participant A',
        '@enduml',
        '',
        '@startuml',
        'class B',
        '@enduml',
        '@startyaml',
        'class Foo: bar',
        '@endyaml',
      ])
    ).toEqual([
      {
        name: 'orders',
        detail: '@startuml',
        keyword: 'diagram',
        lines: [0, 2],
        children: [{ name: 'A', keyword: 'participant', lines: [1, 1] }],
      },
      { name: '@startuml', keyword: 'diagram', lines: [4, 6], children: [{ name: 'B', keyword: 'class', lines: [5, 5] }] },
      { name: '@startyaml', keyword: 'diagram', lines: [7, 9] },
    ]);
  });

  it('names a declaration by its alias, with the name the diagram shows as the detail', () => {
    expect(
      outline([
        '@startuml',
        'participant "Web App" as App',
        'participant Api as "Public API"',
        'actor Alice as A',
        'participant "Long Name"',
        'database DB #red',
        'create participant Late',
        '@enduml',
      ])[0]?.children
    ).toEqual([
      { name: 'App', detail: 'Web App', keyword: 'participant', lines: [1, 1] },
      { name: 'Api', detail: 'Public API', keyword: 'participant', lines: [2, 2] },
      { name: 'A', detail: 'Alice', keyword: 'actor', lines: [3, 3] },
      { name: 'Long Name', keyword: 'participant', lines: [4, 4] },
      { name: 'DB', keyword: 'database', lines: [5, 5] },
      { name: 'Late', keyword: 'participant', lines: [6, 6] },
    ]);
  });

  it('leaves out names in relations, comments and notes, and what a procedure declares', () => {
    expect(
      outline([
        '!procedure $make()',
        '  class Inner',
        '!endprocedure',
        '@startuml',
        'A --> B',
        "' class Commented",
        "/'",
        'class InBlockComment',
        "'/",
        'note left of A',
        'class InNote',
        'end note',
        '$make()',
        'class Real',
        '@enduml',
      ])
    ).toEqual([
      { name: '@startuml', keyword: 'diagram', lines: [3, 14], children: [{ name: 'Real', keyword: 'class', lines: [13, 13] }] },
    ]);
  });

  it('keeps what is declared after a label that ends in a brace where it is', () => {
    expect(outline(['package Shop {', 'class A', 'A --> B : {', 'class C', '}', 'class D'])).toEqual([
      { name: 'Shop', keyword: 'package', lines: [0, 4], children: [{ name: 'A', keyword: 'class', lines: [1, 1] }, { name: 'C', keyword: 'class', lines: [3, 3] }] },
      { name: 'D', keyword: 'class', lines: [5, 5] },
    ]);
  });

  it('takes no member of a class, an object or a map for a declaration, whatever its type is called', () => {
    expect(
      outline([
        '@startuml',
        'class LinkedList {',
        '  Node head',
        '  State state',
        '  {field} queue items',
        '}',
        'entity Order {',
        '  * id : number',
        '  --',
        '  state text',
        '}',
        'enum Kind {',
        '  node a',
        '}',
        'object order {',
        '  package p',
        '}',
        'class Node',
        '@enduml',
      ])[0]?.children
    ).toEqual([
      { name: 'LinkedList', keyword: 'class', lines: [1, 5] },
      { name: 'Order', keyword: 'entity', lines: [6, 10] },
      { name: 'Kind', keyword: 'enum', lines: [11, 13] },
      { name: 'Node', keyword: 'class', lines: [17, 17] },
    ]);
    // A body left open ends with its diagram.
    expect(outline(['@startuml', 'class A {', '  Node head', '@enduml', '@startuml', 'node B', '@enduml'])).toEqual([
      { name: '@startuml', keyword: 'diagram', lines: [0, 3], children: [{ name: 'A', keyword: 'class', lines: [1, 2] }] },
      { name: '@startuml', keyword: 'diagram', lines: [4, 6], children: [{ name: 'B', keyword: 'node', lines: [5, 5] }] },
    ]);
  });

  it('takes no line of the text of an action for a declaration, in an activity diagram only', () => {
    expect(
      outline(['@startuml', 'start', ':Initialize the', 'state machine;', '#pink:Read the', 'queue items; <<input>>', 'stop', '@enduml'])
    ).toEqual([{ name: '@startuml', keyword: 'diagram', lines: [0, 7] }]);
    // An actor being typed hides nothing after it.
    expect(outline(['@startuml', ':Customer', 'usecase Buy', '@enduml'])[0]?.children).toEqual([
      { name: 'Buy', keyword: 'usecase', lines: [2, 2] },
    ]);
  });

  it('takes no line of a text over several lines for a declaration', () => {
    expect(
      outline([
        '@startuml',
        'component Web [',
        '  Node runtime',
        ']',
        'usecase Buy as "Order',
        'actor pays"',
        'caption',
        'state of the art',
        'end caption',
        'note right of Web #pink;line:blue',
        'node text',
        'end note',
        'node Last',
        '@enduml',
      ])[0]?.children
    ).toEqual([
      { name: 'Web', keyword: 'component', lines: [1, 1] },
      { name: 'Buy', keyword: 'usecase', lines: [4, 4] },
      { name: 'Last', keyword: 'node', lines: [12, 12] },
    ]);
  });

  it('puts what a { … } body declares under the declaration it belongs to', () => {
    expect(
      outline([
        '@startuml',
        'package P {',
        '  class C',
        '  namespace N {',
        '    interface I',
        '  }',
        '}',
        'rectangle R {',
        '  class D',
        '}',
        'class E {',
        '  +field : int',
        '}',
        '@enduml',
      ])[0]?.children
    ).toEqual([
      {
        name: 'P',
        keyword: 'package',
        lines: [1, 6],
        children: [
          { name: 'C', keyword: 'class', lines: [2, 2] },
          { name: 'N', keyword: 'namespace', lines: [3, 5], children: [{ name: 'I', keyword: 'interface', lines: [4, 4] }] },
        ],
      },
      // `rectangle` is not one of the keywords read, so its body sits under the diagram.
      { name: 'D', keyword: 'class', lines: [8, 8] },
      { name: 'E', keyword: 'class', lines: [10, 12] },
    ]);
  });

  it('reads the names of each kind of diagram', () => {
    expect(
      outline([
        '@startuml',
        'usecase (Place order) as UC1',
        'component [Web Server] as WS',
        'actor :Customer: as Cu',
        'node "Server 1" as S1',
        'abstract class Shape',
        'enum Color',
        'annotation Marker',
        'state "Waiting for payment" as Waiting {',
        '  state Paid',
        '}',
        '@enduml',
      ])[0]?.children
    ).toEqual([
      { name: 'UC1', detail: 'Place order', keyword: 'usecase', lines: [1, 1] },
      { name: 'WS', detail: 'Web Server', keyword: 'component', lines: [2, 2] },
      { name: 'Cu', detail: 'Customer', keyword: 'actor', lines: [3, 3] },
      { name: 'S1', detail: 'Server 1', keyword: 'node', lines: [4, 4] },
      { name: 'Shape', keyword: 'abstract', lines: [5, 5] },
      { name: 'Color', keyword: 'enum', lines: [6, 6] },
      { name: 'Marker', keyword: 'annotation', lines: [7, 7] },
      {
        name: 'Waiting',
        detail: 'Waiting for payment',
        keyword: 'state',
        lines: [8, 10],
        children: [{ name: 'Paid', keyword: 'state', lines: [9, 9] }],
      },
    ]);
  });

  it('ends a diagram, and a body, left open where the next diagram starts', () => {
    expect(outline(['@startuml', 'package P {', '  class C', '@startuml', 'class D'])).toEqual([
      {
        name: '@startuml',
        keyword: 'diagram',
        lines: [0, 2],
        children: [{ name: 'P', keyword: 'package', lines: [1, 2], children: [{ name: 'C', keyword: 'class', lines: [2, 2] }] }],
      },
      { name: '@startuml', keyword: 'diagram', lines: [3, 4], children: [{ name: 'D', keyword: 'class', lines: [4, 4] }] },
    ]);
  });

  it('lists what a file without diagrams declares, and nothing for plain text', () => {
    expect(outline(['class Shared', 'A -> B'])).toEqual([{ name: 'Shared', keyword: 'class', lines: [0, 0] }]);
    expect(outline(['A -> B', 'B -> C : class X'])).toEqual([]);
  });
});

describe('declarations: where the name is', () => {
  /** What each line declares, its name marked as `[name]` in the line. */
  const marked = (lines: readonly string[]): string[] =>
    declarations(lines.join('\n')).flatMap(function flat(declared: Declaration): string[] {
      const own =
        declared.at === undefined
          ? []
          : [
              (lines[declared.start] ?? '').slice(0, declared.at.start) +
                `[${(lines[declared.start] ?? '').slice(declared.at.start, declared.at.end)}]` +
                (lines[declared.start] ?? '').slice(declared.at.end),
            ];
      return [...own, ...declared.children.flatMap(flat)];
    });

  it('marks the alias, on whichever side of `as` it is, and else the name', () => {
    expect(
      marked([
        '@startuml',
        'participant "注文係" as A',
        'participant Server as "The server"',
        '  actor   User',
        'participant B as C',
        'participant "Long  name"',
        'class "  Shown " as Kept',
        'component [Web] as W',
        'usecase (Pay) as P',
        'abstract class Base<T>',
        '@enduml',
      ])
    ).toEqual([
      'participant "注文係" as [A]',
      'participant [Server] as "The server"',
      '  actor   [User]',
      'participant B as [C]',
      'participant "[Long  name]"',
      'class "  Shown " as [Kept]',
      'component [Web] as [W]',
      'usecase (Pay) as [P]',
      'abstract class [Base]<T>',
    ]);
  });

  it('marks the names of what a body declares, and gives a diagram none', () => {
    expect(marked(['@startuml', 'package P {', '  class C', '}', '@enduml'])).toEqual([
      'package [P] {',
      '  class [C]',
    ]);
    expect(declarations(['@startuml(id=x)', 'class A'].join('\n'))[0]?.at).toBeUndefined();
  });
});

describe('outlineOf', () => {
  interface Listed {
    name: string;
    detail?: string;
    keyword: string;
    lines: [number, number];
    /** The name as its line has it at the columns given. */
    marked?: string;
    conditional?: true;
    unclosed?: true;
    children?: Listed[];
  }
  /** The outline of a file given as lines, without the empty parts. */
  const listed = (lines: readonly string[]): Listed[] => {
    const tree = (declared: Declaration): Listed => ({
      name: declared.name,
      ...(declared.detail === '' ? {} : { detail: declared.detail }),
      keyword: declared.keyword,
      lines: [declared.start, declared.end],
      ...(declared.at === undefined ? {} : { marked: (lines[declared.start] ?? '').slice(declared.at.start, declared.at.end) }),
      ...(declared.conditional === true ? { conditional: true as const } : {}),
      ...(declared.unclosed === true ? { unclosed: true as const } : {}),
      ...(declared.children.length === 0 ? {} : { children: declared.children.map(tree) }),
    });
    return outlineOf(lines.join('\n')).map(tree);
  };

  it('lists the procedures, functions and macros of a file with no diagram, each with its parameters as written', () => {
    expect(
      listed([
        "' Shared definitions",
        '!procedure $send($target, $text = "hello")',
        '  Alice -> $target : $text',
        '!endprocedure',
        '',
        '!unquoted function $label($value) !return "<b>" + $value',
        '!function $twice($n)',
        '  !return $n * 2',
        '!endfunction',
        '!define Box(x) rectangle x',
        '!definelong Pair(a, b = "B")',
        'a -> b',
        '!enddefinelong',
        '!define WIDTH 120',
        '!$count = 3',
        '!global $shared = 1',
      ])
    ).toEqual([
      { name: '$send', detail: '($target, $text = "hello")', keyword: 'procedure', lines: [1, 3], marked: '$send' },
      { name: '$label', detail: '($value)', keyword: 'function', lines: [5, 5], marked: '$label' },
      { name: '$twice', detail: '($n)', keyword: 'function', lines: [6, 8], marked: '$twice' },
      { name: 'Box', detail: '(x)', keyword: 'define', lines: [9, 9], marked: 'Box' },
      { name: 'Pair', detail: '(a, b = "B")', keyword: 'definelong', lines: [10, 12], marked: 'Pair' },
      { name: 'WIDTH', keyword: 'constant', lines: [13, 13], marked: 'WIDTH' },
    ]);
  });

  it('puts a definition under its diagram, in the order of the lines, and keeps the definitions of one name apart', () => {
    expect(
      listed([
        '@startuml(id=first)',
        'participant A',
        '!procedure $box($name)',
        '  rectangle $name',
        '!endprocedure',
        '!procedure $box($name, $colour)',
        '!endprocedure',
        'class Last',
        '@enduml',
        '!procedure $between()',
        '!endprocedure',
        '@startuml',
        '!procedure $box()',
        '!endprocedure',
        '@enduml',
      ])
    ).toEqual([
      {
        name: 'first',
        detail: '@startuml',
        keyword: 'diagram',
        lines: [0, 8],
        children: [
          { name: 'A', keyword: 'participant', lines: [1, 1], marked: 'A' },
          { name: '$box', detail: '($name)', keyword: 'procedure', lines: [2, 4], marked: '$box' },
          { name: '$box', detail: '($name, $colour)', keyword: 'procedure', lines: [5, 6], marked: '$box' },
          { name: 'Last', keyword: 'class', lines: [7, 7], marked: 'Last' },
        ],
      },
      {
        name: '@startuml',
        keyword: 'diagram',
        lines: [11, 14],
        children: [{ name: '$box', detail: '()', keyword: 'procedure', lines: [12, 13], marked: '$box' }],
      },
    ]);
  });

  it('marks a definition that running the text may leave out, and no other', () => {
    expect(
      listed([
        '!procedure $always()',
        '!endprocedure',
        '!if %true()',
        '!procedure $maybe()',
        '!endprocedure',
        '!endif',
        '!foreach $item in [1, 2]',
        '!define LOOPED(x) x',
        '!endfor',
        '!function $after() !return 1',
      ])
    ).toEqual([
      { name: '$always', detail: '()', keyword: 'procedure', lines: [0, 1], marked: '$always' },
      { name: '$maybe', detail: '()', keyword: 'procedure', lines: [3, 4], marked: '$maybe', conditional: true },
      { name: 'LOOPED', detail: '(x)', keyword: 'define', lines: [7, 7], marked: 'LOOPED', conditional: true },
      { name: '$after', detail: '()', keyword: 'function', lines: [9, 9], marked: '$after' },
    ]);
  });

  it('gives a body without its end line the declaring line alone, and leaves the next diagram as it is', () => {
    expect(
      listed(['@startuml', '!procedure $open($a)', '  class Inner', '@enduml', '@startuml', 'class Next', '@enduml'])
    ).toEqual([
      {
        name: '@startuml',
        keyword: 'diagram',
        lines: [0, 3],
        children: [{ name: '$open', detail: '($a)', keyword: 'procedure', lines: [1, 1], marked: '$open', unclosed: true }],
      },
      { name: '@startuml', keyword: 'diagram', lines: [4, 6], children: [{ name: 'Next', keyword: 'class', lines: [5, 5], marked: 'Next' }] },
    ]);
    expect(listed(['!function $open()', '  !return 1'])).toEqual([
      { name: '$open', detail: '()', keyword: 'function', lines: [0, 0], marked: '$open', unclosed: true },
    ]);
  });

  it('puts a definition written in a { … } body under that body', () => {
    expect(
      listed(['@startuml', 'package P {', '  class C', '  !procedure $inP()', '  !endprocedure', '  class D', '}', '!define AFTER 1', '@enduml'])
    ).toEqual([
      {
        name: '@startuml',
        keyword: 'diagram',
        lines: [0, 8],
        children: [
          {
            name: 'P',
            keyword: 'package',
            lines: [1, 6],
            marked: 'P',
            children: [
              { name: 'C', keyword: 'class', lines: [2, 2], marked: 'C' },
              { name: '$inP', detail: '()', keyword: 'procedure', lines: [3, 4], marked: '$inP' },
              { name: 'D', keyword: 'class', lines: [5, 5], marked: 'D' },
            ],
          },
          { name: 'AFTER', keyword: 'constant', lines: [7, 7], marked: 'AFTER' },
        ],
      },
    ]);
  });

  it('lists no definition written in a comment, in the body of another, in the data of a diagram or between diagrams, and no variable or include', () => {
    expect(
      listed([
        '!procedure $outside()',
        '!endprocedure',
        '@startuml',
        "' !procedure $commented()",
        "/'",
        '!procedure $inBlockComment()',
        "'/",
        '!include shared.iuml',
        '!$variable = 1',
        '!procedure $outer()',
        '  !function $inner() !return 1',
        '  !$local = 2',
        '!endprocedure',
        '@enduml',
        '@startyaml',
        '!procedure $data()',
        '@endyaml',
      ])
    ).toEqual([
      {
        name: '@startuml',
        keyword: 'diagram',
        lines: [2, 13],
        children: [{ name: '$outer', detail: '()', keyword: 'procedure', lines: [9, 12], marked: '$outer' }],
      },
      { name: '@startyaml', keyword: 'diagram', lines: [14, 16] },
    ]);
  });

  it('lists what declarations lists and nothing more for a text that defines nothing', () => {
    const text = ['@startuml(id=orders)', 'participant "Web App" as App', 'package P {', '  class C', '}', '@enduml'].join('\n');
    expect(outlineOf(text)).toEqual(declarations(text));
    expect(outlineOf('A -> B')).toEqual([]);
    expect(outlineOf('')).toEqual([]);
  });
});
