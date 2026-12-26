import { ANALYSIS_LIMITS, INCLUDE_LIMITS } from '../core/constants';
import { splitLines } from '../core/lines';
import { includedLines, sectionLines, type NumberedLines } from '../includes/included-lines';
import { afterWrittenBreak, goesOnFrom, type Reading } from './calls';
import {
  declarationsOf,
  hasBody,
  type Declaration,
  type Definition,
  type DefinitionKind,
  type Inclusion,
  type Parameter,
} from './declarations';

/**
 * What is defined where the cursor is in a diagram: the procedures,
 * functions, macros and variables that the completion and the parameter
 * hints offer, each with how sure that is.
 *
 * The diagram's declarations (src/language/declarations.ts) are taken in
 * order up to the cursor's line, and with them those of what its includes
 * read, at the include's line: a local file through the render's include
 * session (the same search, bounds and limits, unsaved changes and all),
 * and a bundled library's file from what scripts/generate-stdlib.mjs
 * recorded of it. As in the bundled engine (`@plantuml/core` 1.2026.9,
 * TContext.executeInclude upstream), `!include` skips a file it has read,
 * `!include_once` stops on one, `!include_many` reads it again, and the
 * includes of a library read their file each time.
 *
 * Nothing is run. A procedure, function or macro is known by its name and
 * number of parameters, a variable by its name, and a later definition
 * stands for an earlier one. One the text may leave out, as it lies under
 * `!if`, `!while` or `!foreach` or comes from a file read under one, is
 * conditional, and is kept along with what it may stand for. A definition
 * is resolved when it is the only one and nothing may leave it out. Text
 * that is not read (an include whose path is put together when the text
 * runs, a file past the analysis limits) may define anything again, so the
 * definitions before it are unresolved.
 *
 * Like the folding, this has no dependency on the `vscode` module.
 */

/** What a definition is written in. */
export type Place =
  /** The diagram the cursor is in. */
  | { source: 'document' }
  /** A local file an include reads, by the id the include session gives it. */
  | { source: 'file'; id: string }
  /** A file of a bundled library, by the key its asset has it under. */
  | { source: 'library'; library: string; key: string };

/**
 * Where a definition or an include is written: its line, the columns of
 * its name or path, and its last line, the `!end…` line of a body.
 */
export type Origin = Place & { line: number; start: number; end: number; last: number };

/** What defines a name: a declaration, or a parameter of the body the cursor is in. */
export type MacroKind = DefinitionKind | 'parameter';

export interface Macro {
  kind: MacroKind;
  /** As written, `$` and all. */
  name: string;
  /** Of a procedure, function or macro. */
  parameters?: readonly Parameter[];
  /** The comment lines right above it. */
  comment?: string;
  /** A variable's value, a macro's text, what a function written on one line returns, or a parameter's default, as written. */
  value?: string;
  /** How a variable is assigned: `!global` or `!local`, `?=`, or as the variable of a `!foreach`. */
  scope?: 'global' | 'local';
  ifUnset?: true;
  foreach?: true;
  /** `!unquoted`: its arguments are read as text. */
  unquoted?: boolean;
  /** `!final`: no definition with the same name and number of parameters may follow. */
  final?: boolean;
  /** Where it is written; for a parameter, the procedure or function that declares it. */
  origin: Origin;
}

export interface Candidate {
  macro: Macro;
  /** Whether running the text may leave it out, or another definition stand for it. */
  conditional: boolean;
  /** Where it was taken, among the definitions and the text that was not read. */
  order: number;
}

/**
 * How sure a definition is: the one that holds (resolved); one of several,
 * or one the text may leave out (ambiguous); or one that text that was not
 * read may stand for (unresolved).
 */
export type Certainty = 'resolved' | 'ambiguous' | 'unresolved';

export interface MacroEntry {
  /** In the order they were taken. The first is the last that nothing may leave out, when there is one. */
  candidates: readonly Candidate[];
  certainty: Certainty;
}

/** Why what an include names was not read. */
export type ShortfallReason =
  /** Its path is put together when the text runs, from a variable or a function. */
  | 'dynamic'
  /** `file!ID` with an ID the engine reads as a pattern. */
  | 'pattern'
  /** The file is larger or longer than the background reads, or would hold more text than it may. */
  | 'too-large'
  /** What the bundled library declares could not be read. */
  | 'index'
  /** The include session could not read it, and keeps why. */
  | 'unreadable'
  /** No bundled library has the file, so the engine cannot include it either. */
  | 'not-bundled'
  /** The file has no diagram or section of that number or name. */
  | 'no-part'
  /** `!include_once` of a file read before, where the engine stops. */
  | 'once'
  /** In the body of a procedure or function: it is read when that runs. */
  | 'in-body'
  /** Includes nested deeper than the engine follows. */
  | 'depth';

export interface Shortfall {
  reason: ShortfallReason;
  /** The path, or `<library/file>`, as written, with its `!` and what follows. */
  path: string;
  /** Where the include is written. */
  at: Origin;
}

/** The reasons after which the definitions before may be defined again by what was not read. */
const GAPS: ReadonlySet<ShortfallReason> = new Set<ShortfallReason>(['dynamic', 'pattern', 'too-large', 'index']);

export interface Macros {
  /** Partial when something an include names was not read; cancelled when the answer stopped being wanted. */
  status: 'complete' | 'partial' | 'cancelled';
  shortfalls: readonly Shortfall[];
  /** Procedures, functions and macros, by {@link callableKey}. */
  callables: ReadonlyMap<string, MacroEntry>;
  /** Variables, by name. */
  variables: ReadonlyMap<string, MacroEntry>;
  /**
   * The parameters of the function or the macro the line itself defines, all
   * on that line: in the text it goes on with (`ownTextStart`), a name is
   * one of these before it is one of {@link variables}.
   */
  parameters?: ReadonlyMap<string, MacroEntry>;
}

/** Where the files that includes name are read from. */
export interface MacroSources {
  /**
   * The local file a path names, read as the render reads it, or null when
   * it cannot be. `from` is the id of the file the include is written in,
   * null for the diagram.
   */
  file(path: string, from: string | null, kind: 'include' | 'includesub'): Promise<{ id: string; text: string } | null>;
  /**
   * What a bundled library's file declares, by the library's name and the
   * file's key in lower case: undefined when no bundled library has that
   * name, null when it has no such file. Rejects when it cannot be read.
   */
  library(library: string, key: string): Promise<readonly Declaration[] | null | undefined>;
  /** Whether the answer is no longer wanted. */
  cancelled(): boolean;
}

/** The lines the engine reads of the diagram the cursor is in, after its start line, and the line of the document each one is. */
export interface DiagramLines {
  lines: readonly string[];
  numbers: readonly number[];
}

export type AnalysisLimits = { readonly [K in keyof typeof ANALYSIS_LIMITS]: number };

/** The lines of a file that `read` holds, each with the line it is part of: the one it goes on from after a `\`, or itself. */
function linesRead(read: NumberedLines): ReadonlyMap<number, number> {
  const lines = new Map<number, number>();
  for (const number of read.numbers) {
    lines.set(number, number);
    for (const next of read.continued?.get(number) ?? []) {
      lines.set(next, number);
    }
  }
  return lines;
}

/** The key of a procedure, function or macro: its name and number of parameters, which the engine tells apart (TFunctionSignature). */
function callableKey(name: string, parameters: number): string {
  return `${name}/${parameters}`;
}

/** The name in a {@link callableKey}. */
function nameOfKey(key: string): string {
  return key.slice(0, key.lastIndexOf('/'));
}

/** Whether the background reads no more of `text` than this: a file larger or longer than the limits. */
export function pastAnalysisLimits(text: string, limits: AnalysisLimits = ANALYSIS_LIMITS): boolean {
  return Buffer.byteLength(text, 'utf8') > limits.fileBytes || splitLines(text).length > limits.fileLines;
}

const CALLABLE: ReadonlySet<MacroKind> = new Set<MacroKind>(['procedure', 'function', 'define', 'definelong']);

/** The path of an include as written, with its `!` and what follows. */
function writtenOf(inclusion: Inclusion): string {
  return inclusion.selector === null ? inclusion.target : `${inclusion.target}!${inclusion.selector}`;
}

function originOf(place: Place, at: { line: number; start: number; end: number; last?: number }): Origin {
  return { ...place, line: at.line, start: at.start, end: at.end, last: at.last ?? at.line };
}

/** The definition a declaration makes, as written at `place`. */
export function macroOf(definition: Definition, place: Place): Macro {
  return {
    kind: definition.kind,
    name: definition.name,
    ...(definition.parameters === undefined ? {} : { parameters: definition.parameters }),
    ...(definition.comment === undefined ? {} : { comment: definition.comment }),
    ...(definition.value === undefined ? {} : { value: definition.value }),
    ...(definition.scope === undefined ? {} : { scope: definition.scope }),
    ...(definition.ifUnset === true ? { ifUnset: true as const } : {}),
    ...(definition.foreach === true ? { foreach: true as const } : {}),
    ...(definition.unquoted === true ? { unquoted: true } : {}),
    ...(definition.final === true ? { final: true } : {}),
    origin: originOf(place, definition),
  };
}

/** `parameter` of what is defined at `origin`. */
function parameterFrom(parameter: Parameter, origin: Origin): Macro {
  const value = parameter.default === undefined ? {} : { value: parameter.default };
  return { kind: 'parameter', name: parameter.name, ...value, origin };
}

/** A parameter of a procedure or function, as its body reads it: its origin is the line that declares the body. */
export function parameterOf(definition: Definition, parameter: Parameter, place: Place): Macro {
  return parameterFrom(parameter, originOf(place, definition));
}

/** The parameter `name` of each definition of `entry` that has one, as {@link parameterOf} makes it. Null when none has. */
export function parametersNamed(entry: MacroEntry, name: string): MacroEntry | null {
  const candidates = entry.candidates.flatMap((candidate) =>
    (candidate.macro.parameters ?? [])
      .filter((parameter) => parameter.name === name)
      .map((parameter) => ({ ...candidate, macro: parameterFrom(parameter, candidate.macro.origin) }))
  );
  return candidates.length === 0 ? null : { candidates, certainty: entry.certainty };
}

/** Whether two definitions are one, written on the same line of the same text: a line declares one thing. */
function sameOrigin(one: Origin, other: Origin): boolean {
  return (
    one.line === other.line &&
    (one.source === 'document'
      ? other.source === 'document'
      : one.source === 'file'
        ? other.source === 'file' && one.id === other.id
        : other.source === 'library' && one.library === other.library && one.key === other.key)
  );
}

/** VariableAlias.alias: the other spelling of a variable's name, which stands for the same variable: `$x` for `x`, and `x` for `$x`. */
export function otherSpelling(name: string): string | null {
  if (name.startsWith('$')) {
    return name.length > 1 ? name.slice(1) : null;
  }
  return name === '' ? null : `$${name}`;
}

/** The names a text can write `macro` by: both spellings of a variable, and the one of anything called. */
export function spellingsOf(macro: Macro): string[] {
  const other = CALLABLE.has(macro.kind) ? null : otherSpelling(macro.name);
  return other === null ? [macro.name] : [macro.name, other];
}

/**
 * What `variables` holds for the one written as `name`. The engine keeps
 * a variable by the spelling it was first given a value under. An
 * `expression` finds it by the other spelling too, and so does text with a
 * `$`, which stays before the value of a variable kept without one.
 */
export function variableNamed(
  variables: ReadonlyMap<string, MacroEntry>,
  name: string,
  expression: boolean
): MacroEntry | null {
  const kept = variables.get(name);
  if (kept !== undefined) {
    return kept;
  }
  const other = expression || name.startsWith('$') ? otherSpelling(name) : null;
  return (other === null ? undefined : variables.get(other)) ?? null;
}

/** Whether `name` can start at `at`: right after a letter only with a `$`, or after a written `\n`. */
function startsAt(text: string, at: number, name: string): boolean {
  return at === 0 || !goesOnFrom(text.charAt(at - 1)) || name.startsWith('$') || afterWrittenBreak(text, at);
}

/** VariableManager.getVarnameAt: whether the engine puts the value of variable `name` in `text`. */
function mentionsVariable(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const after = at + name.length;
    if (startsAt(text, at, name) && (after === text.length || !goesOnFrom(text.charAt(after)))) {
      return true;
    }
  }
  return false;
}

/** TContext.getFunctionNameAt: whether `text` calls `name`. */
function mentionsCall(text: string, name: string): boolean {
  const call = `${name}(`;
  for (let at = text.indexOf(call); at !== -1; at = text.indexOf(call, at + 1)) {
    if (startsAt(text, at, name)) {
      return true;
    }
  }
  return false;
}

/** A built-in function called in a path, such as `%getenv(`. */
const BUILT_IN_CALL = /%[_\p{L}][_\p{L}0-9]*\(/u;
/** A variable's name, which text that was not read may have defined. */
const VARIABLE = /\$[_\p{L}]/u;

type Seen = 'conditional' | 'unconditional';
type Read = { id: string; text: string } | 'unreadable' | 'too-large';

/**
 * The body of a procedure, function or `!definelong` that line `cursor` is
 * in, among `declarations` in order, or one after it: a body holds no
 * other, and one never closed holds every line after it.
 */
function openBodyAt(declarations: readonly Declaration[], cursor: number): Definition | undefined {
  return declarations.find(
    (declaration): declaration is Definition =>
      declaration.type === 'definition' &&
      hasBody(declaration) &&
      (declaration.last === declaration.line || cursor <= declaration.last)
  );
}

/**
 * Whether `declaration`, at line `cursor` or after it, is in a loop the
 * cursor is in too, in the same body (`open`) or outside any.
 */
function inLoopWith(declaration: Declaration, cursor: number, open: Definition | undefined): boolean {
  const body = open !== undefined && open.line < cursor ? open.line : undefined;
  return declaration.again !== undefined && declaration.again <= cursor && declaration.body === body;
}

/**
 * What the walk takes of `declarations` up to line `cursor`: how many of
 * them come before the line, the body the line is in, and whether a loop
 * it is in goes on to others. Two lines alike in this are read alike.
 */
function readingKey(declarations: readonly Declaration[], cursor: number): string {
  let before = 0;
  while (before < declarations.length && (declarations[before]?.line ?? cursor) < cursor) {
    before += 1;
  }
  const open = openBodyAt(declarations, cursor);
  const loops = declarations.slice(before).some((declaration) => inLoopWith(declaration, cursor, open));
  return `${String(before)}:${String(open !== undefined && open.line < cursor ? open.line : -1)}${loops ? ':loop' : ''}`;
}

class Walk {
  readonly callables = new Map<string, Candidate[]>();
  readonly variables = new Map<string, Candidate[]>();
  readonly shortfalls: Shortfall[] = [];
  private order = 0;
  /** The order of the last text that was not read, or -1. */
  private lastGap = -1;
  /** Each (file, diagram) `!include` has read, and whether every run of the text reads it. */
  private readonly seen = new Map<string, Seen>();
  /** Each file read, by the file it is named from and its path. */
  private readonly files = new Map<string, Read>();
  /**
   * Each time a local file is read, in order, by the id the include session
   * gives it: the lines read, each with the line it is part of, which
   * differ where a line ending with a `\` goes on; and what they declare.
   */
  readonly readings = new Map<string, { lines: ReadonlyMap<number, number>; declarations: readonly Declaration[] }[]>();
  /** Whether the walk came to {@link until}, where it stops. */
  reached = false;

  constructor(
    private readonly sources: MacroSources,
    private readonly limits: AnalysisLimits,
    /** The bytes of text held. */
    private held: number,
    /** A line of a local file to stop at, where the walk first reads it. */
    private readonly until?: { id: string; line: number }
  ) {}

  get stopped(): boolean {
    return this.sources.cancelled();
  }

  /** Takes what the diagram declares before line `cursor`. */
  async diagram(declarations: readonly Declaration[], cursor: number): Promise<void> {
    await this.upTo(declarations, { source: 'document' }, cursor, false, 0);
  }

  /** Takes what `declarations`, read at `place`, declare before line `cursor`. */
  private async upTo(
    declarations: readonly Declaration[],
    place: Place,
    cursor: number,
    conditional: boolean,
    depth: number
  ): Promise<void> {
    // The body the cursor is in is not taken yet, but its parameters and what it declares before the cursor are.
    const open = openBodyAt(declarations, cursor);
    for (const declaration of declarations) {
      if (this.stopped || this.reached) {
        return;
      }
      if (declaration.line >= cursor) {
        // What a loop the cursor is in runs after the cursor, it may have run in a round before.
        if (inLoopWith(declaration, cursor, open)) {
          await this.take(declaration, place, true, depth);
        }
        continue;
      }
      if (declaration === open) {
        for (const parameter of open.parameters ?? []) {
          this.define(parameterOf(open, parameter, place), false);
        }
      } else if (declaration.body === undefined || declaration.body === open?.line) {
        await this.take(declaration, place, conditional || declaration.conditional, depth);
      } else if (declaration.type === 'include') {
        this.fall({ reason: 'in-body', path: writtenOf(declaration), at: originOf(place, declaration) });
      }
    }
  }

  /**
   * Takes what a file an include reads declares, all of it: `conditional`
   * when the include may not read it. `read` is what it reads of the file;
   * on {@link until}, it takes what comes before that line only, or before
   * the line that one goes on from, and the walk stops there.
   */
  private async walk(
    declarations: readonly Declaration[],
    place: Place,
    conditional: boolean,
    depth: number,
    read?: NumberedLines
  ): Promise<void> {
    if (place.source === 'file' && read !== undefined) {
      const lines = linesRead(read);
      const readings = this.readings.get(place.id) ?? [];
      readings.push({ lines, declarations });
      this.readings.set(place.id, readings);
      const cursor = this.until?.id === place.id ? lines.get(this.until.line) : undefined;
      if (cursor !== undefined) {
        await this.upTo(declarations, place, cursor, conditional, depth);
        this.reached = true;
        return;
      }
    }
    for (const declaration of declarations) {
      if (this.stopped || this.reached) {
        return;
      }
      if (declaration.body === undefined) {
        await this.take(declaration, place, conditional || declaration.conditional, depth);
      } else if (declaration.type === 'include') {
        this.fall({ reason: 'in-body', path: writtenOf(declaration), at: originOf(place, declaration) });
      }
    }
  }

  private async take(declaration: Declaration, place: Place, conditional: boolean, depth: number): Promise<void> {
    switch (declaration.type) {
      case 'definition':
        // A body that is never closed is never taken.
        if (!hasBody(declaration) || declaration.last !== declaration.line) {
          this.define(macroOf(declaration, place), conditional, declaration.ifUnset === true);
        }
        return;
      case 'undef':
        this.undef(declaration.name, conditional);
        return;
      case 'include':
        await this.include(declaration, place, conditional, depth);
        return;
    }
  }

  private define(macro: Macro, conditional: boolean, ifUnset = false): void {
    const callable = CALLABLE.has(macro.kind);
    const table = callable ? this.callables : this.variables;
    // A parameter and a `!local` variable are kept apart from the others in the engine.
    const own = macro.kind === 'parameter' || macro.scope === 'local';
    const key = callable
      ? callableKey(macro.name, macro.parameters?.length ?? 0)
      : own
        ? macro.name
        : this.keptAs(macro.name);
    const list = table.get(key) ?? [];
    const redefines = macro.kind === 'define' || macro.kind === 'definelong';
    if (callable && !redefines && list.some((other) => other.macro.final === true && !other.conditional)) {
      // The engine refuses to define a `!final` one again, but for a `!define` macro.
      return;
    }
    let maybe = conditional;
    if (ifUnset) {
      if (list.some((other) => !other.conditional)) {
        // `?=` leaves a value as it is.
        return;
      }
      // A value it may have, or one text that was not read may have given it.
      maybe ||= list.length > 0 || this.lastGap !== -1;
    }
    const candidate: Candidate = { macro, conditional: maybe, order: this.order++ };
    if (!maybe) {
      table.set(key, [candidate]);
    } else if (!list.some((other) => sameOrigin(other.macro.origin, macro.origin))) {
      // The same definition read again, in a file included again, changes nothing.
      table.set(key, [...list, candidate]);
    }
  }

  /** VariableAlias.resolveKey: the spelling, with its `$` or without, that the variable `name` already has, or `name`. */
  private keptAs(name: string): string {
    const other = otherSpelling(name);
    return !this.variables.has(name) && other !== null && this.variables.has(other) ? other : name;
  }

  /** `!undef` removes a variable, spelled either way; nothing removes a procedure, function or macro. */
  private undef(written: string, conditional: boolean): void {
    const name = this.keptAs(written);
    const list = this.variables.get(name);
    if (list === undefined) {
      return;
    }
    if (conditional) {
      this.variables.set(
        name,
        list.map((candidate) => ({ ...candidate, conditional: true }))
      );
    } else {
      this.variables.delete(name);
    }
  }

  private fall(shortfall: Shortfall): void {
    this.shortfalls.push(shortfall);
    if (GAPS.has(shortfall.reason)) {
      this.lastGap = this.order++;
    }
  }

  /**
   * Whether the engine puts a value in the include's path when the text
   * runs (TContext.applyFunctionsAndVariables): it calls a built-in
   * function, holds a variable or calls a function defined before, or,
   * after text that was not read, holds a name that starts with `$`.
   */
  private isDynamic(text: string): boolean {
    if (BUILT_IN_CALL.test(text) || (this.lastGap !== -1 && VARIABLE.test(text))) {
      return true;
    }
    for (const name of this.variables.keys()) {
      if (mentionsVariable(text, name)) {
        return true;
      }
    }
    for (const key of this.callables.keys()) {
      if (mentionsCall(text, nameOfKey(key))) {
        return true;
      }
    }
    return false;
  }

  private async include(inclusion: Inclusion, place: Place, conditional: boolean, depth: number): Promise<void> {
    const path = inclusion.target;
    const written = writtenOf(inclusion);
    const at = originOf(place, inclusion);
    const fall = (reason: ShortfallReason): void => this.fall({ reason, path: written, at });
    if (inclusion.directive === 'includesub' && path === '') {
      // A section of the text itself, read where it is written.
      return;
    }
    if (this.isDynamic(written)) {
      return fall('dynamic');
    }
    if (depth + 1 > INCLUDE_LIMITS.depth) {
      return fall('depth');
    }
    if (path.startsWith('<') && path.endsWith('>')) {
      return this.includeLibrary(path, inclusion.directive, fall, conditional, depth);
    }
    if (place.source === 'library') {
      return fall('unreadable');
    }
    const includesub = inclusion.directive === 'includesub';
    const file = await this.read(
      path,
      place.source === 'file' ? place.id : null,
      includesub ? 'includesub' : 'include'
    );
    if (this.stopped) {
      return;
    }
    if (file === 'unreadable' || file === 'too-large') {
      return fall(file);
    }
    const into: Place = { source: 'file', id: file.id };
    if (includesub) {
      const section = sectionLines(file.text, inclusion.selector ?? '');
      if (section === null) {
        return fall('no-part');
      }
      return this.walk(declarationsOf(section.lines, section.numbers), into, conditional, depth + 1, section);
    }
    const key = `${file.id}\n${inclusion.selector ?? ''}`;
    const seen = this.seen.get(key);
    let maybe = conditional;
    if (inclusion.directive !== 'include_many') {
      if (seen === 'unconditional') {
        // `!include` skips a file it has read; `!include_once` stops on one.
        return inclusion.directive === 'include_once' ? fall('once') : undefined;
      }
      // Read before or not, depending on how the text runs.
      maybe ||= seen === 'conditional';
    }
    if (seen !== 'unconditional') {
      this.seen.set(key, conditional ? 'conditional' : 'unconditional');
    }
    const lines = includedLines(file.text, inclusion.selector);
    if ('problem' in lines) {
      return fall(lines.problem === 'pattern' ? 'pattern' : 'no-part');
    }
    await this.walk(declarationsOf(lines.lines, lines.numbers), into, maybe, depth + 1, lines);
  }

  /**
   * A bundled library's file, which a path between `<` and `>` names
   * once what follows its last `!` is taken off (TContext.executeInclude,
   * PathSystem.getTeaVMStdlibInputStream): in lower case, its library
   * before the first `/` and its key after it, an extension and all. It is
   * read whole, whatever follows the `!`.
   */
  private async includeLibrary(
    path: string,
    directive: Inclusion['directive'],
    fall: (reason: ShortfallReason) => void,
    conditional: boolean,
    depth: number
  ): Promise<void> {
    if (directive === 'includesub') {
      return fall('unreadable');
    }
    const inner = path.slice(1, -1).toLowerCase();
    const slash = inner.indexOf('/');
    if (slash === -1) {
      return fall('not-bundled');
    }
    const library = inner.slice(0, slash);
    const key = inner.slice(slash + 1);
    let declarations: readonly Declaration[] | null | undefined;
    try {
      declarations = await this.sources.library(library, key);
    } catch {
      return this.stopped ? undefined : fall('index');
    }
    if (this.stopped) {
      return;
    }
    if (declarations === null || declarations === undefined) {
      return fall('not-bundled');
    }
    await this.walk(declarations, { source: 'library', library, key }, conditional, depth + 1);
  }

  /** A file an include names, read once for each file it is named from. */
  private async read(path: string, from: string | null, kind: 'include' | 'includesub'): Promise<Read> {
    const key = `${from ?? ''}\n${path}`;
    const known = this.files.get(key);
    if (known !== undefined) {
      return known;
    }
    const file = await this.sources.file(path, from, kind);
    let read: Read = 'unreadable';
    if (file !== null) {
      const bytes = Buffer.byteLength(file.text, 'utf8');
      if (pastAnalysisLimits(file.text, this.limits) || this.held + bytes > this.limits.totalBytes) {
        read = 'too-large';
      } else {
        this.held += bytes;
        read = file;
      }
    }
    this.files.set(key, read);
    return read;
  }

  result(): Macros {
    if (this.stopped) {
      return { status: 'cancelled', shortfalls: [], callables: new Map(), variables: new Map() };
    }
    const entries = (table: Map<string, Candidate[]>): Map<string, MacroEntry> =>
      new Map([...table].map(([key, list]) => [key, { candidates: list, certainty: this.certainty(list) }]));
    return {
      status: this.shortfalls.length > 0 ? 'partial' : 'complete',
      shortfalls: this.shortfalls,
      callables: entries(this.callables),
      variables: entries(this.variables),
    };
  }

  private certainty(list: readonly Candidate[]): Certainty {
    const first = list[0];
    if (first === undefined || this.lastGap > first.order) {
      return 'unresolved';
    }
    return list.length === 1 && !first.conditional ? 'resolved' : 'ambiguous';
  }
}

/** The function or the macro that line `line` defines, with parameters, all on that line. */
function definedOnLine(declarations: readonly Declaration[], line: number): Definition | undefined {
  return declarations.find(
    (declaration): declaration is Definition =>
      declaration.type === 'definition' &&
      declaration.line === line &&
      !hasBody(declaration) &&
      (declaration.parameters ?? []).length > 0
  );
}

/** `macros`, what is defined before the line that defines `own` at `place`, with the parameters of that one. */
function withParameters(macros: Macros, own: Definition, place: Place): Macros {
  if (macros.status === 'cancelled') {
    return macros;
  }
  const entryOf = (parameter: Parameter): MacroEntry => ({
    candidates: [{ macro: parameterOf(own, parameter, place), conditional: false, order: Number.POSITIVE_INFINITY }],
    certainty: 'resolved',
  });
  const parameters = own.parameters ?? [];
  return { ...macros, parameters: new Map(parameters.map((parameter) => [parameter.name, entryOf(parameter)])) };
}

/**
 * What is defined at line `line` of the document, in the diagram whose
 * lines are `diagram`: what the diagram declares before that line, and
 * what the files its includes read declare, through `sources`.
 */
export async function macrosAt(
  diagram: DiagramLines,
  line: number,
  sources: MacroSources,
  limits: AnalysisLimits = ANALYSIS_LIMITS
): Promise<Macros> {
  const walk = new Walk(sources, limits, Buffer.byteLength(diagram.lines.join('\n'), 'utf8'));
  const declarations = declarationsOf(diagram.lines, diagram.numbers);
  await walk.diagram(declarations, line);
  const own = definedOnLine(declarations, line);
  return own === undefined ? walk.result() : withParameters(walk.result(), own, { source: 'document' });
}

/** What the whole of a diagram reads, and what is defined at each line it reads. */
export interface DiagramReading {
  /** What the diagram and its includes define by its end, and why an include was not read. */
  macros: Macros;
  /** The lines of each local file its includes read, by the id the include session gives the file. */
  files: ReadonlyMap<string, ReadonlySet<number>>;
  /** What is defined at line `line` of the document, as {@link macrosAt} reads it. */
  at(line: number): Promise<Macros>;
  /**
   * What is defined at line `line` of the local file `id`, where the
   * diagram first reads that line through an include: what is defined
   * before that include, and what the file declares before the line. Null
   * when no include of the diagram reads the line.
   */
  inFile(id: string, line: number): Promise<Macros | null>;
}

/**
 * What the diagram whose lines are `diagram` reads, through `sources`: the
 * whole of it, and what is defined at any line it reads, read once for
 * the lines that what is declared before them makes alike.
 */
export async function diagramReading(
  diagram: DiagramLines,
  sources: MacroSources,
  limits: AnalysisLimits = ANALYSIS_LIMITS
): Promise<DiagramReading> {
  const declarations = declarationsOf(diagram.lines, diagram.numbers);
  const bytes = Buffer.byteLength(diagram.lines.join('\n'), 'utf8');
  const whole = new Walk(sources, limits, bytes);
  await whole.diagram(declarations, Number.POSITIVE_INFINITY);
  const inDiagram = new Map<string, Promise<Macros>>();
  const inFiles = new Map<string, Promise<Macros | null>>();
  return {
    macros: whole.result(),
    files: new Map(
      [...whole.readings].map(([id, readings]) => [id, new Set(readings.flatMap(({ lines }) => [...lines.keys()]))])
    ),
    at: (line): Promise<Macros> => {
      const key = readingKey(declarations, line);
      let read = inDiagram.get(key);
      if (read === undefined) {
        const walk = new Walk(sources, limits, bytes);
        read = walk.diagram(declarations, line).then(() => walk.result());
        inDiagram.set(key, read);
      }
      const own = definedOnLine(declarations, line);
      return own === undefined ? read : read.then((macros) => withParameters(macros, own, { source: 'document' }));
    },
    inFile: (id, line): Promise<Macros | null> => {
      // The walk to the line reads the same files in the same order as the walk of the whole.
      const readings = whole.readings.get(id) ?? [];
      const first = readings.findIndex(({ lines }) => lines.has(line));
      const reading = readings[first];
      const cursor = reading?.lines.get(line);
      if (reading === undefined || cursor === undefined) {
        return Promise.resolve(null);
      }
      const key = `${id}\n${String(first)}\n${readingKey(reading.declarations, cursor)}`;
      let read = inFiles.get(key);
      if (read === undefined) {
        const walk = new Walk(sources, limits, bytes, { id, line });
        read = walk
          .diagram(declarations, Number.POSITIVE_INFINITY)
          .then(() => (walk.reached || walk.stopped ? walk.result() : null));
        inFiles.set(key, read);
      }
      const own = definedOnLine(reading.declarations, cursor);
      return own === undefined
        ? read
        : read.then((macros) => (macros === null ? null : withParameters(macros, own, { source: 'file', id })));
    },
  };
}

/** Whether two definitions are one: the same name, a parameter or not, written on the same line of the same text. */
export function sameMacro(one: Macro, other: Macro): boolean {
  return (
    one.name === other.name &&
    (one.kind === 'parameter') === (other.kind === 'parameter') &&
    sameOrigin(one.origin, other.origin)
  );
}

/** The procedures, functions and macros named `name`, fewest parameters first. */
export function callablesNamed(macros: Macros, name: string): MacroEntry[] {
  return [...macros.callables]
    .filter(([key]) => nameOfKey(key) === name)
    .sort(
      ([one], [other]) => Number(one.slice(one.lastIndexOf('/') + 1)) - Number(other.slice(other.lastIndexOf('/') + 1))
    )
    .map(([, entry]) => entry);
}

/**
 * How a call of `name` reads its arguments (TContext.isLegacyDefine and
 * isUnquoted upstream): as text, none named, when any definition of the
 * name is a `!define` or `!definelong` macro; as text when any is
 * `!unquoted`; as expressions otherwise. Null when nothing defines it.
 */
export function readingOf(macros: Macros, name: string): Reading | null {
  let reading: Reading | null = null;
  for (const entry of callablesNamed(macros, name)) {
    for (const { macro } of entry.candidates) {
      if (macro.kind === 'define' || macro.kind === 'definelong') {
        return 'legacy';
      }
      reading = macro.unquoted === true || reading === 'unquoted' ? 'unquoted' : 'quoted';
    }
  }
  return reading;
}

/** Whether text that was not read may define a procedure, function or macro that `macros` does not have. */
export function mayDefineMore(macros: Macros): boolean {
  return macros.shortfalls.some(({ reason }) => GAPS.has(reason));
}

/**
 * TFunctionImpl.canCover: whether parameters take `count` arguments by
 * position and those named in `named`, the others having defaults.
 */
export function covers(parameters: readonly Parameter[], count: number, named: readonly string[]): boolean {
  if (count > parameters.length || named.some((name) => !parameters.some((parameter) => parameter.name === name))) {
    return false;
  }
  const needed = parameters.filter((parameter) => parameter.default === undefined && !named.includes(parameter.name));
  return count >= needed.length;
}

/**
 * The definitions a call of `name` with `count` arguments by position and
 * those named in `named` may stand for, as the engine picks one
 * (FunctionsSet.getFunctionSmart): those with as many parameters as there
 * are arguments by position, or else each that takes the call. The engine
 * picks among several of the latter in an order that is not the order they
 * were written in, so more than one leaves the call ambiguous. Null when
 * none may.
 */
export function definitionsFor(
  macros: Macros,
  name: string,
  count: number,
  named: readonly string[]
): MacroEntry | null {
  const exact = macros.callables.get(callableKey(name, count));
  if (exact?.candidates.some((candidate) => !candidate.conditional) === true) {
    return exact;
  }
  // Without one that is surely there, the call may fall to one that takes it.
  const found = callablesNamed(macros, name).flatMap((entry) =>
    entry.candidates
      .filter((candidate) => entry === exact || covers(candidate.macro.parameters ?? [], count, named))
      .map((candidate) => ({ candidate, entry }))
  );
  const only = found.length === 1 ? found[0] : undefined;
  if (only !== undefined) {
    // One of several of its name and number of parameters is never resolved.
    return { candidates: [only.candidate], certainty: only.entry.certainty };
  }
  if (found.length === 0) {
    return null;
  }
  const unresolved = found.some(({ entry }) => entry.certainty === 'unresolved');
  return { candidates: found.map(({ candidate }) => candidate), certainty: unresolved ? 'unresolved' : 'ambiguous' };
}
