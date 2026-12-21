/**
 * Injection into VS Code's Markdown grammar: the contents of the fenced
 * blocks that the preview renders as diagrams get the PlantUML grammar.
 *
 * The preview renders a fence when the first word of its info string is
 * exactly `plantuml` or `puml` (isDiagramFence in src/core/constants.ts), so
 * this matches the same blocks — not `PlantUML`, not `uml`. The fence itself follows
 * markdown-it: three or more backticks or tildes, no backtick in the info
 * string of a backtick fence, closed by the same character at least as
 * many times. Indentation is handled the way VS Code's own fenced blocks
 * are, so the two agree on where a block starts.
 */

import { PLANTUML_SCOPE } from './plantuml';
import { re, type Grammar, type Rule } from './rules';

export const MARKDOWN_INJECTION_SCOPE = 'markdown.plantuml-local.codeblock';

/** Scope of the diagram source inside the fence. */
export const EMBEDDED_SCOPE = 'meta.embedded.block.plantuml';

// The info string is split on JavaScript whitespace in the preview.
const space = re`[\t\v\f \p{Z}\x{FEFF}]`;
const language = re`${space}*(plantuml|puml)`;
const backtick = re`\x{60}`;

// Remember the opening indent and marker for the while condition: a
// shorter or different marker in a note must not reset the diagram.
function embedded(run: string, info: string, claimed = false): Rule {
  // An earlier injection may have consumed the marker and some whitespace.
  // Only look back at the end of that match, and bound the work there.
  const opening = claimed
    ? re`(?<=(?:^|[^ \t${run}])([ \t]{0,32})(${run}{3,1024})${space}{0,128})`
    : re`([ \t]*)(${run}{3,})`;
  return {
    begin: re`\G${opening}${language}(?:(${space}+${info}))?$`,
    beginCaptures: {
      ...(!claimed && { 2: { name: 'punctuation.definition.markdown' } }),
      3: { name: 'fenced_code.block.language.markdown' },
      4: { name: 'fenced_code.block.language.attributes.markdown' },
    },
    while: re`(^|\G)(?!(?:\1| {0,3})\2${run}*[ \t]*$)`,
    contentName: EMBEDDED_SCOPE,
    patterns: [{ include: PLANTUML_SCOPE }],
  };
}

function fence(marker: '`' | '~'): Rule {
  const info = marker === '`' ? re`[^\x{60}]*` : re`.*`;
  const run = marker === '`' ? backtick : '~';
  return {
    name: 'markup.fenced_code.block.markdown',
    // Let the child consume the opening so both rules capture the same run.
    begin: re`(^|\G)(?=([ \t]*)(${run}{3,})${language}(?:${space}+${info})?$)`,
    end: re`(^|\G)(\2| {0,3})(\3${run}*)[ \t]*$`,
    endCaptures: { 3: { name: 'punctuation.definition.markdown' } },
    patterns: [embedded(run, info)],
  };
}

export const markdownInjectionGrammar: Grammar = {
  scopeName: MARKDOWN_INJECTION_SCOPE,
  // Not inside other code blocks, raw blocks or HTML comments: a fence
  // there is text, and the preview does not render it either.
  injectionSelector: 'L:text.html.markdown -markup.fenced_code -markup.raw -comment',
  patterns: [{ include: '#fence-backtick' }, { include: '#fence-tilde' }],
  repository: {
    'fence-backtick': fence('`'),
    'fence-tilde': fence('~'),
  },
};

export const MARKDOWN_FALLBACK_SCOPE = 'markdown.plantuml-local.codeblock-fallback';

/**
 * The same blocks, when another grammar has claimed the fence first.
 *
 * Some extensions inject a rule that takes every fence, whatever its
 * language, into all Markdown. Two injections that match at
 * the same place are settled by the order VS Code registered them in,
 * which follows the extensions' folder names, so the fence above can lose.
 * Such a rule stops after the backticks, like VS Code's own rule for an
 * unknown language; the info string is then read next, inside the block,
 * starting where that match ended (`\G`). From there to the closing fence
 * — which the other grammar closes — the lines are the diagram. A `while`
 * rather than an `end`: it is dropped before the closing line is read, so
 * the other grammar's end still matches there.
 */
export const markdownFallbackGrammar: Grammar = {
  scopeName: MARKDOWN_FALLBACK_SCOPE,
  // Not a fence inside another code block, a raw block or an HTML comment,
  // as above: the preview does not render those.
  injectionSelector:
    `L:markup.fenced_code.block.markdown -${EMBEDDED_SCOPE} ` +
    '-markup.fenced_code markup.fenced_code -markup.raw -comment',
  patterns: [
    embedded(backtick, re`[^\x{60}]*`, true),
    embedded('~', re`.*`, true),
    // If the earlier match is too long to recover the opening, retain
    // highlighting up to the next potential closing fence.
    {
      begin: re`\G${language}(?=${space}|$).*$`,
      beginCaptures: { 1: { name: 'fenced_code.block.language.markdown' } },
      while: re`(^|\G)(?![ \t]*([\x{60}~]{3,})[ \t]*$)`,
      contentName: EMBEDDED_SCOPE,
      patterns: [{ include: PLANTUML_SCOPE }],
    },
  ],
  repository: {},
};
