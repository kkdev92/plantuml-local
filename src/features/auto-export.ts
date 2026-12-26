/** Exporting a diagram's SVG file again when its files are saved: allowing it, ending it, and the export itself. */

import {
  Localization,
  Operations,
  Workspace,
  checkRelativePath,
  type ModuleBuilder,
  type OperationContext,
  type WorkspaceService,
} from '@kkdev92/vscode-ext-kit';
import { randomBytes } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';

import { AUTO_EXPORT_DELAY_MS, COMMANDS, CONFIG } from '../core/constants';
import { plainText, RENDER_STOPS } from '../core/messages';
import { blockAtLine, isValidBlockName, type PlantUmlBlock } from '../document/blocks';
import { lookAtOutput, sameLook, type OutputLook, type OutputRefusal } from '../export/auto-export';
import { SaveSync, stopsToTell, watchedFiles, type SyncOutcome, type SyncStop } from '../export/auto-sync';
import {
  commitAutoExport,
  drawAutoExport,
  planDiagram,
  type AutoExportCommit,
  type AutoExportRefusal,
} from '../export/exporter';
import { FRESHNESS_LIMITS } from '../export/freshness';
import { artifactKey, sameKey, type ExportLedger, type RecordResult } from '../export/history';
import { RENDER_CONTRACT, canonicalJson, type Palette } from '../export/manifest';
import {
  PERMIT_LIMIT,
  changedTerms,
  standingOf,
  type PermitStore,
  type AutoExportPermit,
  type PermitResult,
  type PermitTerm,
  type PermitTerms,
} from '../export/permits';
import { recheckInputs } from '../export/recheck';
import { scanText } from '../export/replay';
import { accessFor, asOpened, readingNow, type Renderer as DiagramRenderer } from '../includes/host';
import { isWithin } from '../includes/resolver';
import { contextOf } from '../includes/session';
import { ReadSnapshot } from '../includes/snapshot';
import { pathKey } from '../includes/tracking';
import type { ThemePalettes } from '../render/palette';
import { DisableSvgAutoExport, EnableSvgAutoExport, Settings } from './contracts';
import {
  diagramAtCursor,
  diagramsInText,
  diagramsOf,
  exportTarget,
  isDiagramFile,
  openedAt,
  outputCandidates,
  pickDocument,
  sameDocument,
  textOnDisk,
} from './documents';
import { exportSvgButton, problemsOrOutput } from './export';
import { REPLAY_NAMED, exporterDeps, isDirtyAt, readOutputFile, replayReasonText } from './exporting';
import { notifyWith, outputButton, problemsButton, settingsButton, type NoticeAction } from './notices';
import { Exports, Palettes, Permits, Renderer } from './services';
import { exportDirectory, includePathsOf, type L10n, type SettingsReader } from './settings';

/** What a term of a permission to export a diagram's SVG file on save is called, in the display language. */
function permitTermText(l10n: L10n, term: PermitTerm): string {
  switch (term) {
    case 'output':
      return l10n.t('the SVG file');
    case 'root':
      return l10n.t('the workspace folder');
    case 'context':
      return l10n.t('where included files are looked for');
    case 'includePaths':
      return l10n.t('the plantumlLocal.includePaths setting');
    case 'renderer':
      return l10n.t('the renderer');
    case 'palette':
      return l10n.t('the palette');
  }
}

/** How many of the files a diagram was drawn without the reason names; past that, it ends in an ellipsis. */
const UNREAD_NAMED = 3;

/** Why a diagram, as drawn from its saved files, is not one to export on save, in the display language. */
function autoExportRefusalText(l10n: L10n, workspace: WorkspaceService, refusal: AutoExportRefusal): string {
  switch (refusal.why) {
    case 'export':
      return refusal.result.error ?? '';
    case 'loss':
      return refusal.notes.length > 0
        ? refusal.notes.join(' ')
        : l10n.t('The bundled engine draws it without some of its notation.');
    case 'renderer':
      return l10n.t('The renderer of this version could not be identified.');
    case 'incomplete': {
      const listed =
        refusal.unread.slice(0, UNREAD_NAMED).join(', ') + (refusal.unread.length > UNREAD_NAMED ? ', …' : '');
      return l10n.t('Files it includes could not be read: {0}.', listed);
    }
    case 'replay': {
      const named = [...new Set(refusal.reasons.map((each) => replayReasonText(l10n, workspace, each)))];
      const listed = named.slice(0, REPLAY_NAMED).join(', ') + (named.length > REPLAY_NAMED ? ', …' : '');
      return refusal.replay === 'volatile'
        ? l10n.t('It uses {0}, which can draw it differently each time.', listed)
        : l10n.t('It uses {0}, so what it draws cannot be told from what it was drawn from.', listed);
    }
  }
}

/**
 * Why the SVG file of a diagram, `file` as the Explorer names it, is not
 * one to export on save, in the display language.
 */
function outputRefusalText(l10n: L10n, workspace: WorkspaceService, refusal: OutputRefusal, file: string): string {
  switch (refusal.why) {
    case 'missing':
      return l10n.t('{0} is not there. Export the diagram as SVG first: saving only keeps an exported file up to date.', file);
    case 'not-file':
      return l10n.t('Something other than a file is at {0}.', file);
    case 'link':
      return l10n.t('{0} is a link, which is not followed.', file);
    case 'too-large':
      return l10n.t('{0} is larger than 64 MiB, the most that is read to check it.', file);
    case 'unreadable':
      return l10n.t('{0} could not be read: {1}', file, refusal.message);
    case 'dirty':
      return l10n.t('{0} is open with unsaved changes. Save or revert it first.', file);
    case 'owner':
      return l10n.t(
        '{0} is recorded as the image of {1} in {2}. Give this diagram another name, or use separate export folders.',
        file,
        refusal.owner.key.name,
        workspace.relativePath(vscode.Uri.parse(refusal.owner.key.documentUri))
      );
    case 'edited':
      return l10n.t('{0} changed after it was exported. Export the diagram as SVG first, which asks before overwriting it.', file);
    case 'unrecorded':
      return l10n.t(
        "{0} is not recorded as this diagram's export, and holds something else. Export the diagram as SVG first, which asks before overwriting it.",
        file
      );
  }
}

/**
 * A button that asks for a name for `block`, a diagram of `document`, as
 * its light bulb does, with the document open at the line the name goes
 * on. Edited since `block` was found, the name is not written: the line may
 * start another diagram by then.
 */
function nameDiagramButton(context: OperationContext, document: vscode.TextDocument, block: PlantUmlBlock): NoticeAction {
  const version = document.version;
  return {
    title: context.l10n.t('Name Diagram…'),
    run: async (): Promise<void> => {
      const start = new vscode.Position(block.openLine, 0);
      await vscode.window.showTextDocument(document, { selection: new vscode.Range(start, start) });
      await context.commands.execute(COMMANDS.ASSIGN_DIAGRAM_NAME, document.uri.toString(), block.openLine, version);
    },
  };
}

/**
 * Why the SVG file of a diagram, `file` as the Explorer names it, was not
 * exported again when the diagram's files were saved, in the display
 * language.
 */
function syncOutputText(l10n: L10n, workspace: WorkspaceService, refusal: OutputRefusal, file: string): string {
  switch (refusal.why) {
    case 'missing':
      return l10n.t('{0} is not there, and saving does not make it again. Export the diagram as SVG to make it.', file);
    case 'dirty':
      return l10n.t('{0} is open with unsaved changes, so it is not overwritten. Save or revert it.', file);
    case 'edited':
      return l10n.t('{0} changed after it was exported, so it is not overwritten. Export the diagram as SVG to overwrite it, which asks first.', file);
    case 'unrecorded':
      return l10n.t(
        "{0} is not recorded as this diagram's export, so it is not overwritten. Export the diagram as SVG to overwrite it, which asks first.",
        file
      );
    default:
      return outputRefusalText(l10n, workspace, refusal, file);
  }
}

/** Why a diagram's permission to be exported on save ended, `count` of it being in `document`, in the display language. */
function goneText(l10n: L10n, document: string, count: number): string {
  return count === 0
    ? l10n.t('The diagram is no longer in {0}. A diagram given its name later is not exported on save until that is allowed again.', document)
    : l10n.t('More than one diagram in {0} has its name. Give each its own name, then allow it again.', document);
}

/** Why `file`, written on save, could not be recorded as its diagram's export (`recorded` says), in the display language. */
function untrackedText(l10n: L10n, recorded: RecordResult, file: string): string {
  switch (recorded) {
    case 'full':
      return l10n.t('{0} was exported, but the export history of this workspace is full, so it could not be recorded as its export.', file);
    case 'later-version':
      return l10n.t(
        '{0} was exported, but a later version of PlantUML Local keeps the export history of this workspace, so it could not be recorded as its export.',
        file
      );
    default:
      return l10n.t('{0} was exported, but could not be recorded as its export.', file);
  }
}

/** Those of `paths` open with unsaved changes, by path key. */
function unsavedAmong(paths: readonly string[]): string[] {
  const unsaved = vscode.workspace.textDocuments
    .filter((document) => document.isDirty && document.uri.scheme === 'file')
    .map((document) => pathKey(document.uri.fsPath));
  const keys = new Set(paths.map((path) => pathKey(path)));
  return unsaved.filter((key) => keys.has(key));
}

/** What exporting a diagram's SVG on save needs, besides an operation's context. */
interface SaveExportDeps {
  /** Draws once what the previews asked for meanwhile is drawn. */
  renderer: DiagramRenderer;
  palettes: ThemePalettes;
  settings: SettingsReader;
  exports: ExportLedger;
  permits: PermitStore;
  workspace: WorkspaceService;
  /** Whether the SVG of `permit` may be written now: automatic export on, the workspace trusted, the permission the one given, the extension running. */
  allowed(permit: AutoExportPermit): boolean;
  /**
   * Keeps where an export of `permit` that wrote nothing looked for files
   * (`looked`, real paths), so that saving one of them exports it again;
   * null once it is exported, and its record says where.
   */
  tried(permit: AutoExportPermit, looked: readonly string[] | null): void;
  /**
   * Exports `permit` again once none of `files`, the paths it was left for
   * as they had unsaved changes, has any: undone or dropped, no save tells
   * of them.
   */
  waits(permit: AutoExportPermit, files: readonly string[]): void;
}

/**
 * Exports the SVG of the diagram the permission `generation` allows again,
 * its files having been saved: drawn from the saved files alone, once what
 * the previews asked for is drawn, and written only to the file recorded as
 * the diagram's own export, unchanged since — looked at again once no
 * export in this window is writing it. What shows the permission no longer
 * holds — the diagram gone or doubled, a term of it otherwise, a file
 * written but not recorded — ends it.
 */
async function exportOnSave(context: OperationContext, deps: SaveExportDeps, generation: string): Promise<SyncOutcome> {
  const { l10n } = context;
  const permit = deps.permits.all().find((each) => each.generation === generation);
  if (permit === undefined || !deps.allowed(permit)) {
    return { state: 'skipped' };
  }
  const { key, output } = permit;
  const name = key.name;
  const uri = vscode.Uri.parse(key.documentUri);
  const documentName = deps.workspace.relativePath(uri);
  const svgFile = deps.workspace.relativePath(vscode.Uri.parse(output));
  const stop = (state: 'blocked' | 'conflict', reason: string, text: string, offer?: SyncStop['offer']): SyncOutcome => {
    const message = l10n.t('SVG auto export skipped {0}. {1}', name, text);
    context.logger.warn(message);
    return { state, reason, name, message, ...(offer === undefined ? {} : { offer }) };
  };
  const end = async (reason: string, text: string): Promise<SyncOutcome> => {
    await deps.permits.remove(key, generation, (error) => {
      context.logger.warn(
        l10n.t('Could not save the SVG auto export permissions. Details: {0}', error instanceof Error ? error.message : String(error))
      );
    });
    const message = l10n.t('SVG auto export ended for {0}. {1}', name, text);
    context.logger.warn(message);
    return { state: 'disabled', reason, name, message };
  };
  // Not written this time, which the next save takes care of, or the unsaved
  // changes it is left for being undone: nothing is told.
  const later = (text: string): SyncOutcome => {
    context.logger.info(l10n.t('SVG auto export skipped {0} this time. {1}', name, text));
    return { state: 'stale' };
  };

  // The document as saved: an editor's text when it has no unsaved changes, else the file.
  const open = openedAt(uri);
  if (open?.isDirty === true) {
    deps.waits(permit, [open.uri.fsPath]);
    return later(l10n.t('{0} has unsaved changes: it is exported once they are saved.', documentName));
  }
  let text: string;
  try {
    text = open?.getText() ?? (await textOnDisk(l10n, uri));
  } catch (error: unknown) {
    // One that is not there may be back, as with another branch checked out:
    // only what is renamed, moved or deleted in VS Code is known to be gone.
    return error instanceof vscode.FileSystemError && error.code === 'FileNotFound'
      ? later(l10n.t('{0} is not there. The permission is kept, in case the file comes back.', documentName))
      : stop('blocked', 'unreadable', l10n.t('{0} could not be read: {1}', documentName, error instanceof Error ? error.message : String(error)));
  }
  const found = outputCandidates(diagramsInText(uri, key.container, text), key);
  const block = found[0];
  if (found.length !== 1 || block === undefined) {
    return end(found.length === 0 ? 'gone' : 'doubled', goneText(l10n, documentName, found.length));
  }

  // The terms the permission was given under, as they are now.
  const values = deps.settings.read({ resource: uri }).values;
  const exportTheme = values[CONFIG.EXPORT_THEME];
  const palette: Palette | null = exportTheme === 'light' || exportTheme === 'dark' ? exportTheme : null;
  const directory = String(values[CONFIG.EXPORT_DIRECTORY]);
  // Drawn from the saved files alone.
  const snapshot = new ReadSnapshot(scanText, { savedOnly: true });
  const exporter = exporterDeps(context, deps.renderer, deps.palettes, deps.settings, deps.exports, deps.workspace, uri, snapshot);
  const planned = checkRelativePath(directory) === undefined ? planDiagram(exporter, key.documentUri, directory, block, name, 'svg') : null;
  const plan = planned !== null && 'block' in planned ? planned : null;
  const includePaths = (each: vscode.Uri): unknown => includePathsOf(deps.settings, each);
  const { access, folder } = await accessFor(uri, { includePaths });
  const identity = await exporter.rendererIdentity();
  if (identity === null) {
    return stop('blocked', 'renderer', autoExportRefusalText(l10n, deps.workspace, { why: 'renderer' }));
  }
  const changed = changedTerms(permit, {
    output: plan?.path ?? '',
    root: vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() ?? '',
    context: contextOf(access),
    includePaths: canonicalJson(includePaths(uri)),
    renderer: { engine: identity.engine, build: identity.build, contract: RENDER_CONTRACT },
    palette: palette ?? permit.palette,
  });
  if (palette === null) {
    changed.push('palette');
  }
  if (changed.length > 0 || plan === null) {
    return end(
      'terms',
      l10n.t('What it was allowed under changed: {0}. Allow it again to go on.', changed.map((term) => permitTermText(l10n, term)).join(', '))
    );
  }

  const drawn = await drawAutoExport(exporter, key.documentUri, { ...plan, key });
  // Drawing takes a while: taken back meanwhile, the permission has nothing more to say.
  if (!deps.allowed(permit)) {
    return { state: 'skipped' };
  }
  const looked = snapshot.looked();
  const unsaved = snapshot.unsaved();
  if (unsaved.length > 0) {
    deps.tried(permit, looked);
    deps.waits(permit, unsaved);
    return later(
      l10n.t(
        'Files it is drawn from have unsaved changes: {0}. It is exported once they are saved.',
        unsaved.map((path) => deps.workspace.relativePath(vscode.Uri.file(path))).join(', ')
      )
    );
  }
  if (!('content' in drawn)) {
    deps.tried(permit, looked);
    const listed = open !== undefined && isDiagramFile(open) && values[CONFIG.DIAGNOSTICS_ENABLED] !== false;
    return stop(
      'blocked',
      drawn.why === 'export' ? `export:${drawn.result.cause ?? 'none'}` : drawn.why,
      autoExportRefusalText(l10n, deps.workspace, drawn),
      drawn.why === 'export' && drawn.result.cause === 'source' ? { problems: listed } : undefined
    );
  }

  // Only the diagram's own export, unchanged since, is written: nothing
  // else is taken for it, and a file that is gone is not made again.
  const outputLook = lookAtOutput(key, await readOutputFile(output, FRESHNESS_LIMITS.bytes), isDirtyAt(output), deps.exports.ownerOf(output), null);
  if (!('sha256' in outputLook) || outputLook.owner === null) {
    deps.tried(permit, looked);
    const refusal: OutputRefusal = 'why' in outputLook ? outputLook : { why: 'unrecorded' };
    const conflict = refusal.why === 'owner' || refusal.why === 'edited' || refusal.why === 'unrecorded';
    return stop(
      conflict ? 'conflict' : 'blocked',
      `output:${refusal.why}`,
      syncOutputText(l10n, deps.workspace, refusal, svgFile),
      refusal.why === 'missing' || refusal.why === 'edited' || refusal.why === 'unrecorded' ? { export: key } : undefined
    );
  }
  let committed: AutoExportCommit;
  try {
    committed = await commitAutoExport(exporter, drawn, { sha256: outputLook.sha256, owner: outputLook.owner }, () => deps.allowed(permit));
  } catch (error: unknown) {
    deps.tried(permit, looked);
    return stop('blocked', 'write', l10n.t('{0} could not be written: {1}', svgFile, error instanceof Error ? error.message : String(error)));
  }
  switch (committed.outcome) {
    case 'written':
      if (committed.recorded !== 'recorded') {
        deps.tried(permit, looked);
        return end('untracked', untrackedText(l10n, committed.recorded, svgFile));
      }
      deps.tried(permit, null);
      context.logger.info(l10n.t('Exported {0} for {1} on save.', svgFile, name));
      return { state: 'current', written: true };
    case 'unchanged':
      // Its record says where the files it was drawn from are looked for
      // once it takes this drawing's.
      deps.tried(permit, committed.recorded === null || committed.recorded === 'recorded' ? null : looked);
      context.logger.info(l10n.t('{0} already holds {1} as saved.', svgFile, name));
      return { state: 'current', written: false };
    case 'ended':
      return { state: 'skipped' };
    case 'overtaken':
      return later(l10n.t('{0} was exported meanwhile by another export of the diagram, which is left as it is.', svgFile));
    case 'stale': {
      deps.tried(permit, looked);
      // Typed in since it was drawn, one of its files can be undone too.
      const typed = unsavedAmong([uri.fsPath, ...looked, ...looked.map((path) => asOpened(access, folder, path))]);
      if (typed.length > 0) {
        deps.waits(permit, typed);
      }
      return later(committed.message);
    }
    case 'dirty':
      return stop('blocked', 'output:dirty', syncOutputText(l10n, deps.workspace, { why: 'dirty' }, svgFile));
    case 'missing':
      return stop('blocked', 'output:missing', syncOutputText(l10n, deps.workspace, { why: 'missing' }, svgFile), { export: key });
    case 'changed':
      return stop(
        'conflict',
        'output:changed',
        l10n.t('{0} changed while it was exported, so it is not overwritten. Export the diagram as SVG to overwrite it, which asks first.', svgFile),
        { export: key }
      );
  }
}

/** How many diagrams a notice of SVG files not exported on save names; past that, it ends in an ellipsis. */
const STOPS_NAMED = 5;

/**
 * Tells what stopped the SVG files exported on save: one diagram's in its
 * own words, with what to do about it; more by their names, the words in
 * the Output panel.
 */
async function tellStops(context: OperationContext, stops: readonly SyncStop[]): Promise<void> {
  const [only] = stops;
  if (only === undefined) {
    return;
  }
  if (stops.length === 1) {
    const offer = only.offer;
    const action =
      offer === undefined
        ? outputButton(context)
        : 'export' in offer
          ? exportSvgButton(context, offer.export)
          : offer.problems
            ? problemsButton(context)
            : outputButton(context);
    await notifyWith(context, 'warn', only.message, [action]);
    return;
  }
  // By name, not in the order the exports ended, which the file system's
  // answers to the saves before them can shuffle: the same diagrams are
  // named alike each time, past five the same five.
  const names = stops.map((stop) => stop.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const listed = names.slice(0, STOPS_NAMED).join(', ') + (names.length > STOPS_NAMED ? ', …' : '');
  await notifyWith(
    context,
    'warn',
    context.l10n.t('SVG auto export stopped for {0} diagrams: {1}. See the Output panel for why.', String(stops.length), listed),
    [outputButton(context)]
  );
}

/** Declares the commands that allow and end the export of a diagram's SVG file on save, and what exports on save. */
export function registerAutoExport(module: ModuleBuilder): void {
  module.commands.handle(EnableSvgAutoExport, {
    inject: {
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      permits: Permits,
      workspace: Workspace,
    },
    execute: async (
      context: OperationContext,
      args,
      { renderer, palettes, settings, exports, permits, workspace }
    ): Promise<void> => {
      const { l10n } = context;
      // Exporting on save writes files: not in a workspace not trusted to.
      if (!vscode.workspace.isTrusted) {
        await notifyWith(
          context,
          'warn',
          l10n.t('SVG auto export is unavailable in Restricted Mode. Trust this workspace to use it.'),
          [{ title: l10n.t('Manage Workspace Trust'), run: (): Promise<unknown> => context.commands.execute('workbench.trust.manage') }]
        );
        return;
      }
      // The `.puml` preview names its file and the line of the diagram it
      // shows; that and the cursor are all that is taken from outside.
      const document = await pickDocument(context, workspace, true, exportTarget(args[0]), {
        none: l10n.t('Open a Markdown or PlantUML file to allow SVG auto export for one of its diagrams.'),
        title: l10n.t('Select the Markdown file of the diagram to export on save'),
      });
      if (document === null) {
        return;
      }
      const { textDocument } = document;
      const uri = textDocument.uri;
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (
        textDocument.isUntitled ||
        uri.scheme !== 'file' ||
        !isDiagramFile(textDocument) ||
        folder === undefined ||
        folder.uri.scheme !== 'file'
      ) {
        void context.notify.warn(l10n.t('SVG auto export is only for diagrams in Markdown or PlantUML files saved in a workspace folder.'));
        return;
      }
      const block = await diagramAtCursor(context, document);
      if (block === null) {
        return;
      }
      // Its name is what ties the diagram to its file, across edits.
      const name = block.name;
      if (name === null || block.nameBasis === null || !isValidBlockName(name)) {
        await notifyWith(
          context,
          'warn',
          l10n.t('Name the diagram first: SVG auto export is only for a diagram with a name of its own, which ties it to its SVG file.'),
          [nameDiagramButton(context, textDocument, block)]
        );
        return;
      }
      const refuse = (reason: string, actions: readonly NoticeAction[] = []): Promise<void> =>
        notifyWith(context, 'warn', l10n.t('SVG auto export cannot be allowed for {0}. {1}', name, reason), actions);
      // Drawn in a palette of its own, so that what is written does not
      // change with the editor's theme. The setting is not changed for it.
      const palette = settings.read({ resource: uri }).values[CONFIG.EXPORT_THEME];
      if (palette !== 'light' && palette !== 'dark') {
        await refuse(l10n.t("It would be drawn in the preview's palette: set plantumlLocal.exportTheme to light or dark to use it."), [
          settingsButton(context, CONFIG.EXPORT_THEME),
        ]);
        return;
      }
      const directory = exportDirectory(context, settings, uri);
      if (directory === null) {
        return;
      }
      // Drawn from the saved files alone, as it would be when they are saved.
      const snapshot = new ReadSnapshot(scanText, { savedOnly: true });
      const deps = exporterDeps(context, renderer, palettes, settings, exports, workspace, uri, snapshot);
      const planned = planDiagram(deps, document.path, directory, block, name, 'svg');
      if (!('block' in planned) || planned.key === null) {
        await refuse(deps.invalidNameMessage);
        return;
      }
      const key = planned.key;
      const output = planned.path;
      const file = output.toLowerCase();
      const shared = diagramsOf(textDocument, document.text).some(
        (other) =>
          other.openLine !== block.openLine &&
          other.name !== null &&
          isValidBlockName(other.name) &&
          deps.resolve(document.path, `${directory}/${other.name}.svg`).toLowerCase() === file
      );
      if (shared) {
        await refuse(deps.sameFileMessage);
        return;
      }
      const unsaved = (paths: readonly string[]): string =>
        l10n.t('Save {0} first: what is exported on save is drawn from saved files only.', paths.join(', '));
      if (textDocument.isDirty) {
        await refuse(unsaved([workspace.relativePath(uri)]));
        return;
      }
      const laterVersion = l10n.t(
        'A later version of PlantUML Local keeps the SVG auto export permissions of this workspace, so they are left as they are.'
      );
      if (!permits.writable()) {
        void context.notify.warn(plainText(laterVersion));
        return;
      }
      const disableButton: NoticeAction = {
        title: l10n.t('Disable SVG Auto Export…'),
        run: () => context.commands.execute(COMMANDS.DISABLE_SVG_AUTO_EXPORT),
      };
      const full = l10n.t(
        'SVG auto export is allowed for {0} diagrams in this workspace, the most it can be. Disable it for another diagram first.',
        String(PERMIT_LIMIT)
      );
      const given = permits.of(key);
      if (given === null && permits.all().length >= PERMIT_LIMIT) {
        await refuse(full, [disableButton]);
        return;
      }

      const drawn = await drawAutoExport(deps, document.path, { ...planned, key });
      const unsavedFiles = snapshot.unsaved();
      if (unsavedFiles.length > 0) {
        await refuse(unsaved(unsavedFiles.map((path) => workspace.relativePath(vscode.Uri.file(path)))));
        return;
      }
      if (!('content' in drawn)) {
        context.logger.warn(l10n.t('SVG auto export cannot be allowed for {0}. {1}', name, autoExportRefusalText(l10n, workspace, drawn)));
        await refuse(
          autoExportRefusalText(l10n, workspace, drawn),
          drawn.why === 'export' && drawn.result.cause === 'source' ? [problemsOrOutput(context, settings, document)] : []
        );
        return;
      }
      const bytes = typeof drawn.content === 'string' ? new TextEncoder().encode(drawn.content) : drawn.content;
      const svgFile = workspace.relativePath(vscode.Uri.parse(output));
      const lookAt = async (): Promise<OutputLook | OutputRefusal> =>
        lookAtOutput(key, await readOutputFile(output, FRESHNESS_LIMITS.bytes), isDirtyAt(output), exports.ownerOf(output), bytes);
      const looked = await lookAt();
      if (!('sha256' in looked)) {
        await refuse(
          outputRefusalText(l10n, workspace, looked, svgFile),
          looked.why === 'missing' || looked.why === 'edited' || looked.why === 'unrecorded'
            ? [exportSvgButton(context, key)]
            : []
        );
        return;
      }

      const includePaths = (each: vscode.Uri): unknown => includePathsOf(settings, each);
      const { access } = await accessFor(uri, { includePaths });
      const terms: PermitTerms = {
        output,
        root: folder.uri.toString(),
        context: contextOf(access),
        includePaths: canonicalJson(includePaths(uri)),
        renderer: { engine: drawn.input.renderer.engine, build: drawn.input.renderer.build, contract: drawn.input.renderer.contract },
        palette,
      };
      const standing = standingOf(given, terms);
      const enabled = settings.read().values[CONFIG.AUTO_EXPORT_ENABLED] === true;
      const turnOn = settingsButton(context, CONFIG.AUTO_EXPORT_ENABLED);
      if (standing.standing === 'same' && !looked.adopt) {
        await notifyWith(
          context,
          'info',
          enabled
            ? l10n.t('SVG auto export is already allowed for {0}.', name)
            : l10n.t(
                'SVG auto export is already allowed for {0}, but automatic export is turned off on this computer. Turn it on in Settings to start.',
                name
              ),
          enabled ? [] : [turnOn]
        );
        return;
      }

      const detail = [
        [
          l10n.t('Diagram: {0}', name),
          l10n.t('Document: {0}', workspace.relativePath(uri)),
          l10n.t('Workspace folder: {0}', folder.uri.fsPath),
          l10n.t('SVG file: {0}', vscode.Uri.parse(output).fsPath),
          l10n.t('Palette: {0}', palette === 'dark' ? l10n.t('dark') : l10n.t('light')),
        ].join('\n'),
        l10n.t(
          'Each time the document or a file it includes is saved, the SVG file is exported again: drawn from the saved files alone, and only while the diagram draws without errors, the same way each time, and the file is as it was last exported. Otherwise the file is left as it is, and you are told.'
        ),
        l10n.t(
          'The permission is kept with the state of this workspace in VS Code on this computer, not on the remote machine in a remote window, and is neither synced nor written to the repository. It ends once the SVG file, the workspace folder, where included files are looked for, the plantumlLocal.includePaths setting, the palette or the renderer changes: allow it again then.'
        ),
        ...(looked.adopt
          ? [
              l10n.t(
                "{0} holds just what the diagram draws, but is not recorded as its export. Allowing records it as the diagram's export, and saving the diagram's files then overwrites it.",
                svgFile
              ),
            ]
          : []),
        ...(standing.standing === 'changed'
          ? [
              l10n.t(
                'This replaces the permission given before, which differs in {0}.',
                standing.changed.map((term) => permitTermText(l10n, term)).join(', ')
              ),
            ]
          : []),
        ...(enabled
          ? []
          : [l10n.t('Automatic export is turned off on this computer: nothing is exported until it is turned on in Settings.')]),
      ];
      // VS Code adds a Cancel button to a modal, which answers undefined.
      const answer = await context.notify.warn(plainText(l10n.t('Allow SVG auto export for {0}?', name)), {
        modal: true,
        detail: detail.join('\n\n'),
        actions: [{ title: l10n.t('Allow'), value: 'allow' as const }],
      });
      if (answer !== 'allow') {
        return;
      }

      // Looked at again once no export in this window is writing the file:
      // what the answer was about, unchanged, or no permission is given.
      const permit: AutoExportPermit = { key, ...terms, generation: randomBytes(16).toString('hex') };
      const result = await exports.lock(
        output,
        async (): Promise<'changed' | 'history-full' | 'history-later-version' | 'unrecorded' | PermitResult> => {
          const again = await lookAt();
          if (
            !vscode.workspace.isTrusted ||
            textDocument.isClosed ||
            textDocument.isDirty ||
            textDocument.version !== document.version ||
            !('sha256' in again) ||
            !sameLook(again, looked) ||
            permits.of(key)?.generation !== given?.generation
          ) {
            return 'changed';
          }
          if (looked.adopt) {
            // Taken for the export of what it was drawn from, which has to
            // be as it was drawn.
            const reading = await readingNow(uri, { includePaths });
            if ((await recheckInputs(drawn.drawnFrom, block.raw, reading.access, reading.openText)).length > 0) {
              return 'changed';
            }
            const recorded = await exports.record(key, output, bytes, drawn.input, (error) => {
              context.logger.warn(
                l10n.t(
                  'Could not save export history for {0}. You may be asked before overwriting this file next time. Details: {1}',
                  output,
                  error instanceof Error ? error.message : String(error)
                )
              );
            });
            if (recorded !== 'recorded') {
              return recorded === 'not-saved' ? 'unrecorded' : recorded === 'full' ? 'history-full' : 'history-later-version';
            }
          }
          return permits.add(permit, (error) => {
            context.logger.warn(
              l10n.t(
                'Could not save the SVG auto export permissions. Details: {0}',
                error instanceof Error ? error.message : String(error)
              )
            );
          });
        }
      );
      switch (result) {
        case 'saved': {
          const allowed = enabled
            ? l10n.t('SVG auto export is allowed for {0}: saving its files exports {1} again.', name, svgFile)
            : l10n.t(
                'SVG auto export is allowed for {0}, but automatic export is turned off on this computer. Turn it on in Settings to start.',
                name
              );
          context.logger.info(l10n.t('SVG auto export is allowed for {0} in {1}, to {2}.', name, workspace.relativePath(uri), output));
          await notifyWith(context, 'info', allowed, enabled ? [] : [turnOn]);
          return;
        }
        case 'changed':
          void context.notify.warn(
            plainText(l10n.t('{0} or its SVG file changed while asking, so SVG auto export was not allowed. Run the command again.', name))
          );
          return;
        case 'full':
          await refuse(full, [disableButton]);
          return;
        case 'later-version':
          void context.notify.warn(plainText(laterVersion));
          return;
        case 'not-saved':
          await notifyWith(
            context,
            'error',
            l10n.t('SVG auto export was not allowed for {0}: the permission could not be saved. See the Output panel for why.', name),
            [outputButton(context)]
          );
          return;
        case 'history-full':
          void context.notify.warn(
            plainText(
              l10n.t(
                'SVG auto export was not allowed for {0}: the export history of this workspace is full, so {1} could not be recorded as its export.',
                name,
                svgFile
              )
            )
          );
          return;
        case 'history-later-version':
          void context.notify.warn(
            plainText(
              l10n.t(
                'SVG auto export was not allowed for {0}: a later version of PlantUML Local keeps the export history of this workspace, so {1} could not be recorded as its export.',
                name,
                svgFile
              )
            )
          );
          return;
        case 'unrecorded':
          await notifyWith(
            context,
            'error',
            l10n.t('SVG auto export was not allowed for {0}: {1} could not be recorded as its export. See the Output panel for why.', name, svgFile),
            [outputButton(context)]
          );
          return;
      }
    },
  });

  module.commands.handle(DisableSvgAutoExport, {
    inject: { permits: Permits, workspace: Workspace },
    // Only takes back what was given: no file is read or written, so it
    // needs no trust.
    execute: async (context: OperationContext, args, { permits, workspace }): Promise<void> => {
      const { l10n } = context;
      if (!permits.writable()) {
        void context.notify.warn(
          l10n.t('A later version of PlantUML Local keeps the SVG auto export permissions of this workspace, so they are left as they are.')
        );
        return;
      }
      const all = permits.all();
      if (all.length === 0) {
        void context.notify.info(l10n.t('SVG auto export is not allowed for any diagram in this workspace.'));
        return;
      }
      // The diagram under the cursor, or the one the `.puml` preview names,
      // when it has a permission; else those picked from all of them.
      const target = exportTarget(args[0]);
      const editor = vscode.window.activeTextEditor;
      const opened =
        target === null
          ? editor?.document
          : openedAt(target.uri);
      const line = target === null ? editor?.selection.active.line : target.line;
      const block =
        opened !== undefined && line !== undefined && isDiagramFile(opened)
          ? blockAtLine(diagramsOf(opened, opened.getText()), line)
          : null;
      const key =
        opened === undefined || block === null || block.name === null
          ? null
          : artifactKey(opened.uri.toString(), block, block.name, 'svg');
      const atCursor = key === null ? null : permits.of(key);
      let chosen: AutoExportPermit[];
      if (atCursor !== null) {
        chosen = [atCursor];
      } else {
        const current = editor?.document.uri.toString();
        const items = [
          ...all.filter((permit) => permit.key.documentUri === current),
          ...all.filter((permit) => permit.key.documentUri !== current),
        ].map((permit) => ({
          label: permit.key.name,
          description: workspace.relativePath(vscode.Uri.parse(permit.key.documentUri)),
          detail: workspace.relativePath(vscode.Uri.parse(permit.output)),
          permit,
        }));
        const picked = await context.ask.many(items, {
          title: l10n.t('Disable SVG Auto Export'),
          placeHolder: l10n.t('Select the diagrams whose SVG files are no longer to be exported on save'),
          matchOnDescription: true,
        });
        if (picked === undefined || picked.length === 0) {
          return;
        }
        chosen = picked.map((item) => item.permit);
      }
      let failed = false;
      for (const permit of chosen) {
        const removed = await permits.remove(permit.key, undefined, (error) => {
          context.logger.warn(
            l10n.t('Could not save the SVG auto export permissions. Details: {0}', error instanceof Error ? error.message : String(error))
          );
        });
        failed ||= removed !== 'saved';
      }
      if (failed) {
        await notifyWith(
          context,
          'error',
          l10n.t('Could not disable SVG auto export: the permissions could not be saved. See the Output panel for why.'),
          [outputButton(context)]
        );
        return;
      }
      const [only] = chosen;
      await context.notify.info(
        plainText(
          chosen.length === 1 && only !== undefined
            ? l10n.t('SVG auto export is disabled for {0}. Its SVG file is left as it is.', only.key.name)
            : l10n.t('SVG auto export is disabled for {0} diagrams. Their SVG files are left as they are.', String(chosen.length))
        )
      );
    },
  });

  module.raw.register({
    id: 'plantuml.autoExport',
    inject: {
      operations: Operations,
      renderer: Renderer,
      palettes: Palettes,
      settings: Settings.token,
      exports: Exports,
      permits: Permits,
      workspace: Workspace,
      l10n: Localization,
    },
    bind: ({ registrations, logger }, { operations, renderer, palettes, settings, exports, permits, workspace, l10n }): undefined => {
      // Exports the SVG file of each diagram allowed to (Enable SVG Auto
      // Export for Diagram) again once its document, or a file it includes,
      // is saved — VS Code's save, Auto Save among them: an edit, a change on
      // disk, starting up or a theme changing exports nothing. One left for
      // unsaved changes is exported once they are undone or dropped, as its
      // files are then as they were saved. Only while automatic export is
      // turned on, on this computer, and the workspace is trusted; turned on
      // again, it starts at the next save.
      let stopped = false;
      const enabled = (): boolean => settings.read().values[CONFIG.AUTO_EXPORT_ENABLED] === true;
      const tried = new Map<string, readonly string[]>();
      const told = new Map<string, string>();
      /** The files, by path key, whose unsaved changes a permission's export was left for. */
      const waiting = new Map<string, Set<string>>();
      const deps: SaveExportDeps = {
        renderer: {
          // Behind what the previews asked for meanwhile, so that typing
          // does not wait for exports.
          draw: async (source, dark, load) => {
            await renderer.whenIdle();
            if (stopped) {
              throw new Error(RENDER_STOPS.deactivated);
            }
            return renderer.draw(source, dark, load);
          },
        },
        palettes,
        settings,
        exports,
        permits,
        workspace,
        allowed: (permit) =>
          !stopped && enabled() && vscode.workspace.isTrusted && permits.of(permit.key)?.generation === permit.generation,
        tried: (permit, looked): void => {
          if (looked === null) {
            tried.delete(permit.generation);
          } else {
            tried.set(permit.generation, looked);
          }
        },
        waits: (permit, files): void => {
          const unsaved = unsavedAmong(files);
          if (unsaved.length > 0) {
            waiting.set(permit.generation, new Set(unsaved));
          } else {
            // Undone already, while the diagram was drawn.
            sync.schedule(permit.generation);
          }
        },
      };
      const sync = new SaveSync(
        AUTO_EXPORT_DELAY_MS,
        (generation) => {
          waiting.delete(generation);
          return operations.run('plantumlLocal.autoExport', (context) => exportOnSave(context, deps, generation));
        },
        (outcomes) => {
          const stops = stopsToTell(outcomes, told);
          if (stops.length > 0) {
            void operations.run('plantumlLocal.autoExport.notice', (context) => tellStops(context, stops)).catch(() => undefined);
          }
        },
        (generation, error) => {
          const name = permits.all().find((permit) => permit.generation === generation)?.key.name ?? '';
          const message = l10n.t('SVG auto export skipped {0}. {1}', name, error instanceof Error ? error.message : String(error));
          logger.error(message, error);
          return { state: 'blocked', reason: 'error', name, message };
        }
      );
      // Where saving a file exports a diagram's SVG again: where its last
      // export looked for the files it includes, and where one since that
      // wrote nothing looked.
      const watched = (permit: AutoExportPermit): Set<string> => {
        const owner = exports.ownerOf(permit.output);
        const input = owner !== null && sameKey(owner.key, permit.key) ? owner.input : undefined;
        return watchedFiles(input, tried.get(permit.generation) ?? [], (path) => pathKey(path));
      };
      /** Ends each permission of `ended`, its document having `count` of its diagram, and tells of them together. */
      const endAll = async (ended: readonly { permit: AutoExportPermit; count: number }[]): Promise<void> => {
        const outcomes = new Map<string, SyncOutcome>();
        for (const { permit, count } of ended) {
          const { key, generation } = permit;
          await permits.remove(key, generation, (error) => {
            logger.warn(l10n.t('Could not save the SVG auto export permissions. Details: {0}', error instanceof Error ? error.message : String(error)));
          });
          const document = workspace.relativePath(vscode.Uri.parse(key.documentUri));
          const message = l10n.t('SVG auto export ended for {0}. {1}', key.name, goneText(l10n, document, count));
          logger.warn(message);
          outcomes.set(generation, { state: 'disabled', reason: count === 0 ? 'gone' : 'doubled', name: key.name, message });
        }
        sync.note(outcomes);
      };
      // A document renamed, moved or deleted, alone or with its folder, takes
      // its diagrams with it: one that comes to be there later is another
      // document, whose diagrams are not exported under their permissions.
      // Like a diagram's end, looked at whether automatic export is on or not.
      const onGone = (uris: readonly vscode.Uri[]): void => {
        const gone = uris.filter(({ scheme }) => scheme === 'file').map(({ fsPath }) => pathKey(fsPath));
        const ended = permits.all().filter(({ key }) => {
          const path = pathKey(vscode.Uri.parse(key.documentUri).fsPath);
          return gone.some((root) => isWithin(root, path));
        });
        void endAll(ended.map((permit) => ({ permit, count: 0 })));
      };
      const onSave = async (document: vscode.TextDocument): Promise<void> => {
        const all = permits.all();
        if (stopped || all.length === 0 || document.uri.scheme !== 'file') {
          return;
        }
        // An SVG file exported on save, open as text and saved, is no
        // diagram's file: writing it is not taken for a save either.
        const saved = document.uri.toString().toLowerCase();
        if (all.some((permit) => permit.output.toLowerCase() === saved)) {
          return;
        }
        const uriOf = (permit: AutoExportPermit): vscode.Uri => vscode.Uri.parse(permit.key.documentUri);
        // As they are on the save itself: turned on, or trusted, right after
        // it, the next save is the first to export.
        const exporting = enabled() && vscode.workspace.isTrusted;
        // Looked at on every save, whether automatic export is on or not: a
        // diagram removed, or one another now shares the name of, loses its
        // permission, so that a diagram given the name later is not
        // exported under it.
        const text = document.getText();
        await endAll(
          all
            .filter((permit) => sameDocument(uriOf(permit), document.uri))
            .map((permit) => ({ permit, count: outputCandidates(diagramsInText(uriOf(permit), permit.key.container, text), permit.key).length }))
            .filter(({ count }) => count !== 1)
        );
        if (!exporting) {
          return;
        }
        // A file is found by its real path, as the includes look for them.
        const path = document.uri.fsPath;
        const keys = new Set([pathKey(path), pathKey(await realpath(path).catch(() => path))]);
        for (const permit of permits.all()) {
          if (sameDocument(uriOf(permit), document.uri) || [...watched(permit)].some((file) => keys.has(file))) {
            sync.schedule(permit.generation);
          }
        }
      };
      registrations.own(
        vscode.workspace.onDidSaveTextDocument((document) => {
          void onSave(document);
        })
      );
      // Undone, dropped or saved, `document` has no unsaved changes any more:
      // what waited for it alone is due.
      const onUnsavedGone = async (document: vscode.TextDocument, closed: boolean): Promise<void> => {
        const { uri } = document;
        const file = pathKey(uri.fsPath);
        const waits = (): [string, Set<string>][] => (uri.scheme === 'file' ? [...waiting].filter(([, files]) => files.has(file)) : []);
        if (waits().length === 0) {
          return;
        }
        // Before it moves or deletes a file, VS Code takes the document for
        // saved, with what was typed still in it until it is closed.
        if (!closed && (await textOnDisk(l10n, uri).catch(() => null)) !== document.getText()) {
          return;
        }
        // Typed in again meanwhile, or only its language changed, which closes it and opens it again.
        if (unsavedAmong([uri.fsPath]).length > 0) {
          return;
        }
        for (const [generation, files] of waits()) {
          files.delete(file);
          if (files.size === 0) {
            waiting.delete(generation);
            sync.schedule(generation);
          }
        }
      };
      registrations.own(
        vscode.workspace.onDidChangeTextDocument(({ document }) => {
          if (!document.isDirty) {
            void onUnsavedGone(document, false);
          }
        })
      );
      registrations.own(
        vscode.workspace.onDidCloseTextDocument((document) => {
          void onUnsavedGone(document, true);
        })
      );
      registrations.own(
        vscode.workspace.onDidRenameFiles(({ files }) => {
          // Renamed only in case, it is still the same file on Windows and macOS.
          onGone(files.filter(({ oldUri, newUri }) => pathKey(oldUri.fsPath) !== pathKey(newUri.fsPath)).map(({ oldUri }) => oldUri));
        })
      );
      registrations.own(
        vscode.workspace.onDidDeleteFiles(({ files }) => {
          onGone(files);
        })
      );
      // A permission taken back, or given again: what was due under the one before goes.
      registrations.own(
        permits.onDidChange(() => {
          const live = new Set(permits.all().map((permit) => permit.generation));
          sync.retain((generation) => live.has(generation));
          for (const generation of [...tried.keys(), ...waiting.keys()]) {
            if (!live.has(generation)) {
              tried.delete(generation);
              waiting.delete(generation);
            }
          }
        })
      );
      // Exported by hand too, a diagram that stops again is told of again.
      registrations.own(
        exports.onDidRecord((key) => {
          const permit = permits.of(key);
          if (permit !== null) {
            told.delete(permit.generation);
          }
        })
      );
      registrations.own(
        settings.watch(CONFIG.AUTO_EXPORT_ENABLED, undefined, () => {
          if (!enabled()) {
            sync.retain(() => false);
            waiting.clear();
          }
        })
      );
      registrations.defer(() => {
        stopped = true;
        sync.dispose();
      });
      return undefined;
    },
  });
}
