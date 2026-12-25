import { splitLines } from '../core/lines';
import type { CalledElement } from './called-elements';
import {
  declaredAt,
  definitionsOfName,
  elementDeclaredAt,
  elementsNamed,
  nameIn,
  occurrencesIn,
  showsText,
  type NameAt,
  type Occurrence,
} from './definitions';
import { readDiagram, type DiagramText } from './macro-help';
import { sameMacro, spellingsOf, type DiagramLines, type DiagramReading, type Macro, type Macros } from './macros';

/**
 * Find All References: each place where Go to Definition
 * (src/language/definitions.ts) would go to what the name at the cursor
 * stands for, or to the definition whose name the cursor is on.
 *
 * A procedure, function, macro or variable is looked for in the diagram
 * and in the local files its includes read, each line of a file as the
 * diagram first reads it; an element, in the diagram alone, whether a
 * keyword declares it or a call of a bundled library
 * (src/language/called-elements.ts). Other diagrams
 * and the files of the bundled libraries are not searched. A place where
 * text that was not read may stand for the name is not one: nothing says
 * that it goes there.
 *
 * Like the folding, this has no dependency on the `vscode` module.
 */

/**
 * What references are looked for to: definitions, those a name may stand
 * for or the one whose name the cursor is on, or the element of a name
 * that the diagram declares.
 */
export type ReferenceGoal = { readonly macros: readonly Macro[] } | { readonly element: string };

/** A name in a line of a diagram, as {@link nameIn} reads it. */
export type NameWritten = Omit<NameAt, 'diagram' | 'cursor'>;

/**
 * What is at the cursor before what the diagram defines is read: what to
 * look for already, on a line that declares it, or a name whose
 * definitions are to be read first.
 */
export type ReferenceSubject = { readonly goal: ReferenceGoal } | { readonly name: NameWritten };

/**
 * What the cursor is on, at column `column` of the line of index `here` of
 * the diagram `read`: the definition or the parameter that line declares
 * there, the element it declares there, or the name written there. Null
 * where there is none: in a comment, on a keyword, in a label's words.
 */
export function referenceSubject(read: DiagramText, here: number, column: number): ReferenceSubject | null {
  const declared = declaredAt(read.diagram, here, column, { source: 'document' });
  if (declared !== null) {
    return { goal: { macros: [declared] } };
  }
  const element = elementDeclaredAt(read.diagram, here, column);
  if (element !== null) {
    return { goal: { element } };
  }
  const name = nameIn(read, here, column);
  return name === null ? null : { name };
}

/**
 * What the name `at`, written on the line `text` of `diagram`, refers to
 * where `macros` are defined: the definitions it may stand for, or, for a
 * name that is no call and that nothing defines, the element of that name
 * the diagram declares, with a keyword or by a call among `called`. Null
 * when it stands for nothing that was read, which text that was not read
 * may be why. On a line that shows its words as text ({@link showsText}) a
 * word is not the name of an element; a name the preprocessor defines is
 * read there as anywhere.
 */
export function goalOfName(
  macros: Macros,
  at: NameWritten,
  diagram: DiagramLines,
  text: string,
  called: readonly CalledElement[] = []
): ReferenceGoal | null {
  const entry = definitionsOfName(macros, at, text);
  if (entry !== null) {
    return entry.certainty === 'unresolved' ? null : { macros: entry.candidates.map(({ macro }) => macro) };
  }
  return !at.call && at.element !== null && !showsText(text) && elementsNamed(diagram, at.element.name, called).length > 0
    ? { element: at.element.name }
    : null;
}

/**
 * Where a reference is written: its line and its columns in that line, in
 * the diagram's document (`file` null, the columns those of the diagram's
 * line) or in the local file the include session knows as `file`.
 */
export interface ReferencePlace {
  readonly file: string | null;
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

/**
 * Each place that refers to `goal`: in the diagram `read`, with what is
 * defined at each line (`whole` is what the diagram reads), then, for
 * definitions, in the local files its includes read (`texts`, by the id of
 * each), where what is defined is what the diagram has defined where it
 * first reads each line. A line that declares the element, with a keyword
 * or by a call among `called`, is its definition, not a reference to it.
 * Null once the answer is no longer wanted (`stale`) or the reading was
 * cancelled.
 */
export async function referencesTo(
  goal: ReferenceGoal,
  read: DiagramText,
  whole: DiagramReading,
  texts: ReadonlyMap<string, string>,
  stale: () => boolean,
  called: readonly CalledElement[] = []
): Promise<ReferencePlace[] | null> {
  const { diagram } = read;
  const declarations = 'element' in goal ? elementsNamed(diagram, goal.element, called) : [];
  /** Whether Go to Definition from `at`, on line `written` where `macros` are defined, goes to the goal. */
  const goesToGoal = (macros: Macros, at: Occurrence, written: string): boolean => {
    const entry = definitionsOfName(macros, at, written);
    if ('element' in goal) {
      return entry === null && !at.call && at.element?.name === goal.element && !showsText(written);
    }
    return (
      entry !== null &&
      entry.certainty !== 'unresolved' &&
      entry.candidates.some(({ macro }) => goal.macros.some((one) => sameMacro(one, macro)))
    );
  };
  const names = 'element' in goal ? [goal.element] : goal.macros.slice(0, 1).flatMap(spellingsOf);
  const namedIn = (text: DiagramText): Occurrence[] =>
    names
      .flatMap((name) => occurrencesIn(text, name))
      .sort((one, other) => one.index - other.index || one.start - other.start);
  const places: ReferencePlace[] = [];

  for (const occurrence of namedIn(read)) {
    const line = diagram.numbers[occurrence.index] ?? 0;
    const { start, end } = 'element' in goal && occurrence.element !== null ? occurrence.element : occurrence;
    if (declarations.some((declared) => declared.line === line && declared.start === start)) {
      continue;
    }
    const macros = await whole.at(line);
    if (stale() || macros.status === 'cancelled') {
      return null;
    }
    if (goesToGoal(macros, occurrence, diagram.lines[occurrence.index] ?? '')) {
      places.push({ file: null, line, start, end });
    }
  }
  if (!('element' in goal)) {
    for (const [id, numbers] of whole.files) {
      const written = texts.get(id);
      if (written === undefined) {
        continue;
      }
      const all = splitLines(written);
      const lines = [...numbers].sort((one, other) => one - other);
      const inFile = readDiagram({ lines: lines.map((line) => all[line] ?? ''), numbers: lines });
      for (const occurrence of namedIn(inFile)) {
        const line = lines[occurrence.index] ?? 0;
        const macros = await whole.inFile(id, line);
        if (stale() || macros?.status === 'cancelled') {
          return null;
        }
        if (macros !== null && goesToGoal(macros, occurrence, inFile.diagram.lines[occurrence.index] ?? '')) {
          places.push({ file: id, line, start: occurrence.start, end: occurrence.end });
        }
      }
    }
  }
  return places;
}
