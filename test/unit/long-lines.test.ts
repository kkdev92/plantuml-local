import { describe, expect, it } from 'vitest';

import { findColors } from '../../src/core/colors';
import { errorMessage } from '../../src/core/messages';
import { diagramShape, forEachCodeLine } from '../../src/core/shape';
import { checkSource, type ProblemLabels } from '../../src/diagnostics/problems';
import { findFileDiagrams, findPlantUmlBlocks } from '../../src/document/blocks';
import { planReferenceEdits } from '../../src/export/references';
import { includeDirectives } from '../../src/includes/directives';
import { includedLines, sectionLines } from '../../src/includes/included-lines';
import { renameAt } from '../../src/language/alias-rename';
import { callAt } from '../../src/language/calls';
import { missingEndAt, namesDiagram } from '../../src/language/code-actions';
import { diagramKind } from '../../src/language/diagram-kind';
import { listDiagrams } from '../../src/language/diagram-list';
import { foldingRanges } from '../../src/language/folding';
import { protect } from '../../src/language/protected';
import { outlineOf } from '../../src/language/symbols';
import { fileSymbols } from '../../src/language/workspace-symbols';
import { selectedMessages } from '../../src/language/wrap';
import { elementLines } from '../../src/viewer/element-lines';

/**
 * A line of this length takes milliseconds to read once, and many seconds
 * to read again from each of its characters.
 */
const LENGTH = 50_000;
const LIMIT = 3_000;

const labels = new Proxy({}, { get: () => (...args: unknown[]) => args.join(' ') }) as ProblemLabels;
const drawn = {
  width: 1,
  height: 1,
  elements: [{ line: 1, kind: 'entity', name: 'A', uid: null, ends: null, texts: ['A'], boxes: [0, 0, 1, 1] }],
};

/** What reads each line of a PlantUML text as it is typed, listed or drawn. */
const READERS: Record<string, (text: string) => unknown> = {
  diagramShape,
  forEachCodeLine: (text) => {
    forEachCodeLine(text, () => undefined);
  },
  findColors,
  checkSource: (text) => findFileDiagrams(text, 'f').map((block) => checkSource(block, labels)),
  includeDirectives,
  includedLines: (text) => includedLines(text, null),
  sectionLines: (text) => sectionLines(text, 'A'),
  renameAt: (text) => renameAt(text, 1, 0),
  callAt: (text) => text.split('\n').map((line) => callAt(line, line.length, () => null)),
  missingEndAt: (text) => missingEndAt(text, 0, true, 'f'),
  diagramKind: (text) => diagramKind(protect(text.split('\n'), false)),
  foldingRanges,
  outlineOf,
  fileSymbols: (text) => fileSymbols(text, false),
  selectedMessages: (text) => selectedMessages(text, findFileDiagrams(text, 'f'), { line: 1, character: 0 }, { line: 2, character: 0 }),
  elementLines: (text) => elementLines(drawn, text, null),
};

const MARKDOWN_READERS: Record<string, (text: string) => unknown> = {
  listDiagrams,
  fileSymbols: (text) => fileSymbols(text, true),
  namesDiagram: (text) => text.split('\n').map((line) => namesDiagram(line, false)),
  findPlantUmlBlocks,
  planReferenceEdits: (text) => planReferenceEdits(text, new Set(['a']), 'images'),
};

/** The readers that take longer than {@link LIMIT} over `text`. */
function slow(readers: Record<string, (text: string) => unknown>, text: string): string[] {
  return Object.entries(readers)
    .filter(([, read]) => {
      const start = performance.now();
      read(text);
      return performance.now() - start > LIMIT;
    })
    .map(([name]) => name);
}

describe('a very long line', () => {
  it.each([
    ['spaces', ' '.repeat(LENGTH)],
    ['tabs', '\t'.repeat(LENGTH)],
    ['spaces inside a message', `A -> B${' '.repeat(LENGTH)}: x`],
    ['spaces inside an include', `!include a${' '.repeat(LENGTH)}b.puml`],
    ['spaces inside a title', `title a${' '.repeat(LENGTH)}b`],
    ['spaces after a word that starts a block', `fork${' '.repeat(LENGTH)}x`],
    ['spaces after json', `json${' '.repeat(LENGTH)}x`],
    ['spaces after a parallel mark', `&${' '.repeat(LENGTH)}x`],
    ['a rule', '-'.repeat(LENGTH)],
    ['comparisons', `!if a${'=='.repeat(LENGTH / 2)}b c`],
    ['spaces after an exclamation mark', `!${' '.repeat(LENGTH)}x`],
    ['stereotypes and links', `component A ${'<<a>>[[b]]'.repeat(LENGTH / 10)}x [`],
    ['brackets left open', `A -> B : ${'('.repeat(LENGTH)}`],
    ['spaces inside an image', `A -> B : <img${' '.repeat(LENGTH)}x`],
    ['images left open', `A -> B : ${'<img '.repeat(LENGTH / 5)}`],
  ])('is read in a moment: %s', (_what, line) => {
    expect(slow(READERS, ['@startuml', line, 'A -> B : y', '@enduml'].join('\n'))).toEqual([]);
  });

  it.each([
    ['spaces inside a heading', `# a${' '.repeat(LENGTH)}b`],
    ['a heading of marks', `# ${'#'.repeat(LENGTH)}a`],
    ['tildes', `x ${'~'.repeat(LENGTH)}`],
    ['backticks', `x ${'`'.repeat(LENGTH)}`],
  ])('of a Markdown file is read in a moment: %s', (_what, line) => {
    expect(slow(MARKDOWN_READERS, [line, '', '~~~plantuml a', `title a${' '.repeat(LENGTH)}b`, '~~~'].join('\n'))).toEqual([]);
  });

  it('of an include the engine names in its error is read in a moment', () => {
    const l10n = { t: (message: string, ...args: string[]) => [message, ...args].join(' ') };
    const start = performance.now();
    errorMessage(`cannot include <${'a '.repeat(LENGTH / 2)}`, l10n);
    expect(performance.now() - start).toBeLessThan(LIMIT);
  });
});
