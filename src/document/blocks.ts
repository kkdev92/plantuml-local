/**
 * Finds the diagram blocks (` ```plantuml `, ` ```puml `) in Markdown source.
 *
 * Export and the editor commands need to know where the diagrams are and
 * what to call the files. The document is parsed with markdown-it 14, the
 * parser and options of VS Code's Markdown preview, so they find exactly
 * the blocks the preview draws: fences in block quotes and list items too,
 * and nothing inside an HTML comment or another code block. A PlantUML
 * file holds its diagrams directly; {@link findFileDiagrams} finds those.
 *
 * This module deliberately has no dependency on the `vscode` module, so
 * the scan is unit-testable on plain strings.
 */

import MarkdownIt from 'markdown-it';

import { isDiagramFence } from '../core/constants';
import { lineBreaks, splitLines } from '../core/lines';
import { documentColumnOf } from '../core/positions';
import { END, START, forEachShapeLine } from '../core/shape';

/** A reopened document can have the same URI and version as its predecessor. */
export function cachedBlocks<T extends { readonly version: number }>(
  scan: (document: T) => readonly PlantUmlBlock[]
): (document: T) => readonly PlantUmlBlock[] {
  const cache = new WeakMap<T, { version: number; blocks: readonly PlantUmlBlock[] }>();
  return (document) => {
    const entry = cache.get(document);
    if (entry?.version === document.version) {
      return entry.blocks;
    }
    const blocks = scan(document);
    cache.set(document, { version: document.version, blocks });
    return blocks;
  };
}

/**
 * Where a diagram's name comes from: the info string of its fence, the
 * `(id=…)` a diagram of a PlantUML file declares, or the name of a PlantUML
 * file for its only diagram.
 */
export type NameBasis = 'fence' | 'explicit-id' | 'single-file-name';

/** A `plantuml` fenced block found in a document, or a diagram of a PlantUML file. */
export interface PlantUmlBlock {
  /** Whether a diagram in a PlantUML file starts with an explicit opening line. */
  hasOpeningLine?: boolean;
  /**
   * The word after the language in the info string
   * (` ```plantuml orders-api `), or null when the block is unnamed.
   * Export uses it as the file name.
   */
  name: string | null;
  /**
   * Where `name` comes from, or null when the block is unnamed. The same
   * name from elsewhere names another diagram: export records the files it
   * wrote under both (src/export/history.ts).
   */
  nameBasis: NameBasis | null;
  /** The block's contents, without the fence lines. */
  source: string;
  /**
   * The diagram as the document holds it: each line between the fences, or
   * from the `@start…` line to the `@end…` line of a PlantUML file, with the
   * line break that ends it and without the block quotes and list items
   * that hold it, blank lines and spaces kept. Export records its SHA-256
   * (src/export/manifest.ts).
   */
  raw: string;
  /**
   * Zero-based line of the document where `source` begins. Blank lines
   * right after the opening fence are trimmed from `source`, so this can
   * lie below `openLine + 1`; line `n` of `source` (counting from 1) is
   * document line `sourceLine + n - 1`.
   */
  sourceLine: number;
  /** Zero-based line of the opening fence. */
  openLine: number;
  /** Zero-based line of the closing fence, or of the last content line. */
  closeLine: number;
  /**
   * What starts a new line inside the block quotes and list items that hold
   * the block: `> ` for a quote, the item's indentation for a list. Empty for
   * a block at the top level of the document.
   */
  container: string;
  /** Line range (end exclusive) of the next paragraph in the fence's container, if any. */
  followingParagraph?: readonly [number, number];
  /** Resolved source of an image alone on the first line, including reference-style images. */
  followingImage?: string;
  /** Whether the block ends with a closing fence, rather than running on. */
  closed: boolean;
}

/**
 * Names are used as file names, so the character set is deliberately
 * narrow: anything else — a slash, a dot, whitespace, a drive letter —
 * would either escape the export directory or produce a path that does
 * not round-trip through a Markdown link. The length is capped well
 * under the 255 characters file systems commonly allow in a file name:
 * the file is first written under a temporary name that adds to it.
 */
const VALID_NAME = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Windows device names. `nul.svg` opens the null device rather than a
 * file, so the export would report success and leave nothing behind; the
 * others are equally not files. Reserved with any extension, and
 * case-insensitively.
 */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/** Whether `name` may be used as an exported diagram's file name. */
export function isValidBlockName(name: string): boolean {
  return VALID_NAME.test(name) && !RESERVED_NAMES.has(name.toLowerCase());
}

/** VS Code's Markdown preview parses with `html: true`. */
const parser = new MarkdownIt({ html: true });

/** Read Markdown escapes and character references as the preview does. */
export function unescapeMarkdown(text: string): string {
  return parser.utils.unescapeAll(text);
}

interface ImageLine {
  alt: string;
  altStart: number;
  target: string;
  /** The replacement range includes any angle brackets around the target. */
  targetStart: number;
  targetEnd: number;
}

function afterSpaces(line: string, at: number): number {
  while (line[at] === ' ' || line[at] === '\t') {
    at++;
  }
  return at;
}

/** One inline image on a line of its own, with source positions for editing. */
export function readImageLine(line: string): ImageLine | null {
  const start = afterSpaces(line, 0);
  if (!line.startsWith('![', start)) {
    return null;
  }
  // Brackets in code spans, HTML and nested links need not balance.
  // Use the image rule's scanners rather than the rendered src: a
  // destination the preview refuses to open still needs a diagnostic.
  const state = new parser.inline.State(line, parser, {}, []);
  const altStart = start + 2;
  const altEnd = parser.helpers.parseLinkLabel(state, start + 1, false);
  if (altEnd < 0 || line[altEnd + 1] !== '(') {
    return null;
  }
  const targetStart = afterSpaces(line, altEnd + 2);
  const destination = parser.helpers.parseLinkDestination(line, targetStart, line.length);
  if (!destination.ok) {
    return null;
  }
  const targetEnd = destination.pos;
  let at = afterSpaces(line, targetEnd);
  if (at > targetEnd && line[at] !== ')') {
    const title = parser.helpers.parseLinkTitle(line, at, line.length);
    if (!title.ok) {
      return null;
    }
    at = afterSpaces(line, title.pos);
  }
  if (line[at] !== ')' || afterSpaces(line, at + 1) !== line.length) {
    return null;
  }
  const inset = line[targetStart] === '<' ? 1 : 0;
  return {
    alt: line.slice(altStart, altEnd),
    altStart,
    target: line.slice(targetStart + inset, targetEnd - inset),
    targetStart,
    targetEnd,
  };
}

/**
 * Blanks out front matter the way VS Code's preview recognises it
 * (markdown-language-features, yamlPreamble): a first line of only `---`,
 * up to the next unindented line of only `---`. The preview shows it apart
 * from the body, so nothing in it is a diagram. Blanking rather than
 * removing the lines keeps every line number.
 */
function withoutFrontMatter(lines: string[]): string[] {
  const end = frontMatterEnd(lines);
  return end < 0 ? lines : lines.map((line, index) => (index <= end ? '' : line));
}

/** The closing line of the front matter, or -1 when there is none. */
function frontMatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== '---') {
    return -1;
  }
  return lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
}

/**
 * Whether a diagram block written on `line` of the Markdown document `text`
 * after `lead`, in place of what is there, would open: not in front matter,
 * a code block or an HTML block, nor so far in that its fence is code, or
 * goes on with the paragraph above it.
 */
export function opensBlockAt(text: string, line: number, lead: string): boolean {
  const lines = splitLines(text);
  lines.splice(line, 1, `${lead}~~~plantuml`, `${lead}~~~`);
  return findPlantUmlBlocks(lines.join('\n')).some((block) => block.openLine === line);
}

function excludesProse(type: string): boolean {
  return type === 'fence' || type === 'code_block' || type === 'html_block';
}

/** The headings of a Markdown document, in source order: the line each starts on, and its text as written, on one line. */
export function headingsOf(text: string): { line: number; text: string }[] {
  const tokens = parser.parse(withoutFrontMatter(splitLines(text)).join('\n'), {});
  return tokens.flatMap(({ type, map }, index) =>
    type === 'heading_open' && map !== null
      ? [{ line: map[0], text: splitLines(tokens[index + 1]?.content ?? '').map((line) => line.trim()).join(' ') }]
      : []
  );
}

/**
 * The start of a new line inside the containers that hold a fence, from
 * what precedes the fence on its own line: quote markers stay, list markers
 * become the spaces they occupy.
 */
function containerOf(before: string): string {
  return before.replace(/(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/g, (marker) => ' '.repeat(marker.length));
}

/** The blocks that hold other blocks, between which a fence can stand. */
const CONTAINERS: ReadonlySet<string> = new Set(['blockquote_open', 'bullet_list_open', 'ordered_list_open', 'list_item_open']);

/**
 * The prefix a fence needs on a line of prose, or null outside prose, and
 * the line `below` the paragraph, heading or table the line is in, which a
 * fence among its lines would split.
 * A paragraph can continue without its quote markers or list indentation.
 * Read the opening of the innermost container, where they are explicit.
 */
export function proseContainer(text: string, line: number): { prefix: string; emptyItem: boolean; below: number } | null {
  const lines = splitLines(text);
  if (line <= frontMatterEnd(lines)) {
    return null;
  }
  let opening: number | undefined;
  let quotes = 0;
  let items = 0;
  let below = line + 1;
  const tokens = parser.parse(withoutFrontMatter(lines).join('\n'), {});
  for (const { type, map } of tokens) {
    if (map === null || line < map[0] || line >= map[1]) {
      continue;
    }
    if (excludesProse(type)) {
      return null;
    }
    if (!CONTAINERS.has(type)) {
      below = Math.max(below, map[1]);
    }
    if (type === 'list_item_open' || type === 'blockquote_open') {
      // Every enclosing quote is marked on the opening line. Earlier
      // list items, on the other hand, are represented by indentation.
      if (opening !== map[0]) {
        items = 0;
      }
      opening = map[0];
      if (type === 'blockquote_open') {
        quotes++;
      } else {
        items++;
      }
    }
  }
  if (opening === undefined) {
    // Trailing blank lines can fall outside the list item's map, and the
    // last one outside a code or HTML block left open. Keep the indentation
    // only if it still starts a fence, not a code sample.
    const indent = /^[ \t]*/.exec(lines[line] ?? '')?.[0] ?? '';
    const probe = [...lines];
    probe.splice(line, 0, '', '');
    const prefix = [indent, ''].find((lead) => opensBlockAt(probe.join('\n'), line + 1, lead));
    return prefix === undefined ? null : { prefix, emptyItem: false, below };
  }
  // Stop at the last real marker. The first line of an indented
  // example can itself begin with text such as "> " or "- ".
  const first = lines[opening] ?? '';
  let end = 0;
  for (let n = 0; n < quotes + items; n++) {
    const marker = /^[ \t]*(?:>|[-+*]|\d{1,9}[.)])/.exec(first.slice(end));
    if (marker === null) {
      return null;
    }
    end += marker[0].length;
  }
  const quote = first[end - 1] === '>';
  const rest = first.slice(end);
  const empty = !quote && rest.trim() === '';
  const example = tokens.some((token) => token.type === 'code_block' && token.map?.[0] === opening);
  const spaces = /^[ \t]*/.exec(rest)?.[0] ?? '';
  const gap = quote ? spaces.slice(0, 1) : empty || example ? ' ' : spaces;
  return { prefix: containerOf(first.slice(0, end) + gap), emptyItem: empty && opening === line, below };
}

/**
 * Returns every diagram block in `text`, in document order.
 *
 * Blocks in other languages are skipped — a ` ```markdown ` block
 * containing a ` ```plantuml ` example is not a diagram — and so is a
 * fence inside an HTML comment, as in the preview.
 */
export function findPlantUmlBlocks(text: string): PlantUmlBlock[] {
  const lines = withoutFrontMatter(splitLines(text));
  const breaks = lineBreaks(text);
  const blocks: PlantUmlBlock[] = [];

  const tokens = parser.parse(lines.join('\n'), {});
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'fence' || token.map === null || !isDiagramFence(token.info)) {
      continue;
    }
    const [openLine, end] = token.map;
    const opening = lines[openLine] ?? '';
    const name = token.info.trim().split(/\s+/)[1];
    const leadingBlank = token.content.split('\n').findIndex((line) => line.trim() !== '');
    const named = name !== undefined && name !== '';
    // The parser gives the lines the fences hold, one after another from the
    // line below the opening one, without their containers, each ended by LF.
    const held = token.content === '' ? [] : token.content.replace(/\n$/, '').split('\n');
    // Only a paragraph can hold the image written after the fence. A
    // quote ending here, or an indented code example, is a boundary.
    // Older exports can also have the image just outside a list item.
    let next = index + 1;
    while (['list_item_close', 'bullet_list_close', 'ordered_list_close'].includes(tokens[next]?.type ?? '')) {
      next++;
    }
    const following = tokens[next];
    // Reference definitions are not represented by tokens. An image
    // beyond one is not adjacent to the diagram, for export or editing.
    const paragraph = following?.type === 'paragraph_open' ? following.map : null;
    const adjacent = paragraph !== null && lines.slice(end, paragraph[0]).every((line) => /^[ \t>]*$/.test(line));
    const children = adjacent ? tokens[next + 1]?.children : null;
    const after = children?.[1]?.type;
    const image = children?.[0]?.type === 'image' && (after === undefined || after === 'softbreak' || after === 'hardbreak')
      ? children[0].attrGet('src')
      : null;
    blocks.push({
      name: named ? name : null,
      nameBasis: named ? 'fence' : null,
      source: token.content.trim(),
      raw: held.map((line, index) => line + (breaks[openLine + 1 + index] ?? '')).join(''),
      sourceLine: openLine + 1 + Math.max(leadingBlank, 0),
      openLine,
      closeLine: end - 1,
      ...(adjacent ? { followingParagraph: paragraph } : {}),
      ...(image !== null ? { followingImage: image } : {}),
      container: token.level === 0 ? '' : containerOf(opening.slice(0, Math.max(opening.indexOf(token.markup), 0))),
      // The parser counts the opening and any closing line in its map,
      // but neither in the content. A fence indented as code is content.
      // An empty last line of the document is not in the content either.
      closed: end - openLine === held.length + 2 && !/^[ \t>]*$/.test(lines[end - 1] ?? ''),
    });
  }

  return blocks;
}

/**
 * The editable lines of a Markdown block and their actual starting
 * columns. Keep the editor's tabs and trailing spaces, including on the
 * line being typed. The parsed lines tell us how much Markdown removed.
 */
export function markdownBody(
  block: PlantUmlBlock,
  lineAt: (line: number) => string,
  last = block.closed ? block.closeLine - 1 : block.closeLine
): { lines: string[]; offsets: number[] } {
  const held = splitLines(block.raw);
  const lines: string[] = [];
  const offsets: number[] = [];
  for (let at = block.openLine + 1; at <= last; at++) {
    const written = lineAt(at);
    const source = held[at - block.openLine - 1] ?? '';
    const offset = written.endsWith(source)
      ? written.length - source.length
      : documentColumnOf(written, block.container, 0, source);
    lines.push(written.slice(offset));
    offsets.push(offset);
  }
  return { lines, offsets };
}

/**
 * Whether text typed after `lead` on `line` of the Markdown document `text`
 * would be a line of `block`: a blank line is one without the indent of the
 * list item the block is in, though any text there ends the item.
 */
export function holdsTextAt(text: string, block: PlantUmlBlock, line: number, lead: string): boolean {
  const lines = splitLines(text);
  lines[line] = `${lead}x`;
  return findPlantUmlBlocks(lines.join('\n')).some(({ openLine, closeLine }) => openLine === block.openLine && line <= closeLine);
}

/** The block containing `line`, or null when the cursor is outside one. */
export function blockAtLine(blocks: readonly PlantUmlBlock[], line: number): PlantUmlBlock | null {
  return blocks.find((block) => line >= block.openLine && line <= block.closeLine) ?? null;
}

/**
 * The block of a Markdown document a cursor on `line` types in. Markdown
 * goes on with a block left open to the end of the document, but does not
 * count the empty line after the last line break (`last`) as one of its
 * lines. A quote ends there, and the block in it too.
 */
export function blockAtCursor(blocks: readonly PlantUmlBlock[], line: number, last: boolean): PlantUmlBlock | null {
  const above = last ? blockAtLine(blocks, line - 1) : null;
  return above !== null && !above.closed && !above.container.includes('>') ? above : blockAtLine(blocks, line);
}

/** The `(id=…)` right after `@start…`: the name a diagram declares for itself. */
export const DECLARED_ID = /^\s*[@\\]start[A-Za-z0-9_]+\(id=([^)]*)\)/;

/**
 * Returns the diagrams of a PlantUML file, in order, each from its
 * `@start…` line (`openLine`) to its `@end…` line (`closeLine`); the engine
 * reads nothing between diagrams, and those lines in a note are the note's
 * text (see forEachShapeLine). A diagram is named by the `(id=…)` right
 * after `@start…`, or, as the only diagram of the file, by `fileName`. A
 * file with no `@start…` line is one diagram.
 */
export function findFileDiagrams(text: string, fileName: string): PlantUmlBlock[] {
  const lines = splitLines(text);
  const breaks = lineBreaks(text);
  const found: { start: number; end: number; closed: boolean; id: string | null }[] = [];
  let open: (typeof found)[number] | null = null;
  let code = false;

  forEachShapeLine(text, (line, index) => {
    code ||= line.trim() !== '';
    if (START.test(line)) {
      // A second start before an end: the first diagram runs up to it.
      if (open !== null) {
        open.end = index - 1;
      }
      const id = DECLARED_ID.exec(line)?.[1] ?? null;
      open = { start: index, end: lines.length - 1, closed: false, id };
      found.push(open);
    } else if (open !== null && END.test(line)) {
      open.end = index;
      open.closed = true;
      open = null;
    }
  });
  const hasOpeningLine = found.length > 0;
  if (!hasOpeningLine && code) {
    found.push({ start: 0, end: lines.length - 1, closed: false, id: null });
  }

  return found.map((diagram) => ({
    hasOpeningLine,
    name: diagram.id ?? (found.length === 1 ? fileName : null),
    nameBasis: diagram.id !== null ? 'explicit-id' : found.length === 1 ? 'single-file-name' : null,
    source: lines.slice(diagram.start, diagram.end + 1).join('\n'),
    raw: lines
      .slice(diagram.start, diagram.end + 1)
      .map((line, index) => line + (breaks[diagram.start + index] ?? ''))
      .join(''),
    sourceLine: diagram.start,
    openLine: diagram.start,
    closeLine: diagram.end,
    container: '',
    closed: diagram.closed,
  }));
}
