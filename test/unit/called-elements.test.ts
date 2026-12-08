import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { libraryLines } from '../../src/includes/included-lines';
import { calledElements, startsCalls, type CalledElement } from '../../src/language/called-elements';
import { declarationsOf, type Declaration } from '../../src/language/declarations';
import { readDiagram } from '../../src/language/macro-help';
import { diagramReading, type DiagramLines, type Macros, type MacroSources } from '../../src/language/macros';

/** A diagram whose start line is line 0 of its document, so that line `n` of the document is `lines[n - 1]`. */
const diagramOf = (lines: readonly string[]): DiagramLines => ({ lines, numbers: lines.map((_, index) => index + 1) });

/** What two bundled libraries declare here: a few procedures written as those of C4, and a macro as those of the Azure icons. */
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
        'Person(DB, "D")',
        'Person(a + b, "sum")',
        'Person(%upper("x"), "X")',
        'Person()',
        'Person(, "none")',
        'Person(tooFew)',
        'Person(plain.name_1, "P")',
      ])
    ).toEqual(['plain.name_1 12:7-19 Person [P]']);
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

  it('name it e_alias, first, in the Azure icons, each with a label after it', () => {
    const aliased = withParameter('azure', 'e_alias');
    expect(aliased.size).toBeGreaterThan(200);
    expect([...aliased.values()].every((at) => at.size === 1 && at.has(0))).toBe(true);
    const labelled = withParameter('azure', 'e_label');
    expect([...aliased.keys()].filter((name) => !labelled.has(name))).toEqual([]);
  });
});
