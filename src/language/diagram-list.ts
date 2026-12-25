/**
 * The diagrams of a Markdown document as Go to Diagram in Document lists
 * them: each block, named or not, drawn or not, with what tells it apart —
 * its name, the kind its start line declares, the heading above it, its
 * title, and a first line of its source. Nothing is drawn for the list.
 *
 * Like the completion, this has no dependency on the `vscode` module.
 * Lines are counted from 0.
 */

import { codeLines } from '../core/lines';
import { DATA, END, forEachCodeLine, forEachShapeLine, START } from '../core/shape';
import { findPlantUmlBlocks, headingsOf } from '../document/blocks';
import { shortLine } from './hover';

/** One block of a document, as the list shows it. */
export interface DiagramEntry {
  /** The block's name, or null. */
  name: string | null;
  /** The line the block's fence is on. */
  line: number;
  /**
   * The kind the start line declares — `mindmap` for `@startmindmap` — or
   * null for `@startuml`, which declares none, and for a block without a
   * start line.
   */
  kind: string | null;
  /** The text of the last heading above the block, or null. */
  heading: string | null;
  /** The diagram's `title`, or null. */
  title: string | null;
  /** The first line of the diagram's source after its start line, or null for none. */
  summary: string | null;
}

/** A diagram's `title` line: what follows the word, and its text (CommandTitle). */
const TITLE = /^\s*title(\s*:|\s)\s*(\S.*)$/i;
/** A title over several lines, from its first line to its last (CommandMultilinesTitle). */
const TITLE_START = /^\s*title\s*$/i;
const TITLE_END = /^\s*end\s?title\s*$/i;
/** How much of a line the summary keeps. */
const SUMMARY_LENGTH = 60;

/** The kind the start line of `source` declares, if any (see {@link DiagramEntry.kind}). */
function declaredKind(source: string): string | null {
  let kind: string | null = null;
  forEachCodeLine(source, (line) => {
    const match = START.exec(line);
    if (kind === null && match !== null) {
      kind = (match[2] ?? '').toLowerCase();
    }
  });
  return kind === 'uml' ? null : kind;
}

/** The text of a `title` line, without its quotes; null for any other line. In JSON and YAML, a colon after the word makes it data. */
function titleOf(line: string, data: boolean): string | null {
  const match = TITLE.exec(line);
  if (match === null) {
    return null;
  }
  const text = (match[2] ?? '').trimEnd();
  if (data) {
    return match[1]?.endsWith(':') === true ? null : text;
  }
  return /^["“”](.*)["“”]$/.exec(text)?.[1] ?? text;
}

/** The title and the first source line of a diagram, after its start line. */
function titleAndSummary(source: string): { title: string | null; summary: string | null } {
  let title: string | null = null;
  let summary: string | null = null;
  let started = false;
  let data = false;
  // The line that starts a title over several lines, until the next line
  // visited: the one that ends it, unless it has none.
  let titled: number | null = null;
  forEachShapeLine(source, (line, index) => {
    if (!started && START.test(line)) {
      started = true;
      data = DATA.test(line);
      return;
    }
    if (titled !== null && TITLE_END.test(line)) {
      const first = titled;
      const text = [...codeLines(source)].filter(([at]) => at > first && at < index).map(([, part]) => part.trim());
      title ??= text.filter((part) => part !== '').join(' ');
      titled = null;
      return;
    }
    titled = !data && TITLE_START.test(line) ? index : null;
    const trimmed = line.trim();
    if (trimmed === '' || titled !== null || END.test(line)) {
      return;
    }
    const text = titleOf(line, data);
    if (text !== null) {
      title ??= text;
    } else {
      summary ??= trimmed.length > SUMMARY_LENGTH ? shortLine(trimmed, SUMMARY_LENGTH - 1) : trimmed;
    }
  });
  return { title: title === '' ? null : title, summary };
}

/** The diagram blocks of a Markdown `text`, in source order. */
export function listDiagrams(text: string): DiagramEntry[] {
  const headings = headingsOf(text);
  let above = 0;
  return findPlantUmlBlocks(text).map((block) => {
    while ((headings[above]?.line ?? Infinity) < block.openLine) {
      above++;
    }
    return {
      name: block.name,
      line: block.openLine,
      kind: declaredKind(block.source),
      heading: headings[above - 1]?.text ?? null,
      ...titleAndSummary(block.source),
    };
  });
}
