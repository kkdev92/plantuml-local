/** Exporting a diagram as an SVG or a PNG file, and copying its SVG: the commands, the lenses' actions and the editor's menu. */

import {
  Commands,
  Workspace,
  type ModuleBuilder,
  type OperationContext,
  type WorkspaceService,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { COMMANDS, CONFIG, CONTEXT_KEYS } from '../core/constants';
import { plainText } from '../core/messages';
import { blockAtLine, cachedBlocks, isValidBlockName, type PlantUmlBlock } from '../document/blocks';
import { exportOne, prepareSvg, type ExportFormat, type ExporterDeps, type ExportResult } from '../export/exporter';
import { artifactKey, type ArtifactKey, type ExportLedger } from '../export/history';
import { scanText } from '../export/replay';
import { diagramTarget, targetBlock } from '../language/code-lens';
import { ReadSnapshot } from '../includes/snapshot';
import type { RendererClient } from '../render/client';
import type { ThemePalettes } from '../render/palette';
import { CopySvgText, ExportPng, ExportSvg, RunDiagramAction, Settings } from './contracts';
import {
  activeDocument,
  diagramAtCursor,
  diagramsNow,
  diagramsOf,
  exportTarget,
  isDiagramFile,
  outputCandidates,
  pickDocument,
  type ActiveDocument,
} from './documents';
import { exporterDeps } from './exporting';
import { explorerButton, notifyWith, outputButton, problemsButton, settingsButton, type NoticeAction } from './notices';
import { Exports, Palettes, Renderer, Viewers } from './services';
import { exportDirectory, type L10n, type SettingsReader } from './settings';

/** Prompts for a file name for a block that does not carry one. */
async function askForName(context: OperationContext, format: ExportFormat): Promise<string | null> {
  const name = await context.ask.text({
    prompt: plainText(
      format === 'svg'
        ? context.l10n.t('File name for the exported SVG (without .svg)')
        : context.l10n.t('File name for the exported PNG (without .png)')
    ),
    placeHolder: 'my-diagram',
    validate: (value: string) =>
      isValidBlockName(value)
        ? undefined
        : context.l10n.t(
            'Use 1–128 letters (A–Z, a–z), digits, hyphens, or underscores. Reserved file names such as CON are not allowed.'
          ),
  });
  return name ?? null;
}

/**
 * Why a diagram exported was not recorded as the export of its file, for
 * the Output panel: exporting it again asks before overwriting the file.
 */
export function untrackedMessage(l10n: L10n, result: ExportResult): string {
  switch (result.untracked) {
    case 'full':
      return l10n.t(
        'Exported {0} without recording it: the export history of this workspace is full. Exporting the diagram again asks before overwriting the file.',
        result.name
      );
    case 'later-version':
      return l10n.t(
        'Exported {0} without recording it: a later version of PlantUML Local keeps the export history of this workspace. Exporting the diagram again asks before overwriting the file.',
        result.name
      );
    default:
      return l10n.t(
        'Exported {0}, but could not save the record of it. Exporting the diagram again asks before overwriting the file.',
        result.name
      );
  }
}

/**
 * A button that asks for a name for the first diagram without one in the
 * document at `uri`, as its light bulb does, with the document open at the
 * line the name goes on. The diagram is looked for when the button is
 * pressed, in the text as it is then.
 */
function nameButton(context: OperationContext, uri: vscode.Uri): NoticeAction {
  return {
    title: context.l10n.t('Name Diagram…'),
    run: async (): Promise<void> => {
      const document = await vscode.workspace.openTextDocument(uri);
      const block = diagramsOf(document, document.getText()).find((candidate) => candidate.name === null);
      const start = new vscode.Position(block?.openLine ?? 0, 0);
      await vscode.window.showTextDocument(document, { selection: new vscode.Range(start, start) });
      if (block !== undefined) {
        await context.commands.execute(COMMANDS.ASSIGN_DIAGRAM_NAME, document.uri.toString(), block.openLine, document.version);
      }
    },
  };
}

/**
 * Shows how an export went, with a button that selects `written`, a file
 * it wrote, in the Explorer view; with `failed`, one that shows the output
 * channel the failures were written to; and with `unnamed`, a document
 * when nothing was written, one that names a diagram skipped for want of a
 * name.
 */
export async function announceExport(
  context: OperationContext,
  message: string,
  warn: boolean,
  written: string | undefined,
  failed = false,
  unnamed?: vscode.Uri
): Promise<void> {
  const actions: NoticeAction[] = [];
  if (written !== undefined) {
    actions.push(explorerButton(context, vscode.Uri.parse(written)));
  }
  if (failed) {
    actions.push(outputButton(context));
  }
  // A written file's button already shows the message in full; a third
  // button would crowd the notification.
  if (unnamed !== undefined && written === undefined) {
    actions.push(nameButton(context, unnamed));
  }
  await notifyWith(context, warn ? 'warn' : 'info', message, actions);
}

interface ExportServices {
  renderer: RendererClient;
  palettes: ThemePalettes;
  settings: SettingsReader;
  exports: ExportLedger;
  workspace: WorkspaceService;
}

export async function exportBlock(
  format: ExportFormat, context: OperationContext, { renderer, palettes, settings, exports, workspace }: ExportServices,
  document: ActiveDocument, block: PlantUmlBlock, blocks: PlantUmlBlock[]
): Promise<void> {
  // A name that cannot be a file name is treated as no name at all:
  // the block says `../evil` or `my diagram`, and the prompt — which
  // validates — is where a usable one comes from. The exporter
  // refuses it regardless; this is what makes the refusal actionable.
  const declared = block.name !== null && isValidBlockName(block.name) ? block.name : null;
  const name = declared ?? (await askForName(context, format));
  if (name === null) {
    return;
  }

  const directory = exportDirectory(context, settings, document.textDocument.uri);
  if (directory === null) {
    return;
  }

  /** What an export of the diagram goes by, each export reading the files it includes afresh. */
  const depsOf = (): ExporterDeps =>
    exporterDeps(context, renderer, palettes, settings, exports, workspace, document.textDocument.uri, new ReadSnapshot(scanText));
  const deps = depsOf();
  // How the export went; a failure comes with the way on that suits it.
  const report = async (result: ExportResult | null, as: ExportFormat): Promise<void> => {
    if (result === null) {
      return;
    }
    if (result.error === null) {
      // What the drawing was written without, if anything, is said with it.
      const notes = result.notes ?? [];
      // The file as the Explorer names it, rather than its encoded URI.
      const written = workspace.relativePath(vscode.Uri.parse(String(result.path)));
      if (result.untracked !== undefined) {
        context.logger.warn(untrackedMessage(context.l10n, result));
      }
      const said = (file: string): string =>
        result.unchanged === true
          ? context.l10n.t('{0} already holds this diagram, so it was left as it is.', file)
          : result.untracked !== undefined
            ? context.l10n.t(
                "Exported to {0}, but not recorded as this diagram's export, so exporting it again asks before overwriting the file. See the Output panel for why.",
                file
              )
            : context.l10n.t('Exported to {0}', file);
      context.logger.info([said(String(result.path)), ...notes].join(' '));
      await announceExport(
        context,
        [said(written), ...notes].join(' '),
        notes.length > 0 || result.untracked !== undefined,
        result.path ?? undefined,
        result.untracked !== undefined
      );
      return;
    }
    const message = context.l10n.t('Could not export the diagram: {0}', result.error);
    context.logger.warn(message);
    const actions: NoticeAction[] = [];
    if (result.cause === 'source') {
      actions.push(problemsOrOutput(context, settings, document));
    } else if (result.cause === 'png') {
      if (result.fitsAt !== undefined) {
        actions.push(settingsButton(context, CONFIG.EXPORT_PNG_SCALE));
      }
      actions.push({
        title: context.l10n.t('Export as SVG'),
        run: async () => report(await exportOne(depsOf(), document.path, directory, block, name, 'svg', blocks), 'svg'),
      });
    } else if (result.cause === 'file') {
      actions.push(explorerButton(context, vscode.Uri.parse(deps.resolve(document.path, `${directory}/${name}.${as}`)), true));
    } else {
      actions.push(outputButton(context));
    }
    await notifyWith(context, 'error', message, actions);
  };
  await report(
    format === 'svg'
      ? await exportOne(deps, document.path, directory, block, name, 'svg', blocks)
      : await context.progress.run({ title: context.l10n.t('Exporting PNG…') }, () =>
          exportOne(deps, document.path, directory, block, name, 'png', blocks)
        ),
    format
  );
}

/**
 * The way on for a diagram with a problem: the Problems panel, where the
 * diagnostics list it for a Markdown or PlantUML file unless they are
 * turned off — they check no other file — else the Output panel, which
 * has it for any file.
 */
export const problemsOrOutput = (context: OperationContext, settings: SettingsReader, document: ActiveDocument): NoticeAction => {
  const listed =
    isDiagramFile(document.textDocument) &&
    settings.read({ resource: document.textDocument.uri }).values[CONFIG.DIAGNOSTICS_ENABLED] !== false;
  return listed ? problemsButton(context) : outputButton(context);
};

/**
 * Exports the diagram `key` names as SVG, as Export Diagram as SVG does:
 * asking before it overwrites a file. A notification stays while its
 * document is edited, so the diagram is looked for by its name once its
 * button is pressed; when it is not there any more, not alone, or had no
 * name to begin with, that is said instead.
 */
async function exportNamed(context: OperationContext, key: ArtifactKey | null): Promise<void> {
  const found = key === null ? [] : outputCandidates(await diagramsNow(context.l10n, vscode.Uri.parse(key.documentUri), key.container), key);
  const [block] = found;
  if (key === null || block === undefined || found.length > 1) {
    await context.notify.warn(context.l10n.t('The file has changed. Check the diagram again.'));
    return;
  }
  await context.commands.execute(COMMANDS.EXPORT_SVG, { uri: key.documentUri, line: block.openLine });
}

/** A button that exports the diagram `key` names as SVG, from where it is when the button is pressed. */
export function exportSvgButton(context: OperationContext, key: ArtifactKey): NoticeAction {
  return { title: context.l10n.t('Export as SVG'), run: () => exportNamed(context, key) };
}

export async function copyBlock(
  context: OperationContext, { renderer, palettes, settings, exports, workspace }: ExportServices,
  document: ActiveDocument, block: PlantUmlBlock, exportSvg: () => Promise<unknown>
): Promise<void> {
  const deps = exporterDeps(context, renderer, palettes, settings, exports, workspace, document.textDocument.uri);
  const prepared = await prepareSvg(deps, block);
  // The file the clipboard cannot take: the same diagram, the same drawing.
  const exportInstead: NoticeAction = {
    title: context.l10n.t('Export as SVG'),
    run: exportSvg,
  };
  if (!('svg' in prepared)) {
    const message = context.l10n.t('Could not copy the diagram: {0}', prepared.error ?? '');
    context.logger.warn(message);
    await notifyWith(context, 'error', message, [prepared.cause === 'source' ? problemsOrOutput(context, settings, document) : exportInstead]);
    return;
  }
  try {
    await vscode.env.clipboard.writeText(prepared.svg);
  } catch (error: unknown) {
    const message = context.l10n.t(
      'Could not copy the diagram: {0}',
      context.l10n.t('The clipboard did not take the text. Try again, or export the diagram as SVG.')
    );
    const detail = `${message} ${error instanceof Error ? error.message : String(error)}`;
    context.logger.warn(detail);
    await notifyWith(context, 'error', message, [exportInstead]);
    return;
  }
  // What the diagram was drawn without, if anything, is said with it.
  const message = [context.l10n.t('Copied the diagram as SVG text.'), ...prepared.notes].join(' ');
  context.logger.info(message);
  await (prepared.notes.length > 0 ? context.notify.warn(plainText(message)) : context.notify.info(plainText(message)));
}

/** Declares the commands that export a diagram or copy its SVG, and the action of a diagram's lens. */
export function registerExportCommands(module: ModuleBuilder): void {
  const exportAtCursor = (format: ExportFormat) =>
    async (context: OperationContext, args: readonly unknown[], services: ExportServices): Promise<void> => {
      const document = await activeDocument(context, services.workspace, true, exportTarget(args[0]));
      if (!document) {
        return;
      }
      const block = await diagramAtCursor(context, document);
      if (block) {
        await exportBlock(format, context, services, document, block, diagramsOf(document.textDocument, document.text));
      }
    };

  module.commands.handle(ExportSvg, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: exportAtCursor('svg'),
  });

  module.commands.handle(ExportPng, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: exportAtCursor('png'),
  });

  module.commands.handle(CopySvgText, {
    inject: { renderer: Renderer, palettes: Palettes, settings: Settings.token, exports: Exports, workspace: Workspace },
    execute: async (context: OperationContext, args, services): Promise<void> => {
      const document = await pickDocument(context, services.workspace, true, exportTarget(args[0]));
      if (!document) {
        return;
      }
      const block = await diagramAtCursor(context, document);
      if (block) {
        const { textDocument, version, path } = document;
        await copyBlock(context, services, document, block, () =>
          // On its line, name or none, as long as the document is as it was.
          !textDocument.isClosed && textDocument.version === version
            ? context.commands.execute(COMMANDS.EXPORT_SVG, { uri: path, line: block.openLine })
            : exportNamed(context, block.name === null ? null : artifactKey(path, block, block.name, 'svg'))
        );
      }
    },
  });

  /**
   * A lens's action on its diagram. The target names a document open here
   * and a diagram in it as the document was when the lens was made; the
   * diagram is found again before anything is done (src/language/code-lens.ts),
   * so a lens left from before an edit does not act on another diagram, and
   * an argument made up elsewhere opens no file. An export goes the way of
   * the export commands, with their checks.
   */
  module.commands.handle(RunDiagramAction, {
    inject: {
      viewers: Viewers,
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      workspace: Workspace,
    },
    execute: async (context: OperationContext, args, { viewers, ...deps }): Promise<void> => {
      const target = diagramTarget(args[0]);
      if (target === null) {
        return;
      }
      const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === target.uri);
      const block =
        document !== undefined && isDiagramFile(document)
          ? targetBlock(diagramsOf(document, document.getText()), target, document.version)
          : null;
      if (document === undefined || block === null) {
        void context.notify.warn(context.l10n.t('The file has changed. Check the diagram again.'));
        return;
      }
      if (target.action !== 'preview') {
        await exportAtCursor(target.action)(context, [{ uri: document.uri.toString(), line: block.openLine }], deps);
      } else if (document.languageId === 'plantuml') {
        // The file's viewer, on this diagram; the cursor stays where it is.
        viewers.open(document, block.openLine, vscode.ViewColumn.Beside);
      } else {
        // VS Code's Markdown preview takes no block to show: the block's
        // source is selected, and the preview opened beside it follows the
        // editor as far as its scrolling does.
        await vscode.window.showTextDocument(document, { selection: new vscode.Range(block.openLine, 0, block.openLine, 0) });
        await context.commands.execute('markdown.showPreviewToSide', document.uri);
      }
    },
  });
}

/** Declares what shows the export commands in the editor's menu only where there is a diagram. */
export function registerExportMenu(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.exportMenu',
    inject: { commands: Commands },
    bind: ({ registrations }, { commands }): undefined => {
      // Keeps the context keys behind the editor context-menu entries
      // current: "Export Diagram" shows only with the cursor inside a
      // ```plantuml block or a diagram of a PlantUML file, "Export All"
      // only when the document has one. Blocks are rescanned only when the
      // document itself changes; a plain cursor move reuses the previous scan.
      const blocksOf = cachedBlocks<vscode.TextDocument>((doc) => diagramsOf(doc, doc.getText()));
      const state = { hasDiagrams: false, inDiagram: false };

      const update = (editor: vscode.TextEditor | undefined): void => {
        let hasDiagrams = false;
        let inDiagram = false;

        const language = editor?.document.languageId;
        if (editor !== undefined && (language === 'markdown' || language === 'plantuml')) {
          const blocks = blocksOf(editor.document);
          hasDiagrams = blocks.length > 0;
          inDiagram = blockAtLine(blocks, editor.selection.active.line) !== null;
        }

        // setContext is a command round-trip; skip it when nothing moved.
        if (hasDiagrams !== state.hasDiagrams) {
          state.hasDiagrams = hasDiagrams;
          void commands.execute('setContext', CONTEXT_KEYS.HAS_DIAGRAMS, hasDiagrams);
        }
        if (inDiagram !== state.inDiagram) {
          state.inDiagram = inDiagram;
          void commands.execute('setContext', CONTEXT_KEYS.CURSOR_IN_DIAGRAM, inDiagram);
        }
      };

      registrations.own(
        vscode.window.onDidChangeTextEditorSelection((event) => {
          if (event.textEditor === vscode.window.activeTextEditor) {
            update(event.textEditor);
          }
        })
      );
      registrations.own(
        vscode.workspace.onDidChangeTextDocument((event) => {
          const editor = vscode.window.activeTextEditor;
          if (editor?.document === event.document) {
            update(editor);
          }
        })
      );
      registrations.own(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
          update(editor);
        })
      );
      update(vscode.window.activeTextEditor);
      return undefined;
    },
  });
}
