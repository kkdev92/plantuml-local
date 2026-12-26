/** The panel that draws SVGs into PNGs: a webview, since only a browser draws them. */

import { createWebviewHtml, escapeHtml, generateCSP, generateNonce } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { PNG_PANEL_TYPE } from '../core/constants';
import { errorMessage } from '../core/messages';

/** A panel that draws SVGs into PNGs, one at a time, until it is disposed. */
interface PngPanel {
  draw(svg: string, width: number, height: number, background: string): Promise<Uint8Array>;
  dispose(): void;
}

/** What hears of the end of a {@link PngPanel} other than its being disposed. */
interface PngPanelEnd {
  /** It closed itself, as a drawing took too long. */
  onTimeout(): void;
  /** Someone closed it. */
  onClosed(): void;
}

/**
 * Opens a panel that draws PNGs in a webview: the extension host has no
 * canvas, and a converter shipped instead would bring its own licence and
 * fonts. The panel opens beside the editor without taking the focus, and
 * says `body` meanwhile. It keeps its page while hidden behind another tab,
 * so switching tabs does not stop it.
 */
function openPngPanel(l10n: { t(message: string, ...args: string[]): string }, body: string, end?: PngPanelEnd): PngPanel {
  const media = vscode.Uri.joinPath(vscode.Uri.file(__dirname), '..', 'media', 'png');
  const panel = vscode.window.createWebviewPanel(
    PNG_PANEL_TYPE,
    l10n.t('Exporting PNG…'),
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    { enableScripts: true, enableForms: false, retainContextWhenHidden: true, localResourceRoots: [media] }
  );
  const nonce = generateNonce();
  panel.webview.html = createWebviewHtml({
    title: 'PNG',
    // The SVG is read as an image from a Blob URL.
    csp: generateCSP(panel.webview, { nonce, imgSrc: ['blob:'] }),
    scripts: [panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'png.js')).toString()],
    nonce,
    body: `<p>${escapeHtml(body)}</p>`,
  });

  // The drawing under way, whose request waits here until the page is
  // ready for it: the page answers one at a time, in order.
  let pending: ((result: Uint8Array | Error) => void) | null = null;
  let request: unknown = null;
  let ready = false;
  let closed = false;
  // Whether it closes from here, rather than by someone's hand.
  let disposing = false;
  const dispose = (): void => {
    disposing = true;
    panel.dispose();
  };
  const closedError = (): Error => new Error(l10n.t('PNG export stopped because its panel was closed.'));
  // The page is untrusted: only these three answers are acted on.
  panel.webview.onDidReceiveMessage((message: unknown) => {
    const { type, data, error } = (message ?? {}) as { type?: unknown; data?: unknown; error?: unknown };
    if (type === 'ready') {
      ready = true;
      if (request !== null) {
        void panel.webview.postMessage(request);
        request = null;
      }
    } else if (type === 'png' && data instanceof Uint8Array) {
      pending?.(data);
    } else if (type === 'error') {
      // A failure the page names (see media/png/png.js) has an explanation of
      // its own; anything else is passed on as it came.
      const detail = String(error);
      const explained = errorMessage(detail, l10n);
      pending?.(new Error(explained !== detail ? explained : l10n.t('PNG creation failed: {0}', detail)));
    }
  });
  panel.onDidDispose(() => {
    closed = true;
    pending?.(closedError());
    if (!disposing) {
      end?.onClosed();
    }
  });

  return {
    draw: (svg, width, height, background): Promise<Uint8Array> =>
      new Promise((resolve, reject) => {
        if (closed) {
          reject(closedError());
          return;
        }
        const finish = (result: Uint8Array | Error): void => {
          pending = null;
          clearTimeout(timer);
          if (result instanceof Error) {
            reject(result);
          } else {
            resolve(result);
          }
        };
        pending = finish;
        const timer = setTimeout(() => {
          finish(new Error(l10n.t('Creating the PNG took longer than 30 seconds, so it was stopped. Try exporting as SVG.')));
          // An answer coming later would be taken for the next drawing's.
          dispose();
          end?.onTimeout();
        }, 30_000);
        const drawing = { type: 'draw', svg, width, height, background };
        if (ready) {
          void panel.webview.postMessage(drawing);
        } else {
          request = drawing;
        }
      }),
    dispose,
  };
}

/**
 * A {@link PngPanel} opened at the first drawing, so a run that draws none
 * opens none, and opened again for the drawing after one that took too long:
 * the rest are still to be drawn. Closed by hand, as `closed` tells, it stays
 * closed.
 */
export function lazyPngPanel(
  l10n: { t(message: string, ...args: string[]): string },
  body: string
): PngPanel & { closed(): boolean } {
  let panel: PngPanel | null = null;
  let closed = false;
  return {
    draw: (svg, width, height, background): Promise<Uint8Array> => {
      panel ??= openPngPanel(l10n, body, {
        onTimeout: () => {
          panel = null;
        },
        onClosed: () => {
          closed = true;
        },
      });
      return panel.draw(svg, width, height, background);
    },
    closed: () => closed,
    dispose: (): void => {
      panel?.dispose();
    },
  };
}

/** Draws `svg` into a PNG of `width`×`height` pixels, in a panel that closes once it is back. */
export async function drawPng(
  l10n: { t(message: string, ...args: string[]): string },
  svg: string,
  width: number,
  height: number,
  background: string
): Promise<Uint8Array> {
  const panel = openPngPanel(l10n, l10n.t('Creating a {0} × {1} pixel PNG…', String(width), String(height)));
  try {
    return await panel.draw(svg, width, height, background);
  } finally {
    panel.dispose();
  }
}
