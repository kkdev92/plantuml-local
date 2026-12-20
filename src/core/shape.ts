/**
 * How a block's source divides into diagrams, read the way the bundled
 * engine reads one input.
 *
 * A diagram runs from a line starting with `@start…` (or `\start…`) to one
 * starting with `@end…`; neither counts on a `'` comment line or inside a
 * `/' … '/` block comment, which the engine skips too, nor inside a
 * multi-line text such as a note or legend (see forEachShapeLine).
 * The engine draws only
 * the first diagram of an input and only the first page of a diagram that
 * uses `newpage`, and says nothing about the rest; nor about the lines it
 * leaves out above the start line. It adds the end line a diagram is
 * missing. Those cases are told apart here, before the engine sees the
 * source.
 *
 * Lines are counted from 0 within the source.
 */

import { splitLines } from './lines';

/** What the preview and export do with a block's source. */
export type DiagramShape =
  /**
   * Hand `source` to the engine. `addedEnd` is the end line appended
   * because the block had none, or null when the source is unchanged.
   * `startLine` is the diagram's `@start…` line, or null without one.
   * `before` is the first line above it, which the engine leaves out with
   * the rest up to the start line `start`, or null when there is none.
   */
  | {
      kind: 'drawable';
      source: string;
      addedEnd: string | null;
      startLine: number | null;
      before: { line: number; start: string } | null;
    }
  /** More than one `@start…` line, the second at `line`: only the first diagram would be drawn. */
  | { kind: 'several'; line: number }
  /** `newpage` inside the diagram, at `line`: only the first page would be drawn. */
  | { kind: 'pages'; line: number };

/** A diagram's first line, capturing its marker (`@` or `\`) and its kind. */
export const START = /^\s*([@\\])start([A-Za-z0-9_]+)/;
/** A diagram's last line. */
export const END = /^\s*[@\\]end/;
// A sequence page break may start with @. Its optional title must
// contain a letter, a number, a dot or an underscore (CommandNewpage).
const NEWPAGE = /^\s*@?newpage(?:\s*$|[\s:].*[\p{L}\p{N}_.])/iu;
const IGNORE_NEWPAGE = /^\s*ignore\s*newpage\s*$/i;
// The sequence reader tries a message before a page title. Match the
// whole message: "newpage -> next topic" really does start a page.
const NEWPAGE_MESSAGE = /^\s*newpage[ \t\xa0]+(?:<<?--?|--?>>?)[ \t\xa0]*[\p{L}0-9_.@]+[ \t\xa0]*(?::.*)?$/iu;
/** Diagrams whose lines are data rather than PlantUML. */
export const DATA = /^\s*[@\\]start(?:json|yaml)\b/;

/** A note's first line, capturing what follows the word `note`. */
export const NOTE = /^\s*(?:&\s*)?\/?\s*(?:floating\s+)?[hr]?note\b(.*)$/i;
const NOTE_END = /^\s*end\s?[hr]?note\s*$/i;
const BRACE_END = /^\s*\}\s*$/;
/** `note "text" as N1`, which is one line. */
export const FLOATING_TEXT = /^\s*"[^"]*"\s+as\s/i;
/** A colon of its own, before a one-line note's text: `::` is part of a member's name. */
export const LABEL_COLON = /(?<!:):(?!:)/;
const LEGEND = /^\s*legend(?:\s+(?:top|bottom))?(?:\s+(?:left|right|center))?\s*$/i;
const LEGEND_END = /^\s*end\s?legend\s*$/i;

/**
 * A procedure or function body. A function with `!return` on its first line
 * has no end line.
 */
export const PROCEDURE = {
  open: /^\s*!(?:(?:unquoted|final)\s+)*(?:procedure\s|function\s(?!.*\)\s*!?return\b))|^\s*!definelong\s/i,
  close: /^\s*!end\s*(?:function|procedure|definelong)\b/i,
};

/** Other multi-line texts in which a page break is just text. */
const TEXTS: readonly { open: RegExp; close: RegExp }[] = [
  { open: LEGEND, close: LEGEND_END },
  { open: /^\s*(?:(?:left|right|center)\s*)?(?:header|footer)\s*$/i, close: /^\s*end\s?(?:header|footer)\s*$/i },
  { open: /^\s*title\s*$/i, close: /^\s*end\s?title\s*$/i },
  // The one-line form has a colon and text after the participants.
  { open: /^\s*ref(?:#\w+)?\s+over\s+[^:]*$/i, close: /^\s*end\s?(?:ref)?\s*$/i },
];

/** The line that ends the multi-line note or text `line` starts, or null. */
export function textEnd(line: string): RegExp | null {
  const note = NOTE.exec(line);
  if (note !== null) {
    const rest = note[1] ?? '';
    if (FLOATING_TEXT.test(rest) || LABEL_COLON.test(rest.replace(/"[^"]*"/g, ''))) {
      return null;
    }
    return /\{\s*$/.test(rest) ? BRACE_END : NOTE_END;
  }
  return TEXTS.find((text) => text.open.test(line))?.close ?? null;
}

/**
 * Whether `source` has a line that starts a diagram, outside comments. A
 * PlantUML file without one is lines to include, not a diagram.
 */
export function hasStartLine(source: string): boolean {
  let found = false;
  forEachCodeLine(source, (line) => {
    found ||= START.test(line);
  });
  return found;
}

/**
 * Calls `visit` with each line the engine reads as part of the diagram text,
 * skipping comment lines and block comments, with the line's index.
 */
export function forEachCodeLine(source: string, visit: (line: string, index: number) => void): void {
  let inBlockComment = false;
  splitLines(source).forEach((line, index) => {
    let trimmed = line.trim();
    // A leading comment can end before a command on the same line.
    // Keep the command's columns for readers that report positions.
    if (!inBlockComment && trimmed.startsWith("/'") && !trimmed.endsWith("'/")) {
      const close = line.indexOf("'/");
      if (close !== -1) {
        line = ' '.repeat(close + 2) + line.slice(close + 2);
        trimmed = line.trim();
      }
    }
    if (inBlockComment || trimmed.startsWith("/'")) {
      inBlockComment = !trimmed.endsWith("'/");
      return;
    }
    if (!trimmed.startsWith("'")) {
      visit(line, index);
    }
  });
}

/**
 * Whether the line is a diagram line at all, and the diagram open at it.
 * `line` counts from 0 in `source`; null when it is a comment. `open` is
 * the kind of the diagram the line lies in (`uml`, `mindmap`…), or null
 * outside one.
 */
export function lineContext(source: string, line: number): { open: string | null } | null {
  let open: string | null = null;
  let code = false;
  forEachCodeLine(source, (text, index) => {
    if (index === line) {
      code = true;
    } else if (index < line) {
      const start = START.exec(text);
      if (start !== null) {
        open = start[2] ?? null;
      } else if (END.test(text)) {
        open = null;
      }
    }
  });
  return code ? { open } : null;
}

/**
 * Calls `visit` as forEachCodeLine does, but not with the lines inside a
 * diagram's multi-line note, legend, title, header, footer or reference.
 * The engine reads their contents as text, however the lines begin, so
 * none of them starts, ends or pages a diagram. The first and last lines
 * of each such block are visited. The lines of a JSON or YAML diagram are
 * data, with no notes in them.
 *
 * A note counts only when its end line comes before the source ends and
 * before a start line that follows an end line in it. The engine would read
 * a note left open on into the next diagram, taking that diagram in; read as
 * any other lines, the note's lines keep the diagrams apart.
 */
export function forEachShapeLine(source: string, visit: (line: string, index: number) => void): void {
  const lines: { text: string; index: number }[] = [];
  forEachCodeLine(source, (text, index) => {
    lines.push({ text, index });
  });
  // The end line of the note being read, which is visited.
  let noteLast = 0;
  // How far a note left open runs, by the line that would end it: a note of
  // the same kind starting before then is left open too.
  const leftOpen = new Map<RegExp, number>();
  // Without a start line the engine supplies @startuml before the first line.
  let notes = !lines.some(({ text }) => START.test(text));
  for (const [at, { text, index }] of lines.entries()) {
    if (at < noteLast) {
      continue;
    }
    visit(text, index);
    if (START.test(text)) {
      notes = !DATA.test(text);
      continue;
    }
    if (END.test(text)) {
      notes = false;
      continue;
    }
    const close = notes ? textEnd(text) : null;
    if (close === null || at < (leftOpen.get(close) ?? 0)) {
      continue;
    }
    const end = noteEndAt(lines, at + 1, close);
    if (end.closed) {
      noteLast = end.at;
    } else {
      leftOpen.set(close, end.at);
    }
  }
}

/**
 * Where in `lines`, from `from`, the line ending a note matches `close`; or,
 * for a note left open, where the next diagram starts (a start line after an
 * end line) or the lines end.
 */
function noteEndAt(
  lines: readonly { text: string }[],
  from: number,
  close: RegExp
): { closed: boolean; at: number } {
  let ended = false;
  for (let at = from; at < lines.length; at++) {
    const text = lines[at]?.text ?? '';
    if (close.test(text)) {
      return { closed: true, at };
    }
    if (END.test(text)) {
      ended = true;
    } else if (ended && START.test(text)) {
      return { closed: false, at };
    }
  }
  return { closed: false, at: lines.length };
}

/** A string literal, or a sum of string literals. Only remove separators
 * once the entire assignment is known to have this form. */
function literalValue(expression: string): string {
  if (!/^"[^"]*"(?:[ \t]*\+[ \t]*"[^"]*")*$/.test(expression)) {
    return '';
  }
  return expression.slice(1, -1).replace(/"[ \t]*\+[ \t]*"/g, '');
}

/** The engine draws only page one, even when a replacement supplied the
 * break. Track literal replacements, without evaluating expressions or
 * expanding the source that goes to the engine. A message mentioning a
 * replacement is not itself a page break. */
class PageBreaks {
  private readonly names = new Map<string, string>();
  private skipped = 0;

  reads(line: string): boolean {
    const text = line.trim();
    if (this.skipped > 0) {
      if (/^!if(?:n?def)?\b/.test(text)) {
        this.skipped++;
      } else if (/^!endif\b/.test(text)) {
        this.skipped--;
      } else if (this.skipped === 1 && /^!else(?:if)?\b/.test(text)) {
        this.skipped = 0;
      }
      return false;
    }
    // Only the literal zero is known here. Even the word "false" is
    // a non-empty string to the preprocessor.
    if (/^!if[ \t]+0$/.test(text)) {
      this.skipped = 1;
      return false;
    }
    if (text.startsWith('!')) {
      const defined = /^!define[ \t]+([\p{L}_][\p{L}\p{N}_]*)[ \t]+(.*)$/u.exec(text);
      const assigned = /^!(?:(?:local|global)[ \t]+)?(\$?[\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*(.*)$/u.exec(text);
      const name = defined?.[1] ?? assigned?.[1] ?? /^!undef[ \t]+(\S+)$/.exec(text)?.[1];
      if (name !== undefined) {
        const value = defined?.[2] ?? literalValue(assigned?.[2] ?? '');
        if (NEWPAGE.test(value)) {
          this.names.set(name, value);
        } else {
          this.names.delete(name);
        }
      }
      return false;
    }
    const word = this.names.size === 0 ? undefined : /^(\$?[\p{L}_][\p{L}\p{N}_]*)(?=$|[\s:])/u.exec(text)?.[1];
    const replacement = word === undefined ? undefined : this.names.get(word);
    const command = word !== undefined && replacement !== undefined ? replacement + text.slice(word.length) : text;
    return NEWPAGE.test(command) && !NEWPAGE_MESSAGE.test(command);
  }
}

export function diagramShape(source: string): DiagramShape {
  let startLine: number | null = null;
  let startDirective = '';
  let lineBefore: number | null = null;
  let secondStart: number | null = null;
  let newpage: number | null = null;
  let pages = new PageBreaks();
  // Until an explicit start line, this may be an implicit UML diagram.
  let checkPages = true;
  let firstCommand = true;
  let addedEnd = '';

  forEachShapeLine(source, (line, index) => {
    const start = START.exec(line);
    if (start !== null) {
      if (startLine === null) {
        startLine = index;
        newpage = null;
        pages = new PageBreaks();
        checkPages = start[2]?.toLowerCase() === 'uml';
        firstCommand = true;
        startDirective = `${start[1] ?? '@'}start${start[2] ?? 'uml'}`;
        addedEnd = `${start[1] ?? '@'}end${start[2] ?? 'uml'}`;
      } else {
        secondStart ??= index;
      }
      return;
    }
    if (line.trim() === '') {
      return;
    }
    if (startLine === null) {
      lineBefore ??= index;
    }
    if (END.test(line)) {
      addedEnd = '';
      checkPages = false;
    }
    // Only trust an unconditional command. A later one could, for
    // instance, be inside a procedure that the diagram never calls.
    if (firstCommand && IGNORE_NEWPAGE.test(line)) {
      checkPages = false;
    }
    firstCommand = false;
    if (checkPages && newpage === null && pages.reads(line)) {
      newpage = index;
    }
  });

  if (secondStart !== null) {
    return { kind: 'several', line: secondStart };
  }
  if (newpage !== null) {
    return { kind: 'pages', line: newpage };
  }
  // The engine starts the diagram at the first `@start…` line, and only an
  // `@` one; without one it keeps every line.
  const before =
    startLine !== null && lineBefore !== null && startDirective.startsWith('@')
      ? { line: lineBefore, start: startDirective }
      : null;
  if (addedEnd !== '') {
    return { kind: 'drawable', source: `${source}\n${addedEnd}`, addedEnd, startLine, before };
  }
  return { kind: 'drawable', source, addedEnd: null, startLine, before };
}
