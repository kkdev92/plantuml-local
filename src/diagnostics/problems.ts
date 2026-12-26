/**
 * The problems a diagram block raises, for the Problems panel.
 *
 * The bundled engine returns nothing structured. An error comes back as a
 * drawing that names the line (src/render/engine-error.ts), a warning as a
 * banner drawn above the diagram that names no line, and a few failures as
 * exceptions; the engine stops at the first error, so a block yields at most
 * one. What the engine leaves out or ignores without reporting it is found
 * in the source instead (src/core/shape.ts).
 *
 * Lines are document lines, counting from 0. A problem the engine places
 * nowhere (a warning, an exception, an error inside an included library, or
 * on a line the extension added) goes on the diagram's start line.
 *
 * This module has no dependency on the `vscode` module, so it is
 * unit-testable.
 */

import { EMOJI_UNAVAILABLE, remoteReferenceLine } from '../core/constants';
import { bundledLibrary } from '../core/libraries';
import { splitLines } from '../core/lines';
import { INCLUDED_PAGES, RENDER_STOPS } from '../core/messages';
import { notationLabel, unsupportedNotations } from '../core/notation';
import { diagramShape } from '../core/shape';
import type { PlantUmlBlock } from '../document/blocks';
import { withIncludeReason } from '../includes/describe';
import { includedFileOf, includeLineOf, type IncludeAsk } from '../includes/directives';
import { GRAPHVIZ_CRASHED, recognizeEngineError, recognizeEngineWarnings } from '../render/engine-error';

/**
 * The code each kind of problem carries in the Problems panel. They stay the
 * same from release to release, so a problem can be looked up or filtered.
 */
export const PROBLEM_CODES = {
  /** The start and end lines of a diagram do not match. */
  DOC002: 'PLLOCAL-DOC002',
  /** More than one diagram in a block. */
  DOC003: 'PLLOCAL-DOC003',
  /** Lines above a diagram's start line, which the engine leaves out. */
  DOC004: 'PLLOCAL-DOC004',
  /** A syntax error the engine reported. */
  SYN001: 'PLLOCAL-SYN001',
  /** Something this extension does not support, including what the engine drops silently. */
  CAP001: 'PLLOCAL-CAP001',
  /** A local include that failed, with why. */
  INC001: 'PLLOCAL-INC001',
  /** A diagram larger than the engine draws. */
  LIM001: 'PLLOCAL-LIM001',
  /** A render that took too long. */
  RUN001: 'PLLOCAL-RUN001',
  /** Any other failure of the engine or its worker. */
  RUN002: 'PLLOCAL-RUN002',
  /** A warning the engine drew above the diagram. */
  WRN001: 'PLLOCAL-WRN001',
} as const;

export interface BlockProblem {
  /** Document line, counting from 0. */
  line: number;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  /**
   * For an error in a file the diagram includes: that file, as the editor
   * knows it, the line the engine names there (counting from 0), and the
   * message without the place. Only when the requests of the drawing tell
   * which file the engine means.
   */
  related?: { file: string; line: number; message: string };
}

/** User-visible explanations, localised by the caller (vscode.l10n). */
export interface ProblemLabels {
  errorMessage(message: string): string;
  remoteReference: string;
  severalDiagrams: string;
  pages: string;
  missingEnd(end: string): string;
  beforeStart(start: string): string;
  /** A formula in `tag` (`<math>` or `<latex>`), which the engine shows as text. */
  formula(tag: string): string;
  /** A diagram embedded with `{{ … }}`, which the engine leaves out. */
  embeddedDiagram: string;
  /** An image the engine does not draw, writing placeholder text in its place. */
  image: string;
  /** Follows the engine's "Cannot load theme … in …" for a theme no file was asked for: from a library or a URL. */
  themeFrom: string;
  libraryNotBundled(library: string): string;
  emojiUnavailable: string;
}

/** What a block's source says before it is rendered. */
export interface SourceCheck {
  problems: BlockProblem[];
  /** The source to hand the engine, or null when it is not rendered. */
  render: string | null;
  /** Where problems the engine places nowhere go: the diagram's start line. */
  startLine: number;
}

/**
 * What rendering produced: the engine's SVG, with why each failed local
 * include failed, or the error it threw.
 */
export type RenderOutcome =
  | { svg: string; failedIncludes?: ReadonlyMap<string, string>; requests?: readonly IncludeAsk[] }
  | { error: string };

export function checkSource(block: PlantUmlBlock, labels: ProblemLabels): SourceCheck {
  const at = (index: number): number => block.sourceLine + index;
  const problems: BlockProblem[] = [];
  if (block.source === '') {
    return { problems, render: null, startLine: block.openLine };
  }

  const shape = diagramShape(block.source);
  const startLine = shape.kind === 'drawable' && shape.startLine !== null ? at(shape.startLine) : block.sourceLine;
  const problem = (line: number, severity: BlockProblem['severity'], code: string, message: string): void => {
    problems.push({ line, severity, code, message });
  };

  // The preview refuses these without rendering, so they are all there is.
  const remote = remoteReferenceLine(block.source);
  if (remote !== null) {
    problem(at(remote), 'error', PROBLEM_CODES.CAP001, labels.remoteReference);
    return { problems, render: null, startLine };
  }
  if (shape.kind === 'several') {
    problem(at(shape.line), 'error', PROBLEM_CODES.DOC003, labels.severalDiagrams);
    return { problems, render: null, startLine };
  }
  if (shape.kind === 'pages') {
    problem(at(shape.line), 'error', PROBLEM_CODES.CAP001, labels.pages);
    return { problems, render: null, startLine };
  }

  if (shape.before !== null) {
    problem(at(shape.before.line), 'warning', PROBLEM_CODES.DOC004, labels.beforeStart(shape.before.start));
  }
  if (shape.addedEnd !== null) {
    problem(startLine, 'warning', PROBLEM_CODES.DOC002, labels.missingEnd(shape.addedEnd));
  }
  // Drawn with a formula shown as text, or an embedded diagram or image left out.
  for (const use of unsupportedNotations(block.source)) {
    problem(at(use.line), 'warning', PROBLEM_CODES.CAP001, notationLabel(use.kind, labels));
  }
  return { problems, render: shape.source, startLine };
}

export function renderProblems(
  block: PlantUmlBlock,
  check: SourceCheck,
  outcome: RenderOutcome,
  labels: ProblemLabels
): BlockProblem[] {
  const atStart = (code: string, message: string): BlockProblem[] => [
    { line: check.startLine, severity: 'error', code, message },
  ];

  if ('error' in outcome) {
    const message = outcome.error;
    if (message === INCLUDED_PAGES) {
      return atStart(PROBLEM_CODES.CAP001, labels.errorMessage(message));
    }
    if (EMOJI_UNAVAILABLE.test(message)) {
      return atStart(PROBLEM_CODES.CAP001, labels.emojiUnavailable);
    }
    if (/Diagram too large for browser rendering/.test(message)) {
      // The engine's own wording names an option of its API. The message
      // gives the size and points to the setting that passes that option.
      return atStart(PROBLEM_CODES.LIM001, labels.errorMessage(message));
    }
    if (message === RENDER_STOPS.timedOut) {
      return atStart(PROBLEM_CODES.RUN001, labels.errorMessage(message));
    }
    return atStart(PROBLEM_CODES.RUN002, labels.errorMessage(message));
  }

  const failure = recognizeEngineError(outcome.svg);
  if (failure === null) {
    return recognizeEngineWarnings(outcome.svg).map((message) => ({
      line: check.startLine,
      severity: 'warning',
      code: PROBLEM_CODES.WRN001,
      message: labels.errorMessage(message),
    }));
  }

  // The engine counts the lines it was given; past the block's own lines are
  // the ones added for it, which are nowhere in the document.
  // An error in a file the diagram includes is shown where the diagram
  // includes it, like an include that could not be read. Where the engine
  // says how it came to the file, it names that line too, which tells two
  // includes of one file apart; else the line is worked out from the file it
  // blames.
  const lines = splitLines(block.source);
  const named = failure.line ?? failure.sourceLine ?? null;
  const located = named !== null && named <= lines.length ? named : null;
  const brought = failure.trail?.[0]?.origin ?? failure.origin;
  const including = brought === undefined ? null : includeLineOf(block.source, brought, outcome.requests);
  let line = check.startLine;
  if (located !== null) {
    line = block.sourceLine + located - 1;
  } else if (including !== null) {
    line = block.sourceLine + including;
  }
  const { code, message } = classify(failure.message, labels, outcome.failedIncludes);
  // Where in that file: the file the drawing read for it, not the name the engine gives.
  const blamed = failure.trail?.at(-1);
  const place = failure.trail === undefined ? null : includedFileOf(failure.trail, outcome.requests ?? []);
  if (blamed === undefined || place === null) {
    return [{ line, severity: 'error', code, message: labels.errorMessage(message) }];
  }
  // The engine's message ends with the place (src/render/engine-error.ts), which the related place says itself.
  const suffix = ` (${blamed.origin}, line ${String(blamed.line)})`;
  const alone = message.endsWith(suffix) ? message.slice(0, -suffix.length) : message;
  return [
    {
      line,
      severity: 'error',
      code,
      message: labels.errorMessage(message),
      related: { ...place, message: labels.errorMessage(alone) },
    },
  ];
}

/** Tells an unsupported feature from a syntax error, by the engine's message. */
function classify(
  message: string,
  labels: ProblemLabels,
  failedIncludes: ReadonlyMap<string, string> = new Map()
): { code: string; message: string } {
  // Not a mistake in the source: Graphviz itself failed to lay it out.
  if (message === GRAPHVIZ_CRASHED) {
    return { code: PROBLEM_CODES.RUN002, message };
  }
  // A standard library the engine cannot read is one that is not bundled.
  // Azure is, whole: there, the entry does not exist, as the engine says.
  // C4 is bundled in part, so a file it lacks may be one left out
  // (errorMessage says which are bundled).
  const library = /^cannot include <([^/>]+)/.exec(message)?.[1];
  if (library !== undefined) {
    const bundled = bundledLibrary(library);
    if (bundled === undefined) {
      return { code: PROBLEM_CODES.CAP001, message: labels.libraryNotBundled(library) };
    }
    return { code: bundled.files === undefined ? PROBLEM_CODES.SYN001 : PROBLEM_CODES.CAP001, message };
  }
  if (message === 'Cannot import') {
    return { code: PROBLEM_CODES.CAP001, message };
  }
  if (/^cannot include /.test(message)) {
    const explained = withIncludeReason(message, failedIncludes);
    if (explained !== message) {
      return { code: PROBLEM_CODES.INC001, message: explained };
    }
    // Unless the file was refused, a name after its `!` is a diagram or a
    // sub the file does not have: the engine's own error. Without one, the
    // engine never asked for the file (errorMessage says what to use).
    if (!/^cannot include [^!]*!/.test(message)) {
      return { code: PROBLEM_CODES.CAP001, message };
    }
  }
  if (/^Cannot load theme \S+ in /.test(message)) {
    // A theme from a folder is asked of the loader, which says why it failed.
    const explained = withIncludeReason(message, failedIncludes);
    return explained !== message
      ? { code: PROBLEM_CODES.INC001, message: explained }
      : { code: PROBLEM_CODES.CAP001, message: `${message}: ${labels.themeFrom}` };
  }
  return { code: PROBLEM_CODES.SYN001, message };
}
