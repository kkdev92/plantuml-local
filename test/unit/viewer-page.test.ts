import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window, type HTMLElement, type HTMLImageElement } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { viewerBody } from '../../src/viewer/viewer';

/**
 * The diagram viewer's page in happy-dom: the body the extension writes, its
 * style sheet, and the scripts run as the page runs them. happy-dom
 * lays nothing out, so what depends on the page's size is here only where a
 * test gives the sizes (`Laid`); what the page decides from its elements and
 * events is: the focus and keys of its toolbar, the end of a drag, and the
 * rules its elements get.
 */

const media = join(__dirname, '../../media/viewer');
const read = (file: string): string => readFileSync(join(media, file), 'utf8');

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const labels = {
  selectDiagram: 'Select a diagram',
  toolbar: 'Diagram zoom',
  zoomOut: 'Zoom Out',
  zoomIn: 'Zoom In',
  fit: 'Fit to Window',
  actualSize: 'Actual Size',
  minimap: { label: 'Minimap', help: 'Overview', fits: 'Fits', small: 'Small' },
  zoomToArea: 'Zoom to Area',
  find: {
    button: 'Find', label: 'Find labels in diagram', next: 'Next label', previous: 'Previous label',
    source: 'Go to source of match',
    close: 'Close search', none: 'No matches', count: '{0} of {1}', partial: 'Some labels skipped', unavailable: 'No searchable labels',
  },
  zoomLevel: 'Zoom {0}',
  exportPng: 'Export Diagram as PNG',
  copySvgText: 'Copy Diagram as SVG Text',
  copySvgButton: 'Copy SVG',
  copy: {
    text: 'Copy',
    label: 'Copy Diagram as PNG',
    copying: 'Copying…',
    copied: 'Copied.',
    failed: 'Could not copy: {0}',
    unmade: 'No PNG.',
    unwritten: 'Not taken.',
  },
  kept: 'Before the error',
};

/** The origin VS Code's frame posts the extension's messages with: the page's own. */
const ORIGIN = 'https://viewer.test';

interface Page {
  window: Window;
  stage: HTMLElement;
  /** What the page told the extension, in order. */
  posted: unknown[];
  byId(id: string): HTMLElement;
  /** The id of the element with the focus. */
  focused(): string | undefined;
  /** Each zoom button's `tabIndex`, in their order. */
  stops(): number[];
  /** Posts a drawing as the extension does, and waits until the page shows it. */
  show(svg?: string, kept?: boolean, areas?: object): Promise<void>;
  /** Presses the key where the focus is; whether the page took it. */
  press(key: string): boolean;
  /** Sends a pointer event to the stage. */
  pointer(type: string, x: number, buttons: number): void;
}

/** The sizes a test lays the page out with. */
interface Laid {
  /** The stage, and how wide the scroll bar down its side is. */
  stage: { width: number; height: number; bar: number };
  /** The diagram at 100%. */
  diagram: { width: number; height: number };
}

const opened: Window[] = [];
/** What a test changed for every image of its window, put back after it. */
const undone: (() => void)[] = [];

/**
 * Lays the page out as far as its script reads it: the canvas is as large as
 * the script sizes it, or as the stage where that is larger, with the image
 * in the middle; a canvas higher than the stage brings a scroll bar that
 * takes from the stage's width; the stage scrolls down no further than the
 * canvas goes; and an image decoded has the size of the diagram.
 */
function layOut(window: Window, { stage: room, diagram }: Laid): void {
  const stage = window.document.getElementById('stage') as HTMLElement;
  const canvas = window.document.getElementById('canvas') as HTMLElement;
  const image = window.document.getElementById('diagram') as HTMLElement;
  const px = (length: string): number => Number.parseFloat(length) || 0;
  const width = (): number => room.width - (px(canvas.style.height) > room.height ? room.bar : 0);
  const furthest = (): number => Math.max(0, px(canvas.style.height) - room.height);
  let top = 0;
  Object.defineProperty(stage, 'clientWidth', { get: width });
  Object.defineProperty(stage, 'clientHeight', { value: room.height });
  Object.defineProperty(stage, 'scrollTop', {
    get: () => Math.min(top, furthest()),
    set: (value: number) => {
      top = Math.min(Math.max(0, value), furthest());
    },
  });
  // At the top left of the page.
  Object.defineProperty(stage, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: room.width, height: room.height }) });
  Object.defineProperty(image, 'offsetLeft', { get: () => (Math.max(width(), px(canvas.style.width)) - px(image.style.width)) / 2 });
  Object.defineProperty(image, 'offsetTop', { get: () => (Math.max(room.height, px(canvas.style.height)) - px(image.style.height)) / 2 });
  const images = window.HTMLImageElement.prototype;
  for (const [name, length] of [['naturalWidth', diagram.width], ['naturalHeight', diagram.height]] as const) {
    const before = Object.getOwnPropertyDescriptor(images, name);
    Object.defineProperty(images, name, { configurable: true, get: () => length });
    undone.push(() => {
      if (before === undefined) {
        Reflect.deleteProperty(images, name);
      } else {
        Object.defineProperty(images, name, before);
      }
    });
  }
}

afterEach(async () => {
  for (const undo of undone.splice(0)) {
    undo();
  }
  for (const window of opened.splice(0)) {
    // An error in the page's listeners is written to its console.
    const printed = window.happyDOM.virtualConsolePrinter.readAsString();
    await window.happyDOM.close();
    expect(printed).toBe('');
  }
});

function openPage(laid?: Laid, prepare?: (window: Window) => void): Page {
  // To run the page's scripts, the only ones loaded into it.
  const window = new Window({
    url: `${ORIGIN}/`,
    settings: { enableJavaScriptEvaluation: true, suppressCodeGenerationFromStringsWarning: true },
  });
  opened.push(window);
  Object.defineProperty(window, 'origin', { value: ORIGIN });
  const posted: unknown[] = [];
  Object.assign(window, {
    acquireVsCodeApi: () => ({
      postMessage: (message: unknown) => {
        posted.push(message);
      },
      getState: () => undefined,
      setState: () => undefined,
    }),
  });
  prepare?.(window);
  const { document } = window;
  const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
  const style = document.createElement('style');
  style.textContent = read('viewer.css');
  document.head.append(style);
  document.body.innerHTML = viewerBody(labels, escape);
  // The size of a panel's stage, which happy-dom does not lay out.
  const stage = byId('stage');
  if (laid === undefined) {
    Object.defineProperty(stage, 'clientWidth', { value: 400 });
    Object.defineProperty(stage, 'clientHeight', { value: 300 });
  } else {
    layOut(window, laid);
  }
  // Classic scripts share a scope in the webview. Run them as one here.
  const script = document.createElement('script');
  script.textContent = `${read('zoom.js')}\n${read('find.js')}\n${read('viewer.js')}`;
  document.body.append(script);
  expect(window.happyDOM.virtualConsolePrinter.readAsString()).toBe('');
  const tools = Array.from(document.querySelectorAll<HTMLElement>('#tools button'));
  const image = byId('diagram') as HTMLImageElement;
  return {
    window,
    stage,
    posted,
    byId,
    focused: () => document.activeElement?.id,
    stops: () => tools.map((button) => button.tabIndex),
    async show(svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"></svg>', kept = false, areas) {
      const before = image.src;
      window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN, data: { type: 'minimapState', enabled: false } }));
      window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN,
        data: { type: 'diagrams', items: ['Checkout'], selected: 0, keep: {}, listRevision: 1, targetToken: 1, generation: 1 },
      }));
      window.dispatchEvent(
        new window.MessageEvent('message', {
          origin: ORIGIN,
          data: {
            type: 'render', targetToken: 1, generation: 1,
            svg, kept, areas,
            label: 'Checkout',
            backdrop: '#ffffff',
            key: 'checkout',
          },
        })
      );
      await vi.waitFor(() => expect(!image.hidden && image.src !== before).toBe(true));
    },
    press(key) {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    },
    pointer(type, x, buttons) {
      stage.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, button: 0, buttons, clientX: x, clientY: 100, bubbles: true }));
    },
  };
}

describe('the viewer page', () => {
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 3000">' +
    '<text x="30" y="2900" font-size="14">決済拒否 &amp; Retry</text>' +
    '<text x="10" y="100" font-size="16">決</text><text x="26" y="100" font-size="16">済</text>' +
    '<text x="42" y="100" font-size="16">拒否</text></svg>';
  const search = ({ byId, window }: Page, text: string): void => {
    const input = byId('find-input');
    Object.assign(input, { value: text });
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  it('finds words joined by a separate space element despite a small difference in font metrics', async () => {
    const page = openPage();
    const word = (x: number, y: number, text: string): string => `<text x="${x}" y="${y}" font-size="14">${text}</text>`;
    // Without a canvas each character measures 14 units. Leave a gap of
    // just over six units before the space in the first line.
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 160">' +
      word(17, 30, 'Orders,') + word(121.15, 30, ' ') + word(135.15, 30, 'returns') +
      word(17, 60, 'Orders,') + word(160, 60, ' ') + word(174, 60, 'returns') +
      word(17, 90, 'Orders,') + word(121.15, 90, 'returns') +
      word(17, 120, 'Orders,') + word(121.15, 120, ' ') + word(135.15, 140, 'returns') + '</svg>';
    await page.show(svg);
    page.press('/');
    search(page, 'Orders, returns');
    expect(page.byId('find-count').textContent).toBe('1 of 1');
    search(page, 'Orders,returns');
    expect(page.byId('find-count').textContent).toBe('No matches');
    search(page, 'returns');
    expect(page.byId('find-count').textContent).toBe('1 of 4');
  });

  it('only follows a unique area at the match, leaving copy and composition to the search field', async () => {
    const page = openPage({ stage: { width: 500, height: 300, bar: 15 }, diagram: { width: 600, height: 6000 } });
    const { window, posted, byId } = page;
    const box = [20, 2880, 200, 30];
    const areas = { width: 300, height: 3000, boxes: [0, 0, 10, 20, ...box] };
    const enter = (isComposing = false): boolean => byId('find-input').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing, bubbles: true, cancelable: true })
    );
    await page.show(drawing, false, areas);
    page.press('/');
    search(page, 'Retry');
    posted.length = 0;
    expect(byId('find-input').dispatchEvent(new window.Event('copy', { bubbles: true, cancelable: true }))).toBe(true);
    expect(enter(true)).toBe(true);
    expect(posted).toEqual([]);
    expect(byId('find-source').hidden).toBe(false);
    expect(enter()).toBe(false);
    const message = { type: 'source', targetToken: 1, generation: 1, area: 1 };
    expect(posted).toEqual([message]);
    byId('find-source').click();
    expect(posted).toEqual([message, message]);
    for (const boxes of [[], [...box, ...box]]) {
      await page.show(drawing, false, { ...areas, boxes });
      expect(byId('find-source').hidden).toBe(true);
      expect(enter()).toBe(true);
      byId('find-source').click();
      expect(posted).toEqual([message, message]);
    }
  });

  it('finds labels in reading order across adjacent Japanese characters and cycles in both directions', async () => {
    const page = openPage({ stage: { width: 500, height: 300, bar: 15 }, diagram: { width: 600, height: 6000 } });
    await page.show(drawing);
    const { byId, stage, window } = page;
    expect(page.press('/')).toBe(true);
    expect(page.focused()).toBe('find-input');
    search(page, '決済拒否');
    expect(byId('find-count').textContent).toBe('1 of 2');
    expect(byId('find-hit').hidden).toBe(false);
    expect(stage.scrollTop).toBeLessThan(300);
    expect(page.press('Enter')).toBe(true);
    expect(byId('find-count').textContent).toBe('2 of 2');
    expect(stage.scrollTop).toBeGreaterThan(5400);
    byId('find-next').click();
    expect(stage.scrollTop).toBeLessThan(300);
    byId('find-input').focus();
    byId('find-input').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    expect(stage.scrollTop).toBeGreaterThan(5400);
    const before = byId('find-hit').style.top;
    byId('zoom-in').click();
    expect(byId('find-hit').style.top).not.toBe(before);
    byId('find-previous').click();
    expect(stage.scrollTop).toBeLessThan(300);
    expect(page.press('Escape')).toBe(true);
    expect(byId('find-bar').hidden).toBe(true);
    expect(byId('find-hit').hidden).toBe(true);
    expect(page.focused()).toBe('stage');
  });

  it('keeps typing in the search field local, decodes text, and drops highlights on redraw and error', async () => {
    const page = openPage();
    await page.show(drawing);
    const { byId } = page;
    byId('find').click();
    search(page, '& reTRY');
    expect(byId('find-count').textContent).toBe('1 of 1');
    for (const key of ['0', '1', 'z', 'w', '/', 'ArrowLeft']) {
      expect(page.press(key)).toBe(false);
    }
    search(page, '.*');
    expect(byId('find-count').textContent).toBe('No matches');
    expect(byId('find-hit').hidden).toBe(true);
    search(page, 'Retry');
    await page.show(drawing.replace('Retry', 'Cancel'));
    expect(byId('find-hit').hidden).toBe(true);
    await page.show(drawing);
    expect(byId('find-hit').hidden).toBe(false);
    await page.show(drawing, true);
    expect(byId('find').hasAttribute('disabled')).toBe(true);
    expect(byId('find-bar').hidden).toBe(true);
    expect(byId('find-hit').hidden).toBe(true);
  });

  it('leaves the view where it is as the diagram is drawn again with the search open, on the label nearest to the last match', async () => {
    const label = (y: number, text: string): string => `<text x="30" y="${String(y)}" font-size="14">${text}</text>`;
    const long = (more = ''): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 6000">${more}${label(200, 'Order')}${label(3000, 'Order again')}${label(5800, 'Order last')}</svg>`;
    const page = openPage({ stage: { width: 500, height: 300, bar: 15 }, diagram: { width: 600, height: 6000 } });
    const { byId, stage, window } = page;
    await page.show(long());
    page.press('/');
    search(page, 'order');
    page.press('Enter');
    expect(byId('find-count').textContent).toBe('2 of 3');

    stage.scrollTop = 4500;
    stage.dispatchEvent(new window.Event('scroll'));
    await page.show(long());
    expect(stage.scrollTop).toBe(4500);
    expect(byId('find-count').textContent).toBe('2 of 3');
    // One more before it: still the label it was on.
    await page.show(long(label(100, 'Order new')));
    expect(stage.scrollTop).toBe(4500);
    expect(byId('find-count').textContent).toBe('3 of 4');

    // The next match is brought into view, and the zoom is as chosen after another drawing.
    byId('find-next').click();
    expect(stage.scrollTop).toBeGreaterThan(5000);
    byId('fit').click();
    const fitted = byId('zoom').textContent;
    await page.show(long());
    expect(byId('zoom').textContent).toBe(fitted);
    expect(byId('fit').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps where a scroll has come to while it still goes on', async () => {
    const states: { currentView?: { y?: number } }[] = [];
    const page = openPage({ stage: { width: 500, height: 300, bar: 0 }, diagram: { width: 600, height: 6000 } }, (window) => {
      Object.assign(window, {
        acquireVsCodeApi: () => ({
          postMessage: () => undefined,
          getState: () => undefined,
          setState: (state: { currentView?: { y?: number } }) => {
            states.push(state);
          },
        }),
      });
    });
    await page.show();
    page.press('1');
    states.length = 0;
    // Every 50 ms, less than the page waits before it keeps the place.
    for (let top = 500; top <= 5000; top += 500) {
      page.stage.scrollTop = top;
      page.stage.dispatchEvent(new page.window.Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(states.length).toBeGreaterThan(0);
    expect(states.at(-1)?.currentView?.y).toBeGreaterThan(500);
  });

  it('leaves Enter to an input method and clears the search on switching diagrams', async () => {
    const page = openPage();
    await page.show(drawing);
    const { byId, window } = page;
    page.press('/');
    search(page, '決済');
    const enter = new window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
    byId('find-input').dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(byId('find-count').textContent).toBe('1 of 2');
    byId('diagrams').dispatchEvent(new window.Event('change'));
    expect(byId('find-bar').hidden).toBe(true);
    expect(byId('find-hit').hidden).toBe(true);
    expect(byId('find-input')).toHaveProperty('value', '');
  });

  it('excludes definitions, rotated and hidden text and reports limited coverage', async () => {
    const page = openPage();
    const word = '<text x="20" y="20" font-size="14">Retry</text>';
    await page.show(drawing.replace('</svg>', '<defs>' + word + '</defs><g transform="rotate(90)">' +
      word + '</g><g display="none">' + word + '</g></svg>'));
    page.press('/');
    search(page, 'retry');
    expect(page.byId('find-count').textContent).toContain('1 of 1');
    expect(page.byId('find-count').textContent).toContain('Some labels skipped');
    await page.show('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><path d="M0 0"/></svg>');
    expect(page.byId('find-count').textContent).toContain('No searchable labels');
    expect(page.byId('find-hit').hidden).toBe(true);
    await page.show(drawing.replace('</svg>', ' '.repeat(2 * 1024 * 1024) + '</svg>'));
    expect(page.byId('find-count').textContent).toContain('No searchable labels');
    expect(page.byId('find-hit').hidden).toBe(true);
  });

  it('disables image actions during a switch and releases a superseded decode on clear', async () => {
    const page = openPage();
    await page.show();
    const { window, byId } = page;
    const post = (data: unknown) => window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN, data }));
    const list = { type: 'diagrams', items: ['A', 'B'], selected: 1, keep: {}, listRevision: 2, targetToken: 2, generation: 2 };
    const disabled = () => ['export-png', 'copy-png', 'copy-svg'].every(id => byId(id).hasAttribute('disabled'));
    expect(disabled()).toBe(false);
    byId('diagrams').dispatchEvent(new window.Event('change'));
    expect(disabled()).toBe(true);
    post(list);
    let finish!: () => void;
    const decode = vi.spyOn(window.HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    post({ type: 'render', targetToken: 2, generation: 2, key: 'B', label: 'B', svg: '<svg/>', backdrop: 'white' });
    expect(disabled()).toBe(true);
    post({ type: 'status', targetToken: 2, generation: 2, clear: true, text: 'Choose again', spoken: null });
    finish();
    await Promise.resolve();
    expect(byId('diagram').hidden).toBe(true);
    expect(disabled()).toBe(true);
    decode.mockRestore();
  });

  it('marks a diagram kept from before an error, whatever its status line says, until a drawing or none takes its place', async () => {
    const page = openPage();
    await page.show();
    const { window, byId, stage } = page;
    const post = (data: unknown) => window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN, data }));
    const drawing = {
      type: 'render', targetToken: 1, generation: 1, key: 'checkout', label: 'Checkout', backdrop: '#ffffff',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"></svg>',
    };
    const status = { type: 'status', targetToken: 1, generation: 1, clear: false, spoken: null };
    const mark = byId('kept');
    const enabled = () => ['export-png', 'copy-png', 'copy-svg'].every(id => !byId(id).hasAttribute('disabled'));

    // Drawn as asked: no mark, and the status line alone describes the drawing area.
    expect(mark.hidden).toBe(true);
    expect(mark.textContent).toBe('Before the error');
    expect(stage.getAttribute('aria-describedby')).toBe('status');

    post({ ...drawing, kept: true });
    await vi.waitFor(() => expect(mark.hidden).toBe(false));

    // The mark describes the drawing area too, before the status line.
    expect(stage.getAttribute('aria-describedby')).toBe('kept status');
    // The PNG and the copies stay: they take the source, not the drawing.
    expect(enabled()).toBe(true);

    // The error, then other words in the status line, as of a copy: the mark is not theirs to take.
    post({ ...status, error: true, text: 'PlantUML error on line 3: Syntax Error?' });
    expect(byId('status').textContent).toBe('PlantUML error on line 3: Syntax Error?');
    post({ ...status, error: false, text: 'Preview is out of date.' });
    expect(mark.hidden).toBe(false);

    post({ ...drawing, kept: false });
    await vi.waitFor(() => expect(mark.hidden).toBe(true));
    expect(stage.getAttribute('aria-describedby')).toBe('status');

    // Nor does it outlast the drawing: a status that clears it clears the mark.
    post({ ...drawing, kept: true });
    await vi.waitFor(() => expect(mark.hidden).toBe(false));
    post({ ...status, clear: true, error: true, text: 'Choose again' });
    expect(byId('diagram').hidden).toBe(true);
    expect(mark.hidden).toBe(true);
    expect(stage.getAttribute('aria-describedby')).toBe('status');
  });

  it('correlates a pending clipboard promise with its page token and settles it on refusal or pagehide', async () => {
    const page = openPage();
    await page.show();
    const { window, byId } = page;
    let pending!: Promise<unknown>;
    Object.assign(window, { ClipboardItem: class {
      constructor(types: Record<string, Promise<unknown>>) { pending = types['image/png']!; }
    } });
    Object.defineProperty(window.navigator, 'clipboard', { value: { write: () => pending } });
    const answer = (targetToken: number, id: number) => window.dispatchEvent(new window.MessageEvent('message', {
      origin: ORIGIN, data: { type: 'copyFailed', message: 'Unavailable', targetToken, id },
    }));
    byId('copy-png').click();
    const first = pending;
    let settled = false;
    first.catch(() => { settled = true; });
    answer(99, 1);
    await Promise.resolve();
    expect(settled).toBe(false);
    answer(1, 1);
    await expect(first).rejects.toThrow('Unavailable');
    byId('copy-png').click();
    const second = pending;
    window.dispatchEvent(new window.Event('pagehide'));
    await expect(second).rejects.toThrow('Not taken.');
  });

  it('keeps the minimap clear of a match in the bottom right until the search closes', async () => {
    const page = openPage({ stage: { width: 500, height: 300, bar: 0 }, diagram: { width: 500, height: 5000 } });
    const { byId } = page;
    await page.show(drawing);
    const mini = byId('minimap');
    Object.defineProperty(byId('find-hit'), 'getBoundingClientRect', {
      value: () => ({ top: 260, bottom: 282, left: 421, right: 475 }),
    });
    byId('minimap-toggle').click();
    page.press('/');
    search(page, 'retry');
    await vi.waitFor(() => expect(mini.hidden).toBe(false));
    expect(Number.parseFloat(mini.style.top)).toBeLessThan(100);
    page.press('Escape');
    await vi.waitFor(() => expect(Number.parseFloat(mini.style.top)).toBeGreaterThan(200));
  });

  it('discards obsolete thumbnail decodes and retries a failed thumbnail only when requested', async () => {
    const page = openPage();
    const { window, byId } = page;
    const thumbnail = byId('minimap-image') as HTMLImageElement;
    const minimap = byId('minimap');
    const toggle = byId('minimap-toggle');
    Object.defineProperty(window.HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 1200 });
    Object.defineProperty(window.HTMLImageElement.prototype, 'naturalHeight', { configurable: true, get: () => 600 });
    const attempts: Array<{ resolve(): void; reject(): void }> = [];
    vi.spyOn(thumbnail, 'decode').mockImplementation(() => new Promise<void>((resolve, reject) => attempts.push({ resolve, reject })));
    await page.show();
    byId('actual').click();
    // happy-dom has no layout engine to clamp the zoomed scroll offsets.
    page.stage.scrollLeft = 0;
    page.stage.scrollTop = 0;
    expect(thumbnail.hasAttribute('src')).toBe(false);
    toggle.click();
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    const main = byId('diagram').getAttribute('src');
    expect(thumbnail.getAttribute('src')).toBe(main);
    toggle.click();
    expect(thumbnail.hasAttribute('src')).toBe(false);
    toggle.click();
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    attempts[1]!.reject();
    await vi.waitFor(() => expect(thumbnail.hasAttribute('src')).toBe(false));
    attempts[0]!.resolve();
    window.dispatchEvent(new window.Event('resize'));
    await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
    expect(attempts).toHaveLength(2);
    expect(minimap.hidden).toBe(true);
    expect(byId('diagram').getAttribute('src')).toBe(main);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    toggle.click();
    toggle.click();
    await vi.waitFor(() => expect(attempts).toHaveLength(3));
    attempts[2]!.resolve();
    await vi.waitFor(() => expect(minimap.hidden).toBe(false));
    window.dispatchEvent(new window.Event('pagehide'));
    expect(thumbnail.hasAttribute('src')).toBe(false);
    expect(minimap.hidden).toBe(true);
  });

  it('keeps each row of its zoom buttons, and of PNG and Copy, to the right when a narrow panel wraps them', () => {
    const page = openPage();
    const style = (id: string) => page.window.getComputedStyle(page.byId(id));

    // The bar keeps the two groups to the right; each group keeps its own
    // rows there too, rather than starting them at the left of the panel.
    expect(style('bar').justifyContent).toBe('flex-end');
    for (const id of ['tools', 'actions']) {
      expect(style(id).flexWrap).toBe('wrap');
      expect(style(id).justifyContent).toBe('flex-end');
    }
  });

  it('makes its zoom buttons one stop for Tab: the first until one is used, then the one used last', async () => {
    const page = openPage();

    expect(page.stops()).toEqual([0, -1, -1, -1, -1, -1]);
    await page.show();
    page.byId('actual').focus();
    expect(page.focused()).toBe('actual');
    expect(page.stops()).toEqual([-1, -1, -1, 0, -1, -1]);
  });

  it('moves between its zoom buttons with the left and right arrows, round from either end, without scrolling', async () => {
    const page = openPage();
    await page.show();
    const { stage } = page;
    const scroll = { left: stage.scrollLeft, top: stage.scrollTop };

    page.byId('zoom-out').focus();
    expect(page.press('ArrowRight')).toBe(true);
    expect(page.focused()).toBe('zoom-in');
    // The one moved to is the toolbar's stop for Tab.
    expect(page.stops()).toEqual([-1, 0, -1, -1, -1, -1]);
    expect(page.press('ArrowLeft')).toBe(true);
    expect(page.focused()).toBe('zoom-out');
    // Round from the first to the last, and back.
    expect(page.press('ArrowLeft')).toBe(true);
    expect(page.focused()).toBe('minimap-toggle');
    expect(page.press('ArrowRight')).toBe(true);
    expect(page.focused()).toBe('zoom-out');
    expect({ left: stage.scrollLeft, top: stage.scrollTop }).toEqual(scroll);
  });

  it('ends a drag that moves the view when the page loses the pointer, as when the button is let go outside the panel', async () => {
    const page = openPage();
    await page.show();
    const { stage } = page;
    const start = stage.scrollLeft;

    page.pointer('pointerdown', 100, 1);
    expect(stage.classList.contains('dragging')).toBe(true);
    // The drag moves the view (the control).
    page.pointer('pointermove', 80, 1);
    expect(stage.scrollLeft).toBe(start + 20);

    // Let go outside the panel, the page hears of it as the pointer comes
    // back, by the capture it has lost: the view stays where it is.
    page.pointer('lostpointercapture', 30, 0);
    expect(stage.classList.contains('dragging')).toBe(false);
    page.pointer('pointermove', 30, 0);
    expect(stage.scrollLeft).toBe(start + 20);
  });

  it('ends a drag that moves the view when the pointer moves with the button up', async () => {
    const page = openPage();
    await page.show();
    const { stage } = page;
    const start = stage.scrollLeft;

    page.pointer('pointerdown', 100, 1);
    page.pointer('pointermove', 80, 1);
    expect(stage.scrollLeft).toBe(start + 20);

    page.pointer('pointermove', 30, 0);
    expect(stage.classList.contains('dragging')).toBe(false);
    expect(stage.scrollLeft).toBe(start + 20);
    // Pressed again without a pointerdown on the page, it is no drag.
    page.pointer('pointermove', 10, 1);
    expect(stage.scrollLeft).toBe(start + 20);
  });
});

describe('the viewer page fitting a diagram to the width of the panel', () => {
  // A stage of 600 × 700 whose scroll bar is 15 wide, and a sequence of 800 × 4000.
  const room = { width: 600, height: 700, bar: 15 };
  const long: Laid = { stage: room, diagram: { width: 800, height: 4000 } };
  const zoomOf = (page: Page): string => page.byId('zoom').textContent;
  const widthOf = (page: Page): number => Number.parseFloat(page.byId('diagram').style.width);
  const fitted = (page: Page): string | null => page.byId('fit').getAttribute('aria-pressed');
  const said = (page: Page): string[] =>
    Array.from(page.window.document.querySelectorAll('#announcer [role="status"]'), (region) => region.textContent).filter((text) => text !== '');

  it.each(['before', 'after'])('does not announce success when decoding fails %s the status arrives', async (order) => {
    const page = openPage();
    await page.show();
    const { window, byId } = page;
    const post = (data: unknown): void => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN, data }));
    };
    const status = { type: 'status', targetToken: 1, generation: 1, clear: false, text: '', spoken: 'Rendered.' };
    let fail!: () => void;
    const decode = vi.spyOn(window.HTMLImageElement.prototype, 'decode').mockImplementationOnce(
      () => new Promise<void>((_, reject) => { fail = () => reject(new Error('bad image')); })
    );
    post({ type: 'render', targetToken: 1, generation: 1, key: 'A', svg: 'broken', unreadable: 'Could not render the diagram' });
    if (order === 'after') {
      post(status);
    }
    fail();
    await Promise.resolve();
    if (order === 'before') {
      post(status);
    }
    expect(byId('diagram').hidden).toBe(true);
    expect(byId('status').textContent).toBe('Could not render the diagram');
    expect(byId('status').classList.contains('error')).toBe(true);
    await vi.waitFor(() => expect(said(page)).toEqual(['Could not render the diagram']), { timeout: 2000 });
    decode.mockRestore();
    await page.show();
    post(status);
    expect(byId('diagram').hidden).toBe(false);
    expect(byId('status').textContent).toBe('');
    await vi.waitFor(() => expect(said(page)).toEqual(['Rendered.']), { timeout: 2000 });
  });

  it('zooms a long diagram to the width its scroll bar leaves, from the top of the diagram while that is in view', async () => {
    const page = openPage(long);
    await page.show();
    // Fitted whole first, at (700 − 32) / 4000: the top of it is in view.
    expect(zoomOf(page)).toBe('17%');
    expect(fitted(page)).toBe('true');

    expect(page.press('w')).toBe(true);

    // (600 − 15 − 32) / 800; the width without the scroll bar would give 71%.
    expect(widthOf(page)).toBeCloseTo(553, 6);
    expect(zoomOf(page)).toBe('69%');
    expect(page.stage.scrollTop).toBe(0);
    // A zoom as the buttons leave, which does not follow the panel as Fit does.
    expect(fitted(page)).toBe('false');
    await vi.waitFor(() => expect(said(page)).toEqual(['Zoom 69%']), { timeout: 2000 });
  });

  it('keeps what is in the middle of the panel there once the top of the diagram is out of view', async () => {
    const page = openPage(long);
    await page.show();
    page.press('1');
    // At 100%, with 2000 down the diagram in the middle: 16 + 2000 − 350.
    page.stage.scrollTop = 1666;

    page.press('W');

    expect(zoomOf(page)).toBe('69%');
    // 16 + 2000 × 0.69125 − 350.
    expect(page.stage.scrollTop).toBeCloseTo(1048.5, 6);
  });

  it('measures the width without the scroll bar a larger zoom left, for a diagram that then needs none', async () => {
    const page = openPage({ stage: room, diagram: { width: 1000, height: 900 } });
    await page.show();
    page.press('1');
    // At 100%, 900 high in 700, the diagram has a scroll bar down the side.
    expect(page.stage.clientWidth).toBe(585);

    page.press('w');

    // (600 − 32) / 1000: 511 high, with no scroll bar; measured with the one left, 553.
    expect(widthOf(page)).toBeCloseTo(568, 6);
    expect(page.stage.clientWidth).toBe(600);
  });

  it('never zooms past 100%', async () => {
    const page = openPage({ stage: room, diagram: { width: 200, height: 100 } });
    await page.show();
    page.press('-');
    expect(zoomOf(page)).toBe('80%');

    page.press('w');

    expect(zoomOf(page)).toBe('100%');
    expect(widthOf(page)).toBe(200);
  });

  it('does so when the context menu of the panel asks for it', async () => {
    const page = openPage(long);
    await page.show();

    page.window.dispatchEvent(new page.window.MessageEvent('message', { origin: ORIGIN, data: { type: 'act', action: 'fitWidth' } }));

    expect(zoomOf(page)).toBe('69%');
    expect(fitted(page)).toBe('false');
  });

  it('leaves the view as it is in a panel with no room for a diagram', async () => {
    const page = openPage({ stage: { width: 30, height: 700, bar: 15 }, diagram: long.diagram });
    await page.show();
    expect(zoomOf(page)).toBe('1%');

    expect(page.press('w')).toBe(true);

    expect(zoomOf(page)).toBe('1%');
    expect(widthOf(page)).toBe(8);
    // Still fitted: it follows the panel once that has room.
    expect(fitted(page)).toBe('true');
  });
});

describe('the viewer page and the places of a drawing that lead to a line', () => {
  /**
   * A stage of 1040 × 540 at the top left of the page, with a diagram of
   * 1000 × 500 at 100%: fitted, it is at 100%, 20 pixels in from the left
   * and from the top.
   */
  const laid: Laid = { stage: { width: 1040, height: 540, bar: 0 }, diagram: { width: 1000, height: 500 } };
  /** A package, a class inside it, and a level line, in the units of a drawing 1000 wide. */
  const areas = { width: 1000, height: 500, boxes: [100, 50, 200, 100, 150, 75, 20, 20, 600, 300, 100, 0] };
  const URI = 'file:///checkout.puml';

  async function open(sent: unknown = areas, prepare?: (window: Window) => void): Promise<Page & { post(data: unknown): void; drawn(more?: object): Promise<void> }> {
    const page = openPage(laid, prepare);
    const { window } = page;
    const post = (data: unknown): void => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: ORIGIN, data }));
    };
    const image = page.byId('diagram') as HTMLImageElement;
    /** Sends a drawing as the extension does, and waits until the page shows it. */
    const drawn = async (more: object = {}): Promise<void> => {
      const shown = image.src;
      post({
        type: 'render', targetToken: 1, generation: 1, key: 'checkout', label: 'Checkout', backdrop: '#ffffff',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"></svg>',
        ...(sent === undefined ? {} : { areas: sent }),
        ...more,
      });
      await vi.waitFor(() => {
        expect(image.hidden).toBe(false);
        expect(image.src).not.toBe(shown);
      });
    };
    post({ type: 'minimapState', enabled: false });
    post({ type: 'diagrams', items: ['Checkout'], selected: 0, keep: { uri: URI }, listRevision: 1, targetToken: 1, generation: 1 });
    await drawn();
    page.posted.length = 0;
    return { ...page, post, drawn };
  }

  /** Sends the stage a pointer event at (`x`, `y`) of the page. */
  function pointer(page: Page, type: string, x: number, y: number, more: { ctrlKey?: boolean; metaKey?: boolean; buttons?: number } = {}): void {
    page.stage.dispatchEvent(new page.window.PointerEvent(type, { pointerId: 1, button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, ...more }));
  }
  /** Click at (`x`, `y`) on the page, with Ctrl held by default. */
  function click(page: Page, x: number, y: number, more: { ctrlKey?: boolean; metaKey?: boolean } = { ctrlKey: true }): void {
    pointer(page, 'pointerdown', x, y, more);
    pointer(page, 'pointerup', x, y, { ...more, buttons: 0 });
  }
  const place = (area: number, generation = 1): object => ({ type: 'source', targetToken: 1, generation, area });

  it('tells the extension which place a click with Ctrl held is on, and of which drawing', async () => {
    const page = await open();

    // (110, 60) of the drawing: in the package alone.
    click(page, 130, 80);
    expect(page.posted).toEqual([place(0)]);

    // In the class, which is inside the package: the smaller one.
    click(page, 180, 105);
    // On the line, and 4 pixels below it.
    click(page, 670, 320);
    click(page, 670, 324);
    expect(page.posted).toEqual([place(0), place(1), place(2), place(2)]);

    // 5 pixels below the line, and beside the package: nowhere.
    click(page, 670, 325);
    click(page, 60, 80);
    expect(page.posted).toHaveLength(4);
    expect(page.stage.classList.contains('dragging')).toBe(false);
  });

  it('leaves a click without the key, and a drag with it, to move the view as ever', async () => {
    const page = await open();

    pointer(page, 'pointerdown', 130, 80, {});
    expect(page.stage.classList.contains('dragging')).toBe(true);
    pointer(page, 'pointerup', 130, 80, { buttons: 0 });
    expect(page.stage.classList.contains('dragging')).toBe(false);

    // Down on a place with the key, up 10 pixels away: not a click.
    pointer(page, 'pointerdown', 130, 80, { ctrlKey: true });
    expect(page.stage.classList.contains('dragging')).toBe(false);
    pointer(page, 'pointerup', 140, 80, { ctrlKey: true, buttons: 0 });
    // Down on one place, up on another.
    pointer(page, 'pointerdown', 172, 97, { ctrlKey: true });
    pointer(page, 'pointerup', 168, 97, { ctrlKey: true, buttons: 0 });
    // With the key off any place: a drag.
    pointer(page, 'pointerdown', 60, 80, { ctrlKey: true });
    expect(page.stage.classList.contains('dragging')).toBe(true);
    pointer(page, 'pointerup', 60, 80, { ctrlKey: true, buttons: 0 });
    // Let go outside the panel, then pressed again elsewhere.
    pointer(page, 'pointerdown', 130, 80, { ctrlKey: true });
    pointer(page, 'lostpointercapture', 130, 80, { buttons: 0 });
    pointer(page, 'pointerup', 130, 80, { ctrlKey: true, buttons: 0 });

    expect(page.posted).toEqual([]);
  });

  it('lets Zoom to Area take precedence over navigation', async () => {
    const page = await open();
    page.press('z');

    click(page, 130, 80);

    expect(page.posted).toEqual([]);
  });

  it('reads the places in the units of the drawing, whatever size it has on the page', async () => {
    // A drawing scaled to twice its units, as `scale 2` draws it.
    const page = await open({ width: 500, height: 250, boxes: [50, 25, 100, 50] });

    click(page, 130, 80);
    click(page, 319, 169);
    click(page, 325, 80);
    expect(page.posted).toEqual([place(0), place(0)]);

    // Zoomed out to 80%, the image is 800 wide, 120 pixels in: the box runs from 200 to 360.
    page.posted.length = 0;
    page.press('-');
    expect(page.byId('zoom').textContent).toBe('80%');
    click(page, 205, 120);
    click(page, 195, 120);
    expect(page.posted).toEqual([place(0)]);
  });

  it('shows a hand over a place while the key is held, and only then', async () => {
    const page = await open();
    const { stage, window } = page;
    const hand = (): boolean => stage.classList.contains('leading');
    const key = (type: string, ctrlKey: boolean): void => {
      window.document.dispatchEvent(new window.KeyboardEvent(type, { key: 'Control', ctrlKey, bubbles: true }));
    };

    pointer(page, 'pointermove', 130, 80, { buttons: 0 });
    expect(hand()).toBe(false);
    pointer(page, 'pointermove', 130, 80, { buttons: 0, ctrlKey: true });
    expect(hand()).toBe(true);
    pointer(page, 'pointermove', 60, 80, { buttons: 0, ctrlKey: true });
    expect(hand()).toBe(false);

    // The key pressed and let go with the pointer at rest on a place.
    pointer(page, 'pointermove', 130, 80, { buttons: 0 });
    key('keydown', true);
    expect(hand()).toBe(true);
    key('keyup', false);
    expect(hand()).toBe(false);

    key('keydown', true);
    window.dispatchEvent(new window.Event('blur'));
    expect(hand()).toBe(false);

    pointer(page, 'pointermove', 130, 80, { buttons: 0, ctrlKey: true });
    stage.dispatchEvent(new window.PointerEvent('pointerleave', { pointerId: 1 }));
    expect(hand()).toBe(false);
    // The key alone, with the pointer off the stage.
    key('keydown', true);
    expect(hand()).toBe(false);

    // Not while an area is being marked.
    pointer(page, 'pointermove', 130, 80, { buttons: 0, ctrlKey: true });
    expect(hand()).toBe(true);
    page.press('z');
    pointer(page, 'pointermove', 131, 80, { buttons: 0, ctrlKey: true });
    expect(hand()).toBe(false);
  });

  it('follows Cmd on macOS, where Ctrl with a click opens the context menu', async () => {
    const page = await open(areas, (window) => {
      Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel' });
    });

    click(page, 130, 80, { ctrlKey: true });
    expect(page.posted).toEqual([]);
    click(page, 130, 80, { metaKey: true });
    expect(page.posted).toEqual([place(0)]);
  });

  it('tells the context menu the place it was opened on, with the file', async () => {
    const page = await open();
    const { stage, window } = page;
    const menu = (x: number, y: number, more: object = { button: 2 }): Record<string, unknown> => {
      stage.dispatchEvent(new window.MouseEvent('contextmenu', { clientX: x, clientY: y, bubbles: true, cancelable: true, ...more }));
      return JSON.parse(stage.dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    };

    expect(menu(180, 105)).toEqual({ 'plantumlLocal.viewerUri': URI, 'plantumlLocal.viewerElement': '1:1:1' });
    expect(menu(130, 80)).toEqual({ 'plantumlLocal.viewerUri': URI, 'plantumlLocal.viewerElement': '1:1:0' });
    // Beside every place: the file alone, as before.
    expect(menu(60, 80)).toEqual({ 'plantumlLocal.viewerUri': URI });
    // Opened from the keyboard, it is opened on nothing, wherever it is put.
    expect(menu(130, 80, { button: 0 })).toEqual({ 'plantumlLocal.viewerUri': URI });
    // Ctrl with a click, as macOS opens it.
    expect(menu(130, 80, { button: 0, ctrlKey: true })).toEqual({ 'plantumlLocal.viewerUri': URI, 'plantumlLocal.viewerElement': '1:1:0' });

    // What the menu is told of one opening does not stay for the next thing the page shows.
    page.press('+');
    expect(JSON.parse(stage.dataset.vscodeContext ?? '{}')).toEqual({ 'plantumlLocal.viewerUri': URI });
  });

  it('takes the places with the drawing they are of, and lets go of them with it', async () => {
    const page = await open();
    const { post } = page;

    // The next drawing: the places are its own, named by its number.
    post({ type: 'diagrams', items: ['Checkout'], selected: 0, keep: { uri: URI }, listRevision: 1, targetToken: 1, generation: 2 });
    await page.drawn({ generation: 2, areas: { width: 1000, height: 500, boxes: [600, 300, 100, 100] } });
    click(page, 130, 80);
    click(page, 670, 370);
    expect(page.posted).toEqual([place(0, 2)]);

    // A drawing that leads nowhere.
    page.posted.length = 0;
    await page.drawn({ generation: 2, areas: undefined });
    click(page, 670, 370);
    expect(page.posted).toEqual([]);

    // Places that are not what the extension sends are none.
    for (const odd of [{ width: 1000, height: 500, boxes: [600, 300, 100] }, { width: 0, height: 500, boxes: [600, 300, 100, 100] },
      { width: 1000, height: 500, boxes: [600, 300, 100, 'x'] }, { width: 1000, height: 500, boxes: 'none' }, 'places', null]) {
      await page.drawn({ generation: 2, areas: odd });
      click(page, 670, 370);
    }
    expect(page.posted).toEqual([]);

    // The drawing taken off the page.
    await page.drawn({ generation: 2, areas: { width: 1000, height: 500, boxes: [600, 300, 100, 100] } });
    post({ type: 'status', targetToken: 1, generation: 2, clear: true, text: 'Choose again', spoken: null });
    click(page, 670, 370);
    expect(page.posted).toEqual([]);
    expect(page.stage.dataset.vscodeContext).toBe('{}');
  });

  it('follows no place while another diagram is being chosen', async () => {
    const page = await open();

    page.byId('diagrams').dispatchEvent(new page.window.Event('change'));
    page.posted.length = 0;
    click(page, 130, 80);

    expect(page.posted).toEqual([]);
  });
});
