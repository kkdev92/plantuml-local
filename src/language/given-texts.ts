import type { IncludedText } from '../core/types';
import { callAtStart, callLines } from './called-elements';
import { conditionalLines } from './declarations';
import type { DiagramText } from './macro-help';

/**
 * The texts that the calls and the values of a diagram, and of the local
 * files it includes, give, for the preview to tell whether a call or a line
 * of the diagram is what draws something (src/viewer/element-lines.ts). The
 * engine names a line by its number alone, so that what the body of a
 * procedure draws, in a file or for a call in another body, seems to be on a
 * line of the diagram, or to come from a call of it, that only names it too.
 *
 * Nothing is run: a text is taken as written, wherever it may go.
 *
 * Like the folding, this has no dependency on the `vscode` module.
 */

/** The lines of a file the diagram includes, by their number; '' for one that is not read. */
type FileLines = IncludedText['files'][number];

const STRING = /"([^"]*)"/g;
/** What stands between the texts that are no strings. */
const BETWEEN = /[()[\]{},]+/;
/** What a text is given to, written before it: `$alias =`, `!$name ?=`, `!define NAME`. */
const GIVEN_TO = /^\s*(?:!define(?:long)?\s+\S+\s|!?(?:(?:local|global)\s+)?\$?[_\p{L}][_\p{L}0-9]*\s*\??=)/iu;

/**
 * `text` without the blanks and colons around it. Walked from both ends: a
 * pattern for those at the end looks to the end of a long run from each.
 */
function bare(text: string): string {
  const around = (char: string | undefined): boolean => char !== undefined && (char === ':' || char.trim() === '');
  let [from, to] = [0, text.length];
  while (from < to && around(text[from])) {
    from++;
  }
  while (to > from && around(text[to - 1])) {
    to--;
  }
  return text.slice(from, to);
}

/** The texts `line` gives, each once: those of the call that starts it, or of a line of the preprocessor; none for any other. */
export function textsGiven(line: string): ReadonlySet<string> {
  const call = callAtStart(line);
  if (call === null && !line.trimStart().startsWith('!')) {
    return new Set();
  }
  const written = call === null ? line : line.slice(call.start + call.name.length);
  const strings = [...written.matchAll(STRING)].map(([, text = '']) => text);
  const others = written.replace(STRING, ',').split(BETWEEN).map((text) => text.replace(GIVEN_TO, ''));
  return new Set([...strings, ...others].map(bare).filter((text) => text !== ''));
}

/**
 * Each text given in the diagram `read` or in `files`, with the lines of the
 * diagram that give it, in their order: a line of a file counts as the line
 * `include`, the first that includes one.
 */
export function givenTexts(read: DiagramText, files: readonly FileLines[], include: number): Map<string, number[]> {
  const given = new Map<string, number[]>();
  const take = (text: string, line: number): void => {
    for (const one of textsGiven(text)) {
      const lines = given.get(one);
      if (lines === undefined) {
        given.set(one, [line]);
      } else {
        lines.push(line);
      }
    }
  };
  files.forEach((lines) => {
    lines.forEach((text) => {
      take(text, include);
    });
  });
  const { lines, numbers } = read.diagram;
  for (const index of read.code) {
    take(lines[index] ?? '', numbers[index] ?? index);
  }
  for (const places of given.values()) {
    places.sort((one, other) => one - other);
  }
  return given;
}

/**
 * The lines of the diagram whose call is not told from another that draws
 * what it would, from the same line of the same procedure: running the text
 * may leave the call out, the procedure is called in the body of another
 * or in a file as well, and another line gives a text this one gives.
 */
export function uncertainCalls(
  read: DiagramText,
  files: readonly FileLines[],
  given: ReadonlyMap<string, readonly number[]>
): Set<number> {
  const { lines, numbers } = read.diagram;
  const elsewhere = new Set(callLines(read, true).map(({ name }) => name));
  for (const text of files.flat()) {
    const call = callAtStart(text);
    if (call !== null) {
      elsewhere.add(call.name);
    }
  }
  const leftOut = conditionalLines(lines);
  return new Set(
    callLines(read)
      .filter(
        ({ index, name }) =>
          leftOut[index] === true &&
          elsewhere.has(name) &&
          [...textsGiven(lines[index] ?? '')].some((text) => (given.get(text)?.length ?? 0) > 1)
      )
      .map(({ index }) => numbers[index] ?? index)
  );
}
