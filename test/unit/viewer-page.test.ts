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
  byId(id: string): HTMLElement;
  /** The id of the element with the focus. */
  focused(): string | undefined;
  /** Each zoom button's `tabIndex`, in their order. */
  stops(): number[];
  /** Posts a drawing as the extension does, and waits until the page shows it. */
  show(svg?: string, kept?: boolean): Promise<void>;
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

function openPage(laid?: Laid): Page {
  // To run the page's scripts, the only ones loaded into it.
  const window = new Window({
    url: `${ORIGIN}/`,
    settings: { enableJavaScriptEvaluation: true, suppressCodeGenerationFromStringsWarning: true },
  });
  opened.push(window);
  Object.defineProperty(window, 'origin', { value: ORIGIN });
  Object.assign(window, {
    acquireVsCodeApi: () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined }),
  });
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
    byId,
    focused: () => document.activeElement?.id,
    stops: () => tools.map((button) => button.tabIndex),
    async show(svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"></svg>', kept = false) {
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
            svg, kept,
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
