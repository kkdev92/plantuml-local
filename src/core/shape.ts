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

import { codeLines } from './lines';
import { PageBreaks } from './page-breaks';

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
const IGNORE_NEWPAGE = /^\s*ignore\s*newpage\s*$/i;
/** Diagrams whose lines are data rather than PlantUML. */
export const DATA = /^\s*[@\\]start(?:json|yaml)\b/;

/** A note's first line, capturing what follows the word `note`. */
export const NOTE = /^\s*(?:&\s*)?\/?\s*(?:floating\s+)?[hr]?note\b(.*)$/i;
const NOTE_END = /^\s*end\s?[hr]?note\s*$/i;
const BRACE_END = /^\s*\}\s*$/;
/** `note "text" as N1`, which is one line. */
const FLOATING_TEXT = /^\s*["“”][^"“”]*["“”]\s+as\s/i;
const REFERENCE = /^\s*ref(?:#\w+)?\s+over\s+(.*)$/i;
const REF_END = /^\s*end\s?(?:ref)?\s*$/i;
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
];

/**
 * The label separator outside quoted names and links, at its original
 * UTF-16 offset. A member name can contain `::` except in a ref header.
 */
export function labelColon(rest: string, reference = false): number | null {
  for (let i = 0; i < rest.length; i++) {
    const c = rest.charAt(i);
    if (c === '"' || c === '“' || c === '”' || rest.startsWith('[[', i)) {
      const end = c === '[' ? ']]' : c === '“' ? '”' : c;
      const close = rest.indexOf(end, i + 1);
      if (close < 0) {
        return null;
      }
      i = close + end.length - 1;
    } else if (c === ':' && (reference || (rest[i - 1] !== ':' && rest[i + 1] !== ':'))) {
      return i;
    }
  }
  return null;
}

/** Where the text of a single-line note or reference begins. */
export function noteText(line: string): number | null {
  const note = NOTE.exec(line);
  const rest = (note ?? REFERENCE.exec(line))?.[1];
  if (rest === undefined || (note !== null && FLOATING_TEXT.test(rest))) {
    return null;
  }
  const colon = labelColon(rest, note === null);
  return colon === null ? null : line.length - rest.length + colon;
}

/** The line that ends the multi-line note or text `line` starts, or null. */
export function textEnd(line: string): RegExp | null {
  const note = NOTE.exec(line);
  if (note !== null) {
    const rest = note[1] ?? '';
    if (FLOATING_TEXT.test(rest) || labelColon(rest) !== null) {
      return null;
    }
    return /\{\s*$/.test(rest) ? BRACE_END : NOTE_END;
  }
  const reference = REFERENCE.exec(line)?.[1];
  if (reference !== undefined && labelColon(reference, true) === null) {
    return REF_END;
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
  for (const [index, line] of codeLines(source)) {
    visit(line, index);
  }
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
  visitShapeLines(source, false, visit);
}

/** The preprocessor runs before notes are read. For the page check, keep
 * assignments inside notes and discard inactive note delimiters. Splitting
 * a file into diagrams still reads its start and end lines as written. */
function visitShapeLines(source: string, checkPages: boolean, visit: (line: string, index: number, page: boolean) => void): void {
  const lines: { text: string; index: number; page: boolean }[] = [];
  let pages = checkPages ? new PageBreaks() : null;
  let started = false;
  forEachCodeLine(source, (text, index) => {
    const start = checkPages && !started ? START.exec(text) : null;
    if (start !== null) {
      started = true;
      pages = start[2]?.toLowerCase() === 'uml' ? new PageBreaks() : null;
    }
    const page = pages === null ? false : pages.read(text, (part, split) => {
      lines.push({ text: part, index, page: split });
    });
    if (page !== null || START.test(text) || END.test(text)) {
      lines.push({ text, index, page: page === true });
    }
  });
  // The end line of the note being read, which is visited.
  let noteLast = 0;
  // How far a note left open runs, by the line that would end it: a note of
  // the same kind starting before then is left open too.
  const leftOpen = new Map<RegExp, number>();
  // Without a start line the engine supplies @startuml before the first line.
  let notes = !lines.some(({ text }) => START.test(text));
  for (const [at, { text, index, page }] of lines.entries()) {
    if (at < noteLast) {
      continue;
    }
    visit(text, index, page);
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

export function diagramShape(source: string): DiagramShape {
  let startLine: number | null = null;
  let startDirective = '';
  let lineBefore: number | null = null;
  let secondStart: number | null = null;
  let newpage: number | null = null;
  // Until an explicit start line, this may be an implicit UML diagram.
  let checkPages = true;
  let firstCommand = true;
  let addedEnd = '';

  visitShapeLines(source, true, (line, index, page) => {
    const start = START.exec(line);
    if (start !== null) {
      if (startLine === null) {
        startLine = index;
        newpage = null;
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
    if (checkPages && newpage === null && page) {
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
