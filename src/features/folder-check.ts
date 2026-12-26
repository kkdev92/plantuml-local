/** The command that checks the diagrams of every document under a folder. */

import { Workspace, type ModuleBuilder, type OperationContext, type WorkspaceService } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG } from '../core/constants';
import { plainText } from '../core/messages';
import type { DrawnInputs } from '../core/types';
import { checkDiagrams, type FolderCheck, type FoundProblem } from '../diagnostics/folder-check';
import { MAX_BULK_DIAGRAMS } from '../export/exporter';
import { MAX_DOCUMENTS } from '../export/folder';
import { recheckInputs } from '../export/recheck';
import { scanText } from '../export/replay';
import type { ThemePalettes } from '../render/palette';
import { readingNow, type Renderer as DiagramRenderer } from '../includes/host';
import { ReadSnapshot } from '../includes/snapshot';
import { chosenFolder, folderDocuments, folderSource, unreadCounts, type FolderSource } from './bulk-export';
import { CheckFolderDiagrams, Settings } from './contracts';
import { notifyWith, outputButton, type NoticeAction } from './notices';
import { drawWith, Palettes, Renderer } from './services';
import { includePathsOf, isDark, type SettingsReader } from './settings';
import { problemLabels } from './words';

/** How many of the files that were not checked the output channel names. */
const NAMED_FILES = 20;

/** What a check found, in a line: for its message and for the output channel. `unread` counts what could not be read. */
function summaryOf(context: OperationContext, where: string, found: FolderCheck, fragments: number, unread: readonly string[]): string {
  const { l10n } = context;
  const parts = [l10n.t('Diagrams checked in {0}: {1}', where, String(found.checked))];
  if (found.failing > 0) {
    parts.push(l10n.t('With errors: {0}', String(found.failing)));
  }
  if (found.warned > 0) {
    parts.push(l10n.t('With warnings: {0}', String(found.warned)));
  }
  if (found.checked < found.total) {
    parts.push(l10n.t('Not checked because the check was stopped: {0}', String(found.total - found.checked)));
  } else if (found.checked > 0 && found.problems.length === 0) {
    parts.push(l10n.t('No problems found'));
  }
  if (fragments > 0) {
    parts.push(l10n.t('PlantUML files with no start line, not checked on their own: {0}', String(fragments)));
  }
  parts.push(...unread);
  return parts.join(' · ');
}

/**
 * A problem as the output channel has it: the path of its file with its
 * line as `path(line)`, which the Output panel makes a link of for a file
 * of the workspace, then what the Problems panel would say; and the same
 * for the place in an included file the problem is in.
 */
function problemLine(context: OperationContext, problem: FoundProblem): string {
  const { l10n } = context;
  const place = (file: string, line: number): string => `${file}(${String(line + 1)})`;
  const severity = problem.severity === 'error' ? l10n.t('Error') : l10n.t('Warning');
  const words = `${place(vscode.Uri.parse(problem.document).fsPath, problem.line)}: ${severity}: ${problem.message} [${problem.code}]`;
  return problem.related === undefined
    ? words
    : `${words} ${place(problem.related.file, problem.related.line)}: ${problem.related.message}`;
}

/** Writes what a check found to the output channel: each problem, the files that were not checked, and `summary`. */
function logCheck(
  context: OperationContext,
  workspace: WorkspaceService,
  where: string,
  found: FolderCheck,
  fragments: readonly vscode.Uri[],
  summary: string
): void {
  const { l10n, logger } = context;
  if (found.problems.length > 0) {
    const groups = new Map<string, { first: FoundProblem; count: number }>();
    for (const problem of found.problems) {
      const key = JSON.stringify([problem.code, problem.message]);
      const group = groups.get(key) ?? { first: problem, count: 0 };
      group.count += 1;
      groups.set(key, group);
    }
    for (const { first, count } of [...groups.values()].sort((a, b) => b.count - a.count)) {
      if (count > 1) {
        logger.info(l10n.t('{0} occurrences, first at {1}', String(count), problemLine(context, first)));
      }
    }
    logger.info(l10n.t('Problems of the diagrams in {0}:', where));
    for (const problem of found.problems) {
      logger.info(problemLine(context, problem));
    }
  }
  if (fragments.length > 0) {
    const named = fragments.slice(0, NAMED_FILES).map((uri) => workspace.relativePath(uri));
    if (fragments.length > named.length) {
      named.push(l10n.t('…and {0} more', String(fragments.length - named.length)));
    }
    logger.info(
      l10n.t('PlantUML files with no start line are not checked on their own, as lines for other files to include: {0}.', named.join(', '))
    );
  }
  logger.info(summary);
}

/**
 * Lists the problems a check found, and goes to the line of the one
 * picked. The line is that of the diagrams as they were checked: when
 * those of the file have changed since, it is gone to all the same, with a
 * word that the problem may have moved.
 */
async function goToProblem(
  context: OperationContext,
  workspace: WorkspaceService,
  where: string,
  sources: readonly FolderSource[],
  found: FolderCheck
): Promise<void> {
  const { l10n } = context;
  const picked = await context.ask.one(
    found.problems.map((problem) => ({
      label: `$(${problem.severity === 'error' ? 'error' : 'warning'}) ${workspace.relativePath(vscode.Uri.parse(problem.document))}:${String(problem.line + 1)}`,
      description: problem.code,
      detail: problem.message,
      problem,
    })),
    {
      title: l10n.t('Problems of the diagrams in {0}', where),
      placeHolder: l10n.t('Select a problem to go to its line'),
      matchOnDescription: true,
      matchOnDetail: true,
    }
  );
  if (picked === undefined) {
    return;
  }
  const { document, line } = picked.problem;
  const uri = vscode.Uri.parse(document);
  const checked = sources.find((source) => source.uri.toString() === document);
  const now = checked === undefined ? null : await folderSource(l10n, uri, checked.plantUml).catch(() => null);
  const changed = now === null || JSON.stringify(now.blocks) !== JSON.stringify(checked?.blocks);
  try {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { selection: new vscode.Range(line, 0, line, 0) });
  } catch (error: unknown) {
    // A file that is no longer there has changed: said below.
    if (!changed) {
      throw error;
    }
  }
  if (changed) {
    void context.notify.warn(
      plainText(
        l10n.t(
          '{0} changed after its diagrams were checked, so the problem may be on another line now. Check the folder again.',
          workspace.relativePath(uri)
        )
      )
    );
  }
}

/** Only a read observed in this run counts. Never infer a dependency from a directive. */
interface IncludeUse {
  file: string;
  document: string;
  line: number;
  name: string | null;
  inputs: DrawnInputs;
}

async function showUses(
  context: OperationContext,
  workspace: WorkspaceService,
  settings: SettingsReader,
  sources: readonly FolderSource[],
  uses: IncludeUse[],
  summary: string
): Promise<void> {
  const { l10n } = context;
  const picked = await context.ask.one(
    uses.sort((a, b) => a.file.localeCompare(b.file)).map((use) => ({
      label: workspace.relativePath(vscode.Uri.file(use.file)),
      description: `${workspace.relativePath(vscode.Uri.parse(use.document))}:${String(use.line + 1)}`,
      detail: use.name ?? l10n.t('line {0}', String(use.line + 1)),
      use,
    })),
    {
      title: summary,
      placeHolder: l10n.t('Files read during this check only. Select a row to go to the diagram.'),
      matchOnDescription: true,
      matchOnDetail: true,
    }
  );
  if (picked === undefined) {
    return;
  }
  const { document, line, inputs } = picked.use;
  const uri = vscode.Uri.parse(document);
  const checked = sources.find((source) => source.uri.toString() === document);
  const now = checked === undefined ? null : await folderSource(l10n, uri, checked.plantUml).catch(() => null);
  if (now === null || JSON.stringify(now.blocks) !== JSON.stringify(checked?.blocks)) {
    void context.notify.warn(l10n.t('The diagram or its included files changed. Check the folder again.'));
    return;
  }
  // Repeat only the selected diagram's requests, including the places tried before a match.
  const reading = await readingNow(uri, { includePaths: (each) => includePathsOf(settings, each) });
  const changes = await recheckInputs({ ...inputs, source: null }, null, reading.access, reading.openText);
  if (changes.length > 0) {
    void context.notify.warn(l10n.t('The diagram or its included files changed. Check the folder again.'));
    return;
  }
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { selection: new vscode.Range(line, 0, line, 0) });
}

/** Declares the command that checks every diagram under a folder. */
export function registerFolderCheck(module: ModuleBuilder): void {
  module.commands.handle(CheckFolderDiagrams, {
    inject: { renderer: Renderer, palettes: Palettes, settings: Settings.token, workspace: Workspace },
    execute: async (context: OperationContext, args, { renderer, palettes, settings, workspace }): Promise<void> => {
      const { l10n } = context;
      // It reads the files of the folder and what their diagrams include:
      // only in a workspace trusted to have its files read.
      if (!vscode.workspace.isTrusted) {
        await notifyWith(
          context,
          'warn',
          l10n.t('Checking the diagrams of a folder is unavailable in Restricted Mode. Trust this workspace to check them.'),
          [{ title: l10n.t('Manage Workspace Trust'), run: (): Promise<unknown> => context.commands.execute('workbench.trust.manage') }]
        );
        return;
      }
      const folder = await chosenFolder(context, workspace, args[0], l10n.t('Check Diagrams'));
      if (folder === null) {
        return;
      }
      const where = workspace.relativePath(folder);

      const looked = await context.progress.run(
        { title: l10n.t('Looking for diagrams…'), cancellable: true },
        (_report, signal) => folderDocuments(l10n, folder, signal)
      );
      if (looked === undefined) {
        return;
      }
      // Part of a folder is never checked as if it were the whole. Without a
      // folder, the command asks for one.
      const chooseFolder: NoticeAction = {
        title: l10n.t('Choose Folder…'),
        run: () => context.commands.execute(CheckFolderDiagrams.descriptor.id),
      };
      if (looked === null) {
        void notifyWith(
          context,
          'warn',
          l10n.t(
            '{0} has more than {1} Markdown and PlantUML files, too many to check at once. Choose a smaller folder.',
            where,
            String(MAX_DOCUMENTS)
          ),
          [chooseFolder]
        );
        return;
      }
      const documents = looked.sources;
      // A PlantUML file has no diagram when it has no start line: it is
      // checked where it is included, as the Problems panel does.
      const hasFragments = documents.some((source) => source.plantUml && source.blocks.length === 0);
      // Every diagram is checked, named or not.
      const total = documents.reduce((sum, source) => sum + source.blocks.length, 0);
      if (total > MAX_BULK_DIAGRAMS) {
        void notifyWith(
          context,
          'warn',
          l10n.t('{0} has more than {1} diagrams, too many to check at once. Choose a smaller folder.', where, String(MAX_BULK_DIAGRAMS)),
          [chooseFolder]
        );
        return;
      }
      const unread = unreadCounts(context, workspace, looked.unread);
      if (total === 0 && !hasFragments && unread.length === 0) {
        void context.notify.info(plainText(l10n.t('No diagrams to check in {0}.', where)));
        return;
      }

      const result = await checkFolderSources(context, workspace, settings, renderer, palettes, where, documents, unread);
      if (result.warn || hasFragments) {
        result.actions.push(outputButton(context));
      }
      await notifyWith(context, result.warn ? 'warn' : 'info', result.summary, result.actions);
    },
  });
}

/** Results of one read-only check, with navigation bound to that run. */
export interface DiagramReview {
  summary: string;
  actions: NoticeAction[];
  warn: boolean;
}

export async function checkFolderSources(
  context: OperationContext,
  workspace: WorkspaceService,
  settings: SettingsReader,
  renderer: DiagramRenderer,
  palettes: ThemePalettes,
  where: string,
  documents: FolderSource[],
  unread: readonly string[] = []
): Promise<DiagramReview> {
  const { l10n } = context;
  const sources = documents.filter((source) => source.blocks.length > 0);
  const fragments = documents.filter((source) => source.plantUml && source.blocks.length === 0).map((source) => source.uri);
  const uses: IncludeUse[] = [];
  const found = await context.progress.run({ title: l10n.t('Checking diagrams…'), cancellable: true }, (report, signal) => {
    // Every diagram of the folder is drawn from the same reads, and
    // apart from the previews: nothing drawn here is kept or followed.
    const draw = drawWith(renderer, settings, l10n, undefined, new ReadSnapshot(scanText));
    return checkDiagrams(
      {
        labels: problemLabels(l10n),
        // In the palette the Problems panel draws in.
        draw: async (source, document, block) => {
          const theme = settings.read().values[CONFIG.THEME];
          const dark = await palettes.resolve(source, isDark(theme === 'light' || theme === 'dark' ? theme : 'auto'));
          const { svg, failedIncludes, log, inputs } = await draw(source, dark, document);
          if (inputs !== undefined && log !== undefined) {
            const read = new Set<string>();
            for (const { state, file } of log.requests) {
              if (state === 'read' && file !== undefined && !read.has(file)) {
                read.add(file);
                uses.push({ file, document, line: block.openLine, name: block.name, inputs });
              }
            }
          }
          return { svg, failedIncludes, requests: log?.requests ?? [] };
        },
        stopped: () => signal.aborted,
        progress: (document, done, total) => {
          report.report({
            message: plainText(`${workspace.relativePath(vscode.Uri.parse(document))} (${String(done + 1)}/${String(total)})`),
            increment: 100 / total,
          });
        },
      },
      sources.map((source) => ({ document: source.uri.toString(), blocks: source.blocks }))
    );
  });

  const summary = summaryOf(context, where, found, fragments.length, unread);
  logCheck(context, workspace, where, found, fragments, summary);
  // A message, not the list at once: the check may end while something
  // else is being typed, and a list would take the keys.
  const actions: NoticeAction[] = [];
  if (found.problems.length > 0) {
    actions.push({
      title: l10n.t('Go to Problem…'),
      run: (): Promise<void> => goToProblem(context, workspace, where, sources, found),
    });
  }
  if (uses.length > 0) {
    actions.push({
      title: l10n.t('Diagrams by Include…'),
      run: () => showUses(context, workspace, settings, sources, uses, summary),
    });
  }
  return { summary, actions, warn: found.problems.length > 0 || found.checked < found.total || unread.length > 0 };
}
