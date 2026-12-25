/**
 * How the preprocessor of the bundled engine reads a single line: the type
 * it tells the line apart as (TLineType upstream), the characters it skips
 * as white space, and the comments it takes out of a line before reading
 * it. What a text declares (src/language/declarations.ts), the lines an
 * include brings in (src/includes/included-lines.ts) and what an exported
 * image may be drawn from again (src/export/replay.ts) are read from lines
 * read this way.
 *
 * No dependency on the `vscode` module. Columns count from 0, in UTF-16 code
 * units as VS Code counts them.
 */

/** `%s` in the engine's line patterns: Java's `\s` and the no-break space. */
const SPACE = '[ \\t\\n\\v\\f\\r\\xa0]';
/** Characters past U+FFFF, which the engine reads as emoji and takes in a name. */
const ASTRAL = `${String.fromCodePoint(0x10000)}-${String.fromCodePoint(0x10ffff)}`;
/** A name, as the engine's line patterns read one (IDENTIFIER_WITH_UNICODE_SURROGATES_SUPPORT). */
const IDENTIFIER = `[\\p{L}_${ASTRAL}][\\p{L}_0-9${ASTRAL}]*`;

const pattern = (source: string): RegExp => new RegExp(`^${SPACE}*${source}`, 'u');
/** A directive written alone: the word, then anything but a letter, a digit or `_`. */
const keyword = (word: string): RegExp => pattern(`!${word}\\b`);

const COMMENT = pattern("'");
const COMMENT_ON_LINE = pattern(`/'.*'/${SPACE}*$`);
const COMMENT_START = pattern("/'");
const LEGACY_DEFINE = pattern(`!define${SPACE}+${IDENTIFIER}\\(`);
const LEGACY_DEFINELONG = pattern(`!definelong${SPACE}+${IDENTIFIER}`);
const AFFECTATION_DEFINE = pattern(`!define${SPACE}+${IDENTIFIER}`);
const AFFECTATION = pattern(`!${SPACE}*(?:(?:local|global)${SPACE}*)?\\$?${IDENTIFIER}${SPACE}*\\??=`);
/** The flags take Java's `\s` after them, without the no-break space. */
const FLAGS = '(?:unquoted[ \\t\\n\\v\\f\\r]|final[ \\t\\n\\v\\f\\r])*';
const DECLARE_FUNCTION = pattern(`!${FLAGS}function${SPACE}+\\$?${IDENTIFIER}`);
const DECLARE_PROCEDURE = pattern(`!${FLAGS}procedure${SPACE}+\\$?${IDENTIFIER}`);
const END_FUNCTION = pattern(`!end${SPACE}*(?:function|definelong|procedure)\\b`);
const INCLUDE = pattern(`!include${SPACE}*(?:url|_many|_once)?\\b`);

/** What the engine's line patterns read a line as: only what this file and the call reader act on. */
export type LineType =
  | 'comment'
  | 'comment-start'
  | 'plain'
  | 'legacy-define'
  | 'legacy-definelong'
  | 'affectation-define'
  | 'affectation'
  | 'if'
  | 'undef'
  | 'function'
  | 'procedure'
  | 'else'
  | 'endif'
  | 'while'
  | 'endwhile'
  | 'foreach'
  | 'endforeach'
  | 'end-function'
  | 'include'
  | 'startsub'
  | 'endsub'
  | 'includesub'
  | 'other';

/** Every type the engine's line patterns tell a line apart as (TLineType). */
export type EngineLineType =
  | 'comment'
  | 'comment-start'
  | 'plain'
  | 'legacy-define'
  | 'legacy-definelong'
  | 'affectation-define'
  | 'affectation'
  | 'ifdef'
  | 'undef'
  | 'ifndef'
  | 'assert'
  | 'if'
  | 'function'
  | 'procedure'
  | 'else'
  | 'elseif'
  | 'endif'
  | 'while'
  | 'endwhile'
  | 'foreach'
  | 'endforeach'
  | 'end-function'
  | 'return'
  | 'theme'
  | 'include'
  | 'includedef'
  | 'import'
  | 'startsub'
  | 'endsub'
  | 'includesub'
  | 'log'
  | 'dump-memory'
  | 'option';

/** TLineType.getFromLineInternal, in its order. */
const ORDER: readonly (readonly [RegExp, EngineLineType])[] = [
  [LEGACY_DEFINE, 'legacy-define'],
  [LEGACY_DEFINELONG, 'legacy-definelong'],
  [AFFECTATION_DEFINE, 'affectation-define'],
  [AFFECTATION, 'affectation'],
  [keyword('ifdef'), 'ifdef'],
  [keyword('undef'), 'undef'],
  [keyword('ifndef'), 'ifndef'],
  [keyword('assert'), 'assert'],
  [keyword('if'), 'if'],
  [DECLARE_FUNCTION, 'function'],
  [DECLARE_PROCEDURE, 'procedure'],
  [keyword('else'), 'else'],
  [keyword('elseif'), 'elseif'],
  [keyword('endif'), 'endif'],
  [keyword('while'), 'while'],
  [keyword('endwhile'), 'endwhile'],
  [keyword('foreach'), 'foreach'],
  [keyword('endfor'), 'endforeach'],
  [END_FUNCTION, 'end-function'],
  [keyword('return'), 'return'],
  [keyword('theme'), 'theme'],
  [INCLUDE, 'include'],
  [keyword('includedef'), 'includedef'],
  [keyword('import'), 'import'],
  [keyword('startsub'), 'startsub'],
  [keyword('endsub'), 'endsub'],
  [keyword('includesub'), 'includesub'],
  [keyword('log'), 'log'],
  [keyword('dump_memory'), 'dump-memory'],
  [keyword('option'), 'option'],
];

/** What the engine reads `line` as, of every type it tells apart. */
export function engineLineType(line: string): EngineLineType {
  if (COMMENT.test(line) || COMMENT_ON_LINE.test(line)) {
    return 'comment';
  }
  if (COMMENT_START.test(line) && !line.includes("'/")) {
    return 'comment-start';
  }
  if (!line.includes('!')) {
    return 'plain';
  }
  return ORDER.find(([test]) => test.test(line))?.[1] ?? 'plain';
}

/** Each type as this file and the call reader act on it. */
const READ_AS: Readonly<Record<EngineLineType, LineType>> = {
  comment: 'comment',
  'comment-start': 'comment-start',
  plain: 'plain',
  'legacy-define': 'legacy-define',
  'legacy-definelong': 'legacy-definelong',
  'affectation-define': 'affectation-define',
  affectation: 'affectation',
  ifdef: 'if',
  undef: 'undef',
  ifndef: 'if',
  assert: 'other',
  if: 'if',
  function: 'function',
  procedure: 'procedure',
  else: 'else',
  elseif: 'else',
  endif: 'endif',
  while: 'while',
  endwhile: 'endwhile',
  foreach: 'foreach',
  endforeach: 'endforeach',
  'end-function': 'end-function',
  return: 'other',
  theme: 'other',
  include: 'include',
  includedef: 'other',
  import: 'other',
  startsub: 'startsub',
  endsub: 'endsub',
  includesub: 'includesub',
  // Read for calls like any plain line; what they print or set is not read here.
  log: 'plain',
  'dump-memory': 'plain',
  option: 'plain',
};

export function lineType(line: string): LineType {
  return READ_AS[engineLineType(line)];
}

/** Character.isWhitespace, which the engine skips between the parts of a line. */
export const WHITESPACE: ReadonlySet<string> = new Set(
  [
    ...[9, 10, 11, 12, 13, 28, 29, 30, 31, 32, 0x1680, 0x2028, 0x2029, 0x205f, 0x3000],
    ...[0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2008, 0x2009, 0x200a],
  ].map((code) => String.fromCharCode(code))
);

/** Java's String.trim: the characters up to the space taken off both ends. */
export function javaTrim(text: string): string {
  return text.replace(/^[\0-\x20]+|(?<![\0-\x20])[\0-\x20]+$/g, '');
}

/**
 * A line with comments taken out of it, and where what is left was in the
 * line: the parts taken out, as columns of the line, in order.
 */
export interface CutLine {
  text: string;
  removed: readonly (readonly [number, number])[];
}

/** The column in the line of column `at` of what is left. */
export function columnIn(cut: CutLine, at: number): number {
  let column = at;
  for (const [from, to] of cut.removed) {
    if (from > column) {
      break;
    }
    column += to - from;
  }
  return column;
}

/** The column in what is left of column `at` of the line; null within a part taken out. */
export function columnOut(cut: CutLine, at: number): number | null {
  let column = at;
  for (const [from, to] of cut.removed) {
    if (at <= from) {
      break;
    }
    if (at < to) {
      return null;
    }
    column -= to - from;
  }
  return column;
}

/** StringLocated.removeSpecialInnerComment: `/'''name'''/` taken out anywhere. */
const SPECIAL_COMMENT = /\/'''[-\w]*'''\//g;

function withoutSpecialComments(line: string, from: number, to: number): CutLine {
  const kept = line.slice(from, to);
  const inner: (readonly [number, number])[] = [];
  if (kept.includes("/'''") && kept.includes("'''/")) {
    for (const match of kept.matchAll(SPECIAL_COMMENT)) {
      inner.push([from + match.index, from + match.index + match[0].length]);
    }
  }
  return {
    text: inner.length === 0 ? kept : kept.replace(SPECIAL_COMMENT, ''),
    removed: [
      ...(from > 0 ? [[0, from] as const] : []),
      ...inner,
      ...(to < line.length ? [[to, line.length] as const] : []),
    ],
  };
}

/**
 * StringLocated.removeInnerComment: a line without the block comment it
 * starts with, or else without the one it ends with, and without
 * `/'''name'''/` comments.
 */
export function withoutInnerComment(line: string): CutLine {
  const trim = javaTrim(line.replace(/\t/g, ' '));
  if (trim.startsWith("/'")) {
    const close = line.indexOf("'/");
    if (close !== -1) {
      return withoutSpecialComments(line, close + 2, line.length);
    }
  }
  if (trim.endsWith("'/")) {
    const open = line.lastIndexOf("/'");
    if (open !== -1) {
      return withoutSpecialComments(line, 0, open);
    }
  }
  if (trim.includes("/'''") && trim.includes("'''/")) {
    return withoutSpecialComments(line, 0, line.length);
  }
  return { text: line, removed: [] };
}
