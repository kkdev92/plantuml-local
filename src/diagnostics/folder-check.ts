/**
 * Checks the diagrams of several documents, open or not, as the Problems
 * panel checks those of an open one (src/diagnostics/problems.ts): one
 * after another, in the order given, without touching the panel.
 *
 * A check that is stopped asks for no further diagram. The one being drawn
 * then is finished and counted: the renderer draws one diagram at a time
 * and a drawing under way is not taken back.
 *
 * This module has no dependency on the `vscode` module, so it is
 * unit-testable.
 */

import type { PlantUmlBlock } from '../document/blocks';
import { checkSource, renderProblems, type BlockProblem, type ProblemLabels, type RenderOutcome } from './problems';

/** A document and its diagrams, as read when the check began. */
export interface DocumentToCheck {
  /** The document's URI. */
  document: string;
  blocks: readonly PlantUmlBlock[];
}

/** A problem of a diagram, and the document it is in. */
export interface FoundProblem extends BlockProblem {
  document: string;
}

export interface FolderCheck {
  /** The diagrams there were to check. */
  total: number;
  /** Those checked: all of them, unless the check was stopped. */
  checked: number;
  /** The diagrams checked that have an error. */
  failing: number;
  /** The diagrams checked that have warnings and no error. */
  warned: number;
  /** In the order of the documents, and of the diagrams in each. */
  problems: FoundProblem[];
}

export interface FolderCheckDeps {
  labels: ProblemLabels;
  /** Draws `source`, written in `document`: the engine's SVG, or the error it threw. */
  draw(source: string, document: string, block: PlantUmlBlock): Promise<RenderOutcome>;
  /** Whether the check was stopped: asked before each diagram. */
  stopped?(): boolean;
  /** Told before each diagram: its document, and how many of the `total` are done. */
  progress?(document: string, done: number, total: number): void;
}

export async function checkDiagrams(deps: FolderCheckDeps, documents: readonly DocumentToCheck[]): Promise<FolderCheck> {
  const found: FolderCheck = {
    total: documents.reduce((sum, { blocks }) => sum + blocks.length, 0),
    checked: 0,
    failing: 0,
    warned: 0,
    problems: [],
  };
  for (const { document, blocks } of documents) {
    for (const block of blocks) {
      if (deps.stopped?.() === true) {
        return found;
      }
      deps.progress?.(document, found.checked, found.total);
      const check = checkSource(block, deps.labels);
      const problems: BlockProblem[] = [...check.problems];
      if (check.render !== null) {
        const outcome = await deps
          .draw(check.render, document, block)
          .catch((error: unknown): RenderOutcome => ({ error: error instanceof Error ? error.message : String(error) }));
        problems.push(...renderProblems(block, check, outcome, deps.labels));
      }
      found.checked += 1;
      if (problems.some((problem) => problem.severity === 'error')) {
        found.failing += 1;
      } else if (problems.length > 0) {
        found.warned += 1;
      }
      found.problems.push(...problems.map((problem) => ({ ...problem, document })));
    }
  }
  return found;
}
