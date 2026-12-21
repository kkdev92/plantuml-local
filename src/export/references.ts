import { posix } from 'node:path';

import { EXPORT_FRAGMENT } from '../core/constants';
import { splitLines } from '../core/lines';
import { findPlantUmlBlocks, unescapeMarkdown, type PlantUmlBlock } from '../document/blocks';

/**
 * Plans the image-reference lines that follow exported diagrams.
 *
 * Exporting produces the SVG file; this produces the line that lets other
 * hosts see it — `![name](images/name.svg#plantuml-local)` after the
 * block. The fragment marks the line as this extension's (see
 * {@link EXPORT_FRAGMENT}), and only marked lines are ever rewritten:
 * everything a person wrote by hand is out of bounds by construction.
 * On a marked line that holds for the words too: a description written
 * in place of the name and a title after the target stay as written, and
 * only the target is led to where the file is now.
 *
 * A block and its reference are paired by position — the first non-blank
 * line after the closing fence, inside the same block quote or list item
 * as the block — not by searching the document for a
 * matching name. Position survives the edits that break the
 * alternatives: renaming the block updates the line in place, and a
 * reference left behind by a deleted block is simply no longer in any
 * block's slot, so it is left alone rather than guessed about.
 *
 * Like the fence scanner this module sees only text, keeping the whole
 * plan unit-testable; the extension applies the returned edits through a
 * WorkspaceEdit so one Undo reverts the lot.
 */

/** One text edit, in the coordinates of the text that was planned from. */
export type ReferenceEdit =
  | {
      kind: 'insert-after';
      /** Zero-based line at whose end `text` is inserted. */
      line: number;
      /** Starts with a newline; inserting at the line end keeps EOF safe. */
      text: string;
    }
  | {
      kind: 'replace-line';
      /** Zero-based line whose full content becomes `text`. */
      line: number;
      text: string;
    };

/** A character a backslash takes as written, in CommonMark's terms: ASCII punctuation. */
const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** Whether the character at `at` is a backslash escaping the one after it. */
function escapes(line: string, at: number): boolean {
  return line[at] === '\\' && PUNCTUATION.test(line[at + 1] ?? '');
}

/** The index after the spaces and tabs from `from`. */
function afterSpaces(line: string, from: number): number {
  let at = from;
  while (line[at] === ' ' || line[at] === '\t') {
    at++;
  }
  return at;
}

/**
 * The index of the `close` that ends what starts at `from`, or -1. An
 * escaped character is skipped; an `open` on the way either nests, as the
 * brackets of a description do, or has no place there.
 */
function closing(line: string, from: number, open: string, close: string, nests: boolean): number {
  let depth = 0;
  for (let at = from; at < line.length; at++) {
    const char = line[at];
    if (escapes(line, at)) {
      at++;
    } else if (char === close) {
      if (depth === 0) {
        return at;
      }
      depth--;
    } else if (char === open) {
      if (!nests) {
        return -1;
      }
      depth++;
    }
  }
  return -1;
}

/**
 * The index after a target written without angle brackets from `from`, or
 * -1: it runs to the first space, or to a closing parenthesis that none of
 * its own opened.
 */
function afterBareTarget(line: string, from: number): number {
  let depth = 0;
  let at = from;
  for (; at < line.length; at++) {
    const char = line[at];
    if (escapes(line, at)) {
      at++;
    } else if (char === ' ' || char === '\t') {
      break;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      if (depth === 0) {
        break;
      }
      depth--;
    }
  }
  return depth === 0 ? at : -1;
}

/** The parts of a line that is one image reference, by where they sit in it. */
interface ImageLine {
  /** The description between the square brackets, as written, and where it starts. */
  alt: string;
  altStart: number;
  /** The target as written, without the angle brackets that may hold it. */
  target: string;
  /** Where the target starts and ends, angle brackets included. */
  targetStart: number;
  targetEnd: number;
}

/**
 * Reads a whole line that is exactly one image reference: optional indent,
 * `![description](target)` or `![description](target "title")`, nothing
 * else. The parts are found as CommonMark finds them — a description with
 * brackets that pair up or are escaped, a target in angle brackets or
 * without spaces, a title in quotes or parentheses — and anything else,
 * a reference that runs over lines included, is not read.
 */
function readImageLine(line: string): ImageLine | null {
  const altStart = line.length - line.trimStart().length + 2;
  if (!line.startsWith('![', altStart - 2)) {
    return null;
  }
  const altEnd = closing(line, altStart, '[', ']', true);
  if (altEnd < 0 || line[altEnd + 1] !== '(') {
    return null;
  }
  const targetStart = afterSpaces(line, altEnd + 2);
  const bracketed = line[targetStart] === '<';
  const targetEnd = bracketed ? closing(line, targetStart + 1, '<', '>', false) + 1 : afterBareTarget(line, targetStart);
  if (targetEnd <= 0) {
    return null;
  }

  let at = afterSpaces(line, targetEnd);
  const quote = line[at] ?? '';
  if (at > targetEnd && (quote === '"' || quote === "'" || quote === '(')) {
    const titleEnd = closing(line, at + 1, quote, quote === '(' ? ')' : quote, false);
    if (titleEnd < 0) {
      return null;
    }
    at = afterSpaces(line, titleEnd + 1);
  }
  if (line[at] !== ')' || line.slice(at + 1).trim() !== '') {
    return null;
  }
  return {
    alt: line.slice(altStart, altEnd),
    altStart,
    target: bracketed ? line.slice(targetStart + 1, targetEnd - 1) : line.slice(targetStart, targetEnd),
    targetStart,
    targetEnd,
  };
}

/**
 * Read a local image destination in Markdown order. A character reference
 * can introduce a query or fragment; a percent escape names a literal
 * character in the file. Decode UTF-8 runs once and leave a lone % alone.
 */
export function imagePath(target: string): string | null {
  const unescaped = unescapeMarkdown(target);
  if (/[?#]/.test(unescaped)) {
    return null;
  }
  let path: string;
  try {
    path = unescaped.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => decodeURIComponent(run));
  } catch (error) {
    if (error instanceof URIError) {
      return null;
    }
    throw error;
  }
  return path === '' || /^(?:[A-Za-z][A-Za-z0-9+.-]*:|[/\\])/.test(path) ? null : path;
}

function sameImage(target: string, wanted: string): boolean {
  const existing = imagePath(target);
  const expected = imagePath(wanted);
  return existing !== null && expected !== null && posix.normalize(existing) === posix.normalize(expected);
}

/** The reference target for `name` under `directory`, POSIX separators. */
function targetPath(directory: string, name: string): string {
  // Keep URI delimiters, escapes and Markdown character references in
  // folder names literal. The managed fragment is added separately.
  const path = process.platform === 'win32' ? directory.replaceAll('\\', '/') : directory;
  const trimmed = path.replace(/\/+$/, '').replace(/[%#?&<>:\\\t\r\n]/g, encodeURIComponent);
  return trimmed === '' || trimmed === '.' ? `${name}.svg` : `${trimmed}/${name}.svg`;
}

/** The marked target for `name` under `directory`. */
function managedTarget(directory: string, name: string): string {
  return `${targetPath(directory, name)}${EXPORT_FRAGMENT}`;
}

/** A target as a reference holds it: in angle brackets when the path needs them. */
function written(target: string): string {
  // CommonMark cannot parse a bare destination containing spaces or
  // parentheses; the angle-bracket form carries them.
  return /[ ()]/.test(target) ? `<${target}>` : target;
}

/** The name a marked target was written for: its file, without the extension. */
function nameIn(target: string): string {
  const file = target.slice(target.lastIndexOf('/') + 1, -EXPORT_FRAGMENT.length);
  const dot = file.lastIndexOf('.');
  return dot < 0 ? file : file.slice(0, dot);
}

/**
 * Reads lines as the block's container sees them: the rest of a line once
 * the container's quote markers are taken off, or null for a line outside
 * the quote. A list item has no markers to check, so every line is inside.
 */
function insideContainer(container: string): (line: string) => string | null {
  const depth = (container.match(/>/g) ?? []).length;
  return (line) => {
    // A list can indent the quote by more than three spaces. Recognise
    // the exact prefix we insert, including on the blank separator.
    if (depth > 0 && line.startsWith(container.trimEnd())) {
      return line.slice(container.trimEnd().length);
    }
    let rest = line;
    for (let level = 0; level < depth; level++) {
      const marker = /^ {0,3}> ?/.exec(rest);
      if (marker === null) {
        return null;
      }
      rest = rest.slice(marker[0].length);
    }
    return rest;
  };
}

/**
 * The slot of `block`: the first non-blank line after its closing fence,
 * within its container, and that line as the container sees it — or, with
 * no such line, the line the container ends before and null.
 */
function slotOf(lines: readonly string[], block: PlantUmlBlock): { slot: number; occupant: string | null } {
  const first = block.closeLine + 1;
  const slot = block.followingParagraph?.[0];
  if (slot === undefined) {
    return { slot: first, occupant: null };
  }
  // A link definition can disappear from the token stream. Never reach
  // past it, or any other non-blank text, to take a later image.
  for (let at = first; at < slot; at++) {
    if (!/^[ \t>]*$/.test(lines[at] ?? '')) {
      return { slot: first, occupant: null };
    }
  }
  // The parser has already established the container. Its quote markers
  // can be indented differently on each line, especially within lists.
  return { slot, occupant: (lines[slot] ?? '').replace(/^[ \t>]+/, '') };
}

/** A marked image reference: the line it is on (counting from 0), its alt text, and its target as written. */
export interface ManagedReference {
  line: number;
  alt: string;
  target: string;
}

/**
 * The marked reference in the slot of `block`, a block of the Markdown
 * text whose lines are `lines` — the line the export writes, or rewrites,
 * after it — or null when the slot holds anything else: a reference
 * written by hand is not the export's to report on.
 */
export function managedReferenceOf(lines: readonly string[], block: PlantUmlBlock): ManagedReference | null {
  if (!block.closed) {
    return null;
  }
  const { slot, occupant } = slotOf(lines, block);
  const image = occupant === null ? null : readImageLine(occupant);
  return image === null || !image.target.endsWith(EXPORT_FRAGMENT)
    ? null
    : { line: slot, alt: image.alt, target: image.target };
}

/**
 * Whether the slot of `block` holds a marked reference that
 * {@link readImageLine} does not read: a paragraph that starts as an image
 * and carries the marker, but runs over lines, goes on after the image or
 * is cut short. Such a line is neither rewritten, which would be a guess,
 * nor given a reference above it, which would show the diagram twice.
 */
function unreadIn(lines: readonly string[], block: PlantUmlBlock, slot: number, occupant: string | null): boolean {
  if (occupant === null || !/^\s*!\[/.test(occupant) || readImageLine(occupant) !== null) {
    return false;
  }
  const end = block.followingParagraph?.[1] ?? slot;
  for (let at = slot; at < end; at++) {
    if (lines[at]?.includes(EXPORT_FRAGMENT) === true) {
      return true;
    }
  }
  return false;
}

/**
 * The lines, counting from 0, of the marked references after the blocks
 * named in `exportedNames` that {@link planReferenceEdits} left as they
 * are because it could not read them.
 */
export function unreadReferences(text: string, exportedNames: ReadonlySet<string>): number[] {
  const lines = splitLines(text);
  const unread: number[] = [];
  for (const block of findPlantUmlBlocks(text)) {
    if (block.name === null || !exportedNames.has(block.name) || !block.closed) {
      continue;
    }
    const { slot, occupant } = slotOf(lines, block);
    if (unreadIn(lines, block, slot, occupant)) {
      unread.push(slot);
    }
  }
  return unread;
}

/**
 * Plans the edits that bring `text`'s references in line with what was
 * just exported.
 *
 * Only blocks whose name is in `exportedNames` get a reference — a block
 * that failed to export must not gain a link to a file that is stale or
 * absent. Running the plan on its own output yields no edits, which is
 * the property the command's contract rests on. A marked reference it
 * cannot read gets no edit either; {@link unreadReferences} names those.
 */
export function planReferenceEdits(
  text: string,
  exportedNames: ReadonlySet<string>,
  directory: string
): ReferenceEdit[] {
  const lines = splitLines(text);
  const edits: ReferenceEdit[] = [];

  for (const block of findPlantUmlBlocks(text)) {
    // A fence that never closes runs to the end of its container: a line
    // written "after" it would be part of the code.
    if (block.name === null || !exportedNames.has(block.name) || !block.closed) {
      continue;
    }
    const wanted = managedTarget(directory, block.name);
    const { container } = block;
    const inside = insideContainer(container);

    // The block's slot: the first non-blank line after the closing fence,
    // within the block's container.
    const { slot, occupant } = slotOf(lines, block);
    const image = occupant === null ? null : readImageLine(occupant);

    if (image !== null && image.target.endsWith(EXPORT_FRAGMENT)) {
      // Ours. Lead it to the file only if the name or directory moved under
      // it, keeping the rest of the line. The description moves with the
      // name while it is the name the export wrote, the file's; one written
      // in its place is the author's.
      if (image.target !== wanted) {
        const line = lines[slot] ?? '';
        const shift = line.length - (occupant ?? line).length;
        const alt = image.alt === nameIn(image.target) ? block.name : image.alt;
        const afterAlt = shift + image.altStart + image.alt.length;
        edits.push({
          kind: 'replace-line',
          line: slot,
          text: [
            line.slice(0, shift + image.altStart),
            alt,
            line.slice(afterAlt, shift + image.targetStart),
            written(wanted),
            line.slice(shift + image.targetEnd),
          ].join(''),
        });
      }
      continue;
    }

    if (image !== null && sameImage(image.target, targetPath(directory, block.name))) {
      // A hand-written reference to the very file this block exports to.
      // It renders the same image; adding a managed line above it would
      // show the diagram twice everywhere but the preview.
      continue;
    }

    if (unreadIn(lines, block, slot, occupant)) {
      continue;
    }

    // Empty slot (or occupied by unrelated content): insert after the
    // fence, keeping one blank line on each side that needs one. Inside a
    // block quote, the blank lines keep the quote's marker; a line right
    // after the quote gets a plain one, or it would join the reference's
    // paragraph inside the quote.
    const blank = container.trimEnd();
    const next = lines[block.closeLine + 1];
    const nextBody = next === undefined ? null : inside(next);
    const separator =
      next === undefined || next.trim() === '' || nextBody?.trim() === ''
        ? ''
        : nextBody === null
          ? '\n'
          : `\n${blank}`;
    edits.push({
      kind: 'insert-after',
      line: block.closeLine,
      text: `\n${blank}\n${container}![${block.name}](${written(wanted)})${separator}`,
    });
  }

  return edits;
}

/**
 * Where line `line` (counting from 1) of the planned-from text sits once
 * `edits` are applied. Each insertion pushes down the lines below it;
 * replacing a line moves nothing.
 */
export function lineAfterEdits(edits: readonly ReferenceEdit[], line: number): number {
  let moved = line;
  for (const edit of edits) {
    // An insertion lands after edit.line, which counts from 0, so the
    // line it follows and everything above stay put.
    if (edit.kind === 'insert-after' && edit.line < line - 1) {
      moved += edit.text.split('\n').length - 1;
    }
  }
  return moved;
}
