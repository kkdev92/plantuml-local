/**
 * What a text declares for the preprocessor of the bundled engine
 * (`@plantuml/core` 1.2026.9): its procedures, functions, `!define` and
 * `!definelong` macros and variables, with their parameters as written;
 * the variables `!undef` removes; and the files `!include` and
 * `!includesub` read. The completion and the parameter hints offer what is
 * declared before the cursor (src/language/macros.ts), and
 * scripts/generate-stdlib.mjs records what the bundled libraries declare,
 * read the same way.
 *
 * Lines are read in the engine's order (TContext.buildCodeIterator
 * upstream): block comments and comment lines are skipped, a comment at
 * the start or the end of a line is taken off, and what is left is told
 * apart as the engine tells lines apart (TLineType): the directives in
 * lower case only, in the same order. A declaration is then read as its
 * Eater class reads it, and a line the engine would reject declares
 * nothing. Nothing is run: a default value, a variable's value and a
 * macro's text are kept as written. What the engine settles only by
 * running the text is recorded rather than settled: whether a definition
 * lies under `!if`, `!while` or `!foreach`, and the path of an include,
 * before any value is put in it.
 *
 * Like the folding, this has no dependency on the `vscode` module. Lines
 * and columns count from 0, columns in UTF-16 code units as VS Code counts
 * them.
 */

import { WHITESPACE, columnIn, lineType, withoutInnerComment, type LineType } from '../core/engine-lines';

/** What declares a name. */
export type DefinitionKind =
  /** `!procedure`: a call stands for the lines of its body. */
  | 'procedure'
  /** `!function`: a call stands for what it returns. */
  | 'function'
  /** `!define NAME(…) text`: a call stands for the text. */
  | 'define'
  /** `!definelong NAME(…)` up to `!enddefinelong`. */
  | 'definelong'
  /** `!define NAME text`, which the engine keeps as a global variable. */
  | 'constant'
  /** An assignment (`!$name = …`, `?=`, `!global`, `!local`), or the variable of a `!foreach`. */
  | 'variable';

export interface Parameter {
  /** As declared, `$` and all. */
  name: string;
  /** The default value as written; absent when there is none. */
  default?: string;
}

/** Where a declaration is, and what may leave it out. */
interface Placed {
  line: number;
  /**
   * Whether running the text may leave it out: it lies in `!if`, `!ifdef`,
   * `!ifndef`, `!while` or `!foreach`.
   */
  conditional: boolean;
  /** In the body of a procedure, function or `!definelong`: the line that declares that one. */
  body?: number;
  /**
   * In a `!while` or `!foreach`: the first line the engine reads again after
   * this one, in the outermost loop: its `!while` line, whose condition it
   * works out each time, or the line after `!foreach`.
   */
  again?: number;
  /** Between `!startsub NAME` and `!endsub`: the name, which `!includesub` reads again, and the `!startsub` line. */
  sub?: { name: string; line: number };
}

export interface Definition extends Placed {
  type: 'definition';
  kind: DefinitionKind;
  /** As written, `$` and all: `$foo` and `foo` are two names to the engine. */
  name: string;
  /** The parameters of a procedure, function or macro; absent for a variable. */
  parameters?: readonly Parameter[];
  /** Columns of the name in its line. */
  start: number;
  end: number;
  /** The last line of its body, its `!end…` line; `line` for one written on a single line. */
  last: number;
  /** For a variable, `!global` or `!local` as written. */
  scope?: 'global' | 'local';
  /** `?=`: the variable is assigned only when it has no value yet. */
  ifUnset?: true;
  /** The variable of a `!foreach`, its value what the loop runs through. */
  foreach?: true;
  /** `!final`: the engine refuses another definition with the same name and number of parameters. */
  final?: boolean;
  /** `!unquoted`: the arguments of a call are read as text, without quotes. */
  unquoted?: boolean;
  /** The comment lines right above it, without their markers. */
  comment?: string;
  /** A variable's value, a macro's text, or what a function written on one line returns, as written. */
  value?: string;
}

/** `!undef`, which removes a variable; the engine has no way to remove a procedure or a function. */
export interface Undefinition extends Placed {
  type: 'undef';
  name: string;
}

export interface Inclusion extends Placed {
  type: 'include';
  /** `!includeurl` reads a path the way `!include` does. */
  directive: 'include' | 'include_once' | 'include_many' | 'includesub';
  /**
   * What the line asks for, as written, before the engine puts the values
   * of variables in it: a path, or `<library/file>` for a bundled library.
   * For `!includesub`, the file; empty when it names a section of the text
   * itself.
   */
  target: string;
  /** Columns of `target` in its line. */
  start: number;
  end: number;
  /**
   * What follows the target's `!`: the diagram of the file to read (`!1`,
   * `!ID`), or the section an `!includesub` reads. Null without one.
   */
  selector: string | null;
}

export type Declaration = Definition | Undefinition | Inclusion;

/**
 * Whether a definition has a body of lines its `!end…` line closes: a
 * procedure, a `!definelong`, or a function written over several lines.
 * One left open has its own line as its {@link Definition.last}.
 */
export function hasBody(definition: Definition): boolean {
  return (
    definition.kind === 'procedure' ||
    definition.kind === 'definelong' ||
    (definition.kind === 'function' && definition.value === undefined)
  );
}

const LETTER = /^\p{L}$/u;

/** A letter, `_` or an emoji: what may start a name after its `$`. */
function startsName(char: string): boolean {
  return char === '_' || char.length === 2 || LETTER.test(char);
}

/** What may go on in a name: also the digits 0 to 9. */
function continuesName(char: string): boolean {
  return startsName(char) || (char >= '0' && char <= '9');
}

/** The character (a code point) at `at`, or '' at the end. */
function charAt(text: string, at: number): string {
  const code = text.codePointAt(at);
  return code === undefined ? '' : String.fromCodePoint(code);
}

/**
 * Reads a line as the engine's Eater classes do: one position that moves
 * along it. Each reading method returns null where the engine would throw.
 */
class Reader {
  at: number;

  constructor(
    readonly text: string,
    at = 0
  ) {
    this.at = at;
  }

  peek(): string {
    return charAt(this.text, this.at);
  }

  skipSpaces(): void {
    while (this.at < this.text.length && WHITESPACE.has(this.text.charAt(this.at))) {
      this.at += 1;
    }
  }

  /** checkAndEatChar for a word: whether the text goes on with it, eating it when it does. */
  eat(word: string): boolean {
    if (!this.text.startsWith(word, this.at)) {
      return false;
    }
    this.at += word.length;
    return true;
  }

  /** eatAndGetVarname: a letter, an emoji, `_` or `$`, then letters, emoji, `_` and digits. */
  name(): { name: string; start: number; end: number } | null {
    const start = this.at;
    const first = this.peek();
    if (first !== '$' && !startsName(first)) {
      return null;
    }
    this.at += first.length;
    for (let next = this.peek(); next !== '' && continuesName(next); next = this.peek()) {
      this.at += next.length;
    }
    return { name: this.text.slice(start, this.at), start, end: this.at };
  }

  /** The text up to the end. */
  rest(): string {
    const rest = this.text.slice(this.at);
    this.at = this.text.length;
    return rest;
  }
}

/** The end of a name that starts at `at`, `$` and all (eatAndGetVarname); `at` when none does. */
export function nameEnd(text: string, at: number): number {
  return new Reader(text, at).name()?.end ?? at;
}

/**
 * TokenStack.eatUntilCloseParenthesisOrComma: the text of a default value
 * or an argument, up to a `,` or `)` outside quotes and brackets. Null when
 * the line ends first.
 */
export function readUntilCommaOrClose(text: string, from: number): number | null {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const char = text.charAt(at);
    if (char === '"' || char === "'") {
      const close = text.indexOf(char, at + 1);
      if (close === -1) {
        return null;
      }
      at = close;
    } else if (depth === 0 && (char === ',' || char === ')')) {
      return at;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    }
  }
  return null;
}

/**
 * Eater.eatDeclareFunction from the name on: the name, and the parameters
 * in brackets right after it, each with its default value as written. With
 * `optional`, a name without brackets declares no parameters
 * (`!definelong`).
 */
function readSignature(
  reader: Reader,
  optional: boolean
): { name: { name: string; start: number; end: number }; parameters: Parameter[] } | null {
  const name = reader.name();
  if (name === null) {
    return null;
  }
  reader.skipSpaces();
  if (!reader.eat('(')) {
    return optional ? { name, parameters: [] } : null;
  }
  const parameters: Parameter[] = [];
  for (;;) {
    reader.skipSpaces();
    const char = reader.peek();
    if (char === '$' || startsName(char)) {
      const parameter = reader.name();
      if (parameter === null) {
        return null;
      }
      reader.skipSpaces();
      if (reader.eat('=')) {
        const end = readUntilCommaOrClose(reader.text, reader.at);
        if (end === null) {
          return null;
        }
        parameters.push({ name: parameter.name, default: reader.text.slice(reader.at, end).trim() });
        reader.at = end;
      } else {
        parameters.push({ name: parameter.name });
      }
    } else if (char === ',') {
      reader.at += 1;
    } else if (char === ')') {
      reader.at += 1;
      reader.skipSpaces();
      return { name, parameters };
    } else {
      return null;
    }
  }
}

/** StringUtils.isTrimmable: what getTrimmed takes off both ends of a line. */
const trimmable = (char: string): boolean => char <= ' ' || char === String.fromCharCode(0xa0);

/** A line as getTrimmed leaves it: a reader at its first character, and the end of what is left. */
function trimmed(line: string): Reader {
  let end = line.length;
  while (end > 0 && trimmable(line.charAt(end - 1))) {
    end -= 1;
  }
  let start = 0;
  while (start < end && trimmable(line.charAt(start))) {
    start += 1;
  }
  return new Reader(line.slice(0, end), start);
}

/** Whether a line ends a block comment: its getTrimmed text ends with `'/`. */
function endsBlockComment(line: string): boolean {
  const reader = trimmed(line);
  return reader.text.endsWith("'/");
}

/** The flags before `function` or `procedure` (EaterDeclareProcedure), and whether the keyword follows. */
function readFlags(reader: Reader, word: 'function' | 'procedure'): { unquoted: boolean; final: boolean } | null {
  if (!reader.eat('!')) {
    return null;
  }
  const flags = { unquoted: false, final: false };
  for (;;) {
    if (reader.peek() === 'u') {
      if (!reader.eat('unquoted')) {
        return null;
      }
      flags.unquoted = true;
    } else if (reader.text.startsWith('fi', reader.at)) {
      if (!reader.eat('final')) {
        return null;
      }
      flags.final = true;
    } else {
      break;
    }
    reader.skipSpaces();
  }
  if (!reader.eat(word)) {
    return null;
  }
  reader.skipSpaces();
  return flags;
}

/** The text of a comment line without its markers. */
function commentText(line: string): string {
  return line.trim().replace(/^\/'/, '').replace(/'\/$/, '').replace(/^'+/, '').trim();
}

/** What Java's String.trim takes off the end of a path, and the no-break space (getTrimmed). */
const TRAILING = /(?<![\0-\x20\xa0])[\0-\x20\xa0]+$/;

/**
 * The target and selector of an include line (EaterInclude,
 * EaterIncludesub): the text after the directive and the white space after
 * it, up to its last `!` (its first for `!includesub`). The line is one
 * {@link lineType} reads as an include, comments taken off.
 */
function includeOf(
  line: string,
  type: 'include' | 'includesub'
): Pick<Inclusion, 'directive' | 'target' | 'start' | 'end' | 'selector'> | null {
  const reader = trimmed(line);
  let directive: Inclusion['directive'];
  if (type === 'includesub') {
    if (!reader.eat('!includesub')) {
      return null;
    }
    directive = 'includesub';
  } else {
    if (!reader.eat('!include')) {
      return null;
    }
    reader.eat('url');
    directive = reader.eat('_once') ? 'include_once' : reader.eat('_many') ? 'include_many' : 'include';
  }
  reader.skipSpaces();
  const start = reader.at;
  const rest = reader.text.slice(start).replace(TRAILING, '');
  const mark = directive === 'includesub' ? rest.indexOf('!') : rest.lastIndexOf('!');
  const target = mark === -1 ? (directive === 'includesub' ? '' : rest) : rest.slice(0, mark);
  return {
    directive,
    target,
    start,
    end: start + target.length,
    selector: mark === -1 ? (directive === 'includesub' ? rest : null) : rest.slice(mark + 1),
  };
}

/** EaterStartsub: the name of a section, letters, digits and `_` only. */
function subOf(line: string): string | null {
  const reader = trimmed(line);
  if (!reader.eat('!startsub')) {
    return null;
  }
  reader.skipSpaces();
  const name = reader.rest();
  return /^\w+$/.test(name) ? name : null;
}

/**
 * The columns of the name a line declares as a procedure, function or
 * macro, even while its parameters are still being written: the bracket
 * after it opens no call; or of the one a `!define` gives a value. Null for
 * any other line.
 */
export function declaredName(line: string): { start: number; end: number } | null {
  const rawType = lineType(line);
  if (rawType === 'comment' || rawType === 'comment-start') {
    return null;
  }
  const cut = withoutInnerComment(line);
  const type = lineType(cut.text);
  const reader = trimmed(cut.text);
  if (type === 'legacy-define' || type === 'affectation-define' || type === 'legacy-definelong') {
    reader.at += 1;
    reader.eat(type === 'legacy-definelong' ? 'definelong' : 'define');
    reader.skipSpaces();
  } else if ((type !== 'function' && type !== 'procedure') || readFlags(reader, type) === null) {
    return null;
  }
  const name = reader.name();
  return name === null ? null : { start: columnIn(cut, name.start), end: columnIn(cut, name.end - 1) + 1 };
}

/**
 * The column from which a line that defines a function or a `!define` macro
 * on one line goes on with what a call of it stands for, the text its
 * parameters are read in. Null for any other line.
 */
export function ownTextStart(line: string): number | null {
  const definition = declarationsOf([line])[0];
  if (definition?.type !== 'definition' || definition.parameters === undefined || definition.value === undefined) {
    return null;
  }
  const cut = withoutInnerComment(line);
  return columnIn(cut, trimmed(cut.text).text.length - definition.value.length);
}

/**
 * What a line does to how deep the `!if`, `!while` and `!foreach` around the
 * next line are: it opens one (1), closes one (-1), or neither (0). A line
 * that closes one that was never opened leaves the depth at 0.
 */
function blockStep(type: LineType): -1 | 0 | 1 {
  if (type === 'if' || type === 'while' || type === 'foreach') {
    return 1;
  }
  return type === 'endif' || type === 'endwhile' || type === 'endforeach' ? -1 : 0;
}

/** What a line that declares is given besides what is read from it. */
interface DeclaringLine {
  /** Where the line is, and what may leave it out. */
  placed: Placed;
  /** The comment lines right above the line, when there are any. */
  documented: { comment?: string };
  /** Columns of what is left of the line without its inner comment, as columns of the line. */
  span(start: number, end: number): { start: number; end: number };
}

/** A definition read from its line, and whether a body follows it, up to its end line. */
interface DefinitionRead {
  definition: Definition;
  opens: boolean;
}

/** `!define NAME(…) text`, and `!definelong NAME(…)`, whose body follows. */
function legacyDefinitionOf(
  reader: Reader,
  type: 'legacy-define' | 'legacy-definelong',
  at: DeclaringLine
): DefinitionRead | null {
  reader.at += 1;
  reader.eat(type === 'legacy-define' ? 'define' : 'definelong');
  reader.skipSpaces();
  const signature = readSignature(reader, type === 'legacy-definelong');
  if (signature === null) {
    return null;
  }
  const definition: Definition = {
    type: 'definition',
    kind: type === 'legacy-define' ? 'define' : 'definelong',
    name: signature.name.name,
    parameters: signature.parameters,
    ...at.placed,
    ...at.span(signature.name.start, signature.name.end),
    last: at.placed.line,
    ...at.documented,
  };
  if (type === 'legacy-define') {
    definition.value = reader.rest();
  }
  return { definition, opens: type === 'legacy-definelong' };
}

/** `!define NAME text`, which the engine keeps as a global variable. */
function constantOf(reader: Reader, at: DeclaringLine): Definition | null {
  reader.at += 1;
  reader.eat('define');
  reader.skipSpaces();
  const name = reader.name();
  if (name === null) {
    return null;
  }
  reader.skipSpaces();
  return {
    type: 'definition',
    kind: 'constant',
    name: name.name,
    ...at.placed,
    ...at.span(name.start, name.end),
    last: at.placed.line,
    ...at.documented,
    value: reader.rest(),
  };
}

/**
 * An assignment: `!$name = …`, `?=`, `!global`, `!local`. As EaterAffectation
 * reads it, `local` or `global` is a scope unless `=` follows it. Outside a
 * body (`inBody` false) the engine refuses `!local`.
 */
function variableOf(reader: Reader, at: DeclaringLine, inBody: boolean): Definition | null {
  reader.at += 1;
  reader.skipSpaces();
  let name = reader.name();
  let scope: 'global' | 'local' | undefined;
  if (name !== null && (name.name === 'local' || name.name === 'global')) {
    reader.skipSpaces();
    if (reader.peek() !== '?' && reader.peek() !== '=') {
      scope = name.name;
      name = reader.name();
    }
  }
  if (name === null) {
    return null;
  }
  reader.skipSpaces();
  const unset = reader.eat('?');
  if (!reader.eat('=')) {
    return null;
  }
  if (scope === 'local' && !inBody) {
    return null;
  }
  reader.skipSpaces();
  return {
    type: 'definition',
    kind: 'variable',
    name: name.name,
    ...at.placed,
    ...at.span(name.start, name.end),
    last: at.placed.line,
    ...(scope === undefined ? {} : { scope }),
    ...(unset ? { ifUnset: true as const } : {}),
    ...at.documented,
    value: reader.rest(),
  };
}

/** `!undef NAME`. */
function undefinitionOf(reader: Reader, at: DeclaringLine): Undefinition | null {
  reader.at += 1;
  reader.eat('undef');
  reader.skipSpaces();
  const name = reader.name();
  return name === null ? null : { type: 'undef', name: name.name, ...at.placed };
}

/**
 * `!function` and `!procedure`. A function returns on its line with
 * `return …` or `!return …`; anything else opens a body.
 */
function callableOf(reader: Reader, type: 'function' | 'procedure', at: DeclaringLine): DefinitionRead | null {
  const flags = readFlags(reader, type);
  const signature = flags === null ? null : readSignature(reader, false);
  if (flags === null || signature === null) {
    return null;
  }
  const definition: Definition = {
    type: 'definition',
    kind: type,
    name: signature.name.name,
    parameters: signature.parameters,
    ...at.placed,
    ...at.span(signature.name.start, signature.name.end),
    last: at.placed.line,
    ...(flags.final ? { final: true } : {}),
    ...(flags.unquoted ? { unquoted: true } : {}),
    ...at.documented,
  };
  const returns = type === 'function' && (reader.peek() === 'r' || reader.peek() === '!');
  if (!returns) {
    return { definition, opens: true };
  }
  if (!reader.eat(reader.peek() === 'r' ? 'return' : '!return')) {
    return null;
  }
  reader.skipSpaces();
  definition.value = reader.rest();
  return { definition, opens: false };
}

/** `!foreach $name in …`, which sets the variable for the loop (EaterForeach). */
function loopVariableOf(reader: Reader, at: DeclaringLine): Definition | null {
  reader.at += 1;
  reader.eat('foreach');
  reader.skipSpaces();
  const name = reader.name();
  if (name === null) {
    return null;
  }
  reader.skipSpaces();
  if (!reader.eat('in')) {
    return null;
  }
  reader.skipSpaces();
  return {
    type: 'definition',
    kind: 'variable',
    name: name.name,
    ...at.placed,
    conditional: true,
    ...at.span(name.start, name.end),
    last: at.placed.line,
    foreach: true,
    ...at.documented,
    value: reader.rest(),
  };
}

/** A procedure, function or `!definelong` whose body is still being read. */
interface OpenBody extends OpenBlocks {
  definition: Definition;
}

/** The `!if`, `!while` and `!foreach` open in a body, or outside any. */
interface OpenBlocks {
  /** How many there are. */
  depth: number;
  /** How many there were outside the outermost loop, and the first line that one reads again; null in none. */
  loop: { depth: number; again: number } | null;
}

/** Opens or closes a block of `blocks` at line `line` of type `type`. */
function stepBlocks(blocks: OpenBlocks, type: LineType, line: number): void {
  if (blocks.loop === null && (type === 'while' || type === 'foreach')) {
    blocks.loop = { depth: blocks.depth, again: type === 'while' ? line : line + 1 };
  }
  blocks.depth = Math.max(0, blocks.depth + blockStep(type));
  if (blocks.loop !== null && blocks.depth <= blocks.loop.depth) {
    blocks.loop = null;
  }
}

/**
 * The declarations of `lines`, in order. `lines` are what the engine reads
 * of a text: one diagram's lines between its start and end lines, or a
 * file to include. `numbers` gives the line each of them was read from
 * when lines were joined (a line ending with `\`); without it, line `i` is
 * number `i`.
 */
export function declarationsOf(lines: readonly string[], numbers?: readonly number[]): Declaration[] {
  return read(lines, numbers, undefined);
}

/**
 * For each of `lines`, whether running the text may leave it out, as
 * {@link declarationsOf} tells it for a declaration: whether it lies in
 * `!if`, `!ifdef`, `!ifndef`, `!while` or `!foreach`, which in a body are
 * the body's own.
 */
export function conditionalLines(lines: readonly string[]): boolean[] {
  const flags: boolean[] = [];
  read(lines, undefined, flags);
  return flags;
}

/** {@link declarationsOf}, with `flags`, when given, set for every line as {@link conditionalLines} tells it. */
function read(lines: readonly string[], numbers: readonly number[] | undefined, flags?: boolean[]): Declaration[] {
  const declarations: Declaration[] = [];
  /** Those open outside a body. */
  const outside: OpenBlocks = { depth: 0, loop: null };
  let body: OpenBody | null = null;
  let sub: { name: string; line: number } | null = null;
  let blockComment = false;
  /** The comment lines right above the current line. */
  let comments: string[] = [];

  lines.forEach((raw, index) => {
    const number = numbers?.[index] ?? index;
    if (flags !== undefined) {
      flags[index] = (body ?? outside).depth > 0;
    }
    if (blockComment) {
      blockComment = !endsBlockComment(raw);
      comments.push(commentText(raw));
      return;
    }
    const rawType = lineType(raw);
    if (rawType === 'comment' || rawType === 'comment-start') {
      blockComment = rawType === 'comment-start';
      comments.push(commentText(raw));
      return;
    }
    const cut = withoutInnerComment(raw);
    const line = cut.text;
    const type = cut.removed.length === 0 ? rawType : lineType(line);
    const above = comments.filter((text) => text !== '').join('\n');
    comments = [];
    if (type === 'plain' || type === 'comment' || type === 'comment-start') {
      return;
    }
    /** Columns of what is left of the line, as columns of the line. */
    const span = (start: number, end: number): { start: number; end: number } => ({
      start: columnIn(cut, start),
      end: end > start ? columnIn(cut, end - 1) + 1 : columnIn(cut, start),
    });

    if (type === 'startsub') {
      const name = subOf(line);
      sub = name === null ? null : { name, line: number };
      return;
    }
    if (type === 'endsub') {
      sub = null;
      return;
    }
    const { depth, loop } = body ?? outside;
    const placed = {
      line: number,
      conditional: depth > 0,
      ...(loop === null ? {} : { again: loop.again }),
      ...(body === null ? {} : { body: body.definition.line }),
      ...(sub === null ? {} : { sub }),
    };

    if (body === null) {
      stepBlocks(outside, type, number);
    } else if (type === 'end-function') {
      body.definition.last = number;
      body = null;
      return;
    } else {
      // In a body only what a call runs: its blocks, its variables, its includes.
      stepBlocks(body, type, number);
    }

    const at: DeclaringLine = { placed, documented: above === '' ? {} : { comment: above }, span };
    const reader = trimmed(line);
    let declaration: Declaration | null = null;
    switch (type) {
      case 'legacy-define':
      case 'legacy-definelong':
      case 'function':
      case 'procedure': {
        // In a body only what a call runs is read: no definition.
        if (body !== null) {
          return;
        }
        const defined =
          type === 'function' || type === 'procedure' ? callableOf(reader, type, at) : legacyDefinitionOf(reader, type, at);
        if (defined === null) {
          return;
        }
        if (defined.opens) {
          body = { definition: defined.definition, depth: 0, loop: null };
        }
        declaration = defined.definition;
        break;
      }
      case 'affectation-define':
        declaration = body === null ? constantOf(reader, at) : null;
        break;
      case 'affectation':
        declaration = variableOf(reader, at, body !== null);
        break;
      case 'undef':
        declaration = undefinitionOf(reader, at);
        break;
      case 'foreach':
        declaration = loopVariableOf(reader, at);
        break;
      case 'include':
      case 'includesub': {
        const include = includeOf(line, type);
        declaration = include === null ? null : { type: 'include', ...include, ...placed, ...span(include.start, include.end) };
        break;
      }
      default:
        break;
    }
    if (declaration !== null) {
      declarations.push(declaration);
    }
  });
  return declarations;
}
