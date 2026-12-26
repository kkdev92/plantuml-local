/**
 * The diagrams of a PlantUML file and what they declare, for the Outline,
 * the breadcrumbs and Go to Symbol: each diagram, and the participants,
 * classes, components, states, packages and the like that a line declares
 * with its keyword.
 *
 * Only what the text declares is listed, at the line that declares it. A
 * name that only appears in a relation (`A --> B`), what a procedure or an
 * include creates, the members of a class, and the words of a comment, a
 * note or a description are left out. The engine's output names elements
 * too, but only once a drawing succeeds, and including what has no line of
 * this file. One declaration is read per line, in the forms the engine
 * accepts. For the Outline, {@link outlineOf} adds the procedures, functions
 * and macros the file defines.
 *
 * A declaration whose line ends with `{` holds what its body declares;
 * everything else sits under its diagram. Like the folding, this has no
 * dependency on the `vscode` module. Lines are counted from 0.
 */

import { maskLeadingComment, splitLines } from '../core/lines';
import {
  actionEnd,
  closesMembers,
  DATA,
  descriptionStart,
  END,
  isActivity,
  opensBody,
  opensMembers,
  PROCEDURE,
  START,
  textEnd,
} from '../core/shape';
import { DECLARED_ID, findFileDiagrams } from '../document/blocks';
import { declarationsOf, hasBody, type Definition, type DefinitionKind } from './declarations';

export interface Declaration {
  /** The alias, or the name when there is no alias. */
  name: string;
  /**
   * The name the diagram shows, when an alias stands for it; for a
   * definition, its parameters as written, in their parentheses; else ''.
   */
  detail: string;
  /**
   * `diagram`; the keyword of the declaration in lower case (`abstract` for
   * `abstract class`); or, in {@link outlineOf}, the kind of a definition:
   * `procedure`, `function`, `define`, `definelong`, or `constant` for
   * `!define NAME text`.
   */
  keyword: string;
  /** The line it is declared on, and the last line of its body. */
  start: number;
  end: number;
  /** Columns of `name` in its line; absent for a diagram. */
  at?: { start: number; end: number };
  /** A definition under `!if`, `!ifdef`, `!ifndef`, `!while` or `!foreach`, which running the text may leave out. */
  conditional?: true;
  /** A definition whose body has no end line: it ends on the line that declares it. */
  unclosed?: true;
  children: Declaration[];
}

const DECLARATION =
  /^\s*(?:create\s+)?(abstract\s+class|participant|actor|boundary|control|entity|database|collections|queue|class|interface|enum|annotation|abstract|component|node|package|namespace|state|usecase)\s+(.*)$/i;
/**
 * A name: the text a diagram shows, in quotes or in the brackets of the
 * description diagrams (`(…)`, `[…]`, `:…:`), or an identifier (the last group).
 */
const NAME = /^(?:"([^"]+)"|“([^”]+)”|\(([^()]+)\)|\[([^[\]]+)\]|:([^:]+):|([\p{L}\p{N}_.@]+))/u;
/** What may follow the names: a stereotype, a colour, a body, a description. */
const AFTER_NAMES = /^(?:\s|$|[{<#:;])/;
const AS = /^\s+as\s+/i;

function valueOf(name: RegExpExecArray): string {
  return (name.slice(1).find((group) => group !== undefined) ?? '').trim();
}

/** Columns of the value of a name found at column `from`. */
function spanOf(name: RegExpExecArray, from: number): { start: number; end: number } {
  const value = valueOf(name);
  const start = from + name[0].indexOf(value);
  return { start, end: start + value.length };
}

/** The name and the alias at the start of `text`, or null; `at` is where the name is. */
function namesOf(text: string): { name: string; detail: string; at: { start: number; end: number } } | null {
  const first = NAME.exec(text);
  if (first === null) {
    return null;
  }
  let rest = text.slice(first[0].length);
  let name = valueOf(first);
  let at = spanOf(first, 0);
  let detail = '';
  const as = AS.exec(rest);
  const second = as === null ? null : NAME.exec(rest.slice(as[0].length));
  if (as !== null && second !== null) {
    rest = rest.slice(as[0].length + second[0].length);
    // The identifier is the alias, on whichever side of `as` it is.
    if (second[6] !== undefined) {
      [name, detail] = [valueOf(second), name];
      at = spanOf(second, first[0].length + as[0].length);
    } else {
      detail = valueOf(second);
    }
  }
  if (name === '' || !AFTER_NAMES.test(rest)) {
    return null;
  }
  return { name, detail: detail === name ? '' : detail, at };
}

/**
 * The alias the names at the start of `text` declare, and the name shown
 * for it: the identifier on one side of `as`, with a quoted or bracketed
 * name on the other. 'undecided' when the two names are of one form, so
 * that either could be the alias; null when `text` starts with no two
 * names joined by `as`.
 */
export function declaredAlias(text: string): { alias: string; display: string } | 'undecided' | null {
  const first = NAME.exec(text);
  const as = first === null ? null : AS.exec(text.slice(first[0].length));
  const second = first === null || as === null ? null : NAME.exec(text.slice(first[0].length + as[0].length));
  if (first === null || as === null || second === null) {
    return null;
  }
  if (!AFTER_NAMES.test(text.slice(first[0].length + as[0].length + second[0].length))) {
    return null;
  }
  if ((first[6] === undefined) === (second[6] === undefined)) {
    return 'undecided';
  }
  const [alias, display] = second[6] === undefined ? [valueOf(first), valueOf(second)] : [valueOf(second), valueOf(first)];
  return alias === '' || display === '' ? null : { alias, display };
}

function declarationAt(line: string, index: number): Declaration | null {
  const declared = DECLARATION.exec(line);
  const rest = declared?.[2] ?? '';
  const names = declared === null ? null : namesOf(rest);
  if (declared === null || names === null) {
    return null;
  }
  const keyword = (declared[1] ?? '').toLowerCase().replace(/\s+class$/, '');
  // The names are what the line ends with.
  const from = line.length - rest.length;
  return {
    name: names.name,
    detail: names.detail,
    keyword,
    start: index,
    end: index,
    at: { start: from + names.at.start, end: from + names.at.end },
    children: [],
  };
}

export function declarations(source: string): Declaration[] {
  const lines = splitLines(source);
  const top: Declaration[] = [];
  let diagram: Declaration | null = null;
  // The `{` lines still open, each with the declaration it begins, if any.
  let bodies: (Declaration | null)[] = [];
  let comment = false;
  let text: RegExp | null = null;
  let members = false;
  let procedure = false;
  let data = false;
  let activity = isActivity(lines, 0);

  /** Ends the diagram at `end`, and what is still open in it at `bodyEnd`. */
  const close = (end: number, bodyEnd: number): void => {
    for (const body of bodies) {
      if (body !== null) {
        body.end = bodyEnd;
      }
    }
    if (diagram !== null) {
      diagram.end = end;
    }
    diagram = null;
    bodies = [];
    procedure = false;
    data = false;
  };

  lines.forEach((line, index) => {
    if (!comment) {
      line = maskLeadingComment(line);
    }
    const trimmed = line.trim();
    if (comment) {
      comment = !trimmed.endsWith("'/");
      return;
    }
    if (text !== null) {
      if (text.test(line)) {
        text = null;
        return;
      }
      if (!START.test(line) && !END.test(line)) {
        return;
      }
      text = null;
    }
    if (members) {
      if (!closesMembers(line) && !START.test(line) && !END.test(line)) {
        return;
      }
      members = false;
    }
    if (trimmed.startsWith("/'") && !trimmed.includes("'/")) {
      comment = true;
      return;
    }
    if (trimmed.startsWith("'") || (trimmed.startsWith("/'") && trimmed.endsWith("'/"))) {
      return;
    }

    const start = START.exec(line);
    if (start !== null) {
      close(index - 1, index - 1);
      const kind = `${start[1] ?? '@'}start${start[2] ?? 'uml'}`;
      const id = DECLARED_ID.exec(line)?.[1]?.trim() ?? '';
      diagram = { name: id || kind, detail: id === '' ? '' : kind, keyword: 'diagram', start: index, end: index, children: [] };
      top.push(diagram);
      data = DATA.test(line);
      activity = isActivity(lines, index + 1);
      return;
    }
    if (END.test(line)) {
      close(index, index - 1);
      return;
    }
    if (data) {
      return;
    }
    if (procedure) {
      procedure = !PROCEDURE.close.test(line);
      return;
    }
    if (PROCEDURE.open.test(line)) {
      procedure = true;
      return;
    }
    const ends = textEnd(line) ?? (activity ? actionEnd(line) : null);
    if (ends !== null) {
      text = ends;
      return;
    }
    if (/^\s*\}/.test(line)) {
      const body = bodies.pop();
      if (body !== null && body !== undefined) {
        body.end = index;
      }
      return;
    }

    const declared = declarationAt(line, index);
    if (declared !== null) {
      const parent = bodies.filter((body): body is Declaration => body !== null).at(-1) ?? diagram;
      (parent?.children ?? top).push(declared);
    }
    text = descriptionStart(line)?.close ?? null;
    if (opensBody(line)) {
      bodies.push(declared);
      members = opensMembers(line);
    }
  });
  close(lines.length - 1, lines.length - 1);

  return top;
}

/** The kinds of definition the outline lists: what a call or a name stands for, and no variable. */
const DEFINED: ReadonlySet<DefinitionKind> = new Set<DefinitionKind>(['procedure', 'function', 'define', 'definelong', 'constant']);

/** A definition as the outline lists it: by its name, with its parameters as written and its body's lines. */
function definedAs(definition: Definition): Declaration {
  const parameters = definition.parameters?.map(({ name, default: value }) => (value === undefined ? name : `${name} = ${value}`));
  return {
    name: definition.name,
    detail: parameters === undefined ? '' : `(${parameters.join(', ')})`,
    keyword: definition.kind,
    start: definition.line,
    end: definition.last,
    at: { start: definition.start, end: definition.end },
    ...(definition.conditional ? { conditional: true as const } : {}),
    ...(hasBody(definition) && definition.last === definition.line ? { unclosed: true as const } : {}),
    children: [],
  };
}

/**
 * Puts `defined` where its line is among `list`: under the innermost
 * diagram or `{ … }` body that holds the line, and there before what a
 * later line declares. Its body ends no later than what holds it.
 */
function place(list: Declaration[], defined: Declaration, last = Number.POSITIVE_INFINITY): void {
  const holder = list.find(
    ({ keyword, start, end }) => !DEFINED.has(keyword as DefinitionKind) && start < defined.start && defined.start <= end
  );
  if (holder !== undefined) {
    place(holder.children, defined, Math.min(last, holder.end));
    return;
  }
  defined.end = Math.max(defined.start, Math.min(defined.end, last));
  const next = list.findIndex(({ start }) => start > defined.start);
  list.splice(next === -1 ? list.length : next, 0, defined);
}

/**
 * {@link declarations}, with the procedures, the functions and the
 * `!define` and `!definelong` macros the text itself defines, each where
 * its line is: under its diagram, or at the top in a file with no diagram,
 * as a library of definitions is. They are read as the engine's
 * preprocessor reads the lines of each diagram (src/language/declarations.ts),
 * so none is listed from a comment, from the body of another definition,
 * from the data of a JSON or YAML diagram, or from between two diagrams,
 * and nothing an include brings in. A variable is not listed.
 *
 * Nothing is run. Each definition of a name is listed, whichever the
 * engine would keep; one under `!if`, `!while` or `!foreach` is marked
 * conditional; one whose body has no end line is marked unclosed and ends
 * on its own line.
 */
export function outlineOf(source: string): Declaration[] {
  const top = declarations(source);
  const lines = splitLines(source);
  for (const diagram of findFileDiagrams(source, '')) {
    const opening = lines[diagram.openLine] ?? '';
    const started = START.test(opening);
    if (started && DATA.test(opening)) {
      continue;
    }
    // The lines the engine reads: after the start line, before the end line.
    const from = started ? diagram.openLine + 1 : diagram.openLine;
    const to = diagram.closed ? diagram.closeLine : diagram.closeLine + 1;
    const read = lines.slice(from, to);
    for (const definition of declarationsOf(
      read,
      read.map((_, index) => from + index)
    )) {
      if (
        definition.type === 'definition' &&
        DEFINED.has(definition.kind) &&
        definition.body === undefined &&
        definition.name !== ''
      ) {
        place(top, definedAs(definition));
      }
    }
  }
  return top;
}
