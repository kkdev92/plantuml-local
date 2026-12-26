/** What every export needs: how a diagram is drawn for a file, and how the file is read and written. */

import type { OperationContext, WorkspaceService } from '@kkdev92/vscode-ext-kit';
import { randomBytes } from 'node:crypto';
import { rename as renameOnDisk } from 'node:fs/promises';
import { join } from 'node:path';
import * as vscode from 'vscode';

import type { DrawingDeps, ExporterDeps, ReplaceTarget } from '../export/exporter';
import type { OutputRead } from '../export/freshness';
import type { ExportLedger } from '../export/history';
import { shippedRenderer } from '../export/manifest';
import { recheckInputs, type InputChange } from '../export/recheck';
import { errorMessage, plainText } from '../core/messages';
import { replaceFile } from '../export/rename';
import type { ReplayReason } from '../export/replay';
import { HELP_ENGINE } from '../language/hover';
import { readingNow, type Renderer as DiagramRenderer } from '../includes/host';
import type { ReadSnapshot } from '../includes/snapshot';
import type { ThemePalettes } from '../render/palette';
import { diagramsNow, outputCandidates } from './documents';
import { drawPng } from './png-panel';
import { drawWith } from './services';
import { exportPngScale, exportsDark, includePathsOf, type L10n, type SettingsReader } from './settings';
import { engineErrorMessage } from './words';

/** Apply the same case-insensitive output identity as export ownership. */
export function isDirtyAt(path: string): boolean {
  const output = path.toLowerCase();
  return vscode.workspace.textDocuments.some((open) => open.isDirty && open.uri.toString().toLowerCase() === output);
}

/**
 * What drawing a diagram of `document` as it is exported needs, with
 * `render` to draw it: the palette and PNG scale set for the document, and
 * the reasons given for a diagram that cannot be drawn.
 */
export function drawingDeps(
  l10n: L10n,
  render: DrawingDeps['render'],
  palettes: ThemePalettes,
  settings: SettingsReader,
  document: vscode.Uri
): DrawingDeps {
  return {
    errorMessage: (message) => errorMessage(message, l10n),
    render,
    resolvePalette: (source, dark, included) => palettes.resolve(source, dark, included),
    remoteReferenceMessage: l10n.t(
      'Loading files or themes from URLs (!include, !theme) is not supported. Use files in your workspace or bundled libraries and themes.'
    ),
    emojiUnavailableMessage: l10n.t(
      'Emoji syntax (<:name:>) is not supported because emoji images are not included with this extension.'
    ),
    severalDiagramsMessage: l10n.t(
      'Each PlantUML code block can contain only one diagram. Move each diagram into a separate code block.'
    ),
    pagesMessage: l10n.t(
      'Multi-page diagrams (newpage) are not supported. Split the pages into separate diagrams.'
    ),
    formulaMessage: (tag) => l10n.t('The bundled engine shows {0} formulas as plain text.', tag),
    embeddedDiagramMessage: l10n.t('The bundled engine does not draw a diagram embedded with {{ … }}; it is left out of the diagram.'),
    imageMessage: l10n.t('The bundled engine draws only images written inline as PNG (data:image/png;base64,…); any other image is drawn as placeholder text.'),
    engineErrorMessage: (message, line) => engineErrorMessage(l10n, message, line),
    pngTooLargeMessage: (width, height, fits) =>
      fits === null
        ? l10n.t(
            'The PNG would be {0} × {1} pixels even at the smallest scale, over the size limit for PNG images. Export as SVG instead.',
            String(width),
            String(height)
          )
        : l10n.t(
            'The PNG would be {0} × {1} pixels, over the size limit for PNG images. Set the PNG scale to {2} in Settings, or export as SVG.',
            String(width),
            String(height),
            String(fits)
          ),
    pngFailedMessage: l10n.t('The PNG was not created correctly. Try exporting as SVG.'),
    svgTooLargeMessage: (bytes) =>
      l10n.t(
        'The SVG text is {0} MiB, over the 32 MiB that can be copied. Export the diagram as an SVG file instead.',
        String(Math.ceil(bytes / (1024 * 1024)))
      ),
    pngScale: (): number => exportPngScale(settings, document),
    isDark: (): boolean => exportsDark(settings, document),
  };
}

/** How many of the things that changed the reason a drawing was not written names; past that, it ends in an ellipsis. */
const STALE_NAMED = 5;

/**
 * Why a drawing was not written: what it was drawn from changed once it
 * was drawn — the diagram itself, where its includes are looked for, a file
 * it asked for found elsewhere or not at all, a file's text — each named
 * once, a file by its path in the workspace (`opened` gives it as VS Code
 * knows it).
 */
function staleInputsMessage(
  l10n: L10n,
  workspace: WorkspaceService,
  changes: readonly InputChange[],
  opened: (path: string) => string
): string {
  const named = [
    ...new Set(
      changes.map((change): string => {
        switch (change.change) {
          case 'diagram':
            return l10n.t('the diagram itself');
          case 'context':
            return l10n.t('where its included files are looked for');
          case 'answer':
            return change.path;
          case 'file':
            return workspace.relativePath(vscode.Uri.file(opened(change.file)));
        }
      })
    ),
  ];
  const listed = named.slice(0, STALE_NAMED).join(', ') + (named.length > STALE_NAMED ? ', …' : '');
  return l10n.t('What the diagram was drawn from changed during export, so it was not written: {0}. Export again.', listed);
}

/**
 * Resolves a path against the document's own folder and writes through
 * `vscode.workspace.fs`, so exporting works on remote and virtual file
 * systems rather than only on local disk; only a file replaced on disk is
 * renamed over with the file system's own rename (src/export/rename.ts).
 * With `snapshot`, the reads of one export, the diagrams are drawn from what
 * it read first, and each file written is recorded with what it was drawn
 * from.
 */
export function exporterDeps(
  context: OperationContext,
  renderer: DiagramRenderer,
  palettes: ThemePalettes,
  settings: SettingsReader,
  exports: ExportLedger,
  workspace: WorkspaceService,
  document: vscode.Uri,
  snapshot?: ReadSnapshot
): ExporterDeps {
  const draw = drawWith(renderer, settings, context.l10n, undefined, snapshot);
  // What is at `uri`, or null when nothing is. Rejects when a folder is:
  // renaming a file over a folder deletes the folder and all it holds.
  const notAFolder = async (uri: vscode.Uri): Promise<vscode.FileStat | null> => {
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch (error: unknown) {
      if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
        return null;
      }
      throw error;
    }
    if ((stat.type & vscode.FileType.Directory) !== 0) {
      throw new Error(
        context.l10n.t('Cannot save to {0} because a folder with that name already exists.', workspace.relativePath(uri))
      );
    }
    return stat;
  };
  return {
    ...drawingDeps(context.l10n, (source, dark) => draw(source, dark, document.toString()), palettes, settings, document),
    invalidNameMessage: context.l10n.t(
      'Use 1–128 letters (A–Z, a–z), digits, hyphens, or underscores. Reserved file names such as CON are not allowed.'
    ),
    sameFileMessage: context.l10n.t('Multiple diagrams would be saved to the same file. Give each diagram a unique name or use separate export folders.'),
    changedMessage: context.l10n.t('The image file changed during export, so it was not overwritten. Check it, then export again.'),
    dirtyMessage: context.l10n.t('The image file is open with unsaved changes, so it was not overwritten. Save or revert it, then export again.'),
    spoolChangedMessage: context.l10n.t('The temporary copy of the image changed during export, so it was not written. Export again.'),
    toPng: (svg, width, height, background) => drawPng(context.l10n, svg, width, height, background),
    resolve: (documentPath, relative) =>
      vscode.Uri.joinPath(vscode.Uri.parse(documentPath), '..', relative).toString(),
    readExisting: async (path): Promise<Uint8Array | null> => {
      const uri = vscode.Uri.parse(path);
      return (await notAFolder(uri)) === null ? null : vscode.workspace.fs.readFile(uri);
    },
    ownerOf: (path) => exports.ownerOf(path),
    wroteBefore: (path, source, existing) => exports.wroteBefore(path, source, existing),
    // Open with unsaved edits, it is someone's work, whoever wrote it last.
    isDirty: isDirtyAt,
    rendererIdentity: () => shippedRenderer(__dirname, join(__dirname, '..', 'media', 'png', 'png.js'), HELP_ENGINE),
    staleInputs: async ({ document, key, drawnFrom }): Promise<string | null> => {
      if (drawnFrom === undefined) {
        return null;
      }
      const uri = vscode.Uri.parse(document);
      const reading = await readingNow(uri, { includePaths: (each) => includePathsOf(settings, each) });
      // One without a name of its own is not found again: its text is the one asked for.
      const matches = key === null ? [] : outputCandidates(await diagramsNow(context.l10n, uri, key.container), key);
      const block = matches.length === 1 ? matches[0] : undefined;
      const changes = await recheckInputs(drawnFrom, block?.raw ?? null, reading.access, reading.openText);
      return changes.length === 0 ? null : staleInputsMessage(context.l10n, workspace, changes, reading.opened);
    },
    record: (key, path, content, input) =>
      exports.record(key, path, content, input, (error) => {
        context.logger.warn(context.l10n.t(
          'Could not save export history for {0}. You may be asked before overwriting this file next time. Details: {1}',
          path,
          error instanceof Error ? error.message : String(error)
        ));
      }),
    lock: (path, task) => exports.lock(path, task),
    confirmReplace: (targets, canKeep) => confirmReplace(context, workspace, targets, canKeep),
    // Written beside the target first and renamed over it, so a write that
    // fails part way leaves the old file in place, not half an image.
    writeFile: async (path, content, replace): Promise<void> => {
      const target = vscode.Uri.parse(path);
      const folder = vscode.Uri.joinPath(target, '..');
      const name = target.path.slice(target.path.lastIndexOf('/') + 1);
      const random = randomBytes(4).toString('hex');
      const temporary = vscode.Uri.joinPath(folder, `.${name}.${random}.tmp`);
      await vscode.workspace.fs.createDirectory(folder);
      try {
        const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
        await vscode.workspace.fs.writeFile(temporary, bytes);
        if (replace && target.scheme === 'file') {
          // In one step, so that the editors showing the file stay open.
          await replaceFile({
            rename: () => renameOnDisk(temporary.fsPath, target.fsPath),
            windows: process.platform === 'win32',
            wait: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
            now: () => Date.now(),
            refuseFolder: async () => {
              await notAFolder(target);
            },
            fallback: async () => {
              await vscode.workspace.fs.rename(temporary, target, { overwrite: true });
            },
          });
        } else {
          // VS Code's rename elsewhere than on disk, and for a new file, where
          // it writes over no file put there since it was looked at.
          await vscode.workspace.fs.rename(temporary, target, { overwrite: replace });
        }
      } catch (error: unknown) {
        await Promise.resolve(vscode.workspace.fs.delete(temporary)).catch(() => undefined);
        throw error;
      }
    },
    // Past what an export holds in memory (src/export/buffer.ts), a drawing
    // waits in a temporary file in the folder its file goes to, made when
    // there is none, as writing the file would make it.
    spool: async (path, bytes): Promise<{ file: string; made: string[] }> => {
      const target = vscode.Uri.parse(path);
      const folder = vscode.Uri.joinPath(target, '..');
      const name = target.path.slice(target.path.lastIndexOf('/') + 1);
      const file = vscode.Uri.joinPath(folder, `.${name}.${randomBytes(4).toString('hex')}.tmp`);
      const made = await foldersMissing(folder);
      try {
        await vscode.workspace.fs.createDirectory(folder);
        await vscode.workspace.fs.writeFile(file, bytes);
      } catch (error: unknown) {
        await Promise.resolve(vscode.workspace.fs.delete(file)).catch(() => undefined);
        for (const madeFolder of [...made].reverse()) {
          await deleteEmptyFolder(madeFolder);
        }
        throw error;
      }
      return { file: file.toString(), made: made.map((uri) => uri.toString()) };
    },
    readSpool: async (file): Promise<Uint8Array | null> => {
      try {
        return await vscode.workspace.fs.readFile(vscode.Uri.parse(file));
      } catch (error: unknown) {
        if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
          return null;
        }
        throw error;
      }
    },
    deleteSpool: async (file): Promise<void> => {
      const uri = vscode.Uri.parse(file);
      try {
        await vscode.workspace.fs.delete(uri, { recursive: false });
      } catch (error: unknown) {
        if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) {
          context.logger.warn(
            context.l10n.t(
              'Could not delete {0}, a temporary file of the export. You can delete it. Details: {1}',
              workspace.relativePath(uri),
              error instanceof Error ? error.message : String(error)
            )
          );
        }
      }
    },
    deleteFolder: (folder) => deleteEmptyFolder(vscode.Uri.parse(folder)),
  };
}

/**
 * The file at `path`, read through `vscode.workspace.fs`, as the export
 * reads it: its bytes only when it is a file of at most `limit` bytes. A
 * link, even a broken one, says so: where it leads is not looked at.
 */
export async function readOutputFile(path: string, limit: number): Promise<OutputRead> {
  const failed = (error: unknown): OutputRead =>
    error instanceof vscode.FileSystemError && error.code === 'FileNotFound'
      ? { kind: 'none' }
      : { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  const uri = vscode.Uri.parse(path);
  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(uri);
  } catch (error: unknown) {
    return failed(error);
  }
  if ((stat.type & vscode.FileType.SymbolicLink) !== 0) {
    return { kind: 'link' };
  }
  if ((stat.type & vscode.FileType.File) === 0) {
    return { kind: 'not-file' };
  }
  if (stat.size > limit) {
    return { kind: 'too-large' };
  }
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    // Grown since it was looked at: no more is made of it than of one that size.
    return bytes.byteLength > limit ? { kind: 'too-large' } : { kind: 'bytes', bytes };
  } catch (error: unknown) {
    return failed(error);
  }
}

/** How many of the lines that make an image's text uncertain a reason names; past that, it ends in an ellipsis. */
export const REPLAY_NAMED = 3;

/** What makes an image's text uncertain, as it is written in the text, and the file it is in when not the diagram's own. */
export function replayReasonText(l10n: L10n, workspace: WorkspaceService, reason: ReplayReason): string {
  const at = reason.what.indexOf(':');
  const kind = reason.what.slice(0, at);
  const name = reason.what.slice(at + 1);
  const what =
    kind === 'function'
      ? `%${name}()`
      : kind === 'theme'
        ? `!theme ${name}`
        : kind === 'library'
          ? `<${name}>`
          : l10n.t('a preprocessor line');
  return reason.file === null ? what : l10n.t('{0} in {1}', what, workspace.relativePath(vscode.Uri.file(reason.file)));
}

/**
 * The folders to make for `folder` to be there, outermost first: none when
 * it is there already.
 */
async function foldersMissing(folder: vscode.Uri): Promise<vscode.Uri[]> {
  const missing: vscode.Uri[] = [];
  let at = folder;
  for (;;) {
    try {
      await vscode.workspace.fs.stat(at);
      return missing;
    } catch (error: unknown) {
      if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) {
        throw error;
      }
    }
    missing.unshift(at);
    const parent = vscode.Uri.joinPath(at, '..');
    if (parent.toString() === at.toString()) {
      return missing;
    }
    at = parent;
  }
}

/** Deletes `folder` when it is empty, and leaves it otherwise. Never rejects. */
async function deleteEmptyFolder(folder: vscode.Uri): Promise<void> {
  try {
    if ((await vscode.workspace.fs.readDirectory(folder)).length === 0) {
      // VS Code refuses to delete a folder that is not empty without `recursive`.
      await vscode.workspace.fs.delete(folder, { recursive: false });
    }
  } catch {
    // Gone already, or filled meanwhile: either way, not this export's to delete.
  }
}

/**
 * Asks before replacing `targets`, files that hold something other than
 * their diagram: why a file an earlier version exported is asked about,
 * and that a file replaced becomes its diagram's own to replace without
 * asking. With `canKeep`, the files can be kept and the rest written.
 */
function confirmReplace(
  context: OperationContext,
  workspace: WorkspaceService,
  targets: readonly ReplaceTarget[],
  canKeep: boolean
): Promise<'replace' | 'keep' | undefined> {
  const fileOf = (target: ReplaceTarget): string => workspace.relativePath(vscode.Uri.parse(target.path));
  const replace = { title: context.l10n.t('Overwrite'), value: 'replace' as const };
  const keep = { title: context.l10n.t('Keep Existing Files'), value: 'keep' as const };
  const actions = canKeep ? [replace, keep] : [replace];
  const earlier = targets.some((target) => target.byEarlierVersion);
  const recorded = targets.every((target) => target.recorded);
  // VS Code adds a Cancel button to a modal, which answers undefined.
  const [only] = targets;
  if (targets.length === 1 && only !== undefined) {
    const detail = [
      ...(earlier
        ? [context.l10n.t('An earlier version of PlantUML Local exported this file. Exports are now recorded per diagram, so it asks once before overwriting such a file.')]
        : []),
      ...(recorded
        ? [context.l10n.t("Once overwritten, the file is recorded as this diagram's export, and exporting the diagram again overwrites it without asking.")]
        : []),
    ];
    return context.notify.warn(
      plainText(context.l10n.t('{0} already exists and has different contents. Overwrite it?', fileOf(only))),
      { modal: true, ...(detail.length > 0 ? { detail: detail.join('\n\n') } : {}), actions }
    );
  }
  const files = targets.map((target) =>
    target.byEarlierVersion ? context.l10n.t('{0} (exported by an earlier version)', fileOf(target)) : fileOf(target)
  );
  const detail = [
    files.join('\n'),
    ...(earlier
      ? [context.l10n.t('Files exported by an earlier version of PlantUML Local are asked about once, as exports are now recorded per diagram.')]
      : []),
    ...(recorded
      ? [context.l10n.t("Once overwritten, each file is recorded as its diagram's export, and exporting the diagrams again overwrites them without asking.")]
      : []),
  ];
  return context.notify.warn(
    plainText(context.l10n.t('{0} files already exist and have different contents. Overwrite them?', String(targets.length))),
    { modal: true, detail: detail.join('\n\n'), actions }
  );
}
