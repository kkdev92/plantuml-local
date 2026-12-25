/** Exporting every diagram of a document or of a folder. */

import { Workspace, type ModuleBuilder, type OperationContext, type WorkspaceService } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { COMMANDS } from '../core/constants';
import { plainText } from '../core/messages';
import { findFileDiagrams, findPlantUmlBlocks, type PlantUmlBlock } from '../document/blocks';
import { OutputBuffer } from '../export/buffer';
import {
  MAX_BULK_DIAGRAMS,
  drawDocument,
  exportAll,
  planDocument,
  refuseSharedFiles,
  writeDocuments,
  type DrawnDocument,
  type ExportFormat,
  type ExportOutcome,
} from '../export/exporter';
import { MAX_DOCUMENTS, findDocuments, type FoundDocument } from '../export/folder';
import type { ExportLedger } from '../export/history';
import { hasStartLine } from '../core/shape';
import { lineAfterEdits, planReferenceEdits, unreadReferences, type ReferenceEdit } from '../export/references';
import { scanText } from '../export/replay';
import { ReadSnapshot } from '../includes/snapshot';
import type { RendererClient } from '../render/client';
import type { ThemePalettes } from '../render/palette';
import { ExportAllAndUpdateRefs, ExportAllSvg, ExportFolderPng, ExportFolderSvg, Settings } from './contracts';
import { activeDocument, diagramsOf, textOnDisk, withoutExtension, type ActiveDocument } from './documents';
import { announceExport, untrackedMessage } from './export';
import { exporterDeps } from './exporting';
import { notifyWith, refuseUntrusted, type NoticeAction } from './notices';
import { lazyPngPanel } from './png-panel';
import { Exports, Palettes, Renderer } from './services';
import { exportDirectory, type L10n, type SettingsReader } from './settings';
import { engineErrorMessage } from './words';

/**
 * Restates each engine error at the line it occupies once `edits` are
 * applied: references inserted above a failed block push it down, and a
 * reason naming the line the export read would point at the wrong one.
 */
function relocateEngineErrors(
  context: OperationContext,
  outcome: ExportOutcome,
  edits: readonly ReferenceEdit[]
): ExportOutcome {
  const failed = outcome.failed.map((failure) => {
    const blamed = failure.engineError;
    if (blamed === undefined || blamed.line === null) {
      return failure;
    }
    const line = lineAfterEdits(edits, blamed.line);
    return { ...failure, error: engineErrorMessage(context.l10n, blamed.message, line) };
  });
  return { ...outcome, failed };
}

/**
 * The bulk export with progress, shared by both Export All commands. Null
 * when replacing existing files is declined, and after saying so when the
 * document has more named diagrams than are exported at once.
 */
async function runBulkExport(
  context: OperationContext,
  renderer: RendererClient,
  palettes: ThemePalettes,
  settings: SettingsReader,
  exports: ExportLedger,
  workspace: WorkspaceService,
  document: ActiveDocument,
  directory: string
): Promise<ExportOutcome | null> {
  const blocks = diagramsOf(document.textDocument, document.text);
  // Part of a document is never exported as if it were the whole.
  if (blocks.filter((block) => block.name !== null).length > MAX_BULK_DIAGRAMS) {
    void context.notify.warn(
      plainText(
        context.l10n.t(
          '{0} has more than {1} named diagrams, too many to export at once. Export them one at a time instead.',
          workspace.relativePath(document.textDocument.uri),
          String(MAX_BULK_DIAGRAMS)
        )
      )
    );
    return null;
  }
  return context.progress.run({ title: context.l10n.t('Exporting diagrams…') }, (report) =>
    exportAll(
      exporterDeps(context, renderer, palettes, settings, exports, workspace, document.textDocument.uri, new ReadSnapshot(scanText)),
      document.path,
      directory,
      blocks,
      (done, total, name) => {
        report.report({
          message: plainText(`${name} (${String(done + 1)}/${String(total)})`),
          increment: total === 0 ? 0 : 100 / total,
        });
      }
    )
  );
}

/**
 * One summary notification for a bulk export, warnings when warranted.
 * `unnamedDiagrams` says how many of the unnamed are diagrams of PlantUML
 * files, which are named differently; `unnamedIn` is a document with one
 * of the unnamed; `unread` counts what could not be read ({@link unreadCounts}).
 */
async function reportOutcome(
  context: OperationContext,
  outcome: ExportOutcome,
  extra: readonly string[],
  forceWarn: boolean,
  unnamedDiagrams = 0,
  unnamedIn?: vscode.Uri,
  unread: readonly string[] = []
): Promise<void> {
  const messages: string[] = [];
  const exported = [...outcome.written, ...outcome.untracked];
  if (exported.length > 0) {
    messages.push(context.l10n.t('Diagrams exported: {0}', String(exported.length)));
  }
  // Count diagrams with formulas shown as text or missing images or diagrams.
  // The output gives the name of each one.
  const leftOut = [...exported, ...outcome.unchanged].filter((result) => (result.notes?.length ?? 0) > 0);
  if (leftOut.length > 0) {
    messages.push(
      context.l10n.t(
        'Diagrams exported with notation the bundled engine does not draw: {0}. See the Output panel for which.',
        String(leftOut.length)
      )
    );
    for (const result of leftOut) {
      context.logger.warn(context.l10n.t('Exported {0}: {1}', result.name, (result.notes ?? []).join(' ')));
    }
  }
  messages.push(...extra);
  if (outcome.unchanged.length > 0) {
    messages.push(context.l10n.t('Image files already up to date: {0}', String(outcome.unchanged.length)));
  }
  if (outcome.untracked.length > 0) {
    messages.push(
      context.l10n.t(
        "Exported files not recorded as their diagrams' exports: {0}. Exporting them again asks before overwriting them. See the Output panel for why.",
        String(outcome.untracked.length)
      )
    );
    for (const result of outcome.untracked) {
      context.logger.warn(untrackedMessage(context.l10n, result));
    }
  }
  if (outcome.kept > 0) {
    messages.push(context.l10n.t('Existing files kept: {0}', String(outcome.kept)));
  }
  if (outcome.stopped > 0) {
    messages.push(context.l10n.t('Diagrams not written because the export stopped: {0}', String(outcome.stopped)));
  }
  if (outcome.failed.length > 0) {
    messages.push(context.l10n.t('Diagrams that could not be exported: {0}. See the Output panel for the reasons.', String(outcome.failed.length)));
    for (const failure of outcome.failed) {
      context.logger.warn(context.l10n.t('Could not export {0}: {1}', failure.name, String(failure.error)));
    }
  }
  messages.push(...unread);
  // Naming is what keeps a file tied to its block across edits; a
  // positional name would move the moment a block is inserted above.
  const unnamedBlocks = outcome.unnamed - unnamedDiagrams;
  if (unnamedBlocks > 0) {
    messages.push(
      context.l10n.t(
        'Unnamed code blocks were not exported: {0}. Add a name after ```plantuml, for example: "```plantuml my-diagram".',
        String(unnamedBlocks)
      )
    );
  }
  if (unnamedDiagrams > 0) {
    messages.push(
      context.l10n.t(
        'Unnamed diagrams were not exported: {0}. Add a name to the start line, for example: "@startuml(id=my-diagram)".',
        String(unnamedDiagrams)
      )
    );
  }
  if (messages.length === 0) {
    await context.notify.info(context.l10n.t('No diagrams to export.'));
    return;
  }

  const summary = messages.join(' · ');
  context.logger.info(summary);
  const incomplete = outcome.failed.length > 0 || outcome.untracked.length > 0 || leftOut.length > 0 || unread.length > 0;
  await announceExport(
    context,
    summary,
    forceWarn || incomplete || outcome.unnamed > 0 || outcome.stopped > 0,
    [...exported, ...outcome.unchanged][0]?.path ?? undefined,
    incomplete,
    outcome.unnamed > 0 ? unnamedIn : undefined
  );
}

/** A document of a folder, and its diagrams. */
export interface FolderSource {
  uri: vscode.Uri;
  blocks: PlantUmlBlock[];
  /** A PlantUML file rather than a Markdown document. */
  plantUml: boolean;
}

/** How many diagrams of the PlantUML files among `sources` have no name. */
function unnamedDiagrams(sources: readonly FolderSource[]): number {
  return sources
    .filter((source) => source.plantUml)
    .reduce((sum, source) => sum + source.blocks.filter((block) => block.name === null).length, 0);
}

/**
 * The folder a command is for: the one the Explorer passes, or one picked
 * with the button `openLabel`. Null after saying why there is none.
 */
export async function chosenFolder(
  context: OperationContext,
  workspace: WorkspaceService,
  target: unknown,
  openLabel: string
): Promise<vscode.Uri | null> {
  // Anyone can run the command with anything, so only a URI is taken; one
  // that is not in the workspace is refused below.
  const passed =
    typeof target === 'object' && target !== null && typeof (target as { scheme?: unknown }).scheme === 'string'
      ? vscode.Uri.parse((target as vscode.Uri).toString())
      : undefined;
  const folder =
    passed ??
    (
      await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: workspace.folders()[0]?.uri as vscode.Uri | undefined,
        openLabel,
      })
    )?.[0];
  if (folder === undefined) {
    return null;
  }
  if (workspace.folderOf(folder) === undefined) {
    void context.notify.warn(context.l10n.t('Select a folder within the current workspace.'));
    return null;
  }
  return folder;
}

/**
 * The document at `uri` and its diagrams, with its unsaved edits when it is
 * open. A PlantUML file with no start line has none: it is lines for other
 * files to include.
 */
export async function readFolderSource(
  l10n: L10n,
  uri: vscode.Uri,
  plantUml: boolean
): Promise<FolderSource & { text: string; isDirty: boolean }> {
  const open = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === uri.toString());
  const text = open?.getText() ?? (await textOnDisk(l10n, uri));
  const name = withoutExtension(uri.path.slice(uri.path.lastIndexOf('/') + 1));
  const blocks = !plantUml ? findPlantUmlBlocks(text) : hasStartLine(text) ? findFileDiagrams(text, name) : [];
  return { uri, blocks, plantUml, text, isDirty: open?.isDirty ?? false };
}

/** Keep only the diagrams when collecting many documents. */
export async function folderSource(l10n: L10n, uri: vscode.Uri, plantUml: boolean): Promise<FolderSource> {
  const { blocks } = await readFolderSource(l10n, uri, plantUml);
  return { uri, blocks, plantUml };
}

/** A file or a folder under the one looked in that could not be read, and why. */
export interface Unread {
  uri: vscode.Uri;
  kind: 'file' | 'folder';
  error: unknown;
}

/**
 * Names in the Output panel what of a folder could not be read, and why,
 * and says how many files and folders that is, for the message about it.
 */
export function unreadCounts(context: OperationContext, workspace: WorkspaceService, unread: readonly Unread[]): string[] {
  const { l10n, logger } = context;
  for (const { uri, error } of unread) {
    logger.warn(l10n.t('{0} could not be read: {1}', workspace.relativePath(uri), error instanceof Error ? error.message : String(error)));
  }
  const folders = unread.filter(({ kind }) => kind === 'folder').length;
  const files = unread.length - folders;
  return [
    ...(files > 0 ? [l10n.t('Unreadable files: {0}', String(files))] : []),
    ...(folders > 0 ? [l10n.t('Unreadable folders: {0}', String(folders))] : []),
  ];
}

/**
 * The Markdown and PlantUML documents under `folder`, with or without
 * diagrams, and the folders in it that could not be read; null when there
 * are too many, undefined once cancelled.
 */
export async function folderFiles(
  folder: vscode.Uri,
  signal: AbortSignal
): Promise<{ documents: FoundDocument[]; unread: Unread[] } | null | undefined> {
  const unread: Unread[] = [];
  const documents = await findDocuments(
    {
      readDirectory: async (path) => vscode.workspace.fs.readDirectory(vscode.Uri.parse(path)),
      join: (path, name) => vscode.Uri.joinPath(vscode.Uri.parse(path), name).toString(),
      unread: (path, error) => {
        unread.push({ uri: vscode.Uri.parse(path), kind: 'folder', error });
      },
    },
    folder.toString(),
    () => signal.aborted
  );
  return signal.aborted ? undefined : documents === null ? null : { documents, unread };
}

/**
 * Collect the diagrams in the files under the same limits as folderFiles. A
 * file that cannot be read does not keep the others from being: it is told of.
 */
export async function folderDocuments(
  l10n: L10n,
  folder: vscode.Uri,
  signal: AbortSignal
): Promise<{ sources: FolderSource[]; unread: Unread[] } | null | undefined> {
  const found = await folderFiles(folder, signal);
  if (found === null || found === undefined) {
    return found;
  }
  const sources: FolderSource[] = [];
  const unread = [...found.unread];
  for (const document of found.documents) {
    if (signal.aborted) {
      return undefined;
    }
    const uri = vscode.Uri.parse(document.path);
    try {
      sources.push(await folderSource(l10n, uri, document.plantUml));
    } catch (error: unknown) {
      unread.push({ uri, kind: 'file', error });
    }
  }
  return signal.aborted ? undefined : { sources, unread };
}

/**
 * Applies planned reference edits as one WorkspaceEdit, so a single Undo
 * reverts every line the command touched.
 */
function applyReferenceEdits(
  document: vscode.TextDocument,
  edits: readonly ReferenceEdit[]
): Thenable<boolean> {
  // Inserted text is planned with bare newlines; match the document so a
  // CRLF file does not end up with mixed endings.
  const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const workspaceEdit = new vscode.WorkspaceEdit();
  for (const edit of edits) {
    const lineEnd = document.lineAt(edit.line).text.length;
    if (edit.kind === 'insert-after') {
      workspaceEdit.insert(
        document.uri,
        new vscode.Position(edit.line, lineEnd),
        edit.text.replace(/\n/g, eol)
      );
    } else {
      workspaceEdit.replace(
        document.uri,
        new vscode.Range(edit.line, 0, edit.line, lineEnd),
        edit.text
      );
    }
  }
  return vscode.workspace.applyEdit(workspaceEdit);
}

/** Declares the commands that export every diagram of a document. */
export function registerExportAll(module: ModuleBuilder): void {
  module.commands.handle(ExportAllSvg, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: async (
      context: OperationContext,
      _args,
      { renderer, palettes, settings, exports, workspace }
    ): Promise<void> => {
      const document = await activeDocument(context, workspace, true);
      if (document === null) {
        return;
      }

      const directory = exportDirectory(context, settings, document.textDocument.uri);
      if (directory === null) {
        return;
      }

      const outcome = await runBulkExport(context, renderer, palettes, settings, exports, workspace, document, directory);
      if (outcome === null) {
        return;
      }
      await reportOutcome(
        context,
        outcome,
        [],
        false,
        document.textDocument.languageId === 'plantuml' ? outcome.unnamed : 0,
        document.textDocument.uri
      );
    },
  });

  module.commands.handle(ExportAllAndUpdateRefs, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: async (
      context: OperationContext,
      _args,
      { renderer, palettes, settings, exports, workspace }
    ): Promise<void> => {
      const document = await activeDocument(context, workspace, false);
      if (document === null) {
        return;
      }

      const directory = exportDirectory(context, settings, document.textDocument.uri);
      if (directory === null) {
        return;
      }

      const outcome = await runBulkExport(context, renderer, palettes, settings, exports, workspace, document, directory);
      if (outcome === null) {
        return;
      }

      // The exports take time. If the document changed meanwhile, the files
      // no longer match its blocks and every line a reference would be
      // anchored to may have moved, so the references are left alone.
      if (document.textDocument.isClosed || document.textDocument.version !== document.version) {
        await reportOutcome(
          context,
          outcome,
          [context.l10n.t('Image links were not updated because the Markdown file changed during export. Export again to update them.')],
          true,
          0,
          document.textDocument.uri
        );
        return;
      }

      // Only names whose file holds the diagram, as the record of it says,
      // get a reference — a failed block must not gain a link to a file that
      // is stale or absent, nor a diagram exported without its record one to
      // a file the next export asks about. A change between this plan and
      // the edit makes VS Code refuse the edit.
      const exported = new Set([...outcome.written, ...outcome.unchanged].map((result) => result.name));
      const edits = planReferenceEdits(document.text, exported, directory);
      // A marked link the plan could not read was left as it is: said by
      // its line, as it is numbered once the edits are in.
      const unread = unreadReferences(document.text, exported, directory).map((line) => lineAfterEdits(edits, line + 1));

      const extra: string[] = [];
      let applyFailed = false;
      let reported = outcome;
      if (edits.length === 0) {
        if (exported.size > 0 && unread.length === 0) {
          extra.push(context.l10n.t('Image links are up to date'));
        }
      } else if (await applyReferenceEdits(document.textDocument, edits)) {
        const inserted = edits.filter((edit) => edit.kind === 'insert-after').length;
        const updated = edits.length - inserted;
        if (inserted > 0) {
          extra.push(context.l10n.t('Image links added: {0}', String(inserted)));
        }
        if (updated > 0) {
          extra.push(context.l10n.t('Image links updated: {0}', String(updated)));
        }
        reported = relocateEngineErrors(context, outcome, edits);
      } else {
        applyFailed = true;
        extra.push(context.l10n.t('Could not update the image links'));
      }
      if (unread.length > 0) {
        extra.push(
          context.l10n.t(
            'Image links that could not be read were left as they are (line {0}). Write each on one line, with nothing after it.',
            unread.join(', ')
          )
        );
      }

      await reportOutcome(context, reported, extra, applyFailed || unread.length > 0, 0, document.textDocument.uri);
    },
  });
}

/** Declares the commands that export every diagram under a folder. */
export function registerFolderExport(module: ModuleBuilder): void {
  /** Exports the named diagrams of the documents under a folder, as `format`. */
  const exportFolder =
    (format: ExportFormat) =>
    async (
      context: OperationContext,
      args: readonly unknown[],
      {
        renderer,
        palettes,
        settings,
        exports,
        workspace,
      }: {
        renderer: RendererClient;
        palettes: ThemePalettes;
        settings: SettingsReader;
        exports: ExportLedger;
        workspace: WorkspaceService;
      }
    ): Promise<void> => {
      // It reads files and writes them, so like the other exports it does
      // not run in an untrusted workspace.
      if (!vscode.workspace.isTrusted) {
        void refuseUntrusted(context);
        return;
      }
      const folder = await chosenFolder(context, workspace, args[0], context.l10n.t('Export Diagrams'));
      if (folder === null) {
        return;
      }
      const where = workspace.relativePath(folder);

      const found = await context.progress.run(
        { title: context.l10n.t('Looking for diagrams…'), cancellable: true },
        (_report, signal) => folderDocuments(context.l10n, folder, signal)
      );
      if (found === undefined) {
        return;
      }
      // Part of a folder is never exported as if it were the whole. Without a
      // folder, the command asks for one.
      const chooseFolder: NoticeAction = {
        title: context.l10n.t('Choose Folder…'),
        run: () => context.commands.execute(format === 'png' ? COMMANDS.EXPORT_FOLDER_PNG : COMMANDS.EXPORT_FOLDER_SVG),
      };
      if (found === null) {
        void notifyWith(
          context,
          'warn',
          context.l10n.t(
            '{0} has more than {1} Markdown and PlantUML files, too many to export at once. Choose a smaller folder.',
            where,
            String(MAX_DOCUMENTS)
          ),
          [chooseFolder]
        );
        return;
      }
      const sources = found.sources.filter((source) => source.blocks.length > 0);
      const named = sources.reduce((sum, source) => sum + source.blocks.filter((block) => block.name !== null).length, 0);
      if (named > MAX_BULK_DIAGRAMS) {
        void notifyWith(
          context,
          'warn',
          context.l10n.t(
            '{0} has more than {1} named diagrams, too many to export at once. Choose a smaller folder.',
            where,
            String(MAX_BULK_DIAGRAMS)
          ),
          [chooseFolder]
        );
        return;
      }
      const unnamedIn = sources.find((source) => source.blocks.some((block) => block.name === null))?.uri;
      const unread = unreadCounts(context, workspace, found.unread);
      if (named === 0) {
        const unnamed = sources.reduce((sum, source) => sum + source.blocks.length, 0);
        await reportOutcome(
          context,
          { written: [], unchanged: [], untracked: [], failed: [], unnamed, kept: 0, stopped: 0 },
          [],
          false,
          unnamedDiagrams(sources),
          unnamedIn,
          unread
        );
        return;
      }

      const planned: (FolderSource & { directory: string })[] = [];
      for (const source of sources) {
        const directory = exportDirectory(context, settings, source.uri);
        if (directory === null) {
          return;
        }
        planned.push({ ...source, directory });
      }

      // Asked before anything is drawn, with the documents it would write from.
      const documents = planned.map((source) => workspace.relativePath(source.uri));
      const listed = documents.slice(0, 20);
      if (documents.length > listed.length) {
        listed.push(context.l10n.t('…and {0} more', String(documents.length - listed.length)));
      }
      const answer = await context.notify.info(
        plainText(
          named === 1
            ? context.l10n.t('Export the named diagram in {0}?', where)
            : context.l10n.t('Export {0} named diagrams in {1}?', String(named), where)
        ),
        {
          modal: true,
          detail: [context.l10n.t('Source files: {0}', String(documents.length)), ...listed, ...unread].join('\n'),
          actions: [{ title: context.l10n.t('Export'), value: 'export' as const }],
        }
      );
      if (answer !== 'export') {
        return;
      }

      const outcome = await context.progress.run(
        { title: context.l10n.t('Exporting diagrams…'), cancellable: true },
        async (report, signal) => {
          // Every document of the folder is drawn from the same reads.
          const snapshot = new ReadSnapshot(scanText);
          const deps = exporterDeps(context, renderer, palettes, settings, exports, workspace, folder, snapshot);
          // Every document is planned before any diagram is drawn: diagrams
          // of different documents headed for one file are all refused.
          const plans = refuseSharedFiles(
            deps,
            planned.map((source) => ({
              ...planDocument(deps, source.uri.toString(), source.directory, source.blocks, format),
              uri: source.uri,
            }))
          );
          const drawn: DrawnDocument[] = [];
          // What is drawn waits here until it is written, and what is not
          // written is let go of however the export ends.
          const buffer = new OutputBuffer(deps);
          try {
            // One panel draws every PNG: opened at the first, closed after the last.
            const pngs = lazyPngPanel(context.l10n, context.l10n.t('Creating PNG images…'));
            // Closing the panel stops the export, as cancelling it does.
            const stopped = (): boolean => signal.aborted || pngs.closed();
            try {
              for (const [index, plan] of plans.entries()) {
                if (stopped()) {
                  break;
                }
                const document = workspace.relativePath(plan.uri);
                report.report({
                  message: plainText(`${document} (${String(index + 1)}/${String(plans.length)})`),
                  increment: 100 / plans.length,
                });
                const documentDeps = exporterDeps(context, renderer, palettes, settings, exports, workspace, plan.uri, snapshot);
                const result = await drawDocument(
                  { ...documentDeps, toPng: (svg, width, height, background) => pngs.draw(svg, width, height, background) },
                  buffer,
                  plan,
                  undefined,
                  stopped
                );
                // Several documents are exported, so what is said of each diagram names its own.
                const named = <T extends { readonly name: string }>(diagram: T): T => ({ ...diagram, name: `${document}: ${diagram.name}` });
                drawn.push({ ...result, drawings: result.drawings.map(named), failed: result.failed.map(named) });
              }
            } finally {
              pngs.dispose();
            }
            // Nothing is written once stopped before writing, and nothing more once cancelled during it.
            if (signal.aborted) {
              return undefined;
            }
            if (pngs.closed()) {
              return 'closed' as const;
            }
            return await writeDocuments(deps, buffer, drawn, () => signal.aborted);
          } finally {
            await buffer.dispose();
          }
        }
      );
      if (outcome === undefined || outcome === null) {
        return;
      }
      if (outcome === 'closed') {
        await context.notify.warn(context.l10n.t('PNG export stopped because its panel was closed.'));
        return;
      }
      await reportOutcome(context, outcome, [], false, unnamedDiagrams(sources), unnamedIn, unread);
    };

  module.commands.handle(ExportFolderSvg, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: exportFolder('svg'),
  });

  module.commands.handle(ExportFolderPng, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: exportFolder('png'),
  });
}
