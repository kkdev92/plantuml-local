import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window, type HTMLButtonElement, type HTMLElement, type HTMLImageElement } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { parsePngCopyRequest, pngCopyBody } from '../../src/viewer/png-copy';

/**
 * The page that copies a diagram as a PNG, in happy-dom: the body the
 * extension writes and media/png/copy.js run as the page runs it. happy-dom
 * has no clipboard and draws nothing, so each test gives the page the
 * clipboard it writes to, and the ones that go as far as the PNG give it a
 * canvas that answers with a PNG's header.
 */

const script = readFileSync(join(__dirname, '../../media/png/copy.js'), 'utf8');
const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const words = {
  copy: 'Copy',
  copying: 'Copying…',
  copied: 'Copied.',
  failed: 'Could not copy: {0}',
  unmade: 'No PNG.',
  unwritten: 'Not taken.',
  stale: 'Changed. Run "it" again.',
};
/** The origin VS Code's frame posts the extension's messages with: the page's own. */
const ORIGIN = 'https://copy.test';
const PICTURE = { type: 'show', token: 4, name: 'orders', size: '120 × 80 pixels', notes: '', svg: '<svg/>', width: 120, height: 80, background: '#FFFFFF' };

interface Page {
  window: Window;
  button: HTMLButtonElement;
  status: HTMLElement;
  byId(id: string): HTMLElement;
  /** What the page sent the extension, in order. */
  sent: Record<string, unknown>[];
  /** Posts a message as the extension does. */
  tell(data: unknown, origin?: string): void;
  /** The promise of the PNG each write to the clipboard was started with, and how to end that write. */
  writes: { png: Promise<unknown>; done(): void; fail(error: Error): void }[];
}

const opened: Window[] = [];

afterEach(async () => {
  for (const window of opened.splice(0)) {
    // An error in the page's listeners is written to its console.
    const printed = window.happyDOM.virtualConsolePrinter.readAsString();
    await window.happyDOM.close();
    expect(printed).toBe('');
  }
});

function openPage(): Page {
  const window = new Window({
    url: `${ORIGIN}/`,
    settings: { enableJavaScriptEvaluation: true, suppressCodeGenerationFromStringsWarning: true },
  });
  opened.push(window);
  Object.defineProperty(window, 'origin', { value: ORIGIN });
  const sent: Record<string, unknown>[] = [];
  const writes: Page['writes'] = [];
  Object.assign(window, {
    acquireVsCodeApi: () => ({ postMessage: (message: Record<string, unknown>) => sent.push(message) }),
    ClipboardItem: class {
      readonly png: Promise<unknown>;
      constructor(types: Record<string, Promise<unknown>>) {
        this.png = types['image/png'] as Promise<unknown>;
      }
    },
  });
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: {
      write: ([item]: { png: Promise<unknown> }[]) =>
        new Promise<void>((resolve, reject) => {
          writes.push({ png: (item as { png: Promise<unknown> }).png, done: resolve, fail: reject });
        }),
    },
  });
  const { document } = window;
  document.body.innerHTML = pngCopyBody(words, escape);
  const element = document.createElement('script');
  element.textContent = script;
  document.body.append(element);
  expect(window.happyDOM.virtualConsolePrinter.readAsString()).toBe('');
  const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
  return {
    window,
    button: byId('copy') as unknown as HTMLButtonElement,
    status: byId('status'),
    byId,
    sent,
    tell: (data, origin = ORIGIN) => {
      window.dispatchEvent(new window.MessageEvent('message', { origin, data }));
    },
    writes,
  };
}

/** Has the page's images decode at once and its canvases answer with a PNG of `width`×`height`. */
function drawPngs(window: Window, width: number, height: number): void {
  Object.defineProperty(window.HTMLImageElement.prototype, 'decode', { configurable: true, value: () => Promise.resolve() });
  const header = new Uint8Array(24);
  new DataView(header.buffer).setUint32(16, width);
  new DataView(header.buffer).setUint32(20, height);
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ fillStyle: '', fillRect: () => undefined, drawImage: () => undefined }),
  });
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value: (callback: (blob: unknown) => void) => {
      callback(new window.Blob([header], { type: 'image/png' }));
    },
  });
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('the page that copies a diagram as a PNG', () => {
  it('says it is loaded, and shows a picture with its button ready and focused', () => {
    const page = openPage();
    expect(page.sent).toEqual([{ type: 'ready' }]);
    expect(page.button.disabled).toBe(true);
    expect(page.button.textContent).toBe('Copy');

    page.tell({ ...PICTURE, notes: 'Drawn without its formula.' });
    expect(page.byId('name').textContent).toBe('orders');
    expect(page.byId('size').textContent).toBe('120 × 80 pixels');
    expect(page.byId('notes').textContent).toBe('Drawn without its formula.');
    expect(page.byId('notes').hidden).toBe(false);
    const preview = page.byId('preview') as unknown as HTMLImageElement;
    expect(preview.alt).toBe('orders');
    expect(preview.src).toMatch(/^blob:/);
    expect(page.button.disabled).toBe(false);
    expect(page.window.document.activeElement?.id).toBe('copy');

    // The next picture replaces it, notes and all.
    page.tell({ ...PICTURE, token: 5, name: 'Diagram 2 of flows.puml' });
    expect(page.byId('name').textContent).toBe('Diagram 2 of flows.puml');
    expect(page.byId('notes').hidden).toBe(true);
  });

  it('takes the focus back on its button when it is come back to with the focus on nothing', () => {
    const page = openPage();
    const { window } = page;
    const focused = (): string | undefined => window.document.activeElement?.id;
    page.tell(PICTURE);
    expect(focused()).toBe('copy');
    // VS Code gives the page its focus back, not the element that had it.
    page.button.blur();
    expect(focused()).not.toBe('copy');
    window.dispatchEvent(new window.Event('focus'));
    expect(focused()).toBe('copy');
  });

  it('starts the write at the press, draws the PNG once the extension says to go on, and says when it is copied', async () => {
    const page = openPage();
    drawPngs(page.window, 120, 80);
    page.tell(PICTURE);
    page.button.click();
    // The write is under way before the extension has answered.
    expect(page.writes).toHaveLength(1);
    expect(page.sent.at(-1)).toEqual({ type: 'copy', token: 4, id: 1 });
    expect(page.status.textContent).toBe('Copying…');

    page.tell({ type: 'go', token: 4, id: 1 });
    const png = (await page.writes[0]?.png) as { type: string; size: number };
    expect(png.type).toBe('image/png');
    // Not copied until the clipboard has it.
    expect(page.status.textContent).toBe('Copying…');
    page.writes[0]?.done();
    await settle();
    expect(page.status.textContent).toBe('Copied.');
    expect(page.status.classList.contains('error')).toBe(false);
    expect(page.sent.at(-1)).toEqual({ type: 'copied', token: 4, id: 1 });
  });

  it('gives the reason when the extension refuses, when the PNG is not as asked, and when the clipboard declines', async () => {
    const page = openPage();
    // A canvas that draws a PNG of another size than the one asked for.
    drawPngs(page.window, 1, 1);
    page.tell(PICTURE);

    page.button.click();
    page.tell({ type: 'refuse', token: 4, id: 1, message: 'It changed.' });
    await expect(page.writes[0]?.png).rejects.toThrow('It changed.');
    page.writes[0]?.fail(new Error('NotAllowedError'));
    await settle();
    expect(page.status.textContent).toBe('Could not copy: It changed.');
    expect(page.status.classList.contains('error')).toBe(true);

    page.button.click();
    page.tell({ type: 'go', token: 4, id: 2 });
    await expect(page.writes[1]?.png).rejects.toThrow('No PNG.');
    page.writes[1]?.fail(new Error('NotAllowedError'));
    await settle();
    expect(page.status.textContent).toBe('Could not copy: No PNG.');

    // The clipboard's own words are not shown.
    drawPngs(page.window, 120, 80);
    page.button.click();
    page.tell({ type: 'go', token: 4, id: 3 });
    await page.writes[2]?.png;
    page.writes[2]?.fail(new Error('Document is not focused.'));
    await settle();
    expect(page.status.textContent).toBe('Could not copy: Not taken.');
    expect(page.sent.filter((message) => message['type'] === 'copied')).toEqual([]);

    // Nor when the write cannot even be started.
    Object.defineProperty(page.window.navigator, 'clipboard', {
      configurable: true,
      value: {
        write: () => {
          throw new Error('no clipboard here');
        },
      },
    });
    const asked = page.sent.length;
    page.button.click();
    await settle();
    expect(page.status.textContent).toBe('Could not copy: Not taken.');
    expect(page.sent).toHaveLength(asked);
  });

  it('stops copying a picture the diagram no longer draws, until it draws it again', async () => {
    const page = openPage();
    page.tell(PICTURE);
    page.button.click();
    page.tell({ type: 'stale', token: 4 });
    await expect(page.writes[0]?.png).rejects.toThrow('Changed. Run "it" again.');
    expect(page.button.disabled).toBe(true);
    page.writes[0]?.fail(new Error('aborted'));
    await settle();
    // The copy that was under way failed for that reason.
    expect(page.status.textContent).toBe('Could not copy: Changed. Run "it" again.');
    expect(page.status.classList.contains('error')).toBe(true);

    const asked = page.sent.length;
    page.button.click();
    page.window.document.dispatchEvent(new page.window.Event('copy', { cancelable: true }));
    expect(page.writes).toHaveLength(1);
    expect(page.sent).toHaveLength(asked);

    page.tell({ type: 'fresh', token: 4 });
    expect(page.button.disabled).toBe(false);
    expect(page.status.textContent).toBe('');
    // With no copy under way, the reason stands alone.
    page.tell({ type: 'stale', token: 4 });
    expect(page.status.textContent).toBe('Changed. Run "it" again.');
    expect(page.status.classList.contains('error')).toBe(true);
    page.tell({ type: 'fresh', token: 4 });
    // Ctrl+C copies the picture too.
    const copy = new page.window.Event('copy', { cancelable: true });
    page.window.document.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(true);
    expect(page.writes).toHaveLength(2);
    expect(page.sent.at(-1)).toEqual({ type: 'copy', token: 4, id: 2 });
  });

  it('takes nothing from elsewhere, nothing about another picture, and ends the copies of a picture replaced', async () => {
    const page = openPage();
    page.tell(PICTURE, 'https://elsewhere.test');
    expect(page.button.disabled).toBe(true);
    page.tell(null);
    page.tell('show');

    page.tell(PICTURE);
    page.button.click();
    page.tell({ type: 'stale', token: 9 });
    page.tell({ type: 'refuse', token: 9, id: 1, message: 'Other.' });
    page.tell({ type: 'refuse', token: 4, id: 1, message: 'Elsewhere.' }, 'https://elsewhere.test');
    expect(page.button.disabled).toBe(false);
    expect(page.status.textContent).toBe('Copying…');

    // The picture is replaced while its copy waits for an answer.
    page.tell({ ...PICTURE, token: 5 });
    await expect(page.writes[0]?.png).rejects.toThrow('Changed. Run "it" again.');
    page.writes[0]?.fail(new Error('aborted'));
    await settle();
    // The new picture's status line is its own.
    expect(page.status.textContent).toBe('');
    page.tell({ type: 'go', token: 4, id: 1 });
    expect(page.sent.filter((message) => message['type'] === 'copied')).toEqual([]);
  });
});

describe('what the page that copies a diagram as a PNG may ask', () => {
  it('is read only when it is a request in full', () => {
    expect(parsePngCopyRequest({ type: 'ready' })).toEqual({ type: 'ready' });
    expect(parsePngCopyRequest({ type: 'copy', token: 2, id: 1, uri: 'file:///elsewhere' })).toEqual({ type: 'copy', token: 2, id: 1 });
    expect(parsePngCopyRequest({ type: 'copied', token: 2, id: 9 })).toEqual({ type: 'copied', token: 2, id: 9 });
    for (const message of [
      null,
      undefined,
      'copy',
      7,
      {},
      { type: 'copy' },
      { type: 'copy', token: 2 },
      { type: 'copy', token: 2, id: 0 },
      { type: 'copy', token: 2, id: -1 },
      { type: 'copy', token: 2, id: 1.5 },
      { type: 'copy', token: '2', id: 1 },
      { type: 'copy', token: 2, id: Number.MAX_SAFE_INTEGER + 2 },
      { type: 'export', token: 2, id: 1 },
    ]) {
      expect(parsePngCopyRequest(message), JSON.stringify(message)).toBeNull();
    }
  });

  it('carries its words on the button, escaped', () => {
    const body = pngCopyBody({ ...words, copy: 'Copy <now>', stale: 'Run "it" & wait' }, escape);
    expect(body).toContain('>Copy &lt;now&gt;</button>');
    expect(body).toContain('data-stale="Run &quot;it&quot; &amp; wait"');
    expect(body).toContain('data-failed="Could not copy: {0}"');
    expect(body).not.toContain('data-copy=');
    expect(body).toContain('<button id="copy" type="button" disabled');
    expect(body).toContain('role="status" aria-live="polite"');
  });
});
