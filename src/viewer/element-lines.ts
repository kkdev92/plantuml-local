/**
 * Which line of a diagram's source each thing in its drawing is written on.
 *
 * The engine names a line for what it draws (src/worker/elements.ts), but
 * not the file the line is in. For an element read from an included file,
 * or made by a procedure, the number counts the lines of that file or is
 * the line of the procedure, and the line of that number in the diagram is
 * some other line. So a line is taken only when it is seen to hold what is
 * drawn there:
 *
 * - An element, when the line names it. The engine gives a name with every
 *   character but ASCII letters, digits, `_`, `-` and the space written as
 *   `.`: of `注文` it tells no more than that it is two characters long,
 *   which the name of anything else that long is too. A name the line only
 *   has the shape of counts when the line also shows a text the element is
 *   drawn with.
 * - A link or a message, when the line names both its ends: as the engine
 *   names them, or, for a name it gives the shape of, as the line of that
 *   element spells it. With local includes, the label must also match and
 *   only one link may claim that line. A `return` names neither, and counts
 *   by its word and its label.
 * - A note the engine named itself, when the line is a note of one line
 *   that shows its text. A note of several lines, which the engine names by
 *   the line after the one that starts it, when the line before starts a
 *   note — which names it, if it has a name — and the lines of that note
 *   show its text; it leads to the line that starts it.
 * - A title, a header, a footer, a caption or a legend, when the line starts
 *   with that word; the start or the end of a state diagram, when the line
 *   has `[*]`.
 *
 * What a call draws is named by a line of the library or of the procedure
 * that the call runs, and that line of the diagram is some other line, one
 * that may even name the element (a `Rel` of C4). The calls of the diagram
 * are read for it (src/language/diagram-calls.ts):
 *
 * - An element a call of a bundled library declares, as
 *   `Person(customer, "Customer")` of C4 declares `customer`, leads to that
 *   call, when that call alone declares a name the engine calls it by, and
 *   no other element is called by that name.
 * - An element a procedure of the diagram makes, when the line the engine
 *   names is in the body of the procedure that one call alone runs, and that
 *   line, with what the call gives each parameter in its place, names the
 *   element as above: it leads to the call.
 * - A link or a message a procedure of the diagram makes, the same way:
 *   that line, with what a call gives in place, names both its ends. Of
 *   several such calls, it leads to the one whose line also shows its text.
 * - A link or a message a call of a bundled library draws, as
 *   `Rel(customer, shop, "orders")` of C4 does, leads to the call that names
 *   both its ends, in either order, as the engine turns some links around,
 *   and whose label its text spells; of several, the one with the longest
 *   label. A call whose label is put together when the text runs has none to
 *   compare, and counts when no other call names those two ends.
 *
 * A call is looked for only for a link or a message that the line the
 * engine names does not hold. One call draws one link from one line, so a
 * call that two links would lead to is the call of neither.
 *
 * What a local file draws is told from what the line of that number in the
 * diagram holds by the text of the files, when they were read: an element, a
 * note or a title leads nowhere when that line of a file holds it as well,
 * and neither does an element whose name a call or a value gives above the
 * line that seems to hold it, as a procedure of a file may draw that. What
 * the diagram declares with a keyword above every include leads there.
 *
 * Anything else has no line here: better none than another one.
 */

import { splitLines } from '../core/lines';
import { hasLocalInclude } from '../core/local-files';
import { labelColon, NOTE, textEnd } from '../core/shape';
import type { DiagramCalls, DrawnElement, DrawnElements, LinkCall } from '../core/types';

/** Where a drawing leads to a line of its source. */
export interface ElementLines {
  /** The size of the drawing, in the units the rectangles are in. */
  width: number;
  height: number;
  /** Rectangles of the drawing: the left, the top, the width and the height of each, one after another. */
  boxes: number[];
  /** The line of the source each rectangle is for, counted from 0, in their order. */
  lines: number[];
}

/** A name as the engine writes it. */
const written = (name: string): string => name.replace(/[^-\w ]/g, '.');
/** Whether the engine writes `name` as it is. */
const whole = (name: string): boolean => /^[-\w .]+$/.test(name);
/** Whether `word` is what the engine calls `name`: the whole of it, or the part after what holds it. */
const names = (word: string, name: string): boolean => {
  const as = written(word);
  return as === name || name.endsWith(`.${as}`);
};

/** What a name with spaces stands between: each mark, and the one that ends it. */
const ENCLOSING: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ['[', ']'],
  ['(', ')'],
  [':', ':'],
];
/** What stands between the words of a line: spaces, and what arrows and blocks are written with. */
const BETWEEN = /[\s"()[\]{}<>|:,;=#*+~^!?/\\-]+|\.{2,}/;

/** The texts of `line` between quotes, brackets, parentheses or colons, which name an element with the spaces they have. */
function enclosedIn(line: string): string[] {
  const texts: string[] = [];
  const marks = new Map(ENCLOSING);
  for (let at = 0; at < line.length; at++) {
    const mark = line.charAt(at);
    const close = marks.get(mark);
    const end = close === undefined ? -1 : line.indexOf(close, at + 1);
    if (end === -1) {
      // Nor does a later one end.
      marks.delete(mark);
    } else if (end > at + 1 && !(mark === ':' && line.charAt(at + 1).trim() === '')) {
      texts.push(line.slice(at + 1, end));
      at = end;
    }
  }
  return texts;
}

/** What `line` could be naming something by. */
function wordsOf(line: string): string[] {
  const words = new Set<string>();
  for (const enclosed of enclosedIn(line)) {
    const text = enclosed.trim();
    if (text !== '') {
      words.add(text);
    }
  }
  for (const word of line.split(BETWEEN)) {
    if (word !== '') {
      words.add(word);
    }
  }
  return [...words];
}

/**
 * Whether `line` shows one of `texts`, the texts something is drawn with. A
 * single ASCII character tells nothing: a class is drawn with a `C`.
 */
function shows(line: string, texts: readonly string[]): boolean {
  return texts.some((text) => (text.length > 1 || text.charCodeAt(0) > 0x7f) && line.includes(text));
}

/**
 * A text as it compares with what is drawn of it: without its white space
 * and the line breaks written in it, as the engine draws a text in pieces,
 * a line, a word or a character each.
 */
const squeezed = (text: string): string => text.replace(/\\n|\s+/g, '');

/** A parameter of a procedure as it stands in its body, up to where a name ends. */
const PARAMETER = /\$[_\p{L}][_\p{L}\p{N}]*/gu;

/** `line` of a procedure's body with the text each parameter of `values` stands for in its place; the others as written. */
function withValues(line: string, values: ReadonlyMap<string, string>): string {
  return line.replace(PARAMETER, (parameter) => values.get(parameter) ?? parameter);
}

const GENERATED_NOTE = /^GMN\d+$/;
/** How many lines of a note its text is looked for in. */
const NOTE_REACH = 50;
const RETURN = /^\s*return\b/i;

/** An included file can have the same line number and the same two ends.
 * Compare the whole label, even when the drawing splits it across words.
 * A word in a longer label does not identify the line. */
function sameLabel(label: string, texts: readonly string[], numbered: boolean): boolean {
  const expected = squeezed(label);
  const plain = expected.replaceAll('**', '').replaceAll('""', '');
  const matches = (shown: string): boolean => shown === expected || shown === plain;
  if (matches(squeezed(texts.join('')))) {
    return true;
  }
  return numbered && /^\d+$/.test(texts[0] ?? '') && matches(squeezed(texts.slice(1).join('')));
}

const START_OR_END = '[*]';
/** What is drawn from a line that starts with its word, after where it is put. */
const WORDED = new Set(['title', 'header', 'footer', 'caption', 'legend']);

/** An element with a name, by what links name it by. */
interface Named {
  name: string;
  /** The line the engine names. */
  line: number;
  /** The line it leads to, once one is found: that one, or for a note of several lines the one that starts it. */
  at: number | null;
  /** The texts of every part of it drawn. */
  texts: string[];
  parts: DrawnElement[];
  /** Whether it is the start or the end of a state diagram. */
  mark: boolean;
  /** How its line spells it, once the line is seen to hold it; null while it is not. */
  spelled: string[] | null;
}

/**
 * The line that starts the note `entry` is, and how that line spells its
 * name; null when the lines do not show that it is that note. The engine
 * names a note of one line by that line, and a note of several by the line
 * after the one that starts it, blank or not.
 */
function noteStart(text: readonly string[], entry: Named, wordsAt: (line: number) => string[]): { line: number; spelled: string[] } | null {
  const generated = GENERATED_NOTE.test(entry.name);
  const above = text[entry.line - 1];
  const end = above !== undefined && NOTE.test(above) ? textEnd(above) : null;
  if (end !== null) {
    const naming = generated ? [] : wordsAt(entry.line - 1).filter((word) => names(word, entry.name));
    if (generated || naming.length > 0) {
      for (let at = entry.line; at < text.length && at < entry.line + NOTE_REACH && !end.test(text[at] ?? ''); at++) {
        if (shows(text[at] ?? '', entry.texts)) {
          return { line: entry.line - 1, spelled: naming };
        }
      }
    }
    return null;
  }
  const line = text[entry.line] ?? '';
  return generated && NOTE.test(line) && textEnd(line) === null && shows(line, entry.texts) ? { line: entry.line, spelled: [] } : null;
}

/** How `line`, with the words `on` it, spells the name of `entry`, when it names it; null when it does not. */
function spelling(line: string, on: readonly string[], entry: Named): string[] | null {
  const naming = on.filter((word) => names(word, entry.name));
  const exact = naming.filter(whole);
  if (exact.length > 0) {
    return exact;
  }
  if (naming.length > 0 && shows(line, entry.texts)) {
    // The ones it is drawn as, when it is drawn as any.
    const drawnAs = naming.filter((word) => entry.texts.includes(word));
    return drawnAs.length > 0 ? drawnAs : naming;
  }
  return null;
}

/** The words on a line of `lines`, looked for once. */
function wordsIn(lines: readonly string[]): (line: number) => string[] {
  const words = new Map<number, string[]>();
  return (line) => {
    let found = words.get(line);
    if (found === undefined) {
      found = wordsOf(lines[line] ?? '');
      words.set(line, found);
    }
    return found;
  };
}

/**
 * Where `lines` hold `entry`, going by the line the engine names, and how
 * that line spells its name; `wordsAt` gives the words on a line of them.
 * Null when they do not hold it there.
 */
function placeOn(
  lines: readonly string[],
  entry: Named,
  wordsAt: (line: number) => string[]
): { line: number; spelled: string[] } | null {
  const line = lines[entry.line];
  if (line === undefined) {
    return null;
  }
  if (entry.mark) {
    return line.includes(START_OR_END) ? { line: entry.line, spelled: [] } : null;
  }
  const spelled = spelling(line, wordsAt(entry.line), entry);
  // Or a note of several lines.
  return spelled === null ? noteStart(lines, entry, wordsAt) : { line: entry.line, spelled };
}

/** A name a call of a bundled library declares, and the line of that call. */
type Declared = DiagramCalls['declared'][number];

/**
 * The call of a bundled library that declares each element of `named`: the
 * one call of `declared` that declares a name of that element, when that
 * name names no other element. Two calls that declare one name both name
 * the element, and so neither leads to it. A name the engine gives only the
 * shape of names an element when the line of the call, in `text`, also shows
 * a text the element is drawn with.
 */
function declaredBy(named: readonly Named[], declared: readonly Declared[], text: readonly string[]): Map<Named, Declared> {
  const found = new Map<Named, Declared | null>();
  for (const declaration of declared) {
    const called = named.filter(
      (entry) =>
        !entry.mark &&
        names(declaration.name, entry.name) &&
        (whole(declaration.name) || shows(text[declaration.line] ?? '', entry.texts))
    );
    const uid = called[0]?.parts[0]?.uid;
    if (uid === null || uid === undefined || called.some((entry) => entry.parts[0]?.uid !== uid)) {
      continue;
    }
    for (const entry of called) {
      found.set(entry, found.has(entry) ? null : declaration);
    }
  }
  return new Map([...found].flatMap(([entry, declaration]) => (declaration === null ? [] : [[entry, declaration] as const])));
}

/**
 * Where the drawing `drawn` is of `source` leads to a line of it, with what
 * `calls` tells of the calls of its lines, when they were read. Null for a
 * drawing that leads nowhere.
 */
export function elementLines(drawn: DrawnElements | undefined, source: string, calls: DiagramCalls | null = null): ElementLines | null {
  if (drawn === undefined) {
    return null;
  }
  const text = splitLines(source);
  const wordsAt = wordsIn(text);

  // The parts of an element (the head, the foot and the line of a
  // participant) are one element, on one line.
  const named = new Map<string, Named>();
  for (const element of drawn.elements) {
    if (element.name === null) {
      continue;
    }
    const key = `${element.uid ?? ''}\n${element.name}\n${String(element.line)}`;
    const entry = named.get(key);
    if (entry === undefined) {
      named.set(key, {
        name: element.name,
        line: element.line,
        at: null,
        texts: [...element.texts],
        parts: [element],
        mark: /\b(?:start|end)_entity\b/.test(element.kind),
        spelled: null,
      });
    } else {
      entry.texts.push(...element.texts);
      entry.parts.push(element);
    }
  }

  /**
   * The one call of a procedure of the diagram that makes `entry`, and how
   * that call spells it: the line the engine names is in the body the call
   * runs, and names it once the call's texts are in place of the parameters.
   * Null for none, and for more than one.
   */
  const madeBy = (entry: Named): { line: number; spelled: string[] } | null => {
    const body = text[entry.line] ?? '';
    const made = (calls?.procedures ?? []).flatMap((call) => {
      if (entry.line < call.from || entry.line > call.last) {
        return [];
      }
      const line = withValues(body, call.values);
      const spelled = spelling(line, wordsOf(line), entry);
      return spelled === null ? [] : [{ line: call.line, spelled }];
    });
    return made.length === 1 ? (made[0] ?? null) : null;
  };

  const files = (calls?.included?.files ?? []).map((lines) => ({ lines, wordsAt: wordsIn(lines) }));
  /** What calls and values give, by how the engine writes it as a name. */
  const given = new Map<string, { text: string; line: number }[]>();
  for (const [text, line] of calls?.included?.given ?? []) {
    const as = written(text);
    const alike = given.get(as);
    if (alike === undefined) {
      given.set(as, [{ text, line }]);
    } else {
      alike.push({ text, line });
    }
  }
  /** Whether a call or a value above the line the engine names gives the name of `entry`. */
  const givenAbove = (entry: Named): boolean => {
    const parts = entry.name.split('.');
    return parts.some((_, from) =>
      (given.get(parts.slice(from).join('.')) ?? []).some(
        ({ text, line }) => line < entry.line && (whole(text) || shows(text, entry.texts))
      )
    );
  };

  // A call of a bundled library has the engine name a line of the library,
  // which here is some other line, even one that names the element.
  const declared = declaredBy([...named.values()], calls?.declared ?? [], text);

  /** What leads to a line, with that line. */
  const held = new Map<DrawnElement, number>();
  /** By what a link names it by; one of two that share it is not told from the other. */
  const byUid = new Map<string, Named | null>();
  for (const entry of named.values()) {
    const declaration = declared.get(entry);
    if (declaration !== undefined) {
      entry.spelled = [declaration.name];
      entry.at = declaration.line;
    } else {
      const own = placeOn(text, entry, wordsAt);
      const place = own ?? (entry.mark ? null : madeBy(entry));
      if (place !== null) {
        entry.spelled = place.spelled;
        const above = place.spelled.some((word) => calls?.included?.above.get(word) === entry.line);
        const inFile = (): boolean => files.some((file) => placeOn(file.lines, entry, file.wordsAt) !== null);
        entry.at = above || !(inFile() || (own !== null && givenAbove(entry))) ? place.line : null;
      }
    }
    if (entry.at !== null) {
      for (const part of entry.parts) {
        held.set(part, entry.at);
      }
    }
    const uid = entry.parts[0]?.uid;
    if (uid !== null && uid !== undefined) {
      byUid.set(uid, byUid.has(uid) ? null : entry);
    }
  }

  /** Whether the line `line`, with the words `on` it, names `end`. */
  const namesEnd = (line: string, on: readonly string[], end: string): boolean => {
    const entry = byUid.get(end);
    if (entry === undefined || entry === null) {
      return false;
    }
    if (entry.mark) {
      return line.includes(START_OR_END);
    }
    return on.some((word) => names(word, entry.name) && (whole(word) || entry.spelled?.includes(word) === true));
  };

  /** Whether the call `call` of a bundled library names the two ends `from` and `to`, in either order. */
  const joins = (call: LinkCall, from: string, to: string): boolean => {
    const named = (word: string, end: string): boolean => namesEnd('', [word], end);
    return (named(call.from, from) && named(call.to, to)) || (named(call.from, to) && named(call.to, from));
  };

  /**
   * The call that draws `element`, a link or a message between `from` and
   * `to` that the line the engine names does not hold: its line, and what
   * that call draws there, which it draws once. Null for none, and for
   * calls that are not told apart.
   */
  const drawnBy = (element: DrawnElement, from: string, to: string): { line: number; once: string } | null => {
    const drawnAs = squeezed(element.texts.join(''));
    const body = text[element.line];
    // A procedure of the diagram: the line the engine names is in the body a
    // call runs, and names both ends once the call's texts are in place.
    const made =
      body === undefined
        ? []
        : (calls?.procedures ?? []).flatMap((call) => {
            if (element.line < call.from || element.line > call.last) {
              return [];
            }
            const line = withValues(body, call.values);
            const on = wordsOf(line);
            return namesEnd(line, on, from) && namesEnd(line, on, to) ? [{ line: call.line, shown: squeezed(line) }] : [];
          });
    if (made.length > 0) {
      const told = made.length === 1 ? made : made.filter(({ shown }) => drawnAs !== '' && shown.includes(drawnAs));
      const only = told.length === 1 ? told[0] : undefined;
      return only === undefined ? null : { line: only.line, once: `${String(only.line)}\n${String(element.line)}` };
    }
    // A bundled library: the calls that name both ends, and among them the
    // one whose label the text of the link spells, the longest of several.
    const naming = (calls?.linked ?? []).filter((call) => joins(call, from, to));
    const spelt = naming
      .flatMap((call) => {
        const label = call.label === null ? '' : squeezed(call.label);
        return label !== '' && drawnAs.includes(label) ? [{ line: call.line, length: label.length }] : [];
      })
      .sort((one, other) => other.length - one.length);
    const [longest, next] = spelt;
    if (longest !== undefined) {
      return next?.length === longest.length ? null : { line: longest.line, once: String(longest.line) };
    }
    // One whose label is not at hand: nothing tells it from another call.
    const only = naming.length === 1 ? naming[0] : undefined;
    return only?.label === null ? { line: only.line, once: String(only.line) } : null;
  };

  /** What a call draws once, with the line of the call and each link or message found to be that. */
  const called = new Map<string, { line: number; found: DrawnElement[] }>();
  const includes = hasLocalInclude(source);
  const numbered = includes && text.some((line) => /^\s*autonumber\b/i.test(line));
  const direct = new Map<number, DrawnElement | null>();
  for (const element of drawn.elements) {
    if (element.name !== null) {
      continue;
    }
    const line = text[element.line];
    if (element.ends !== null) {
      const [from, to] = element.ends;
      if (line !== undefined) {
        const colon = includes ? labelColon(line) : null;
        const ends = colon === null ? line : line.slice(0, colon);
        const on = colon === null ? wordsAt(element.line) : wordsOf(ends);
        const returns = RETURN.test(line);
        if ((namesEnd(ends, on, from) && namesEnd(ends, on, to)) || (returns && (element.texts.length === 0 || shows(line, element.texts)))) {
          if (!includes) {
            held.set(element, element.line);
          } else {
            const label = returns ? line.replace(RETURN, '') : colon === null ? '' : line.slice(colon + 1);
            if (!/^\s*['!]/.test(line) && sameLabel(label, element.texts, numbered && element.kind === 'message')) {
              direct.set(element.line, direct.has(element.line) ? null : element);
            }
          }
          continue;
        }
      }
      const call = drawnBy(element, from, to);
      if (call !== null) {
        const same = called.get(call.once);
        if (same === undefined) {
          called.set(call.once, { line: call.line, found: [element] });
        } else {
          same.found.push(element);
        }
      }
    } else if (WORDED.has(element.kind)) {
      const word = new RegExp(`^\\s*(?:(?:left|right|center)\\s+)?${element.kind}\\b`, 'i');
      const starts = (lines: readonly string[]): boolean => word.test(lines[element.line] ?? '');
      if (starts(text) && !files.some(({ lines }) => starts(lines))) {
        held.set(element, element.line);
      }
    }
  }
  for (const [line, only] of direct) {
    if (only !== null) {
      held.set(only, line);
    }
  }
  // One call draws one link from one line: two found for it are not told apart.
  for (const { line, found } of called.values()) {
    const only = found.length === 1 ? found[0] : undefined;
    if (only !== undefined) {
      held.set(only, line);
    }
  }

  const boxes: number[] = [];
  const lines: number[] = [];
  for (const element of drawn.elements) {
    const line = held.get(element);
    if (line !== undefined) {
      for (let at = 0; at + 3 < element.boxes.length; at += 4) {
        boxes.push(...element.boxes.slice(at, at + 4));
        lines.push(line);
      }
    }
  }
  return lines.length === 0 ? null : { width: drawn.width, height: drawn.height, boxes, lines };
}
