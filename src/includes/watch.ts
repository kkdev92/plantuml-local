import { dirname } from 'node:path';
import * as vscode from 'vscode';

import { DependencyFolders, folderKey, foldersAbove, pathKey } from './tracking';

/**
 * Tells when a file that a diagram with a local include depends on changes:
 * edited in the editor, saved, closed with its changes thrown away, or
 * created, changed or deleted on disk. An edit that leaves nothing to save,
 * as undoing the others does, tells as a save would. A folder renamed, moved
 * or deleted with such files in it, for which VS Code tells of the folder
 * alone, tells for all of them: in a workspace folder, the folders above
 * those of the files are watched as well.
 *
 * The folders of the files are watched with a pattern that does not recurse,
 * which VS Code serves from its watcher of the workspace and, for a folder
 * that `files.watcherExclude` leaves out, from a watcher of its own. It reads
 * the setting as a watcher is created, so the watchers are created again when
 * it changes. That watcher of its own reports nothing for an exclude pattern
 * ending in `/**`, such as `**\/generated/**`: VS Code (1.140) appends another
 * `/**`, which then matches no file. A change made outside VS Code in such a
 * folder goes unseen; one made in the editor is still seen.
 *
 * Saving a file reports it twice, as saved and as changed on disk; changes
 * are gathered for a moment and reported at once, each path saying whether
 * it was saved or changed on disk (true) or only edited (false).
 */

/** How long changes are gathered before they are reported, in milliseconds. */
const GATHER_MS = 100;

export class IncludeWatcher implements vscode.Disposable {
  private readonly folders = new DependencyFolders();
  private readonly watchers = new Map<string, vscode.FileSystemWatcher>();
  private readonly emitter = new vscode.EventEmitter<ReadonlyMap<string, boolean>>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private pending = new Map<string, { saved: boolean; edited: vscode.TextDocument | undefined }>();
  private timer: NodeJS.Timeout | undefined;

  /** Fires with the changed path keys, each true when saved or changed on disk. */
  readonly onDidChange = this.emitter.event;

  constructor() {
    this.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length > 0) {
          this.note(event.document.uri, false, event.document);
        }
      }),
      vscode.workspace.onDidSaveTextDocument((document) => {
        this.note(document.uri, true);
      }),
      // Unsaved changes thrown away: the file on disk is what is read now.
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.note(document.uri, true);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('files.watcherExclude')) {
          this.rewatch();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.follow();
      })
    );
  }

  /** Remembers that a render depends on `paths` (path keys). */
  remember(paths: readonly string[]): void {
    if (this.folders.remember(paths)) {
      this.follow();
    }
  }

  /** Has a watcher for each folder to watch and those above it, and for no other. */
  private follow(): void {
    const roots = (vscode.workspace.workspaceFolders ?? []).map(({ uri }) => pathKey(uri.fsPath));
    const wanted = new Set([...this.folders.folders].flatMap((folder) => [folder, ...foldersAbove(folder, roots)]));
    for (const [folder, watcher] of this.watchers) {
      if (!wanted.has(folder)) {
        watcher.dispose();
        this.watchers.delete(folder);
      }
    }
    for (const folder of wanted) {
      if (!this.watchers.has(folder)) {
        this.watch(folder);
      }
    }
  }

  private watch(folder: string): void {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '*'));
    const changed = (uri: vscode.Uri): void => {
      this.note(uri, true);
    };
    const moved = (uri: vscode.Uri): void => {
      const key = pathKey(uri.fsPath);
      if (this.folders.holds(key)) {
        this.gather(folderKey(key), true);
      }
      this.note(uri, true);
    };
    watcher.onDidCreate(moved);
    watcher.onDidChange(changed);
    watcher.onDidDelete(moved);
    this.watchers.set(folder, watcher);
  }

  /** Creates every watcher again, with `files.watcherExclude` as it is now. */
  private rewatch(): void {
    for (const watcher of this.watchers.values()) {
      watcher.dispose();
    }
    this.watchers.clear();
    this.follow();
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const watcher of this.watchers.values()) {
      watcher.dispose();
    }
    this.watchers.clear();
    this.folders.clear();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.emitter.dispose();
  }

  private note(uri: vscode.Uri, saved: boolean, edited?: vscode.TextDocument): void {
    if (uri.scheme !== 'file') {
      return;
    }
    const key = pathKey(uri.fsPath);
    // Only a folder some diagram depends on: every keystroke anywhere comes here.
    if (this.folders.has(dirname(key))) {
      this.gather(key, saved, edited);
    }
  }

  /** Reports the change to `key`, a file or a folder ({@link folderKey}), with those of the same moment. */
  private gather(key: string, saved: boolean, edited?: vscode.TextDocument): void {
    const before = this.pending.get(key);
    this.pending.set(key, { saved: before?.saved === true || saved, edited: edited ?? before?.edited });
    if (this.timer === undefined) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        const { pending } = this;
        this.pending = new Map();
        // Whether an edit leaves something to save is asked only now: VS Code
        // (1.144) tells of the first edit of a document before it takes the
        // document for unsaved.
        this.emitter.fire(new Map([...pending].map(([path, { saved: written, edited: document }]) => [path, written || document?.isDirty === false])));
      }, GATHER_MS);
    }
  }
}
