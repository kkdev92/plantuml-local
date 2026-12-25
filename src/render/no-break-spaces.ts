/**
 * Keeps a no-break space (U+00A0) from cutting a drawing short.
 *
 * The DOM the worker draws in writes that character as `&nbsp;`, which its
 * own reader of XML does not know. Where the worker reads the engine's SVG
 * back (src/worker/sanitize.ts), it stops there, and what comes out is the
 * drawing up to that text, with a `<parsererror>` in it. A changed worker
 * makes every image exported before it out of date (src/export/manifest.ts),
 * so the character is kept away from the worker here instead, until the
 * worker changes with an engine update:
 *
 * - The engine is given a space for each one, which moves no line and no
 *   column. In the name of a file a space would name another file: there,
 *   another character stands for it, and is put back in what the engine asks
 *   for and in what it draws.
 * - The engine still makes one of `<U+00A0>`, `&#160;` and `%chr(160)`, and
 *   the C4 library writes one for an empty line in a label. A drawing cut
 *   short by them is told from a whole one, for the render to fail. They are
 *   not replaced: a `<code>` block and a regex diagram show them as written.
 */

import { columnIn, engineLineType, withoutInnerComment, type EngineLineType } from '../core/engine-lines';

const NO_BREAK = '\u00a0';
/** Stands for one in the name of a file: a noncharacter, which Unicode leaves to programs and no text holds. */
const HELD = '\ufdd0';

/** The lines that name a file. */
const NAMING: ReadonlySet<EngineLineType> = new Set<EngineLineType>(['include', 'includesub', 'includedef', 'import', 'theme']);
/** Such a line up to where the name starts, for the engine: with a no-break space right after the directive. */
const DIRECTIVE = /^\s*!\w+[^\S\u00a0]*/;

/** `text` as the engine is given it: the same text when it has no such space, and as long, on the same lines, when it has. */
export function forEngine(text: string): string {
  if (!text.includes(NO_BREAK)) {
    return text;
  }
  return text
    .split(/([\r\n]+)/)
    .map((line) => (line.includes(NO_BREAK) ? spaced(line) : line))
    .join('');
}

function spaced(line: string): string {
  const all = line.replaceAll(NO_BREAK, ' ');
  const cut = withoutInnerComment(all);
  if (!NAMING.has(engineLineType(cut.text))) {
    return all;
  }
  // What is around the name, white space and comments, the engine drops.
  const start = columnIn(cut, 0);
  const from = start + (DIRECTIVE.exec(line.slice(start))?.[0].length ?? 0);
  const to = Math.max(from, columnIn(cut, cut.text.trimEnd().length - 1) + 1);
  return all.slice(0, from) + line.slice(from, to).replaceAll(NO_BREAK, HELD) + all.slice(to);
}

/** A text that comes back from the engine, with the names of files as they are written. */
export function asWritten(text: string): string {
  return text.replaceAll(HELD, NO_BREAK);
}

/**
 * The path `asked` as `texts`, those the engine was given spaces in, write
 * it. The value of a variable or an argument came to the engine with a space
 * for each no-break space, and so does a name put together from it. Such a
 * part of the path is looked for in the texts; one they also write with
 * these spaces is left as it is.
 */
export function pathAsWritten(asked: string, texts: readonly string[]): string {
  return asWritten(asked)
    .split('/')
    .map((name) => (name.includes(' ') ? nameIn(texts, name) : name))
    .join('/');
}

function nameIn(texts: readonly string[], name: string): string {
  let found = name;
  for (const text of texts) {
    const given = text.replaceAll(NO_BREAK, ' ');
    for (let at = given.indexOf(name); at !== -1; at = given.indexOf(name, at + 1)) {
      const written = text.slice(at, at + name.length);
      if (written === name) {
        return name;
      }
      found = found === name ? written : found;
    }
  }
  return found;
}

/** Whether `svg` is a drawing the worker stopped reading. A label with those words has its `<` escaped. */
export function isCutShort(svg: string): boolean {
  return svg.includes('<parsererror');
}
