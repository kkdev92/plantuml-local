import { lineType } from '../core/engine-lines';
import { callNamedAt, writtenArguments, type Call, type CallArgument } from './calls';
import { declarationsOf, hasBody, type Definition, type Parameter } from './declarations';
import type { DiagramText } from './macro-help';
import { definitionsFor, readingOf, type Macros } from './macros';

/**
 * The elements a diagram declares by calling a bundled library:
 * `Person(customer, "Customer")` of C4 declares `customer`, and
 * `AzureFunction(fn, "Orders", "Node")` of the Azure icons declares `fn`,
 * as a line with a keyword declares the name after it
 * (src/language/symbols.ts). Go to Definition, Find All References, the
 * hover and the completion take each for an element of the diagram.
 *
 * No procedure is known by its name here, and nothing is run. A call that
 * starts a line declares an element when every definition it may stand for
 * (src/language/macros.ts) is one of a bundled library whose first
 * parameter is the alias of what it draws: `$alias` in C4, `e_alias` in
 * the Azure icons. The argument the call gives that parameter, written as
 * a plain name, is the alias.
 *
 * So a call that the diagram or a file of the workspace may define
 * declares none, as that text may make anything of the name; nor does one
 * that text that was not read may define again, one in the body of a
 * definition, which only a call runs, or one whose alias is put together
 * when the text runs: in quotes, a variable, a name the text gives a
 * value, an expression. A call under `!if` is read like any other, as a
 * line with a keyword there is.
 *
 * Like the folding, this has no dependency on the `vscode` module.
 */

/** An element a call declares. */
export interface CalledElement {
  /** The alias the call gives it. */
  name: string;
  /** The line of the document the call is on, and the columns of the alias in that line of the diagram. */
  line: number;
  start: number;
  end: number;
  /** The procedure or macro called, as written. */
  keyword: string;
  /** The label the call gives, as written, without the quotes around it; '' without one, and when it is the alias again. */
  display: string;
}

/** What the bundled libraries name the parameter that is the alias of what a call draws, and the one that is its label. */
const ALIAS: ReadonlySet<string> = new Set(['$alias', 'e_alias']);
const LABEL: ReadonlySet<string> = new Set(['$label', 'e_label']);

/** A call that starts a line: its name, right before its `(`. */
const CALL = /^\s*(\$?[_\p{L}][_\p{L}0-9]*)\(/u;
/** A name as a line of a diagram names an element (src/language/definitions.ts). */
const PLAIN_NAME = /^[\p{L}\p{N}_.@]+$/u;
/** One string, and nothing put together. */
const QUOTED = /^"([^"]*)"$/;

/**
 * Where a call starts a line of `read`, by the index of the line: a line
 * of the diagram itself, outside a comment, a note and the like, and
 * outside the body of a definition.
 */
function callLines(read: DiagramText): { index: number; start: number }[] {
  const { lines, numbers } = read.diagram;
  const bodies = declarationsOf(lines, numbers).filter(
    (declaration): declaration is Definition => declaration.type === 'definition' && hasBody(declaration)
  );
  // A body never closed holds every line after it.
  const inBody = (line: number): boolean =>
    bodies.some(({ line: from, last }) => from < line && (last === from || line <= last));
  const found: { index: number; start: number }[] = [];
  lines.forEach((text, index) => {
    const call = CALL.exec(text);
    if (
      call !== null &&
      read.code.has(index) &&
      read.typed[index]?.whole === false &&
      lineType(text) === 'plain' &&
      !inBody(numbers[index] ?? index)
    ) {
      found.push({ index, start: call[0].length - 1 - (call[1] ?? '').length });
    }
  });
  return found;
}

/** Whether a line of `read` starts with a call, so that one may declare an element: else nothing is to be read. */
export function startsCalls(read: DiagramText): boolean {
  return callLines(read).length > 0;
}

/**
 * The argument `call` gives the parameter at `index` of `parameters`, as
 * the engine hands the arguments out (TFunctionImpl.getNewMemory
 * upstream): the one given by the parameter's name, or the next of those
 * given by place once each parameter before it that none is named for has
 * taken one.
 */
function argumentFor(call: Call, parameters: readonly Parameter[], index: number): CallArgument | undefined {
  const wanted = parameters[index]?.name;
  if (wanted === undefined) {
    return undefined;
  }
  const isNamed = (name: string): boolean => call.arguments.some((given) => given.name === name);
  const before = parameters.slice(0, index).filter(({ name }) => !isNamed(name)).length;
  return (
    call.arguments.find(({ name }) => name === wanted) ?? call.arguments.filter(({ name }) => name === undefined)[before]
  );
}

/** An argument as written on the line `text`, without the name it is given by and the white space around it, and where it starts. */
function valueOf(argument: CallArgument, text: string): { value: string; start: number } {
  const written = text.slice(argument.start, argument.end);
  const from = argument.name === undefined ? 0 : written.indexOf('=') + 1;
  const value = written.slice(from);
  return { value: value.trim(), start: argument.start + from + value.length - value.trimStart().length };
}

/**
 * The elements the calls of the diagram `read` declare, in the order of
 * their lines. `at` gives what is defined at a line of the document, as
 * {@link DiagramReading.at} does: it is asked for each line that starts
 * with a call, and for no other. Null once a reading was cancelled.
 */
export async function calledElements(
  read: DiagramText,
  at: (line: number) => Promise<Macros>
): Promise<CalledElement[] | null> {
  const found: CalledElement[] = [];
  for (const { index, start } of callLines(read)) {
    const text = read.diagram.lines[index] ?? '';
    const line = read.diagram.numbers[index] ?? index;
    const macros = await at(line);
    if (macros.status === 'cancelled') {
      return null;
    }
    const call = callNamedAt(text, start, (name) => readingOf(macros, name));
    if (call === null) {
      continue;
    }
    const { count, named } = writtenArguments(call, text);
    const entry = definitionsFor(macros, call.name, count, named);
    if (
      entry === null ||
      entry.certainty === 'unresolved' ||
      !entry.candidates.every(
        ({ macro }) => macro.origin.source === 'library' && ALIAS.has(macro.parameters?.[0]?.name ?? '')
      )
    ) {
      continue;
    }
    const parameters = entry.candidates[0]?.macro.parameters ?? [];
    const given = argumentFor(call, parameters, 0);
    const alias = given === undefined ? null : valueOf(given, text);
    // A name the text gives a value stands for that value, here as anywhere.
    if (alias === null || !PLAIN_NAME.test(alias.value) || macros.variables.has(alias.value)) {
      continue;
    }
    const label = argumentFor(
      call,
      parameters,
      parameters.findIndex(({ name }) => LABEL.has(name))
    );
    const shown = label === undefined ? '' : valueOf(label, text).value;
    const display = QUOTED.exec(shown)?.[1] ?? shown;
    found.push({
      name: alias.value,
      line,
      start: alias.start,
      end: alias.start + alias.value.length,
      keyword: call.name,
      display: display === alias.value ? '' : display,
    });
  }
  return found;
}
