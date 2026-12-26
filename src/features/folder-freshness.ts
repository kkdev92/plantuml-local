/** Check folder exports, optionally reviewing the diagrams from the same source snapshots. */
import { Workspace, type ModuleBuilder, type OperationContext, type WorkspaceService } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { COMMANDS } from '../core/constants';
import { sha256 } from '../core/digest';
import { plainText } from '../core/messages';
import { MAX_BULK_DIAGRAMS } from '../export/exporter';
import { MAX_DOCUMENTS } from '../export/folder';
import { checkFreshness, FRESHNESS_LIMITS, type FreshnessReport, type FreshnessRow } from '../export/freshness';
import { chosenFolder, folderFiles, readFolderSource, unreadCounts, type FolderSource, type Unread } from './bulk-export';
import { CheckFolderExportFreshness, ReviewFolder, Settings } from './contracts';
import { readOutputFile } from './exporting';
import { checkFolderSources, type DiagramReview } from './folder-check';
import { FRESHNESS_ICONS, freshnessDeps, freshnessNotes, freshnessStates, logFreshness, referenceProblemText } from './freshness';
import { notifyWith, outputButton } from './notices';
import { Exports, Palettes, Renderer } from './services';
import { exportDirectory, type SettingsReader } from './settings';

interface CheckedFile {
  uri: vscode.Uri;
  isDirty: boolean;
  digest: string;
  found: FreshnessReport;
}

/** A second document targeting the same image precludes a match, even when only one has a record. */
function withConflicts(file: CheckedFile, owners: Map<string, Set<string>>, workspace: WorkspaceService): FreshnessReport {
  const rows = file.found.rows.map((row): FreshnessRow => {
    const documents = owners.get(row.output.toLowerCase());
    if (documents === undefined || documents.size < 2) {
      return row;
    }
    const others = [...documents].filter((path) => path !== file.uri.toString()).map((path) => workspace.relativePath(vscode.Uri.parse(path)));
    return { ...row, state: 'conflict', reasons: [{ state: 'conflict', why: 'shared', with: others }, ...row.reasons] };
  });
  return { ...file.found, rows };
}

type ReviewItem = vscode.QuickPickItem & { file: CheckedFile; line: number; current: boolean; row?: FreshnessRow };

/** The ordinary check goes straight to the source. The combined review also
 * offers the existing export command for an unambiguous outdated image. */
async function visit(context: OperationContext, picked: ReviewItem, settings?: SettingsReader): Promise<void> {
  const { file, line, row } = picked;
  const { l10n } = context;
  let action = 'source';
  if (settings && row) {
    const choices = [{ label: l10n.t('Go to Diagram'), action: 'source' }];
    if (row.state !== 'missing' && row.state !== 'unsupported') {
      choices.push({ label: l10n.t('Open Image File'), action: 'open' });
    }
    if (row.state === 'stale' || row.state === 'missing') {
      choices.push({ label: l10n.t('Export Diagram as {0}…', row.format.toUpperCase()), action: 'export' });
    }
    const choice = await context.ask.one(choices, { title: picked.label, placeHolder: picked.detail ?? picked.label });
    if (!choice) {
      return;
    }
    action = choice.action;
  }
  const document = await vscode.workspace.openTextDocument(file.uri).then((opened) => opened, () => undefined);
  if (!vscode.workspace.isTrusted || document === undefined || sha256(Buffer.from(document.getText())) !== file.digest) {
    void context.notify.warn(l10n.t('The file changed after its exported images were checked. Check them again.'));
    return;
  }
  if (action === 'source' || !row || !settings) {
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(line, 0, line, 0) });
    return;
  }
  const directory = exportDirectory(context, settings, file.uri);
  if (directory === null) {
    return;
  }
  const output = vscode.Uri.joinPath(file.uri, '..', `${directory}/${row.name}.${row.format}`);
  if (output.toString() !== row.output) {
    void context.notify.warn(l10n.t('The export destination changed. Check the folder again.'));
    return;
  }
  if (action === 'open') {
    if (output.scheme !== 'file' || (await readOutputFile(row.output, FRESHNESS_LIMITS.bytes)).kind !== 'bytes') {
      void context.notify.warn(l10n.t('The image could not be opened. Check the folder again.'));
      return;
    }
    await context.commands.execute('vscode.open', output);
    return;
  }
  await context.commands.execute(row.format === 'svg' ? COMMANDS.EXPORT_SVG : COMMANDS.EXPORT_PNG, {
    uri: file.uri.toString(), line,
  });
}

/** Keep image states, link issues, leftover records and skipped diagrams separate. */
async function reportFolder(
  context: OperationContext,
  workspace: WorkspaceService,
  where: string,
  files: CheckedFile[],
  owners: Map<string, Set<string>>,
  unreadable: string[],
  unreadFolders: readonly Unread[],
  settings: SettingsReader,
  diagrams?: DiagramReview
): Promise<void> {
  const { l10n, logger } = context;
  const states = freshnessStates(l10n);
  const items: ReviewItem[] = [];
  let images = 0;
  let matches = 0;
  let links = 0;
  let orphans = 0;
  let skipped = 0;
  for (const file of files) {
    const found = withConflicts(file, owners, workspace);
    const path = workspace.relativePath(file.uri);
    links += found.references.length;
    orphans += found.orphans.length;
    skipped += found.unnamed + found.invalid;
    if (found.rows.length + found.references.length + found.orphans.length + found.unnamed + found.invalid > 0) {
      logFreshness(context, workspace, file, found);
    }
    for (const row of found.rows) {
      images += 1;
      const current = row.state === 'current';
      if (current) {
        matches += 1;
      }
      items.push({
        label: `$(${FRESHNESS_ICONS[row.state]}) ${row.name}.${row.format}`,
        description: `${states[row.state]} · ${path}:${String(row.line + 1)}`,
        detail: [workspace.relativePath(vscode.Uri.parse(row.output)), ...freshnessNotes(l10n, workspace, row)].join(' '),
        file, line: row.line, current, row,
      });
    }
    for (const problem of found.references) {
      items.push({
        label: `$(link) ${problem.name}`,
        description: `${path}:${String(problem.line + 1)}`,
        detail: referenceProblemText(l10n, problem),
        file, line: problem.line, current: false,
      });
    }
  }
  for (const path of unreadable) {
    logger.info(l10n.t('Could not read {0}. Its images were not checked.', path));
  }
  const parts = [diagrams?.summary ?? where, l10n.t('Images checked: {0}', String(images)), l10n.t('Need review: {0}', String(images - matches))];
  if (links > 0) {
    parts.push(l10n.t('Broken image links: {0}', String(links)));
  }
  if (orphans > 0) {
    parts.push(l10n.t('Records without a matching diagram: {0}', String(orphans)));
  }
  if (skipped > 0) {
    parts.push(l10n.t('Diagrams without a usable name: {0}', String(skipped)));
  }
  if (unreadable.length > 0) {
    parts.push(l10n.t('Unreadable files: {0}', String(unreadable.length)));
  }
  parts.push(...unreadCounts(context, workspace, unreadFolders));
  const summary = parts.join(' · ');
  logger.info(summary);
  const actions = [outputButton(context)];
  if (items.length > 0) {
    items.sort((a, b) => Number(a.current) - Number(b.current));
    actions.unshift({
      title: l10n.t('Review Images…'),
      run: async () => {
        const picked = await context.ask.one(items, {
          title: summary,
          placeHolder: diagrams ? l10n.t('Choose a diagram, image or link to review') : l10n.t('Select an image or link to go to its source'),
          matchOnDescription: true,
          matchOnDetail: true,
        });
        if (picked) {
          await visit(context, picked, diagrams ? settings : undefined);
        }
      },
    });
  }
  const warn = diagrams?.warn === true || images > matches || links + orphans + unreadable.length + unreadFolders.length > 0;
  await notifyWith(context, warn ? 'warn' : 'info', summary, [...(diagrams?.actions ?? []), ...actions]);
}

export function registerFolderFreshness(module: ModuleBuilder): void {
  registerCheck(module, CheckFolderExportFreshness);
  registerCheck(module, ReviewFolder);
}

function registerCheck(module: ModuleBuilder, command: typeof CheckFolderExportFreshness): void {
  const combined = command === ReviewFolder;
  module.commands.handle(command, {
    inject: { settings: Settings.token, exports: Exports, workspace: Workspace, renderer: Renderer, palettes: Palettes },
    execute: async (context: OperationContext, args, { settings, exports, workspace, renderer, palettes }): Promise<void> => {
      const { l10n } = context;
      if (!vscode.workspace.isTrusted) {
        await notifyWith(context, 'warn', l10n.t('Checking exported images is unavailable in Restricted Mode. Trust this workspace to check them.'), [
          { title: l10n.t('Manage Workspace Trust'), run: (): Promise<unknown> => context.commands.execute('workbench.trust.manage') },
        ]);
        return;
      }
      const title = combined ? l10n.t('Review Diagrams and Exports in Folder') : l10n.t('Check Export Freshness in Folder');
      const folder = await chosenFolder(context, workspace, args[0], title);
      if (folder === null) {
        return;
      }
      if (folder.scheme !== 'file') {
        void context.notify.warn(l10n.t('The images exported from a file can be checked only for a file on disk.'));
        return;
      }
      const where = workspace.relativePath(folder);
      const documentsToCheck: FolderSource[] = [];
      const files: CheckedFile[] = [];
      const owners = new Map<string, Set<string>>();
      const unreadable: string[] = [];
      let unreadFolders: Unread[] = [];
      const status = await context.progress.run({ title: l10n.t('Checking exported images…'), cancellable: true }, async (report, signal) => {
        const looked = await folderFiles(folder, signal);
        if (looked === null) {
          return 'documents';
        }
        if (looked === undefined) {
          return 'cancelled';
        }
        const { documents } = looked;
        unreadFolders = looked.unread;
        let diagrams = 0;
        for (const { path, plantUml } of documents) {
          if (signal.aborted) {
            return 'cancelled';
          }
          const uri = vscode.Uri.parse(path);
          report.report({ message: plainText(workspace.relativePath(uri)), increment: 100 / documents.length });
          const source = await readFolderSource(l10n, uri, plantUml).catch(() => undefined);
          if (source === undefined) {
            unreadable.push(workspace.relativePath(uri));
            continue;
          }
          diagrams += source.blocks.length;
          if (diagrams > MAX_BULK_DIAGRAMS) {
            return 'diagrams';
          }
          const directory = exportDirectory(context, settings, uri);
          if (directory === null) {
            return 'invalid';
          }
          const deps = freshnessDeps(settings, exports, uri, signal);
          deps.destination = (output): void => {
            const key = output.toLowerCase();
            const targets = owners.get(key) ?? new Set<string>();
            targets.add(path);
            owners.set(key, targets);
          };
          const found = await checkFreshness(deps, path, source.text, source.blocks, directory, !plantUml);
          if (found === 'cancelled') {
            return 'cancelled';
          }
          if (combined) {
            documentsToCheck.push({ uri, plantUml, blocks: source.blocks });
          }
          files.push({ uri, isDirty: source.isDirty, digest: sha256(Buffer.from(source.text)), found });
        }
        return signal.aborted ? 'cancelled' : 'done';
      });
      if (status === 'done') {
        const review = combined
          ? await checkFolderSources(context, workspace, settings, renderer, palettes, where, documentsToCheck)
          : undefined;
        await reportFolder(context, workspace, where, files, owners, unreadable, unreadFolders, settings, review);
      } else if (status === 'cancelled') {
        void context.notify.info(l10n.t('The check of exported images was cancelled.'));
      } else if (status !== 'invalid') {
        const message = status === 'documents'
          ? l10n.t('{0} has more than {1} Markdown and PlantUML files, too many to check at once. Choose a smaller folder.', where, String(MAX_DOCUMENTS))
          : l10n.t('{0} has more than {1} diagrams, too many to check at once. Choose a smaller folder.', where, String(MAX_BULK_DIAGRAMS));
        await notifyWith(context, 'warn', message, [
          { title: l10n.t('Choose Folder…'), run: (): Promise<unknown> => context.commands.execute(command.descriptor.id) },
        ]);
      }
    },
  });
}
