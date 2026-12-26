import { describe, expect, it } from 'vitest';

import {
  declaredAt,
  definitionsOfName,
  elementDeclaredAt,
  elementDescribed,
  elementsNamed,
  labelStart,
  libraryIncludeAt,
  nameAt,
  occurrencesIn,
  parameterAt,
  showsText,
  type NameAt,
} from '../../src/language/definitions';
import { readDiagram } from '../../src/language/macro-help';
import { macrosAt, type MacroSources } from '../../src/language/macros';

/** No include reads anything. */
const nothing: MacroSources = {
  file: () => Promise.resolve(null),
  library: () => Promise.resolve(undefined),
  cancelled: () => false,
};

/** The name at the `‸` of `marked` (a `.puml` file, the mark taken out), and the text of its line. */
function at(marked: readonly string[]): { found: NameAt | null; text: string } {
  const line = marked.findIndex((text) => text.includes('‸'));
  const column = (marked[line] ?? '').indexOf('‸');
  const lines = marked.map((text) => text.replace('‸', ''));
  return { found: nameAt(lines.join('\n'), line, column, { bare: false, first: 0 }), text: lines[line] ?? '' };
}

/** The lines of the document the definitions of the name at the `‸` are on, by what is defined before it. */
async function definedOn(marked: readonly string[]): Promise<{ lines: number[]; certainty: string } | null> {
  const { found, text } = at(marked);
  if (found === null) {
    return null;
  }
  const macros = await macrosAt(found.diagram, found.cursor, nothing);
  const entry = definitionsOfName(macros, found, text);
  return entry === null
    ? null
    : { lines: entry.candidates.map(({ macro }) => macro.origin.line), certainty: entry.certainty };
}

const TWO_DIAGRAMS = [
  '@startuml(id=first)',
  'participant "注文係" as A',
  'participant Server as B',
  'A -> B : hello A',
  '@enduml',
  '@startuml(id=second)',
  'participant "Other" as A',
  'A -> A : ping',
  '@enduml',
];

describe('labelStart', () => {
  it('finds the `:` a label follows, outside brackets', () => {
    expect(labelStart('A -> B : hello A')).toBe(7);
    expect(labelStart('A->B:hello')).toBe(4);
    expect(labelStart('[A:1] -> B : x')).toBe(11);
    expect(labelStart('A -> B')).toBe(Infinity);
  });

  it('passes over `::` and an actor written `:name:` where a line starts with it, or after `actor`', () => {
    expect(labelStart('A::b -> C')).toBe(Infinity);
    expect(labelStart(':Main Admin: --> (Use) : label')).toBe(23);
    expect(labelStart('actor :User: as U')).toBe(Infinity);
    // An activity is all label.
    expect(labelStart(':action;')).toBe(0);
  });
});

describe('nameAt', () => {
  it('reads a name on a line of the diagram as one that may be an element’s, before the label', () => {
    expect(at(['@startuml', '‸A -> B : hello A', '@enduml']).found).toMatchObject({
      name: 'A',
      start: 0,
      end: 1,
      call: false,
      element: { name: 'A', start: 0, end: 1 },
    });
    expect(at(['@startuml', 'A -> B : hello ‸A', '@enduml']).found?.element).toBeNull();
    expect(at(['@startuml', 'class com.‸foo.Bar', '@enduml']).found?.element).toEqual({
      name: 'com.foo.Bar',
      start: 6,
      end: 17,
    });
  });

  it('reads a call, and a name starting with `$` in quoted text and in the path of an include', () => {
    expect(at(['@startuml', '!procedure P($a)', '!endprocedure', '‸P(1)', '@enduml']).found).toMatchObject({
      name: 'P',
      call: true,
    });
    expect(at(['@startuml', 'A -> B : "‸$x"', '@enduml']).found).toMatchObject({ name: '$x', element: null });
    expect(at(['@startuml', '!include ‸$dir/a.puml', '@enduml']).found).toMatchObject({ name: '$dir', element: null });
  });

  it('reads nothing in a comment, quoted text or the path of an include, but a `$` name', () => {
    expect(at(['@startuml', "' ‸P(1)", '@enduml']).found).toBeNull();
    expect(at(['@startuml', 'A -> B : "‸x"', '@enduml']).found).toBeNull();
    expect(at(['@startuml', 'note over A : ‸x', '@enduml']).found).toBeNull();
    expect(at(['@startuml', '!include $dir/‸a.puml', '@enduml']).found).toBeNull();
    expect(at(['‸A -> B']).found).toBeNull();
  });

  it('reads nothing in the comment a line ends with, an element no more than a variable', () => {
    expect(at(['@startuml', "Web -> B : t /' was ‸$x '/", '@enduml']).found).toBeNull();
    expect(at(['@startuml', "Web -> B /' not ‸Web '/", '@enduml']).found).toBeNull();
    expect(at(['@startuml', "!$b = 1 /' see ‸$a '/", '@enduml']).found).toBeNull();
    expect(at(['@startuml', "‸Web -> B /' not Web '/", '@enduml']).found?.element).toMatchObject({ name: 'Web' });
  });

  it('does not read a preprocessor line as naming an element', () => {
    expect(at(['@startuml', '!$x = ‸A', '@enduml']).found).toMatchObject({ name: 'A', element: null });
  });

  it('reads nothing on the name or a parameter a line declares, and reads the names in a default', async () => {
    expect(at(['@startuml', '!procedure ‸P($a)', '!endprocedure', '@enduml']).found).toBeNull();
    expect(at(['@startuml', '!procedure P(‸$a)', '!endprocedure', '@enduml']).found).toBeNull();
    expect(at(['@startuml', '!function $f($a, ‸$b = 1)', '!endfunction', '@enduml']).found).toBeNull();
    expect(at(['@startuml', '!define F(‸x) [x]', '@enduml']).found).toBeNull();
    expect(at(['@startuml', '!procedure P($a = ‸$x)', '!endprocedure', '@enduml']).found).toMatchObject({ name: '$x' });
    // Not the variable of the same name defined before it.
    expect(await definedOn(['@startuml', '!$a = 1', '!procedure P(‸$a)', '!endprocedure', '@enduml'])).toBeNull();
  });
});

describe('definitionsOfName', () => {
  const OVERLOADS = ['@startuml', '!procedure P($a)', '!endprocedure', '!procedure P($a, $b = 2)', '!endprocedure'];

  it('picks a call’s definition by the arguments it is given, read whole', async () => {
    expect(await definedOn([...OVERLOADS, '‸P(1, "a, b")', '@enduml'])).toEqual({ lines: [3], certainty: 'resolved' });
    expect(await definedOn([...OVERLOADS, '‸P(1)', '@enduml'])).toEqual({ lines: [1], certainty: 'resolved' });
    expect(await definedOn([...OVERLOADS, '‸P(1, 2, 3)', '@enduml'])).toBeNull();
  });

  it('picks as the engine does, by the arguments given by position, else by one that takes those given by name', async () => {
    // TFunctionSignature counts the arguments by position alone, and compares no names.
    expect(await definedOn([...OVERLOADS, '‸P($b = 3, 1)', '@enduml'])).toEqual({ lines: [1], certainty: 'resolved' });
    const defaults = ['!procedure Q($a)', '!endprocedure', '!procedure Q($a = 1, $b = 2)', '!endprocedure'];
    expect(await definedOn(['@startuml', ...defaults, '‸Q($b = 3)', '@enduml'])).toEqual({
      lines: [3],
      certainty: 'resolved',
    });
  });

  it('takes only what is defined before the cursor, and finds a variable by its name', async () => {
    expect(await definedOn(['@startuml', '‸P()', '!procedure P()', '!endprocedure', '@enduml'])).toBeNull();
    expect(await definedOn(['@startuml', '!$x = 1', '!$x = 2', 'A -> B : ‸$x', '@enduml'])).toEqual({
      lines: [2],
      certainty: 'resolved',
    });
    expect(await definedOn(['@startuml', '!define WHO Bob', 'Alice -> ‸WHO', '@enduml'])).toEqual({
      lines: [1],
      certainty: 'resolved',
    });
  });

  it('finds a variable by its other spelling in an expression, and by a `$` before the one it is kept by', async () => {
    const dollar = ['@startuml', '!$shop = "SHOP"', '!procedure $box($a)', '!endprocedure'];
    const variable = { lines: [1], certainty: 'resolved' };
    expect(await definedOn([...dollar, '$box(‸shop)', '@enduml'])).toEqual(variable);
    expect(await definedOn([...dollar, '!if ‸shop == "SHOP"', '!endif', '@enduml'])).toEqual(variable);
    expect(await definedOn([...dollar, '!$b = %upper(‸shop)', '@enduml'])).toEqual(variable);
    // Text, a string and an argument read as text hold the word itself.
    expect(await definedOn([...dollar, 'A -> B : ‸shop', '@enduml'])).toBeNull();
    expect(await definedOn([...dollar, '$box("‸shop")', '@enduml'])).toBeNull();
    expect(await definedOn([...dollar, '!unquoted procedure $raw($a)', '!endprocedure', '$raw(‸shop)', '@enduml'])).toBeNull();
    // The engine leaves the `$` before the value of a variable without one.
    expect(await definedOn(['@startuml', '!shop = "SHOP"', 'A -> B : ‸$shop', '@enduml'])).toEqual(variable);
    expect(await definedOn(['@startuml', '!function $f($n) !return ‸n + 1', '@enduml'])).toEqual(variable);
  });

  it('takes a name before a `(` for a variable where nothing called has the name, as the engine does', async () => {
    const defined = ['@startuml', '!$total = "100"', '!define TOTAL 100'];
    const variable = { lines: [1], certainty: 'resolved' };
    expect(await definedOn([...defined, 'A -> B : ‸$total(税込)', '@enduml'])).toEqual(variable);
    expect(await definedOn([...defined, 'participant "‸$total(beta)" as P', '@enduml'])).toEqual(variable);
    expect(await definedOn([...defined, 'A -> B : ‸TOTAL(税込)', '@enduml'])).toEqual({ lines: [2], certainty: 'resolved' });
    expect(await definedOn(['@startuml', '!procedure $method($name)', '+ ‸$name()', '!endprocedure', '@enduml'])).toEqual(variable);
    // Whatever arguments it takes, one that is called is called.
    const called = [...defined, '!procedure $total($a)', '!endprocedure'];
    expect(await definedOn([...called, '‸$total(1)', '@enduml'])).toEqual({ lines: [3], certainty: 'resolved' });
    expect(await definedOn([...called, '‸$total(1, 2)', '@enduml'])).toBeNull();
  });

  it('takes no variable where the engine reads a call of that name, or text that was not read may define one', async () => {
    // An expression calls any name before a `(`, and a built-in function's name starts with `%`.
    expect(await definedOn(['@startuml', '!$total = 1', '!$x = ‸$total(1)', '@enduml'])).toBeNull();
    expect(await definedOn(['@startuml', '!upper = "x"', 'A -> B : %‸upper("a")', '@enduml'])).toBeNull();
    const unread = ['@startuml', '!include %getenv("PARTS")', '!$total = 1'];
    expect(await definedOn([...unread, 'A -> B : ‸$total(1)', '@enduml'])).toEqual({ lines: [2], certainty: 'unresolved' });
    expect(await definedOn([...unread, 'A -> B : ‸$total', '@enduml'])).toEqual({ lines: [2], certainty: 'resolved' });
  });

  it('takes the name an argument is given by for the parameter, not for a variable of that name', async () => {
    const called = ['@startuml', '!$to = "Web"', '!procedure $send($from, $to = "A")', '!endprocedure', '!$x = 1'];
    const parameter = { lines: [2], certainty: 'resolved' };
    expect(await definedOn([...called, '$send("B", ‸$to = "C")', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...called, '$send( ‸$to="C", "B")', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...called, '!function $who($to) !return $to', 'A -> B : x $who(‸$to = "C")', '@enduml'])).toEqual({
      lines: [5],
      certainty: 'resolved',
    });
    expect(await definedOn([...called, '!unquoted procedure $raw($to)', '!endprocedure', '$raw(‸$to = C)', '@enduml'])).toEqual({
      lines: [5],
      certainty: 'resolved',
    });
    // Its value reads the variable, and so does what is no such name.
    const variable = { lines: [1], certainty: 'resolved' };
    expect(await definedOn([...called, '$send("B", $to = ‸$to)', '@enduml'])).toEqual(variable);
    expect(await definedOn([...called, '$send("B", $to = "C" + ‸$to)', '@enduml'])).toEqual(variable);
    expect(await definedOn([...called, '!define D(x) [x]', 'D(‸$to = 1)', '@enduml'])).toEqual(variable);
    // The engine calls the one of as many parameters as there are arguments by position, which has no $to.
    expect(await definedOn([...called, '!procedure $send($from)', '!endprocedure', '$send(1, ‸$to = 2)', '@enduml'])).toBeNull();
    // No definition takes the call.
    expect(await definedOn([...called, '$send("B", ‸$x = "C")', '@enduml'])).toBeNull();
  });

  it('takes such a name in an expression for a variable where there is one, as the engine puts its value there', async () => {
    const f = ['!function $f($a = 1)', '!return $a', '!endfunction'];
    const variable = { lines: [1], certainty: 'resolved' };
    const parameter = { lines: [1], certainty: 'resolved' };
    expect(await definedOn(['@startuml', '!$a = "x"', ...f, '!$b = $f(‸$a = 5)', '@enduml'])).toEqual(variable);
    expect(await definedOn(['@startuml', '!$a = "x"', ...f, '!if $f(‸$a == 5)', '!endif', '@enduml'])).toEqual(variable);
    expect(await definedOn(['@startuml', ...f, '!$b = $f(‸$a = 5)', '@enduml'])).toEqual(parameter);
    // Compared, it is no name of an argument.
    expect(await definedOn(['@startuml', ...f, '!$b = $f(‸$a == 5)', '@enduml'])).toBeNull();
  });

  it('takes the text a line defines a function or a macro with as a body, which reads its parameters first', async () => {
    const defined = ['@startuml', '!$color = "red"', '!define name Ann'];
    const parameter = { lines: [3], certainty: 'resolved' };
    expect(await definedOn([...defined, '!function $dark($color) !return ‸$color + "-dark"', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...defined, '  !unquoted function $dark($color) return ‸$color', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...defined, '!define TAG(name) [‸name]', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...defined, '!define METHOD(name, type) + ‸name() : type', '@enduml'])).toEqual(parameter);
    expect(await definedOn([...defined, "/' tag '/ !define TAG(name) [‸name]", '@enduml'])).toEqual(parameter);
  });

  it('takes a parameter of such a line for nothing outside that text: a default is worked out before there are any', async () => {
    const defined = ['@startuml', '!$color = "red"'];
    const variable = { lines: [1], certainty: 'resolved' };
    expect(await definedOn([...defined, '!function $dark($color, $by = ‸$color) !return $by', '@enduml'])).toEqual(variable);
    expect(await definedOn([...defined, '!function $dark($by) !return ‸$color', '@enduml'])).toEqual(variable);
    expect(await definedOn([...defined, '!function $dark($color) !return 1', 'A -> B : ‸$color', '@enduml'])).toEqual(variable);
    expect(await definedOn(['@startuml', '!function $dark($a, $by = ‸$a) !return $by', '@enduml'])).toBeNull();
  });

  it('gives each definition a call may stand for when several may', async () => {
    const branches = ['!if %true()', '!procedure P()', '!endprocedure', '!else', '!procedure P()', '!endprocedure', '!endif'];
    expect(await definedOn(['@startuml', ...branches, '‸P()', '@enduml'])).toEqual({
      lines: [2, 5],
      certainty: 'ambiguous',
    });
  });
});

describe('occurrencesIn', () => {
  /** Each place the diagram of `lines` reads `name` at: `line:start-end`, `()` for a call, `@` for what may name an element. */
  const found = (lines: readonly string[], name: string): string[] =>
    occurrencesIn(readDiagram({ lines, numbers: lines.map((_, index) => index) }), name).map(
      ({ index, start, end, call, element }) =>
        `${String(index)}:${String(start)}-${String(end)}${call ? '()' : ''}${element === null ? '' : '@'}`
    );

  it('finds each call and variable written whole, and not in a comment, quoted text or what a line declares', () => {
    const lines = [
      '!procedure P($a)',
      '  A -> B : $a "$a"',
      '!endprocedure',
      'P(1) P(2)',
      "' P(3) $a",
      'A -> B : "P(4)"',
      'PP(5) $ab',
    ];
    expect(found(lines, 'P')).toEqual(['3:0-1()@', '3:5-6()@']);
    expect(found(lines, '$a')).toEqual(['1:11-13', '1:15-17']);
  });

  it('finds a name as an element before the label of its line, and as a name only after it', () => {
    const lines = ['participant "Order" as A', 'A -> B : hello A', 'B -> A'];
    expect(found(lines, 'A')).toEqual(['0:23-24@', '1:0-1@', '1:15-16', '2:5-6@']);
  });

  it('finds a name right after a written `\\n`, a call or not', () => {
    const lines = ['A -> B : one\\nFOO', 'A -> B : one\\nFOO(1)', 'A -> B : one\\tFOO'];
    expect(found(lines, 'FOO')).toEqual(['0:14-17', '1:14-17()']);
  });

  it('finds a name in a title on one line, where the engine puts what it stands for', () => {
    const lines = ['!define FOO bar', 'title Overview of FOO', 'header FOO', 'right footer FOO'];
    expect(found(lines, 'FOO').map((place) => place.replace('@', ''))).toEqual(['1:18-21', '2:7-10', '3:13-16']);
  });
});

describe('declaredAt', () => {
  const diagram = { lines: ['!procedure P($a, $b = 1)', '!endprocedure', '!$v = 2', 'P(1)'], numbers: [1, 2, 3, 4] };
  const place = { source: 'document' } as const;

  it('reads the definition whose name or parameter the cursor is on, as the walk of what is defined takes it', () => {
    expect(declaredAt(diagram, 0, 11, place)).toMatchObject({
      kind: 'procedure',
      name: 'P',
      origin: { source: 'document', line: 1, start: 11, end: 12, last: 2 },
    });
    expect(declaredAt(diagram, 0, 12, place)?.name).toBe('P');
    expect(declaredAt(diagram, 0, 14, place)).toMatchObject({ kind: 'parameter', name: '$a', origin: { line: 1, start: 11 } });
    expect(declaredAt(diagram, 0, 18, place)).toMatchObject({ kind: 'parameter', name: '$b', value: '1' });
    expect(declaredAt(diagram, 2, 2, place)).toMatchObject({ kind: 'variable', name: '$v', origin: { line: 3 } });
  });

  it('reads nothing on the keyword, on a call or off the lines of the diagram', () => {
    expect(declaredAt(diagram, 0, 3, place)).toBeNull();
    expect(declaredAt(diagram, 3, 0, place)).toBeNull();
    expect(declaredAt(diagram, 9, 0, place)).toBeNull();
  });
});

describe('elementDeclaredAt', () => {
  it('reads the name of the element a line declares with its keyword, where the cursor is on that name', () => {
    const diagram = { lines: ['participant "Order" as A', 'class C {', '}', 'A -> C'], numbers: [1, 2, 3, 4] };
    expect(elementDeclaredAt(diagram, 0, 23)).toBe('A');
    expect(elementDeclaredAt(diagram, 0, 24)).toBe('A');
    expect(elementDeclaredAt(diagram, 1, 6)).toBe('C');
    // Its display name, and a line that only uses it.
    expect(elementDeclaredAt(diagram, 0, 14)).toBeNull();
    expect(elementDeclaredAt(diagram, 3, 0)).toBeNull();
  });
});

describe('parameterAt', () => {
  it('finds a parameter by its whole name after the name the line declares', () => {
    expect(parameterAt('!procedure P($a, $ab)', 12, '$ab')).toBe(17);
    expect(parameterAt('!procedure P($ab, $a)', 12, '$a')).toBe(18);
    expect(parameterAt('!function $a($a)', 12, '$a')).toBe(13);
    expect(parameterAt('!procedure P($a)', 12, '$b')).toBe(-1);
  });
});

describe('elementsNamed', () => {
  it('finds what the diagram the cursor is in declares, and not the other diagram', () => {
    const first = at(TWO_DIAGRAMS.map((line, index) => (index === 3 ? `‸${line}` : line))).found;
    const second = at(TWO_DIAGRAMS.map((line, index) => (index === 7 ? `‸${line}` : line))).found;
    if (first === null || second === null) {
      throw new Error('no name');
    }
    const firstA = elementsNamed(first.diagram, 'A');
    expect(firstA).toEqual([{ line: 1, start: 21, end: 22, last: 1 }]);
    expect((TWO_DIAGRAMS[1] ?? '').slice(21, 22)).toBe('A');
    expect(elementsNamed(second.diagram, 'A')).toEqual([{ line: 6, start: 23, end: 24, last: 6 }]);
    expect(elementsNamed(first.diagram, 'Server')).toEqual([]);
    expect(elementsNamed(first.diagram, 'B')).toEqual([{ line: 2, start: 22, end: 23, last: 2 }]);
  });

  it('finds each declaration of the name, a body to its end', () => {
    const lines = ['@startuml', 'package P {', '  class C', '}', 'class C', '‸C -> P', '@enduml'];
    const found = at(lines).found;
    if (found === null) {
      throw new Error('no name');
    }
    expect(elementsNamed(found.diagram, 'C')).toEqual([
      { line: 2, start: 8, end: 9, last: 2 },
      { line: 4, start: 6, end: 7, last: 4 },
    ]);
    expect(elementsNamed(found.diagram, 'P')).toEqual([{ line: 1, start: 8, end: 9, last: 3 }]);
  });

  it('finds what a call of a bundled library declares too, among the lines that declare the name', () => {
    const lines = ['@startuml', 'Person(customer, "Customer")', 'actor customer', 'Rel(‸customer, shop, "orders")', '@enduml'];
    const found = at(lines).found;
    if (found === null) {
      throw new Error('no name');
    }
    const called = [
      { name: 'shop', line: 9, start: 7, end: 11, keyword: 'System', display: 'Shop' },
      { name: 'customer', line: 1, start: 7, end: 15, keyword: 'Person', display: 'Customer' },
    ];
    expect(elementsNamed(found.diagram, 'customer', called)).toEqual([
      { line: 1, start: 7, end: 15, last: 1 },
      { line: 2, start: 6, end: 14, last: 2 },
    ]);
    expect(elementsNamed(found.diagram, 'shop', called)).toEqual([{ line: 9, start: 7, end: 11, last: 9 }]);
    expect(elementsNamed(found.diagram, 'customer')).toEqual([{ line: 2, start: 6, end: 14, last: 2 }]);
  });
});

describe('elementDescribed', () => {
  it('describes the one element the diagram declares under a name: its keyword, the name shown for an alias, and its line as written', () => {
    const found = at([
      '@startuml',
      '  participant "注文サービス" as ORD  ',
      'database DB as "Orders"',
      'class Order <<aggregate>> #lightblue {',
      '}',
      'abstract class Shape',
      '‸ORD -> DB',
      '@enduml',
    ]).found;
    if (found === null) {
      throw new Error('no name');
    }
    expect(elementDescribed(found.diagram, 'ORD')).toEqual({
      keyword: 'participant',
      display: '注文サービス',
      line: 1,
      declaration: 'participant "注文サービス" as ORD',
    });
    expect(elementDescribed(found.diagram, 'DB')).toEqual({
      keyword: 'database',
      display: 'Orders',
      line: 2,
      declaration: 'database DB as "Orders"',
    });
    expect(elementDescribed(found.diagram, 'Order')).toEqual({
      keyword: 'class',
      display: '',
      line: 3,
      declaration: 'class Order <<aggregate>> #lightblue {',
    });
    expect(elementDescribed(found.diagram, 'Shape')).toEqual({
      keyword: 'abstract',
      display: '',
      line: 5,
      declaration: 'abstract class Shape',
    });
  });

  it('describes what the diagram the cursor is in declares, on its line of the document', () => {
    const first = at(TWO_DIAGRAMS.map((line, index) => (index === 3 ? `‸${line}` : line))).found;
    const second = at(TWO_DIAGRAMS.map((line, index) => (index === 7 ? `‸${line}` : line))).found;
    if (first === null || second === null) {
      throw new Error('no name');
    }
    expect(elementDescribed(first.diagram, 'A')).toMatchObject({ display: '注文係', line: 1 });
    expect(elementDescribed(second.diagram, 'A')).toMatchObject({ display: 'Other', line: 6 });
    expect(elementDescribed(second.diagram, 'B')).toBeNull();
  });

  it('describes nothing under a name no line declares, or more than one does', () => {
    const found = at([
      '@startuml',
      'package P {',
      '  class C',
      '}',
      'class C',
      'P -> Q : only in a relation',
      '‸C -> P',
      '@enduml',
    ]).found;
    if (found === null) {
      throw new Error('no name');
    }
    expect(elementDescribed(found.diagram, 'C')).toBeNull();
    expect(elementDescribed(found.diagram, 'Q')).toBeNull();
    expect(elementDescribed(found.diagram, 'P')).toMatchObject({ keyword: 'package', line: 1, declaration: 'package P {' });
  });

  it('describes what one call of a bundled library declares: the procedure called, the label given and the line', () => {
    const found = at(['@startuml', '  Person(customer, "Customer")  ', 'participant Twice', '‸customer -> Twice', '@enduml']).found;
    if (found === null) {
      throw new Error('no name');
    }
    const called = [
      { name: 'customer', line: 1, start: 9, end: 17, keyword: 'Person', display: 'Customer' },
      { name: 'Twice', line: 1, start: 0, end: 5, keyword: 'System', display: '' },
    ];
    expect(elementDescribed(found.diagram, 'customer', called)).toEqual({
      keyword: 'Person',
      display: 'Customer',
      line: 1,
      declaration: 'Person(customer, "Customer")',
    });
    // One a line with a keyword declares as well is declared twice, as one two calls declare is.
    expect(elementDescribed(found.diagram, 'Twice', called)).toBeNull();
    expect(elementDescribed(found.diagram, 'customer', [...called, ...called])).toBeNull();
    expect(elementDescribed(found.diagram, 'customer')).toBeNull();
  });
});

describe('showsText', () => {
  it.each([
    'title Order flow',
    'title: Order flow',
    '  Title Order',
    'TITLE Order -> Shop',
    'header Order page',
    'footer Order page',
    'center footer Order',
    'Right  Header Order',
    'leftheader Order',
    'centerfooter -> Order : x',
    'caption Order',
    'legend right',
    'mainframe Order',
    'alt Order paid',
    'else Order refused',
    'opt Order',
    'loop Order times',
    'par',
    'par2 Order',
    'also Order',
    'break Order',
    'critical Order',
    'group Order [label]',
    'partition Order {',
    'return Order done',
    '== Order ==',
    '====',
    '...',
    '...Order waits...',
    `${String.fromCodePoint(0x2026)}Order`,
    `${String.fromCodePoint(0xa0)}title Order`,
    '\ttitle Order',
  ])('takes the words of %j for text', (line) => {
    expect(showsText(line)).toBe(true);
  });

  it.each([
    'Order -> Shop : title',
    'activate Order',
    'destroy Order',
    'note left of Order',
    'note over Order : told',
    'ref over Order, Shop : r',
    'hide Order',
    'Order : field',
    'Order --> [*]',
    'Order ..> Shop',
    'Order == Shop',
    '== Order',
    '..Order..',
    'participant "A title" as Order',
    'class Order {',
    'titles -> Order',
    'title_page -> Order',
    'alternative -> Order',
    'returns -> Order',
    'groups -> Order',
    'left -> Order',
    'left to right direction',
    'center --> footer',
    'right headers Order',
    'end',
    '',
  ])('leaves the names of %j to be read', (line) => {
    expect(showsText(line)).toBe(false);
  });
});

describe('libraryIncludeAt', () => {
  it('reads the bundled library’s file an include names, in lower case, where the cursor is on its path', () => {
    expect(libraryIncludeAt('!include <C4/C4_Context>', 12)).toEqual({
      library: 'c4',
      key: 'c4_context',
      start: 9,
      end: 24,
    });
    expect(libraryIncludeAt('  !include_once <azure/Compute/AzureFunction>', 20)).toMatchObject({
      library: 'azure',
      key: 'compute/azurefunction',
    });
  });

  it('reads nothing off the path, for a path put together, a section, a local file or a line that is no include', () => {
    expect(libraryIncludeAt('!include <C4/C4_Context>', 3)).toBeNull();
    expect(libraryIncludeAt('!include <C4/$name>', 12)).toBeNull();
    expect(libraryIncludeAt('!includesub <C4/C4>!PART', 14)).toBeNull();
    expect(libraryIncludeAt('!include common.puml', 12)).toBeNull();
    expect(libraryIncludeAt('!include <C4>', 10)).toBeNull();
    expect(libraryIncludeAt('A -> B', 1)).toBeNull();
  });
});
