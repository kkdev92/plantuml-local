/** The problems of each diagram, in the Problems panel. */

import { Localization, type ModuleBuilder } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG, DIAGNOSTICS_DEBOUNCE_MS, EXTENSION_ID, EXTENSION_NAME } from '../core/constants';
import { splitLines } from '../core/lines';
import { documentColumnOf } from '../core/positions';
import { hasStartLine } from '../core/shape';
import { errorMessage } from '../core/messages';
import { checkSource, renderProblems, type BlockProblem, type RenderOutcome } from '../diagnostics/problems';
import { failedDependencies } from '../includes/drawings';
import { changeTo } from '../includes/tracking';
import type { Render } from '../render/memo';
import { Settings } from './contracts';
import { diagramsOf, isDiagramFile } from './documents';
import { IncludeWatch, Palettes, Renders, Viewers } from './services';
import { isDark } from './settings';
import { problemLabels } from './words';

/**
 * A problem as the Problems panel shows it. The engine names lines, not
 * columns, so the whole line is underlined, from its first character past
 * the quote markers and indentation of the block's container.
 */
function toDiagnostic(problem: BlockProblem, lines: readonly string[], container: string, sourceLine?: string): vscode.Diagnostic {
  const text = lines[problem.line] ?? '';
  const inside = documentColumnOf(text, container, 0, sourceLine);
  const rest = text.slice(inside);
  const start = inside + rest.length - rest.trimStart().length;
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(problem.line, start, problem.line, Math.max(start, text.length)),
    problem.message,
    problem.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning
  );
  diagnostic.code = problem.code;
  diagnostic.source = EXTENSION_NAME;
  if (problem.related !== undefined) {
    // The line of the included file the error is in, to open from the
    // problem. The engine names no column there either.
    const { file, line, message } = problem.related;
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(new vscode.Location(vscode.Uri.file(file), new vscode.Range(line, 0, line, 0)), message),
    ];
  }
  return diagnostic;
}

/** Declares what checks the diagrams of the open documents and shows their problems. */
export function registerDiagnostics(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.diagnostics',
    inject: {
      renders: Renders,
      palettes: Palettes,
      settings: Settings.token,
      l10n: Localization,
      watch: IncludeWatch,
      viewers: Viewers,
    },
    bind: ({ registrations, logger }, { renders, palettes, settings, l10n, watch, viewers }): undefined => {
      // Puts the problems of the diagrams in open Markdown and PlantUML
      // documents in the Problems panel, whether or not a preview is open.
      // Renders are shared with the previews, so a document shown in one is
      // drawn once, unless it includes local files: those renders are not
      // kept, as the files may change. What the checks of a document ask
      // for is held for it while it is open, so that an edit draws only
      // the diagrams it changed, however many the document has.
      const collection = registrations.own(vscode.languages.createDiagnosticCollection(EXTENSION_ID));
      const labels = problemLabels(l10n);
      const timers = new Map<string, NodeJS.Timeout>();
      // Even reopening the same path cannot reuse a check's identity.
      const generations = new Map<string, symbol>();
      // Files changed while a check was still discovering its dependencies.
      const checking = new Map<string, Map<string, boolean>>();

      const enabled = (document: vscode.TextDocument): boolean =>
        settings.read({ resource: document.uri }).values[CONFIG.DIAGNOSTICS_ENABLED] !== false;

      /** Document → what the local includes of its diagrams looked at, when last checked. */
      const dependencies = new Map<string, readonly string[]>();

      const outcomeOf = async (
        source: string,
        document: vscode.Uri,
        draw: Render
      ): Promise<{ outcome: RenderOutcome; read: readonly string[] }> => {
        try {
          const dark = await palettes.resolve(source, isDark(settings.read().values[CONFIG.THEME]));
          const { svg, failedIncludes, dependencies: read, log } = await draw(source, dark, document.toString());
          return { outcome: { svg, failedIncludes, requests: log?.requests ?? [] }, read };
        } catch (error: unknown) {
          return { outcome: { error: error instanceof Error ? error.message : String(error) }, read: failedDependencies(error) };
        }
      };

      const diagnose = async (document: vscode.TextDocument, generation: symbol, changed: ReadonlyMap<string, boolean>): Promise<void> => {
        const key = document.uri.toString();
        const text = document.getText();
        const lines = splitLines(text);
        const found: vscode.Diagnostic[] = [];
        const reads: string[] = [];
        // A PlantUML file with no start line is lines to include, not a
        // diagram, unless its viewer is open: that draws it as one.
        const diagrams = diagramsOf(document, text).filter(
          (block) => document.languageId !== 'plantuml' || viewers.shows(document.uri) || hasStartLine(block.source)
        );
        const hold = renders.hold(key);
        for (const block of diagrams) {
          const check = checkSource(block, labels);
          const problems = [...check.problems];
          if (check.render !== null) {
            const { outcome, read } = await outcomeOf(check.render, document.uri, hold.render);
            if (generations.get(key) !== generation) {
              return;
            }
            reads.push(...read);
            problems.push(...renderProblems(block, check, outcome, labels));
          }
          if (problems.length > 0) {
            const source = splitLines(block.source);
            for (const problem of problems) {
              found.push(toDiagnostic(problem, lines, block.container, source[problem.line - block.sourceLine]));
            }
          }
        }
        if (generations.get(key) === generation) {
          if (changeTo(reads, changed) !== 'none') {
            schedule(document, 0);
            return;
          }
          hold.finish();
          collection.set(document.uri, found);
          if (reads.length > 0) {
            dependencies.set(key, reads);
          } else {
            dependencies.delete(key);
          }
        }
      };

      const schedule = (document: vscode.TextDocument, delay: number): void => {
        if (!isDiagramFile(document)) {
          return;
        }
        const key = document.uri.toString();
        clearTimeout(timers.get(key));
        const generation = Symbol();
        generations.set(key, generation);
        checking.delete(key);
        if (!enabled(document)) {
          timers.delete(key);
          collection.delete(document.uri);
          renders.release(key);
          return;
        }
        timers.set(
          key,
          setTimeout(() => {
            timers.delete(key);
            const changed = new Map<string, boolean>();
            checking.set(key, changed);
            diagnose(document, generation, changed).catch((error: unknown) => {
              logger.warn(l10n.t('Could not check the diagrams in {0}: {1}', key, errorMessage(error instanceof Error ? error.message : String(error), l10n)));
            }).finally(() => {
              if (checking.get(key) === changed) {
                checking.delete(key);
              }
            });
          }, delay)
        );
      };

      const forget = (document: vscode.TextDocument): void => {
        const key = document.uri.toString();
        clearTimeout(timers.get(key));
        timers.delete(key);
        generations.delete(key);
        checking.delete(key);
        collection.delete(document.uri);
        dependencies.delete(key);
        renders.release(key);
      };

      registrations.own(
        vscode.workspace.onDidOpenTextDocument((document) => {
          schedule(document, 0);
        })
      );
      // A document whose diagrams include a file that changed is checked again.
      registrations.own(
        watch.onDidChange((changes) => {
          for (const changed of checking.values()) {
            for (const [path, saved] of changes) {
              changed.set(path, saved || changed.get(path) === true);
            }
          }
          for (const [key, read] of dependencies) {
            if (changeTo(read, changes) === 'none') {
              continue;
            }
            const document = vscode.workspace.textDocuments.find((open) => open.uri.toString() === key);
            if (document !== undefined) {
              schedule(document, 0);
            }
          }
        })
      );
      registrations.own(
        vscode.workspace.onDidChangeTextDocument((event) => {
          if (event.contentChanges.length === 0 || !isDiagramFile(event.document)) {
            return;
          }
          // What was found describes text that is gone; it must not stay up
          // until the next check finishes.
          collection.delete(event.document.uri);
          schedule(event.document, DIAGNOSTICS_DEBOUNCE_MS);
        })
      );
      registrations.own(vscode.workspace.onDidCloseTextDocument(forget));
      // A PlantUML file with no start line is checked while its viewer is open.
      registrations.own(
        viewers.onDidChangeShown((uri) => {
          const document = vscode.workspace.textDocuments.find((open) => open.uri.toString() === uri.toString());
          if (document !== undefined) {
            schedule(document, 0);
          }
        })
      );
      const checkAll = (): void => {
        for (const document of vscode.workspace.textDocuments) {
          schedule(document, 0);
        }
      };
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          // The search folders decide which files local includes read, and
          // the size limit which diagrams the engine draws.
          if (
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.DIAGNOSTICS_ENABLED}`) ||
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.INCLUDE_PATHS}`) ||
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.MAX_SVG_SIZE}`)
          ) {
            checkAll();
          }
        })
      );
      // Local includes are read from now on, or from other folders.
      registrations.own(vscode.workspace.onDidGrantWorkspaceTrust(checkAll));
      registrations.own(vscode.workspace.onDidChangeWorkspaceFolders(checkAll));
      checkAll();

      registrations.defer(() => {
        generations.clear();
        checking.clear();
        for (const timer of timers.values()) {
          clearTimeout(timer);
        }
      });
      return undefined;
    },
  });
}
