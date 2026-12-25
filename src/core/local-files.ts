/**
 * Tells which diagrams can read a local file at all, from their source and
 * before anything is drawn: the shared renders, the palette and the
 * previews ask it, as the reading of the files themselves does
 * (src/includes/).
 */

import { codeLines } from './lines';

/**
 * A line that may ask for a local file: `!include`, `!include_once` or
 * `!include_many` with anything but a library (`<…>`) or a URL, a variable
 * included; `!includesub` of a file (`file!PART`, where the sub of the
 * diagram itself has no `!`), or of what a variable or a function gives,
 * which may be one; `!theme … from` a folder rather than a
 * library or a URL. A source without one never makes the engine ask, so it
 * is drawn without a loader and shared between documents as before. The
 * engine skips a no-break space before a directive too.
 */
const LOCAL_FILE_LINES: readonly RegExp[] = [
  /^[ \t\u00a0]*!include(?:_once|_many)?\b(?![ \t]*(?:<|https?:\/\/))/i,
  /^[ \t\u00a0]*!includesub[ \t]+(?:[^<\s][^!\n]*!|[^<\s]*[$%])/i,
  /^[ \t\u00a0]*!theme[ \t]+\S.*?[ \t]from[ \t]+(?!<|https?:\/\/)\S/i,
];

const asksForLocalFile = (line: string): boolean => LOCAL_FILE_LINES.some((pattern) => pattern.test(line));

/** Whether `source` may include a local file. */
export function hasLocalInclude(source: string): boolean {
  return firstLocalIncludeLine(source) !== -1;
}

/** The line (from 0) of the first line of `source` that may include a local file, or -1. */
export function firstLocalIncludeLine(source: string): number {
  if (source.includes('!')) {
    for (const [index, line] of codeLines(source)) {
      if (asksForLocalFile(line)) {
        return index;
      }
    }
  }
  return -1;
}
