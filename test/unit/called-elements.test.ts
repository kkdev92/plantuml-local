import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { LinkCall, ProcedureCall } from '../../src/core/types';
import { libraryLines } from '../../src/includes/included-lines';
import { calledElements, calledLinks, procedureCalls, startsCalls, type CalledElement } from '../../src/language/called-elements';
import { declarationsOf, type Declaration } from '../../src/language/declarations';
import { diagramCalls } from '../../src/language/diagram-calls';
import { readDiagram } from '../../src/language/macro-help';
import { diagramReading, type DiagramLines, type Macros, type MacroSources } from '../../src/language/macros';

/** A diagram whose start line is line 0 of its document, so that line `n` of the document is `lines[n - 1]`. */
const diagramOf = (lines: readonly string[]): DiagramLines => ({ lines, numbers: lines.map((_, index) => index + 1) });

/** What two bundled libraries declare here: a few procedures written as those of C4, some of two definitions, and a macro as those of the Azure icons. */
const LIBRARIES: Record<string, Record<string, string[]>> = {
  c4: {
    c4_context: [
      '!procedure Person($alias, $label, $descr="")',
      'rectangle "$label" as $alias',
      '!endprocedure',
      '!procedure System($alias, $label, $descr="")',
      'rectangle "$label" as $alias',
      '!endprocedure',
      '!procedure System_Boundary($alias, $label)',
      'rectangle "$label" as $alias',
      '!endprocedure',
      '!procedure Rel($from, $to, $label)',
      '$from --> $to : $label',
      '!endprocedure',
      '!unquoted procedure Rel_Back($from, $to, $label, $techn="")',
      '$from <-- $to : $label',
      '!endprocedure',
      '!unquoted procedure Rel_Back($from, $to, $label, $techn="", $index="")',
      '$from <-- $to : $index $label',
      '!endprocedure',
      '!unquoted procedure RelIndex($e_index, $from, $to, $label)',
      '$from --> $to : $e_index $label',
      '!endprocedure',
      '!procedure Lay_R($from, $to)',
      '$from -[hidden]right- $to',
      '!endprocedure',
      '!procedure Turned($to, $from, $label, $techn="")',
      '$from --> $to : $label',
      '!endprocedure',
      '!procedure Turned($from, $to, $label, $techn="", $index="")',
      '$from --> $to : $label',
      '!endprocedure',
      '!procedure Floating($alias, $details="")',
      'rectangle $alias',
      '!endprocedure',
      '!function $lineOf($kind, $alias)',
      '!return $kind',
      '!endfunction',
    ],
  },
  azure: {
    'compute/azurefunction': [
      '!define AzureFunction(e_alias, e_label, e_techn) rectangle "e_label" as e_alias',
      '!define AzureFunction(e_alias, e_label, e_techn, e_descr) rectangle "e_label" as e_alias',
    ],
  },
};

/** Sources that read the local files of `files`, and the libraries above. */
function sourcesOf(files: Record<string, string[]> = {}): MacroSources {
  return {
    file(path) {
      const lines = files[path];
      return Promise.resolve(lines === undefined ? null : { id: `/w/${path}`, text: lines.join('\n') });
    },
    library(library, key) {
      const declared = LIBRARIES[library];
      if (declared === undefined) {
        return Promise.resolve(undefined);
      }
      const lines = declared[key];
      if (lines === undefined) {
        return Promise.resolve(null);
      }
      const read = libraryLines(lines.join('\n'));
      return Promise.resolve(declarationsOf(read.lines, read.numbers));
    },
    cancelled: () => false,
  };
}

const show = ({ name, line, start, end, keyword, display }: CalledElement): string =>
  `${name} ${String(line)}:${String(start)}-${String(end)} ${keyword} [${display}]`;

/** What the calls of `lines` declare, each as `alias line:start-end procedure [label]`. */
async function called(lines: readonly string[], files: Record<string, string[]> = {}): Promise<string[] | null> {
  const diagram = diagramOf(lines);
  const whole = await diagramReading(diagram, sourcesOf(files));
  const found = await calledElements(readDiagram(diagram), (line) => whole.at(line));
  return found === null ? null : found.map(show);
}

const CONTEXT = '!include <c4/c4_context>';

describe('calledElements', () => {
  it('reads the alias a call of a bundled library declares, with the procedure called and the label given', async () => {
    expect(
      await called([
        CONTEXT,
        'Person(customer, "Customer")',
        '  System_Boundary(shop, "Web Shop") {',
        '    System( orders , "注文", "takes orders")',
        '  }',
        'Rel(customer, orders, "orders")',
        'customer --> shop',
      ])
    ).toEqual([
      'customer 2:7-15 Person [Customer]',
      'shop 3:18-22 System_Boundary [Web Shop]',
      'orders 4:12-18 System [注文]',
    ]);
  });

  it('reads a macro of the Azure icons as it reads a procedure of C4, whichever of its definitions the call picks', async () => {
    expect(
      await called([
        '!include <azure/Compute/AzureFunction>',
        'AzureFunction(fn, "Orders", "Node")',
        'AzureFunction(other, "Other", "Node", "with a description")',
        'fn --> other',
      ])
    ).toEqual(['fn 2:14-16 AzureFunction [Orders]', 'other 3:14-19 AzureFunction [Other]']);
  });

  it('takes the alias and the label given by name, and by place after those given by name', async () => {
    expect(
      await called([
        CONTEXT,
        'Person($alias = byName, $label = "Named")',
        'Person($label="Label first", second)',
        'Person($alias=third, "Label by place")',
        'System($descr="d", fourth, "Fourth")',
      ])
    ).toEqual([
      'byName 2:16-22 Person [Named]',
      'second 3:29-35 Person [Label first]',
      'third 4:14-19 Person [Label by place]',
      'fourth 5:19-25 System [Fourth]',
    ]);
  });

  it('shows a label as written: without its quotes, and none when it is the alias again or the procedure takes none', async () => {
    expect(
      await called([CONTEXT, 'Person(user, User)', 'System(api, api)', 'System(sum, "a" + "b")', 'Floating(lg)'])
    ).toEqual([
      'user 2:7-11 Person [User]',
      'api 3:7-10 System []',
      'sum 4:7-10 System ["a" + "b"]',
      'lg 5:9-11 Floating []',
    ]);
  });

  it('reads no alias that is not a plain name, or that the text gives a value, and no call that no definition takes', async () => {
    expect(
      await called([
        CONTEXT,
        '!define DB db1',
        '!$name = "n"',
        'Person("quoted", "Q")',
        'Person($name, "N")',
        // The same variable, in an argument read as an expression.
        'Person(name, "N")',
        'Person(DB, "D")',
        'Person(a + b, "sum")',
        'Person(%upper("x"), "X")',
        'Person()',
        'Person(, "none")',
        'Person(tooFew)',
        'Person(plain.name_1, "P")',
      ])
    ).toEqual(['plain.name_1 13:7-19 Person [P]']);
  });

  it('reads a call under !if, as a line with a keyword there is read', async () => {
    expect(await called([CONTEXT, '!if %true()', 'Person(maybe, "Maybe")', '!endif'])).toEqual([
      'maybe 3:7-12 Person [Maybe]',
    ]);
  });

  it('reads none where the call does not start its line, in a comment, in a note or in the body of a definition', async () => {
    expect(
      await called([
        CONTEXT,
        'A --> B : Person(inLabel, "L")',
        "' Person(inComment, \"C\")",
        "/' Person(inBlock, \"B\")",
        "Person(inBlockToo, \"B\") '/",
        'note left',
        'Person(inNote, "N")',
        'end note',
        '!procedure both()',
        'Person(inBody, "B")',
        '!endprocedure',
        'both()',
        '!$x = Person(inValue, "V")',
      ])
    ).toEqual([]);
    // A body with no end line holds every line after it.
    expect(await called([CONTEXT, 'Person(before, "B")', '!procedure open()', 'Person(after, "A")'])).toEqual([
      'before 2:7-13 Person [B]',
    ]);
  });

  it('reads none of a call that the diagram or a file of the workspace may define', async () => {
    // By the arguments it is given: the diagram defines Person with two, the library with three.
    expect(
      await called([
        CONTEXT,
        '!procedure Person($alias, $label)',
        'actor "$label" as other_$alias',
        '!endprocedure',
        'Person(mine, "Mine")',
        'System(still, "Still")',
        '!procedure Box($alias, $label)',
        'rectangle "$label" as $alias',
        '!endprocedure',
        'Box(box, "Box")',
      ])
    ).toEqual(['still 6:7-12 System [Still]']);
    expect(
      await called([CONTEXT, '!include local.iuml', 'System(theirs, "Theirs")', 'Person(kept, "Kept")'], {
        'local.iuml': ['!procedure System($alias, $label, $descr="")', 'rectangle "$label" as $alias', '!endprocedure'],
      })
    ).toEqual(['kept 4:7-11 Person [Kept]']);
  });

  it('reads none before the include that defines the call, nor after text that was not read', async () => {
    expect(await called(['Person(early, "E")', CONTEXT, 'Person(late, "L")'])).toEqual(['late 3:7-11 Person [L]']);
    expect(
      await called([CONTEXT, 'Person(sure, "S")', '!$path = "more.iuml"', '!include $path', 'Person(unsure, "U")'])
    ).toEqual(['sure 2:7-11 Person [S]']);
    expect(await called(['Person(nothing, "N")', 'Unknown(x, "X")'])).toEqual([]);
  });

  it('reads none where the alias is not the first parameter of what is called', async () => {
    expect(await called([CONTEXT, '$lineOf(kind, notAnElement)', 'Rel(from, to, "label")'])).toEqual([]);
  });

  it('answers nothing once a reading was cancelled', async () => {
    const diagram = diagramOf([CONTEXT, 'Person(customer, "Customer")']);
    const whole = await diagramReading(diagram, sourcesOf());
    const cancelled = async (line: number): Promise<Macros> => ({ ...(await whole.at(line)), status: 'cancelled' });
    expect(await calledElements(readDiagram(diagram), cancelled)).toBeNull();
    // Nothing is read where no line starts with a call.
    const none = diagramOf(['participant A', 'A -> B : call(x)', '!$x = call(y)']);
    expect(await calledElements(readDiagram(none), () => Promise.reject(new Error('read')))).toEqual([]);
  });
});

const showLink = ({ line, from, to, label }: LinkCall): string =>
  `${String(line)} ${from}>${to}${label === null ? '' : ` [${label}]`}`;

/** The links the calls of `lines` draw, each as `line from>to [label]`, without the label when it is not told. */
async function links(lines: readonly string[], files: Record<string, string[]> = {}): Promise<string[] | null> {
  const diagram = diagramOf(lines);
  const whole = await diagramReading(diagram, sourcesOf(files));
  const found = await calledLinks(readDiagram(diagram), (line) => whole.at(line));
  return found === null ? null : found.map(showLink);
}

describe('calledLinks', () => {
  it('reads the two ends and the label a call of a bundled library gives a link, by place or by name', async () => {
    expect(
      await links([
        CONTEXT,
        'Person(customer, "Customer")',
        'Rel(customer, shop, "orders")',
        '  Rel_Back($to = bank, $label = "pays back", $from = shop)',
        'RelIndex(7, shop, bank, Pays the bill)',
        'Rel(顧客, shop.web, "注文する")',
        'Rel_Back(customer, shop, "", "HTTPS")',
        'customer --> shop : written',
      ])
    ).toEqual(['3 customer>shop [orders]', '4 shop>bank [pays back]', '5 shop>bank [Pays the bill]', '6 顧客>shop.web [注文する]', '7 customer>shop []']);
  });

  it('tells no label that is put together when the text runs', async () => {
    expect(
      await links([
        CONTEXT,
        '!$text = "pays"',
        '!define LABEL pays',
        'Rel(a, b, $text)',
        'Rel_Back(a, b, "as $text")',
        'Rel(a, b, "A" + "B")',
        'Rel(a, b, %upper("x"))',
        'Rel_Back(a, b, %date())',
        'Rel(a, b, LABEL)',
        'Rel_Back(a, b, 100 % sure)',
      ])
    ).toEqual(['4 a>b', '5 a>b', '6 a>b', '7 a>b', '8 a>b', '9 a>b', '10 a>b [100 % sure]']);
  });

  it('reads none where an end is not a plain name, or the text gives that name a value', async () => {
    expect(
      await links([
        CONTEXT,
        '!$end = "b"',
        '!define DB db1',
        'Rel("a", b, "x")',
        'Rel(a, $end, "x")',
        'Rel(a, end, "x")',
        'Rel(a, DB, "x")',
        'Rel(a + b, c, "x")',
        'Rel(a)',
      ])
    ).toEqual([]);
  });

  it('reads none of what takes no label or does not name the two ends, nor where two definitions make another link of the call', async () => {
    expect(await links([CONTEXT, 'Lay_R(a, b)', 'Person(a, "A")', '$lineOf(kind, a)', 'Turned(a, b, "x")'])).toEqual([]);
    // One of the two takes four arguments, and the other does not.
    expect(await links([CONTEXT, 'Turned(a, b, "x", "HTTPS")', 'Rel_Back(a, b, "x")'])).toEqual(['2 b>a [x]', '3 a>b [x]']);
  });

  it('reads none of a call the diagram or a file may define, in a body, before its include, or after text that was not read', async () => {
    // A later definition stands for an earlier one, whichever writes it.
    const own = ['!procedure Rel($from, $to, $label)', '$from ..> $to', '!endprocedure'];
    expect(await links([CONTEXT, ...own, 'Rel(a, b, "x")'])).toEqual([]);
    expect(await links([...own, CONTEXT, 'Rel(a, b, "x")'])).toEqual(['5 a>b [x]']);
    expect(
      await links([CONTEXT, '!include local.iuml', 'Rel(a, b, "x")'], { 'local.iuml': ['!procedure Rel($from, $to, $label)', '!endprocedure'] })
    ).toEqual([]);
    expect(await links([CONTEXT, '!procedure $both($a, $b)', 'Rel($a, $b, "x")', 'Rel(a, b, "x")', '!endprocedure', '$both(a, b)'])).toEqual([]);
    expect(await links(['Rel(a, b, "x")', CONTEXT, 'Rel(a, b, "y")'])).toEqual(['3 a>b [y]']);
    expect(await links([CONTEXT, '!$path = "more.iuml"', '!include $path', 'Rel(a, b, "x")'])).toEqual([]);
  });

  it('answers nothing once a reading was cancelled', async () => {
    const diagram = diagramOf([CONTEXT, 'Rel(a, b, "x")']);
    const whole = await diagramReading(diagram, sourcesOf());
    const cancelled = async (line: number): Promise<Macros> => ({ ...(await whole.at(line)), status: 'cancelled' });
    expect(await calledLinks(readDiagram(diagram), cancelled)).toBeNull();
  });
});

const showCall = ({ line, from, last, values }: ProcedureCall): string =>
  `${String(line)} [${String(from)}-${String(last)}] ${[...values].map(([name, value]) => `${name}=${value}`).join(' ')}`.trimEnd();

/** The calls of the procedures `lines` defines, each as `line [first-last of the body] parameter=text…`. */
async function procedures(lines: readonly string[], files: Record<string, string[]> = {}): Promise<string[] | null> {
  const diagram = diagramOf(lines);
  const whole = await diagramReading(diagram, sourcesOf(files));
  const found = await procedureCalls(readDiagram(diagram), (line) => whole.at(line));
  return found === null ? null : found.map(showCall);
}

describe('procedureCalls', () => {
  it('reads each call of a procedure the diagram defines, with the lines of its body and the text of each parameter', async () => {
    expect(
      await procedures([
        '!procedure $svc($alias, $label="Service")',
        'participant "$label" as $alias',
        '!endprocedure',
        '$svc(web, "Web")',
        '  $svc($label = "Orders API", $alias = api)',
        '$svc(db)',
        '$svc("注文", "受注")',
        'web -> api : asks',
      ])
    ).toEqual([
      '4 [2-2] $alias=web $label=Web',
      '5 [2-2] $alias=api $label=Orders API',
      '6 [2-2] $alias=db $label=Service',
      '7 [2-2] $alias=注文 $label=受注',
    ]);
  });

  it('gives no text to a parameter the call puts one together for, or gives a name the text gives a value', async () => {
    expect(
      await procedures([
        '!procedure $box($label, $alias)',
        'rectangle "$label" as $alias',
        '!endprocedure',
        '!$name = "named"',
        '!define DB db1',
        '$box("A" + "B", one)',
        '$box($name, two)',
        '$box(%upper("x"), three)',
        '$box("x", $name)',
        '$box("y", DB)',
      ])
    ).toEqual(['6 [2-2] $alias=one', '7 [2-2] $alias=two', '8 [2-2] $alias=three', '9 [2-2] $label=x', '10 [2-2] $label=y']);
  });

  it('gives each parameter of an !unquoted procedure the text written, a string without its quotes', async () => {
    expect(
      await procedures(['!unquoted procedure $box($label)', 'rectangle "$label"', '!endprocedure', '$box(Hello world)', '$box("quoted")'])
    ).toEqual(['4 [2-2] $label=Hello world', '5 [2-2] $label=quoted']);
  });

  it('reads no call of a function, of what a file or a library defines, of what may be defined twice, nor one in a body', async () => {
    expect(
      await procedures(
        [
          CONTEXT,
          '!include local.iuml',
          '!function $twice($x)',
          '!return $x + $x',
          '!endfunction',
          '!procedure $inner($n)',
          'class $n',
          '!endprocedure',
          '!procedure $outer($n)',
          '$inner($n)',
          '!endprocedure',
          '!if %true()',
          '!procedure $maybe($n)',
          'class $n',
          '!endprocedure',
          '!endif',
          '!procedure $empty($n)',
          '!endprocedure',
          '$twice(1)',
          '$local(x)',
          'Person(p, "P")',
          '$outer(o)',
          '$maybe(m)',
          '$empty(e)',
          '$unknown(u)',
        ],
        { 'local.iuml': ['!procedure $local($n)', 'class $n', '!endprocedure'] }
      )
    ).toEqual(['22 [10-10] $n=o']);
  });

  it('answers nothing once a reading was cancelled', async () => {
    const diagram = diagramOf(['!procedure $box($n)', 'class $n', '!endprocedure', '$box(one)']);
    const whole = await diagramReading(diagram, sourcesOf());
    const cancelled = async (line: number): Promise<Macros> => ({ ...(await whole.at(line)), status: 'cancelled' });
    expect(await procedureCalls(readDiagram(diagram), cancelled)).toBeNull();
  });
});

describe('diagramCalls', () => {
  const read = (lines: readonly string[], sources: () => Promise<MacroSources> = () => Promise.resolve(sourcesOf())) =>
    diagramCalls(lines.join('\n'), sources);
  const asked = (): Promise<MacroSources> => Promise.reject(new Error('not to be read'));

  it('tells what the calls of a diagram declare, link and make, by the lines of the text given, its start line being one', async () => {
    const found = await read([
      '@startuml',
      CONTEXT,
      'Person(customer, "Customer")',
      '!procedure $box($a)',
      'rectangle $a',
      '!endprocedure',
      '$box(one)',
      'Rel(customer, one, "has")',
      '@enduml',
    ]);
    expect(found?.declared).toEqual([{ name: 'customer', line: 2 }]);
    expect(found?.linked).toEqual([{ line: 7, from: 'customer', to: 'one', label: 'has' }]);
    expect(found?.procedures.map(showCall)).toEqual(['6 [4-4] $a=one']);
    // Without a start line, every line is the diagram's, as the engine draws it.
    expect((await read([CONTEXT, 'Person(customer, "Customer")']))?.declared).toEqual([{ name: 'customer', line: 1 }]);
  });

  it('tells the lines of the local files a diagram includes, and the texts that calls and values give, but for what the diagram declares', async () => {
    const files = {
      'parts.iuml': ['@startuml', 'participant other', '@enduml', '@startuml', '!$name = "shop"', 'participant $name', '$box(  db, "Orders" )', '@enduml'],
    };
    const found = await read(
      ['@startuml', '!define WEB web', '!include parts.iuml!1', 'participant "The queue" as queue', '$box($alias = [Web app], $label="The queue")', '$box(queue)', 'shop -> db : ask', '@enduml'],
      () => Promise.resolve(sourcesOf(files))
    );
    expect(found?.included?.files).toEqual([['', '', '', '', '!$name = "shop"', 'participant $name', '$box(  db, "Orders" )', '']]);
    const given = new Map(found?.included?.given);
    expect(['shop', 'db', 'Orders', 'web', 'Web app', 'The queue'].map((text) => given.get(text))).toEqual([2, 2, 2, 1, 4, 4]);
    // Declared by its line, and only written in a message.
    expect(['queue', 'ask', ''].map((text) => given.has(text))).toEqual([false, false, false]);
    // What stood before a file was read: a line that always runs, above the first include.
    const above = ['@startuml', 'package "All" {', 'participant one', '}', '!if %true()', 'participant two', '!endif', '!include parts.iuml', 'participant three', '@enduml'];
    expect([...((await read(above, () => Promise.resolve(sourcesOf(files))))?.included?.above ?? [])]).toEqual([['All', 1], ['one', 2]]);
    // Nothing to tell where no file was read.
    expect(await read(['@startuml', '!include gone.iuml', '@enduml'], () => Promise.resolve(sourcesOf()))).toEqual({ declared: [], linked: [], procedures: [] });
  });

  it('leaves out a call the text may leave out, where the body of another definition or a file calls the same with a text of it', async () => {
    const lines = [
      '@startuml',
      CONTEXT,
      '!procedure $make($n, $t)',
      'rectangle "$t" as $n',
      '!endprocedure',
      '!procedure $both($n, $to)',
      '$make($n, "Shop")',
      'System($to, "To")',
      'Rel($n, $to, "asks")',
      '!endprocedure',
      '!if %true()',
      '$both(shop, db)',
      '!else',
      '$make(shop, "Shop")',
      'System(db, "DB")',
      'Rel(shop, db, "asks")',
      '$make(web, "Web")',
      '!endif',
      '$make(own, "Own")',
      '@enduml',
    ];
    const told = async (source: readonly string[], files: Record<string, string[]> = {}): Promise<number[][]> => {
      const found = await read(source, () => Promise.resolve(sourcesOf(files)));
      return [found?.declared ?? [], found?.linked ?? [], found?.procedures ?? []].map((calls) => calls.map(({ line }) => line));
    };
    // The one no other line gives a text of is the one that makes it, and so is one that always runs.
    expect(await told(lines)).toEqual([[], [], [11, 16, 18]]);
    // Without the call in a body, each is the only one that runs its lines.
    expect(await told(lines.map((line, index) => (index > 5 && index < 9 ? '' : line)))).toEqual([[14], [15], [11, 13, 16, 18]]);
    // A file calls it too.
    const included = ['@startuml', '!procedure $make($n)', 'class $n', '!endprocedure', '!include uses.iuml', '!if %true()', '$make(shop)', '$make(web)', '!endif', '@enduml'];
    expect(await told(included, { 'uses.iuml': ['$make(shop)'] })).toEqual([[], [], [7]]);
  });

  it('reads nothing, and tells nothing, where no line of the diagram starts with a call or includes a local file', async () => {
    expect(await read(['@startuml', 'class Order', 'Order --> Line : add(x)', '@enduml'], asked)).toBeNull();
    // A call before the start line is not the diagram's.
    expect(await read(['Person(early, "E")', '@startuml', 'class Order', '@enduml'], asked)).toBeNull();
  });

  it('tells nothing of data, of text larger than the background reads, or once the reading is cancelled', async () => {
    expect(await read(['@startjson', '{"a": "Person(x, \\"X\\")"}', '@endjson'], asked)).toBeNull();
    expect(await read(['@startuml', 'Person(x, "X")', ...Array.from({ length: 50_000 }, () => "'"), '@enduml'], asked)).toBeNull();
    const cancelled = (): Promise<MacroSources> => Promise.resolve({ ...sourcesOf(), cancelled: () => true });
    expect(await read(['@startuml', CONTEXT, 'Person(customer, "Customer")', '@enduml'], cancelled)).toBeNull();
  });
});

describe('startsCalls', () => {
  it('tells whether a line of the diagram starts with a call, which is when its definitions are read', () => {
    const starts = (lines: readonly string[]): boolean => startsCalls(readDiagram(diagramOf(lines)));
    expect(starts(['participant A', 'A -> B : call(x)', "' Person(a, \"A\")", '!$x = call(y)', '(usecase) --> A'])).toBe(false);
    expect(starts(['participant A', '  Person(a, "A")'])).toBe(true);
    expect(starts(['$own(a)'])).toBe(true);
  });
});

describe('the bundled libraries', () => {
  const root = join(__dirname, '../..');
  const declared = (library: string): Declaration[] =>
    Object.values(
      (
        JSON.parse(readFileSync(join(root, `assets/declarations/${library}.json`), 'utf8')) as {
          declarations: Record<string, Declaration[]>;
        }
      ).declarations
    ).flat();
  /** The names of what `library` defines with a parameter named `name`, and where that parameter is among the others. */
  const withParameter = (library: string, name: string): Map<string, Set<number>> => {
    const found = new Map<string, Set<number>>();
    for (const declaration of declared(library)) {
      const at = declaration.type === 'definition' ? (declaration.parameters ?? []).findIndex((one) => one.name === name) : -1;
      if (declaration.type === 'definition' && at !== -1) {
        found.set(declaration.name, (found.get(declaration.name) ?? new Set()).add(at));
      }
    }
    return found;
  };

  // What calledElements goes by. A new version of a library that names the alias
  // otherwise, or gives the name to something that declares no element, shows here.
  it('name the alias of what a call declares $alias, first, in C4', () => {
    const first = [...withParameter('c4', '$alias')].filter(([, at]) => at.has(0)).map(([name]) => name);
    expect(first.sort()).toEqual([
      'Boundary',
      'Component',
      'ComponentDb',
      'ComponentDb_Ext',
      'ComponentQueue',
      'ComponentQueue_Ext',
      'Component_Ext',
      'Container',
      'ContainerDb',
      'ContainerDb_Ext',
      'ContainerQueue',
      'ContainerQueue_Ext',
      'Container_Boundary',
      'Container_Ext',
      'Deployment_Node',
      'Deployment_Node_L',
      'Deployment_Node_R',
      'Enterprise_Boundary',
      'Node',
      'Node_L',
      'Node_R',
      'Person',
      'Person_Ext',
      'SHOW_FLOATING_LEGEND',
      'System',
      'SystemDb',
      'SystemDb_Ext',
      'SystemQueue',
      'SystemQueue_Ext',
      'System_Boundary',
      'System_Ext',
    ]);
    // Elsewhere among the parameters, it is one of the library's own functions, which no diagram calls.
    const later = [...withParameter('c4', '$alias')].filter(([, at]) => !at.has(0)).map(([name]) => name);
    expect(later.sort()).toEqual(['$getElementLine', '$getParticipant']);
    expect([...withParameter('c4', '$label')].filter(([name]) => first.includes(name)).length).toBe(first.length - 1);
  });

  // What calledLinks goes by.
  it('name the two ends of the link a call draws $from and $to, with a label for it, in C4 alone', () => {
    const from = withParameter('c4', '$from');
    expect([...withParameter('c4', '$to').keys()].sort()).toEqual([...from.keys()].sort());
    const labelled = withParameter('c4', '$label');
    const linking = [...from.keys()].filter((name) => labelled.has(name));
    expect(linking).toHaveLength(34);
    expect(linking.filter((name) => !/^(?:Bi)?Rel(?:Index)?(?:_[A-Z][A-Za-z_]*)?$/.test(name))).toEqual([]);
    // Without a label, it lays the two out, and draws nothing to see.
    expect([...from.keys()].filter((name) => !labelled.has(name)).sort()).toEqual([
      'Lay_D',
      'Lay_Distance',
      'Lay_Down',
      'Lay_L',
      'Lay_Left',
      'Lay_R',
      'Lay_Right',
      'Lay_U',
      'Lay_Up',
    ]);
    expect(withParameter('azure', '$from').size + withParameter('azure', '$to').size).toBe(0);
  });

  it('name it e_alias, first, in the Azure icons, each with a label after it', () => {
    const aliased = withParameter('azure', 'e_alias');
    expect(aliased.size).toBeGreaterThan(200);
    expect([...aliased.values()].every((at) => at.size === 1 && at.has(0))).toBe(true);
    const labelled = withParameter('azure', 'e_label');
    expect([...aliased.keys()].filter((name) => !labelled.has(name))).toEqual([]);
  });
});
