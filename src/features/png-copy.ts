/** Copying a diagram of a source file to the clipboard as a PNG: the command, and the panel whose button copies. */

import {
  Operations,
  Workspace,
  createWebviewHtml,
  escapeHtml,
  generateCSP,
  generateNonce,
  type ModuleBuilder,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { EXTENSION_ID } from '../core/constants';
import { plainText } from '../core/messages';
import { notationNotes, preparePng, type PngSource } from '../export/exporter';
import { parsePngCopyRequest, pngCopyBody } from '../viewer/png-copy';
import { CopyPng, Settings } from './contracts';
import { diagramAtCursor, diagramsOf, exportTarget, fileNameOf, pickDocument } from './documents';
import { problemsOrOutput } from './export';
import { exporterDeps } from './exporting';
import { notifyWith } from './notices';
import { Exports, Palettes, Renderer } from './services';
import type { L10n } from './settings';

/** The view type of the panel that copies a diagram as a PNG. */
const PNG_COPY_PANEL_TYPE = `${EXTENSION_ID}.pngCopy`;

/** A picture the panel shows, ready to be copied. */
interface Picture {
  /** Names this picture among those the panel has shown: the page says it back with all it asks. */
  token: number;
  /** The document the diagram is in. */
  uri: string;
  /** The diagram's text, as it was drawn. */
  raw: string;
  /** What the page shows of it, and draws the PNG from. */
  show: { name: string; size: string; notes: string } & PngSource;
  /** Whether the document no longer holds the diagram as it was drawn. */
  stale: boolean;
  /** The copies the page was told to go on with, by the numbers it gave them. */
  allowed: Set<number>;
}

/**
 * The panel that copies a diagram as a PNG. An image reaches the clipboard
 * only from a page, and only while the page handles a press there: so the
 * command shows the picture in a panel, and the panel's button copies it,
 * as the Copy button of the `.puml` preview does. One panel serves: the
 * next diagram is shown in it. The page is untrusted; it is given the
 * picture and says which copy it asks about, and nothing it sends names a
 * file or a diagram.
 */
function copyPanel(l10n: L10n, done: () => void): { show(picture: Omit<Picture, 'token' | 'allowed'>): void } {
  let panel: vscode.WebviewPanel | null = null;
  let ready = false;
  let picture: Picture | null = null;
  let tokens = 0;
  const staleMessage = l10n.t('The diagram has changed since this picture was made. Run Copy Diagram as PNG again.');
  const post = (message: Record<string, unknown>): void => {
    void panel?.webview.postMessage(message);
  };
  const showNow = (): void => {
    if (ready && picture !== null) {
      post({ type: 'show', token: picture.token, ...picture.show });
      if (picture.stale) {
        post({ type: 'stale', token: picture.token });
      }
    }
  };
  const setStale = (stale: boolean): void => {
    if (picture !== null && picture.stale !== stale) {
      picture.stale = stale;
      post({ type: stale ? 'stale' : 'fresh', token: picture.token });
    }
  };

  const open = (): vscode.WebviewPanel => {
    const media = vscode.Uri.joinPath(vscode.Uri.file(__dirname), '..', 'media', 'png');
    const opened = vscode.window.createWebviewPanel(
      PNG_COPY_PANEL_TYPE,
      l10n.t('Copy Diagram as PNG'),
      // With the focus: the button is pressed there.
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, enableForms: false, localResourceRoots: [media] }
    );
    const nonce = generateNonce();
    opened.webview.html = createWebviewHtml({
      title: l10n.t('Copy Diagram as PNG'),
      // The picture is shown, and drawn into the PNG, from a Blob URL.
      csp: generateCSP(opened.webview, { nonce, imgSrc: ['blob:'] }),
      styles: [opened.webview.asWebviewUri(vscode.Uri.joinPath(media, 'copy.css')).toString()],
      scripts: [opened.webview.asWebviewUri(vscode.Uri.joinPath(media, 'copy.js')).toString()],
      nonce,
      body: pngCopyBody(
        {
          copy: l10n.t('Copy'),
          copying: l10n.t('Copying the diagram…'),
          copied: l10n.t('Copied the diagram to the clipboard.'),
          // The page puts the reason in place of {0}.
          failed: l10n.t('Could not copy the diagram: {0}', '{0}'),
          unmade: l10n.t('The PNG was not created correctly. Try exporting as SVG.'),
          unwritten: l10n.t('The clipboard did not take the image. Try again, or export the diagram as PNG.'),
          stale: staleMessage,
        },
        escapeHtml
      ),
    });
    // Whether the document still holds the diagram the picture was drawn from.
    const holds = (document: vscode.TextDocument): boolean =>
      diagramsOf(document, document.getText()).some((block) => block.raw === picture?.raw);
    const watching = [
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() === picture?.uri) {
          setStale(!holds(event.document));
        }
      }),
      vscode.workspace.onDidCloseTextDocument((closed) => {
        if (closed.uri.toString() === picture?.uri) {
          setStale(true);
        }
      }),
      opened.webview.onDidReceiveMessage((message: unknown) => {
        const request = parsePngCopyRequest(message);
        if (request === null || panel !== opened) {
          return;
        }
        if (request.type === 'ready') {
          // Again each time the page is loaded, as when its tab is shown again.
          ready = true;
          showNow();
          return;
        }
        if (picture === null || request.token !== picture.token) {
          return;
        }
        if (request.type === 'copy') {
          if (picture.stale) {
            post({ type: 'refuse', token: picture.token, id: request.id, message: staleMessage });
          } else {
            picture.allowed.add(request.id);
            post({ type: 'go', token: picture.token, id: request.id });
          }
        } else if (picture.allowed.has(request.id)) {
          opened.dispose();
          done();
        }
      }),
    ];
    opened.onDidDispose(() => {
      for (const each of watching) {
        each.dispose();
      }
      if (panel === opened) {
        panel = null;
        ready = false;
        picture = null;
      }
    });
    return opened;
  };

  return {
    show: (next): void => {
      picture = { ...next, token: ++tokens, allowed: new Set() };
      if (panel === null) {
        panel = open();
      } else {
        panel.reveal(undefined, false);
        showNow();
      }
    },
  };
}

/** Declares the command that copies the diagram under the cursor as a PNG. */
export function registerPngCopy(module: ModuleBuilder): void {
  let panel: ReturnType<typeof copyPanel> | null = null;

  module.commands.handle(CopyPng, {
    inject: { renderer: Renderer, palettes: Palettes, settings: Settings.token, exports: Exports, workspace: Workspace, operations: Operations },
    execute: async (context: OperationContext, args, { operations, ...services }): Promise<void> => {
      const document = await pickDocument(context, services.workspace, true, exportTarget(args[0]));
      if (!document) {
        return;
      }
      const block = await diagramAtCursor(context, document);
      if (!block) {
        return;
      }
      const { l10n } = context;
      const deps = exporterDeps(
        context, services.renderer, services.palettes, services.settings, services.exports, services.workspace, document.textDocument.uri
      );
      const prepared = await preparePng(deps, block);
      if (!('svg' in prepared)) {
        const message = l10n.t('Could not copy the diagram: {0}', prepared.error ?? '');
        context.logger.warn(message);
        await notifyWith(context, 'error', message, prepared.cause === 'source' ? [problemsOrOutput(context, services.settings, document)] : []);
        return;
      }
      const position = diagramsOf(document.textDocument, document.text).findIndex((each) => each.openLine === block.openLine) + 1;
      panel ??= copyPanel(l10n, () => {
        void operations.run(`${EXTENSION_ID}.pngCopy.copied`, async (copied) => {
          const message = copied.l10n.t('Copied the diagram to the clipboard.');
          copied.logger.info(message);
          await copied.notify.info(plainText(message));
        });
      });
      panel.show({
        uri: document.textDocument.uri.toString(),
        raw: block.raw,
        // A change or close while preparing the picture predates its listeners.
        stale: document.textDocument.isClosed ||
          !diagramsOf(document.textDocument, document.textDocument.getText()).some((each) => each.raw === block.raw),
        show: {
          name: block.name ?? l10n.t('Diagram {0} of {1}', String(position), fileNameOf(document.textDocument)),
          size: l10n.t('{0} × {1} pixels', String(prepared.width), String(prepared.height)),
          // What the diagram was drawn without, if anything, is said with it.
          notes: notationNotes(deps, block.source).join(' '),
          svg: prepared.svg,
          width: prepared.width,
          height: prepared.height,
          background: prepared.background,
        },
      });
    },
  });
}
