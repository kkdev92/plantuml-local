import { describe, expect, it } from 'vitest';

import { libraryLines } from '../../src/includes/included-lines';
import { calledElements } from '../../src/language/called-elements';
import { declarationsOf } from '../../src/language/declarations';
import { readDiagram } from '../../src/language/macro-help';
import { diagramReading, type DiagramLines, type MacroSources } from '../../src/language/macros';
import {
  goalOfName,
  referenceSubject,
  referencesTo,
  type ReferenceGoal,
  type ReferencePlace,
} from '../../src/language/find-references';

/** A diagram whose start line is line 0 of its document, so that line `n` of the document is `lines[n - 1]`. */
const diagramOf = (lines: readonly string[]): DiagramLines => ({ lines, numbers: lines.map((_, index) => index + 1) });

/** What file `c4_context` of a bundled library `c4` declares here: three procedures written as those of C4. */
const C4_CONTEXT = [
  '!procedure Person($alias, $label)',
  'rectangle "$label" as $alias',
  '!endprocedure',
  '!procedure System($alias, $label)',
  'rectangle "$label" as $alias',
  '!endprocedure',
  '!procedure Rel($from, $to, $label)',
  '$from --> $to : $label',
  '!endprocedure',
];

/** Sources that read the local files of `files`, a file's id being its path under `/w/`, and the one file of a bundled library above. */
function sourcesOf(
  files: Record<string, string[]>,
  texts: Map<string, string>,
  cancelled: () => boolean = () => false
): MacroSources {
  return {
    file(path) {
      const lines = files[path];
      if (lines === undefined) {
        return Promise.resolve(null);
      }
      const read = { id: `/w/${path}`, text: lines.join('\n') };
      texts.set(read.id, read.text);
      return Promise.resolve(read);
    },
    library(library, key) {
      if (library !== 'c4') {
        return Promise.resolve(undefined);
      }
      const read = libraryLines(C4_CONTEXT.join('\n'));
      return Promise.resolve(key === 'c4_context' ? declarationsOf(read.lines, read.numbers) : null);
    },
    cancelled,
  };
}

const show = ({ file, line, start, end }: ReferencePlace): string =>
  `${file === null ? '' : `${file}@`}${String(line)}:${String(start)}-${String(end)}`;

/**
 * What refers to what is at column `column` of line `line` of the document,
 * as `line:start-end`, after `file@` for a place in a local file; or why
 * there is none: no name is there, or the name stands for nothing read.
 */
async function references(
  lines: readonly string[],
  line: number,
  column: number,
  files: Record<string, string[]> = {}
): Promise<string[] | 'no name' | 'nothing read' | 'not wanted'> {
  const diagram = diagramOf(lines);
  const read = readDiagram(diagram);
  const here = diagram.numbers.indexOf(line);
  const subject = referenceSubject(read, here, column);
  if (subject === null) {
    return 'no name';
  }
  const texts = new Map<string, string>();
  const whole = await diagramReading(diagram, sourcesOf(files, texts));
  const called = (await calledElements(read, (at) => whole.at(at))) ?? [];
  const goal: ReferenceGoal | null =
    'goal' in subject
      ? subject.goal
      : goalOfName(await whole.at(line), subject.name, diagram, diagram.lines[here] ?? '', called);
  if (goal === null) {
    return 'nothing read';
  }
  const places = await referencesTo(goal, read, whole, texts, () => false, called);
  return places === null ? 'not wanted' : places.map(show);
}

describe('referenceSubject', () => {
  const read = readDiagram(
    diagramOf(['!procedure P($a)', '  A -> B : $a', '!endprocedure', 'participant Alice', 'P(1)', "' P(2)", 'Alice -> Bob : hello'])
  );

  it('is the definition or the parameter the line declares at the cursor', () => {
    expect(referenceSubject(read, 0, 11)).toMatchObject({ goal: { macros: [{ name: 'P', kind: 'procedure' }] } });
    expect(referenceSubject(read, 0, 14)).toMatchObject({ goal: { macros: [{ name: '$a', kind: 'parameter' }] } });
  });

  it('is the element the line declares at the cursor', () => {
    expect(referenceSubject(read, 3, 13)).toEqual({ goal: { element: 'Alice' } });
  });

  it('is the name written at the cursor elsewhere, a call or not', () => {
    expect(referenceSubject(read, 4, 0)).toMatchObject({ name: { name: 'P', call: true } });
    expect(referenceSubject(read, 1, 12)).toMatchObject({ name: { name: '$a', call: false } });
    expect(referenceSubject(read, 6, 2)).toMatchObject({ name: { name: 'Alice', call: false, element: { name: 'Alice' } } });
  });

  it('is nothing in a comment', () => {
    expect(referenceSubject(read, 5, 2)).toBeNull();
  });
});

describe('references', () => {
  it('finds the calls that pick the definition by their arguments, not those in a comment or in quoted text', async () => {
    const lines = [
      '!procedure P($a)',
      '  A -> B : $a',
      '!endprocedure',
      '!procedure P($a, $b)',
      '!endprocedure',
      'P(1)',
      "' P(2)",
      'A -> B : "P(3)"',
      'P(4, 5)',
      'P(6)',
    ];
    // From a call and from the name its definition declares.
    expect(await references(lines, 6, 0)).toEqual(['6:0-1', '10:0-1']);
    expect(await references(lines, 1, 11)).toEqual(['6:0-1', '10:0-1']);
    // The definition the arguments pick instead.
    expect(await references(lines, 9, 0)).toEqual(['9:0-1']);
    expect(await references(lines, 4, 11)).toEqual(['9:0-1']);
  });

  it('finds a parameter in the body of its procedure, from the body and from the line that declares it', async () => {
    const lines = ['!procedure P($a)', '  A -> B : $a', '!endprocedure', 'A -> B : $a'];
    expect(await references(lines, 2, 12)).toEqual(['2:11-13']);
    expect(await references(lines, 1, 14)).toEqual(['2:11-13']);
  });

  it('finds a variable and a parameter where a `(` follows them, as in the members a procedure writes', async () => {
    const lines = [
      '!$total = "100"',
      '!procedure $member($name, $type)',
      '- $name : $type',
      '+ get_$name() : $type',
      '+ $name(value)',
      '!endprocedure',
      'A -> B : $total(税込) $total',
    ];
    expect(await references(lines, 2, 20)).toEqual(['3:2-7', '4:6-11', '5:2-7']);
    expect(await references(lines, 5, 4)).toEqual(['3:2-7', '4:6-11', '5:2-7']);
    expect(await references(lines, 1, 2)).toEqual(['7:9-15', '7:20-26']);
  });

  it('finds a parameter where a call gives its argument by name, apart from a variable of that name', async () => {
    const lines = [
      '!$to = "Web"',
      '!procedure $send($from, $to = "A")',
      '$from -> $to',
      '!endprocedure',
      '$send("B", $to = $to)',
      'A -> $to',
    ];
    expect(await references(lines, 1, 2)).toEqual(['5:17-20', '6:5-8']);
    expect(await references(lines, 2, 25)).toEqual(['3:9-12', '5:11-14']);
    expect(await references(lines, 5, 12)).toEqual(['3:9-12', '5:11-14']);
  });

  it('finds a parameter in the text its line defines a function or a macro with, apart from a variable of its name', async () => {
    const lines = [
      '!$color = "red"',
      '!function $dark($color, $by = $color) !return $color + $by',
      'A -> B : $color',
      '!define TAG(name) [name] name',
    ];
    expect(await references(lines, 1, 2)).toEqual(['2:30-36', '3:9-15']);
    expect(await references(lines, 2, 17)).toEqual(['2:46-52']);
    expect(await references(lines, 2, 47)).toEqual(['2:46-52']);
    expect(await references(lines, 4, 12)).toEqual(['4:19-23', '4:25-29']);
    // On a line of a file an include reads.
    const files = { 'parts.iuml': ['!function $dark($color) !return $color', 'B -> A : $color'] };
    expect(await references(['!$color = "red"', '!include parts.iuml'], 1, 2, files)).toEqual(['/w/parts.iuml@1:9-15']);
  });

  it('finds a variable by its other spelling where an expression reads it', async () => {
    const lines = ['!$shop = 1', '!if shop == 1', 'A -> B : $shop and shop', '!endif'];
    expect(await references(lines, 1, 2)).toEqual(['2:4-8', '3:9-14']);
    expect(await references(lines, 2, 5)).toEqual(['2:4-8', '3:9-14']);
  });

  it('finds what a loop reads before the line that gives it another value', async () => {
    const lines = ['!$i = 0', '!while $i < 3', 'A -> B : $i', '!$i = $i + 1', '!endwhile'];
    expect(await references(lines, 1, 2)).toEqual(['2:7-9', '3:9-11', '4:6-8']);
    expect(await references(lines, 4, 2)).toEqual(['2:7-9', '3:9-11', '4:6-8']);
  });

  it('takes a variable given a new value as another definition from there on', async () => {
    const lines = [
      '!$size = 3',
      'A -> B : $size',
      '!$size = 4',
      'A -> B : "$size"',
      '!procedure Box($size)',
      '  A -> B : $size',
      '!endprocedure',
    ];
    expect(await references(lines, 2, 10)).toEqual(['2:9-14']);
    expect(await references(lines, 3, 2)).toEqual(['4:10-15']);
    expect(await references(lines, 6, 12)).toEqual(['6:11-16']);
  });

  it('finds an element where a line names it before its label, and not the line that declares it', async () => {
    const lines = ['participant "Order" as A', 'participant B', 'A -> B : hello A', 'B -> A'];
    expect(await references(lines, 3, 0)).toEqual(['3:0-1', '4:5-6']);
    expect(await references(lines, 1, 23)).toEqual(['3:0-1', '4:5-6']);
    expect(await references(lines, 3, 5)).toEqual(['3:5-6', '4:0-1']);
  });

  it('finds nothing in a comment, and nothing read for a word of a label or a name no line declares', async () => {
    const lines = ['participant A', "' A", 'A -> B : hello'];
    expect(await references(lines, 2, 2)).toBe('no name');
    expect(await references(lines, 3, 10)).toBe('nothing read');
    expect(await references(lines, 3, 5)).toBe('nothing read');
    expect(await references(lines, 3, 0)).toEqual(['3:0-1']);
  });

  it('leaves out the comment a line ends with, in the diagram and in a file it includes', async () => {
    const lines = ['!$x = 1', 'participant Web', "Web -> B : $x /' was $x '/", "Web -> B /' not Web '/", '!include parts.iuml'];
    const files = { 'parts.iuml': ["B -> A : $x /' and $x '/"] };
    expect(await references(lines, 1, 2, files)).toEqual(['3:11-13', '/w/parts.iuml@0:9-11']);
    expect(await references(lines, 2, 13, files)).toEqual(['3:0-3', '4:0-3']);
    expect(await references(lines, 3, 22, files)).toBe('no name');
  });

  it('takes no word of a line that shows its words as text for an element: a title, a divider, a group, a return', async () => {
    const lines = [
      'participant ORD',
      'participant B',
      'title ORD and B',
      '== ORD ==',
      'alt ORD pays',
      'ORD -> B : pay',
      'return ORD done',
      'end',
    ];
    // From the declaration and from a message: the message alone.
    expect(await references(lines, 1, 12)).toEqual(['6:0-3']);
    expect(await references(lines, 6, 1)).toEqual(['6:0-3']);
    // On such a line, the word stands for nothing.
    for (const [line, column] of [
      [3, 6],
      [4, 3],
      [5, 4],
      [7, 7],
    ] as const) {
      expect(await references(lines, line, column), lines[line - 1]).toBe('nothing read');
    }
    // The first word of the line decides: a participant named as a group is not found from a line that starts with its name.
    expect(await references(['participant alt', 'participant B', 'alt -> B : x', 'B -> alt'], 1, 12)).toEqual(['4:5-8']);
  });

  it('finds a name the preprocessor defines on such a line, where it is read as anywhere', async () => {
    const lines = ['!$who = "Ann"', '!define WHO Ann', 'title $who and WHO', '== $who ==', 'A -> B : $who'];
    const uses = ['3:6-10', '4:3-7', '5:9-13'];
    expect(await references(lines, 3, 7)).toEqual(uses);
    expect(await references(lines, 1, 2)).toEqual(uses);
    expect(await references(lines, 3, 16)).toEqual(['3:15-18']);
  });

  it('finds an element a call of a bundled library declares, from the call and from each line that names it', async () => {
    const lines = [
      '!include <c4/c4_context>',
      'Person(customer, "Customer")',
      'System(shop, "customer shop")',
      'Rel(customer, shop, "customer orders")',
      'customer --> shop : pays',
    ];
    expect(await references(lines, 2, 8)).toEqual(['4:4-12', '5:0-8']);
    expect(await references(lines, 4, 5)).toEqual(['4:4-12', '5:0-8']);
    expect(await references(lines, 5, 14)).toEqual(['4:14-18', '5:13-17']);
    // Without the library, the call declares nothing.
    expect(await references(lines.slice(1), 1, 8)).toBe('nothing read');
  });

  it('leaves out a place that text not read may define again', async () => {
    const lines = ['!procedure P()', '!endprocedure', 'P()', '!$file = "parts.puml"', '!include $file', 'P()'];
    // From the call after the include that was not read, nothing to look for.
    expect(await references(lines, 6, 0)).toBe('nothing read');
    // From the call before it, that call alone.
    expect(await references(lines, 3, 0)).toEqual(['3:0-1']);
  });

  it('goes on into the local files the includes read, after the diagram', async () => {
    const files = { 'parts.iuml': ['P()', "' P()", '!$x = 1', 'A -> B : $x'] };
    const lines = ['!procedure P()', '!endprocedure', '!include parts.iuml', 'P()', 'A -> B : $x'];
    expect(await references(lines, 4, 0, files)).toEqual(['4:0-1', '/w/parts.iuml@0:0-1']);
    // A variable the file defines: where the diagram reads it, and in the file.
    expect(await references(lines, 5, 10, files)).toEqual(['5:9-11', '/w/parts.iuml@3:9-11']);
  });

  it('finds a use on a line of a file that goes on from the one before', async () => {
    const files = {
      'parts.puml': ['@startuml', '!$x = 1', 'A -> B : one \\', 'two $x', '!$x = $x + \\', '$x', 'A -> B : $x', '@enduml'],
    };
    const lines = ['!include parts.puml', 'A -> B : $x'];
    // The second line of an assignment reads the value the variable had before it.
    expect(await references(['!$x = 0', ...lines], 3, 10, files)).toEqual(['3:9-11', '/w/parts.puml@6:9-11']);
    files['parts.puml'].splice(4, 2);
    expect(await references(lines, 2, 10, files)).toEqual(['2:9-11', '/w/parts.puml@3:4-6', '/w/parts.puml@4:9-11']);
  });

  it('takes a line of a file with what the diagram has defined where it first reads it', async () => {
    const files = { 'parts.iuml': ['P()'] };
    const lines = ['!procedure P()', '!endprocedure', '!include parts.iuml', '!procedure P()', '!endprocedure', '!include parts.iuml', 'P()'];
    // The file's call is read first under the first definition.
    expect(await references(lines, 1, 11, files)).toEqual(['/w/parts.iuml@0:0-1']);
    expect(await references(lines, 4, 11, files)).toEqual(['7:0-1']);
  });

  it('looks for an element in the diagram alone', async () => {
    const files = { 'parts.iuml': ['A -> A'] };
    const lines = ['participant A', '!include parts.iuml', 'A -> A'];
    expect(await references(lines, 3, 0, files)).toEqual(['3:0-1', '3:5-6']);
  });

  it('answers nothing once the answer is no longer wanted or the reading is cancelled', async () => {
    const diagram = diagramOf(['!procedure P()', '!endprocedure', 'P()']);
    const read = readDiagram(diagram);
    const subject = referenceSubject(read, 0, 11);
    if (subject === null || !('goal' in subject)) {
      throw new Error('expected the definition of P');
    }
    const texts = new Map<string, string>();
    let cancelled = false;
    const whole = await diagramReading(diagram, sourcesOf({}, texts, () => cancelled));

    expect(await referencesTo(subject.goal, read, whole, texts, () => false)).toHaveLength(1);
    expect(await referencesTo(subject.goal, read, whole, texts, () => true)).toBeNull();

    // A reading cancelled while it reads what is defined at a line.
    cancelled = true;
    const again = await diagramReading(diagram, sourcesOf({}, texts, () => cancelled));
    expect(await referencesTo(subject.goal, read, again, texts, () => false)).toBeNull();
  });

  it('skips a file whose text is not at hand, and stops in a file as it does in the diagram', async () => {
    const diagram = diagramOf(['!procedure P()', '!endprocedure', 'P()', '!include parts.iuml']);
    const read = readDiagram(diagram);
    const subject = referenceSubject(read, 0, 11);
    if (subject === null || !('goal' in subject)) {
      throw new Error('expected the definition of P');
    }
    const texts = new Map<string, string>();
    const whole = await diagramReading(diagram, sourcesOf({ 'parts.iuml': ['P()'] }, texts));

    expect((await referencesTo(subject.goal, read, whole, texts, () => false))?.map(show)).toEqual(['3:0-1', '/w/parts.iuml@0:0-1']);
    expect((await referencesTo(subject.goal, read, whole, new Map(), () => false))?.map(show)).toEqual(['3:0-1']);
    // No longer wanted once the diagram is done: asked again at the file's line.
    let asked = 0;
    expect(await referencesTo(subject.goal, read, whole, texts, () => ++asked > 1)).toBeNull();
    expect(asked).toBe(2);
  });
});
