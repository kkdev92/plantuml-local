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
export const NOTE = /^\s*(?:&\s*)?(?:\/\s*)?(?:floating\s+)?[hr]?note\b(.*)$/i;
const NOTE_END = /^\s*end\s?[hr]?note\s*$/i;
const BRACE_END = /^\s*\}\s*$/;
/** `note "text" as N1`, which is one line. */
const FLOATING_TEXT = /^\s*["“”][^"“”]*["“”]\s+as\s/i;
const REFERENCE = /^\s*ref(?:#\w+)?\s+over\s+(.*)$/i;
const REF_END = /^\s*end\s?(?:ref)?\s*$/i;
const LEGEND = /^\s*legend(?:\s+(?:top|bottom))?(?:\s+(?:left|right|center))?\s*$/i;
const LEGEND_END = /^\s*end\s?legend\s*$/i;
/**
 * A legend placed by variables, or a one-line legend that shows them:
 * nothing but an end line after it tells which.
 */
const LEGEND_BY_VARIABLE = /^\s*legend(?:\s+\$\w+){1,2}\s*$/i;

/**
 * A colour and what else it colours, as `#pink;line:blue;text:red`
 * (ColorParser): a colon in it starts no label.
 */
const COLOURS =
  /#(?:\w+(?:[-\\|/]\w+)?;)?(?:(?:text|back|header|line(?:\.(?:dashed|dotted|bold))?|shadowing)(?::\w+(?:[-\\|/]\w+)?)?(?:;|(?![\w;:.])))+/iy;

/**
 * An element whose description can run over several lines, up to its name
 * (CommandCreateElementMultilines, CommandParticipantMultilines).
 */
const DESCRIBED =
  /^\s*(participant|person|artifact|actor\/?|folder|card|file|package|rectangle|hexagon|label|node|frame|cloud|action|process|database|queue|stack|storage|agent|usecase\/?|component|boundary|control|entity|interface|circle|collections|port(?:in|out)?)\s+[\p{L}\p{N}_.@]+(?![\p{L}\p{N}_.@])/iu;
/** What may stand between that name and the description: a stereotype, a link, an order and a colour. */
const BEFORE_DESCRIPTION = /^\s*(?:<<.*>>\s*)?(?:order\s+-?\d+\s*)?(?:\[\[(?:(?!\]\]).)*\]\]\s*)?(?:#[^\s"“”[\]]+\s*)?(as\s*)?$/i;
const BRACKET_END = /^[^[\]]*\]\s*$/;
const QUOTE_END = /["“”]\s*$/;

/** The first line of a class, an object or a map with members, which hold a line each. */
const MEMBERS =
  /^\s*(?:[-+#~]\s*)?(?:interface|enum|annotation|(?:(?:abstract|static)\s+)?class|abstract|entity|protocol|struct|exception|metaclass|stereotype|dataclass|record|object|map)\s+[^\s\-.<>=:{].*\{\s*$/i;

/**
 * A line only an activity diagram has, in its new syntax (`start`,
 * `:text;`) or its old one (`(*) --> `). The engine reads no page break in
 * those diagrams: such a line there is in a text over several lines.
 */
const ACTIVITY = /^\s*(?:(?:start|stop)\s*$|(?:#\w+)?:[^:]*;\s*$|\(\*(?:top)?\)\s*[-.])/i;
/** An action of such a diagram whose text goes on over the next lines, and the line that ends it (CommandActivityLong3). */
const ACTION = /^\s*(?:#[^\s:;]+)?:[^:;]*$/;
const ACTION_END = /;\s*(?:<<.*>>\s*)?(?:\[\[.*\]\]\s*)?$/;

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
  { open: /^\s*caption\s*$/i, close: /^\s*end\s?caption\s*$/i },
];

/**
 * The label separator outside quoted names, links and colours, at its
 * original UTF-16 offset. A member name can contain `::` except in a ref
 * header.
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
    } else if (c === '#') {
      COLOURS.lastIndex = i;
      i += Math.max(1, COLOURS.exec(rest)?.[0].length ?? 1) - 1;
    } else if (c === ':' && (reference || (rest[i - 1] !== ':' && rest[i + 1] !== ':'))) {
      return i;
    }
  }
  return null;
}

/** What an arrow has and no name of an element: a dash or a dot next to its head, or two in a row. */
const ARROW = /[-.=~\]]>|<[-.=~]|--|\.\./;

/**
 * Whether `line` opens a `{ … }` body: whether it ends in a brace, unless
 * that is the end of a label, as in `A -> B : {`.
 */
export function opensBody(line: string): boolean {
  if (!/\{\s*$/.test(line)) {
    return false;
  }
  const colon = labelColon(line);
  return colon === null || !ARROW.test(line.slice(0, colon));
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
 * Where the description over several lines that `line` starts begins, and
 * the line that ends it, which holds its last words; null for any other
 * line. `component A [` and `usecase B as "first line` start one, and
 * `component A [one line]` does not.
 */
export function descriptionStart(line: string): { at: number; close: RegExp } | null {
  const named = DESCRIBED.exec(line);
  if (named === null) {
    return null;
  }
  const from = named[0].length;
  let at = from;
  while (at < line.length && !/["“”[]/.test(line.charAt(at))) {
    at++;
  }
  // A link comes in two brackets, before the description.
  while (line.startsWith('[[', at)) {
    const linked = line.indexOf(']]', at + 2);
    if (linked === -1) {
      return null;
    }
    at = linked + 2;
    while (at < line.length && !/["“”[]/.test(line.charAt(at))) {
      at++;
    }
  }
  const before = at < line.length ? BEFORE_DESCRIPTION.exec(line.slice(from, at)) : null;
  if (before === null) {
    return null;
  }
  const rest = line.slice(at + 1).trimEnd();
  if (line.charAt(at) === '[') {
    // That of a participant starts on the line after.
    const opens = before[1] === undefined && !rest.endsWith(']') && (rest === '' || !/^participant$/i.test(named[1] ?? ''));
    return opens ? { at, close: BRACKET_END } : null;
  }
  const opens = before[1] !== undefined && !/["“”]/.test(rest) && !/^participant$/i.test(named[1] ?? '');
  return opens ? { at, close: QUOTE_END } : null;
}

/**
 * Whether one of `lines`, from `from` to the end of the diagram they are
 * in, is a line only an activity diagram has.
 */
export function isActivity(lines: readonly string[], from: number): boolean {
  for (let at = from; at < lines.length; at++) {
    const line = lines[at] ?? '';
    if (START.test(line) || END.test(line)) {
      return false;
    }
    if (ACTIVITY.test(line)) {
      return true;
    }
  }
  return false;
}

/** The line that ends the text over several lines `line` starts in an activity diagram, as `:first line` does; or null. */
export function actionEnd(line: string): RegExp | null {
  return ACTION.test(line) ? ACTION_END : null;
}

/** Whether `line` starts a class, an object or a map whose members follow it, up to a line of `}` alone. */
export function opensMembers(line: string): boolean {
  return MEMBERS.test(line);
}

/** Whether `line` ends the members a line before it started. */
export function closesMembers(line: string): boolean {
  return BRACE_END.test(line);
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
 * outside one. A line in the text of a note is a diagram line, though none
 * there starts or ends a diagram (see forEachShapeLine).
 */
export function lineContext(source: string, line: number): { open: string | null } | null {
  let code = false;
  forEachCodeLine(source, (_text, index) => {
    code ||= index === line;
  });
  if (!code) {
    return null;
  }
  let open: string | null = null;
  forEachShapeLine(source, (text, index) => {
    if (index >= line) {
      return;
    }
    const start = START.exec(text);
    if (start !== null) {
      open = start[2] ?? null;
    } else if (END.test(text)) {
      open = null;
    }
  });
  return { open };
}

/**
 * Calls `visit` as forEachCodeLine does, but not with the lines inside a
 * diagram's multi-line note, legend, title, header, footer, caption,
 * description or reference.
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
 * assignments inside notes and discard inactive note delimiters, and read
 * no member of a class for a page break. Splitting a file into diagrams
 * still reads its start and end lines as written. */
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
    const close = notes
      ? (textEnd(text) ??
        descriptionStart(text)?.close ??
        (LEGEND_BY_VARIABLE.test(text) ? LEGEND_END : checkPages && opensMembers(text) ? BRACE_END : null))
      : null;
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
  let activity = false;
  let addedEnd = '';

  visitShapeLines(source, true, (line, index, page) => {
    const start = START.exec(line);
    if (start !== null) {
      if (startLine === null) {
        startLine = index;
        newpage = null;
        checkPages = start[2]?.toLowerCase() === 'uml';
        firstCommand = true;
        activity = false;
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
    activity ||= checkPages && ACTIVITY.test(line);
    if (checkPages && newpage === null && page) {
      newpage = index;
    }
  });

  if (secondStart !== null) {
    return { kind: 'several', line: secondStart };
  }
  if (newpage !== null && !activity) {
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
