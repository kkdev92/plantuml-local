import { lineType } from '../core/engine-lines';
import type { LinkCall, ProcedureCall } from '../core/types';
import { callNamedAt, writtenArguments, type Call, type CallArgument } from './calls';
import { declarationsOf, hasBody, type Definition, type Parameter } from './declarations';
import type { DiagramText } from './macro-help';
import { definitionsFor, readingOf, variableNamed, type Macro, type MacroEntry, type Macros } from './macros';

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
 * The links such calls draw are read the same way, for the preview to tell
 * which call draws a link ({@link calledLinks}): a call draws one when
 * every definition it may stand for is one of a bundled library that takes
 * the two ends of a link as `$from` and `$to`, and a label for it, as
 * `Rel(customer, shop, "orders")` of C4 does. What C4 calls to lay two
 * elements out takes no label, and draws nothing to see.
 *
 * The calls of the procedures the diagram itself defines are read too, for
 * the preview to tell what such a call draws ({@link procedureCalls}): there
 * the text that makes the element is at hand, and nothing is taken for a
 * name until the line that declares it, with the call's arguments in place,
 * is seen to name it.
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
/** What they name the two ends of the link a call draws. */
const FROM = '$from';
const TO = '$to';

/** A call that starts a line: its name, right before its `(`. */
const CALL = /^\s*(\$?[_\p{L}][_\p{L}0-9]*)\(/u;
/** A name as a line of a diagram names an element (src/language/definitions.ts). */
const PLAIN_NAME = /^[\p{L}\p{N}_.@]+$/u;
/** One string, and nothing put together. */
const QUOTED = /^"([^"]*)"$/;
/**
 * What tells that a label is put together when the text runs: a variable,
 * which the engine gives its value even in the string of a call of an
 * `!unquoted` procedure, a function, or a string with more around it.
 */
const PUT_TOGETHER = /[$"]|%\p{L}/u;

/** What the call that starts the line `text` calls, and the column of that name; null where none does. */
export function callAtStart(text: string): { name: string; start: number } | null {
  const call = CALL.exec(text);
  const name = call?.[1];
  return call === null || name === undefined ? null : { name, start: call[0].length - 1 - name.length };
}

/**
 * Where a call starts a line of `read`, by the index of the line, with the
 * name called: a line of the diagram itself, outside a comment, a note and
 * the like, and outside the body of a definition, or in one (`inBodies`).
 */
export function callLines(read: DiagramText, inBodies = false): { index: number; name: string; start: number }[] {
  const { lines, numbers } = read.diagram;
  const bodies = declarationsOf(lines, numbers).filter(
    (declaration): declaration is Definition => declaration.type === 'definition' && hasBody(declaration)
  );
  // A body never closed holds every line after it.
  const inBody = (line: number): boolean =>
    bodies.some(({ line: from, last }) => from < line && (last === from || line <= last));
  const found: { index: number; name: string; start: number }[] = [];
  lines.forEach((text, index) => {
    const call = callAtStart(text);
    if (
      call !== null &&
      read.code.has(index) &&
      read.typed[index]?.whole === false &&
      lineType(text) === 'plain' &&
      inBody(numbers[index] ?? index) === inBodies
    ) {
      found.push({ index, ...call });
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
 * Whether the text gives `name`, an argument written as a plain word, a
 * value, which it then stands for, here as anywhere: `$name` is the same
 * variable in an argument read as an expression.
 */
function hasValue(name: string, call: Call, macros: Macros): boolean {
  return variableNamed(macros.variables, name, call.reading === 'quoted') !== null;
}

/** The argument `call` gives the parameter of `parameters` that `wanted` tells, as written on the line `text`; undefined without one. */
function writtenFor(
  call: Call,
  parameters: readonly Parameter[],
  wanted: (name: string) => boolean,
  text: string
): string | undefined {
  const given = argumentFor(
    call,
    parameters,
    parameters.findIndex(({ name }) => wanted(name))
  );
  return given === undefined ? undefined : valueOf(given, text).value;
}

/** A call that starts a line of a diagram, with what it may stand for where it is written. */
interface WrittenCall {
  call: Call;
  /** The line the call is on, as written, and the number of that line in the document. */
  text: string;
  line: number;
  /** What is defined at that line. */
  macros: Macros;
  /** The definitions the call may stand for (src/language/macros.ts); null for none. */
  entry: MacroEntry | null;
}

/**
 * The calls that start a line of the diagram `read`, in the order of their
 * lines. `at` gives what is defined at a line of the document, as
 * {@link DiagramReading.at} does: it is asked for each line that starts
 * with a call, and for no other. Null once a reading was cancelled.
 */
async function writtenCalls(read: DiagramText, at: (line: number) => Promise<Macros>): Promise<WrittenCall[] | null> {
  const found: WrittenCall[] = [];
  for (const { index, start } of callLines(read)) {
    const text = read.diagram.lines[index] ?? '';
    const line = read.diagram.numbers[index] ?? index;
    const macros = await at(line);
    if (macros.status === 'cancelled') {
      return null;
    }
    const call = callNamedAt(text, start, (name) => readingOf(macros, name));
    if (call !== null) {
      const { count, named } = writtenArguments(call, text);
      found.push({ call, text, line, macros, entry: definitionsFor(macros, call.name, count, named) });
    }
  }
  return found;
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
  const calls = await writtenCalls(read, at);
  if (calls === null) {
    return null;
  }
  const found: CalledElement[] = [];
  for (const { call, text, line, macros, entry } of calls) {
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
    if (alias === null || !PLAIN_NAME.test(alias.value) || hasValue(alias.value, call, macros)) {
      continue;
    }
    const shown = writtenFor(call, parameters, (name) => LABEL.has(name), text) ?? '';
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

/**
 * The link `call` draws when it stands for `macro`, without its line: null
 * when `macro` is not one of a bundled library that takes the two ends and a
 * label, or when the call does not write an end as a plain name.
 */
function linkOf(call: Call, macro: Macro, text: string, macros: Macros): Omit<LinkCall, 'line'> | null {
  const parameters = macro.parameters ?? [];
  if (macro.origin.source !== 'library' || !parameters.some(({ name }) => LABEL.has(name))) {
    return null;
  }
  const plain = (end: string | undefined): end is string =>
    end !== undefined && PLAIN_NAME.test(end) && !hasValue(end, call, macros);
  const from = writtenFor(call, parameters, (name) => name === FROM, text);
  const to = writtenFor(call, parameters, (name) => name === TO, text);
  if (!plain(from) || !plain(to)) {
    return null;
  }
  const written = writtenFor(call, parameters, (name) => LABEL.has(name), text);
  const label = written === undefined ? undefined : (QUOTED.exec(written)?.[1] ?? written);
  return {
    from,
    to,
    label: label === undefined || PUT_TOGETHER.test(label) || hasValue(label, call, macros) ? null : label,
  };
}

/**
 * The links the calls of the diagram `read` draw, in the order of their
 * lines; `at` as for {@link calledElements}. A call draws a link when each
 * definition it may stand for is one of a bundled library that takes the
 * two ends of a link as `$from` and `$to` and a label for it, and each
 * makes the same link of the call. Null once a reading was cancelled.
 */
export async function calledLinks(read: DiagramText, at: (line: number) => Promise<Macros>): Promise<LinkCall[] | null> {
  const calls = await writtenCalls(read, at);
  if (calls === null) {
    return null;
  }
  const found: LinkCall[] = [];
  for (const { call, text, line, macros, entry } of calls) {
    if (entry === null || entry.certainty === 'unresolved') {
      continue;
    }
    const links = entry.candidates.map(({ macro }) => linkOf(call, macro, text, macros));
    const first = links[0];
    if (
      first !== undefined &&
      first !== null &&
      links.every((link) => link?.from === first.from && link.to === first.to && link.label === first.label)
    ) {
      found.push({ line, ...first });
    }
  }
  return found;
}

/** The text an argument written as `written` stands for, as {@link ProcedureCall.values} has it; undefined for one put together when the text runs. */
function textOf(written: string, unquoted: boolean, call: Call, macros: Macros): string | undefined {
  const quoted = QUOTED.exec(written);
  if (quoted !== null) {
    return quoted[1];
  }
  if (PLAIN_NAME.test(written) && !hasValue(written, call, macros)) {
    return written;
  }
  return unquoted ? written : undefined;
}

/**
 * The calls of the diagram `read` that start a line outside the body of a
 * definition, each of a procedure with a body that the diagram defines, in
 * the order of their lines; `at` as for {@link calledElements}. A call is
 * left out when another definition, or a text that was not read, may stand
 * for what it calls. Null once a reading was cancelled.
 */
export async function procedureCalls(
  read: DiagramText,
  at: (line: number) => Promise<Macros>
): Promise<ProcedureCall[] | null> {
  const calls = await writtenCalls(read, at);
  if (calls === null) {
    return null;
  }
  const found: ProcedureCall[] = [];
  for (const { call, text, line, macros, entry } of calls) {
    const macro = entry?.certainty === 'resolved' ? entry.candidates[0]?.macro : undefined;
    if (macro?.kind !== 'procedure' || macro.origin.source !== 'document' || macro.origin.last <= macro.origin.line + 1) {
      continue;
    }
    const parameters = macro.parameters ?? [];
    const values = new Map<string, string>();
    parameters.forEach((parameter, place) => {
      const given = argumentFor(call, parameters, place);
      const written = given === undefined ? parameter.default : valueOf(given, text).value;
      const value = written === undefined ? undefined : textOf(written, macro.unquoted === true, call, macros);
      if (value !== undefined) {
        values.set(parameter.name, value);
      }
    });
    found.push({ line, from: macro.origin.line + 1, last: macro.origin.last - 1, values });
  }
  return found;
}
