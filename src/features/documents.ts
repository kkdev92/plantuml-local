/** The document and the diagram a command acts on. */

import type { OperationContext, WorkspaceService } from '@kkdev92/vscode-ext-kit';
import { isUtf8 } from 'node:buffer';
import * as vscode from 'vscode';

import { plainText } from '../core/messages';
import { blockAtLine, findFileDiagrams, findPlantUmlBlocks, type PlantUmlBlock } from '../document/blocks';
import { withOneLineEnd } from '../document/line-ends';
import type { ArtifactKey } from '../export/history';
import { openDocument } from '../includes/host';
import { pathKey } from '../includes/tracking';
import { refuseUntrusted } from './notices';
import type { L10n } from './settings';

/** The document to export from: its text, path and cursor line. */
export interface ActiveDocument {
  text: string;
  path: string;
  /** The cursor line in the document's editor, or null when none is visible. */
  line: number | null;
  /** Kept for the reference updater, which edits the buffer. */
  textDocument: vscode.TextDocument;
  /** The document's version when `text` was read. */
  version: number;
}

/**
 * The diagrams of `document`: the diagrams of a PlantUML file, named after
 * the file when there is one, or the diagram blocks of a Markdown document.
 */
export function diagramsOf(document: vscode.TextDocument, text: string): PlantUmlBlock[] {
  return document.languageId === 'plantuml'
    ? findFileDiagrams(text, withoutExtension(fileNameOf(document)))
    : findPlantUmlBlocks(text);
}

/** The last segment of a document's path: `flows.puml`. */
export function fileNameOf(document: vscode.TextDocument): string {
  return document.uri.path.slice(document.uri.path.lastIndexOf('/') + 1);
}

/** A file name without its extension, which names the only diagram of a PlantUML file. */
export function withoutExtension(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

/**
 * A Markdown or PlantUML document that is a file, or will be one once saved:
 * one whose diagrams are checked for the Problems panel. A notebook's
 * Markdown cells and the read-only side of a diff are documents of these
 * languages too, but there is nowhere to export beside them, and their
 * problems are not the user's to fix there.
 */
export function isDiagramFile(document: vscode.TextDocument): boolean {
  return (
    (document.languageId === 'markdown' || document.languageId === 'plantuml') &&
    (document.isUntitled || vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) === true)
  );
}

/** A Markdown document that is a file, or will be one once saved. */
function isMarkdownFile(document: vscode.TextDocument): boolean {
  return document.languageId === 'markdown' && isDiagramFile(document);
}

/**
 * The Markdown document to export from, or null when there is none or
 * the user declined to choose one.
 *
 * The active editor's document when that is Markdown. Otherwise — the
 * obvious moment to export is while looking at the preview, and a
 * focused webview leaves no active text editor at all — the previewed
 * document cannot be read from the API, so the choice is put to the user
 * rather than guessed from whichever Markdown editor happens to be
 * visible: that one may well be another document. A single open Markdown
 * document is taken without asking.
 */
async function chooseMarkdownDocument(
  context: OperationContext,
  workspace: WorkspaceService,
  words: ChoiceWords = exportWords(context.l10n)
): Promise<vscode.TextDocument | null> {
  const active = vscode.window.activeTextEditor;
  if (active?.document.languageId === 'markdown') {
    return active.document;
  }

  const open = vscode.workspace.textDocuments.filter(isMarkdownFile);
  if (open.length === 0) {
    void context.notify.warn(plainText(words.none));
    return null;
  }
  if (open.length === 1) {
    return open[0] ?? null;
  }

  // Visible documents first: the previewed one is usually among them.
  const visible = new Set(
    vscode.window.visibleTextEditors.map((editor) => editor.document.uri.toString())
  );
  const items = [
    ...open.filter((document) => visible.has(document.uri.toString())),
    ...open.filter((document) => !visible.has(document.uri.toString())),
  ].map((document) => ({ label: workspace.relativePath(document.uri), document }));
  const picked = await context.ask.one(items, { title: words.title });
  return picked?.document ?? null;
}

/** What choosing a Markdown document says: with none open, and over the list of those that are. */
interface ChoiceWords {
  none: string;
  title: string;
}

/** What choosing the document to export from says. */
function exportWords(l10n: L10n): ChoiceWords {
  return {
    none: l10n.t('Open a Markdown file to export its diagrams.'),
    title: l10n.t('Select the Markdown file to export diagrams from'),
  };
}

/**
 * The document to export from, or null after explaining why there is
 * none: the document {@link pickDocument} finds, in a trusted workspace
 * and saved, so that there is a folder to write beside.
 */
export async function activeDocument(
  context: OperationContext,
  workspace: WorkspaceService,
  plantUml: boolean,
  target: ExportTarget | null = null
): Promise<ActiveDocument | null> {
  // Writing files is the one thing this extension promises not to do in
  // an untrusted workspace. Checked here rather than through a command
  // `enablement` clause: that only hides the command, leaving someone who
  // went looking for it with no idea why it is missing.
  if (!vscode.workspace.isTrusted) {
    void refuseUntrusted(context);
    return null;
  }
  const document = await pickDocument(context, workspace, plantUml, target);
  if (document === null) {
    return null;
  }
  if (document.textDocument.isUntitled) {
    // There is no folder to write beside.
    void context.notify.warn(context.l10n.t('Save the file before exporting.'));
    return null;
  }
  return document;
}

/**
 * The document a command acts on, or null after explaining why there is
 * none: the document `target` names, else a Markdown document, or with
 * `plantUml`, the PlantUML file in the active editor. `words` are what
 * choosing a Markdown document says; an export's by default.
 *
 * `vscode.window` rather than the kit's editor service because export
 * needs the document's own URI to resolve a relative directory against,
 * and the cursor's line number rather than its text.
 */
export async function pickDocument(
  context: OperationContext,
  workspace: WorkspaceService,
  plantUml: boolean,
  target: ExportTarget | null,
  words?: ChoiceWords
): Promise<ActiveDocument | null> {
  const active = vscode.window.activeTextEditor?.document;
  const document =
    target !== null
      ? await vscode.workspace.openTextDocument(target.uri).then(
          (opened) => opened,
          () => null
        )
      : plantUml && active?.languageId === 'plantuml'
        ? active
        : await chooseMarkdownDocument(context, workspace, words);
  if (document === null) {
    return null;
  }
  // Split editors can show the very same document at different lines.
  const current = vscode.window.activeTextEditor;
  const editor = current?.document === document
    ? current
    : vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
  return {
    text: document.getText(),
    path: document.uri.toString(),
    line: target?.line ?? editor?.selection.active.line ?? null,
    textDocument: document,
    version: document.version,
  };
}

/** Revalidate the exact diagram identity and the uniqueness of its output.
 * A case-only rename does not inherit the earlier diagram's permission. */
export function outputCandidates(blocks: readonly PlantUmlBlock[], key: ArtifactKey): PlantUmlBlock[] {
  const name = key.name.toLowerCase();
  const matches = blocks.filter((block) => block.name?.toLowerCase() === name);
  return matches.some((block) => block.name === key.name && block.nameBasis === key.nameBasis) ? matches : [];
}

/** A file and the line of a diagram in it, as the `.puml` preview names what it shows. */
interface ExportTarget {
  uri: vscode.Uri;
  line: number;
}

/** The {@link ExportTarget} an export command was given, checked; null for anything else. */
export function exportTarget(value: unknown): ExportTarget | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { uri, line } = value as { uri?: unknown; line?: unknown };
  return typeof uri === 'string' && typeof line === 'number' && Number.isInteger(line) && line >= 0
    ? { uri: vscode.Uri.parse(uri), line }
    : null;
}

/**
 * The diagram a command acts on in `document`: the block under the cursor,
 * or the only block when there is nothing to choose between — a document
 * picked from a list has no cursor. Null after saying where to put the
 * cursor.
 */
export async function diagramAtCursor(context: OperationContext, document: ActiveDocument): Promise<PlantUmlBlock | null> {
  const blocks = diagramsOf(document.textDocument, document.text);
  const atCursor = document.line === null ? null : blockAtLine(blocks, document.line);
  const block = atCursor ?? (blocks.length === 1 ? (blocks[0] ?? null) : null);
  if (block === null) {
    await context.notify.warn(
      plainText(
        document.textDocument.languageId === 'plantuml'
          ? context.l10n.t('Place the cursor in the source code of the diagram you want to export.')
          : context.l10n.t('Place the cursor inside the PlantUML code block you want to export.')
      )
    );
  }
  return block;
}

/**
 * Whether `a` and `b` are the same document. Windows and macOS take a path
 * spelt in another case for the same file, and VS Code opens a document under
 * the spelling it is given: from the Explorer, a link or another program.
 */
export function sameDocument(a: vscode.Uri, b: vscode.Uri): boolean {
  return a.toString() === b.toString() || (a.scheme === 'file' && b.scheme === 'file' && pathKey(a.fsPath) === pathKey(b.fsPath));
}

/** The document open for `uri`, under the very same URI when there is one; see {@link sameDocument}. */
export function openedAt(uri: vscode.Uri): vscode.TextDocument | undefined {
  return (
    vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString()) ??
    (uri.scheme === 'file' ? openDocument(uri.fsPath) : undefined)
  );
}

/**
 * The text of the document at `uri` as it is on disk, as VS Code has it once
 * it opens the file: in the encoding set for the file, or the one its byte
 * order mark says, and with line ends of one kind. So a diagram is drawn the
 * same, and found as it was recorded, whether its document is open or not.
 *
 * Rejects, with a reason fit to show, when the file cannot be read, and when
 * it is not text in that encoding: each byte that is none reads as a
 * replacement character, which would be written to the image in place of the
 * document's own. One that is written in the file is a character like any other.
 */
export async function textOnDisk(l10n: L10n, uri: vscode.Uri): Promise<string> {
  const bytes = await vscode.workspace.fs.readFile(uri);
  const text = await vscode.workspace.decode(bytes, { uri });
  if (text.includes('\ufffd') && !isUtf8(bytes)) {
    throw new Error(
      l10n.t(
        'The file is not text in the encoding VS Code reads it with. Save it with UTF-8 encoding, or set files.encoding to the encoding it has.'
      )
    );
  }
  return withOneLineEnd(text);
}

/**
 * The diagrams of the document at `uri` as it is now: as an editor has it
 * open, unsaved changes and all, else as it is on disk; none once it cannot
 * be read. `container` says what kind of document it is.
 */
export async function diagramsNow(l10n: L10n, uri: vscode.Uri, container: 'markdown' | 'plantuml-file'): Promise<PlantUmlBlock[]> {
  const open = openedAt(uri);
  let text: string;
  try {
    text = open?.getText() ?? (await textOnDisk(l10n, uri));
  } catch {
    return [];
  }
  return diagramsInText(uri, container, text);
}

/** The diagrams of `text`, the text of the document at `uri`: a Markdown document or a PlantUML file, as `container` says. */
export function diagramsInText(uri: vscode.Uri, container: 'markdown' | 'plantuml-file', text: string): PlantUmlBlock[] {
  return container === 'markdown'
    ? findPlantUmlBlocks(text)
    : findFileDiagrams(text, withoutExtension(uri.path.slice(uri.path.lastIndexOf('/') + 1)));
}
