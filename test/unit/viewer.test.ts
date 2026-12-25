import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { DiagramCalls, DiagramRender, DrawnElements } from '../../src/core/types';
import { DrawingFailure } from '../../src/includes/drawings';
import { DiagramViewer, parsePlace, parseRequest, viewerBody, type ViewerDeps } from '../../src/viewer/viewer';

/** A panel that keeps what it is sent. */
function makePanel(): { post: ReturnType<typeof vi.fn<(message: unknown) => Promise<boolean>>>; sent: unknown[] } {
  const sent: unknown[] = [];
  return {
    sent,
    post: vi.fn((message: unknown) => {
      sent.push(message);
      return Promise.resolve(true);
    }),
  };
}

function makeDeps(
  overrides?: Partial<Omit<ViewerDeps, 'render'>> & {
    /** The SVG, or the SVG with the includes that failed. */
    render?: (source: string, dark: boolean, document: string) => Promise<string | DiagramRender>;
  }
): ViewerDeps & { render: ReturnType<typeof vi.fn>; exportPng: ReturnType<typeof vi.fn>; copyPng: ReturnType<typeof vi.fn> } {
  const inner = overrides?.render ?? ((source: string) => Promise.resolve(`<svg>${source}</svg>`));
  const render = vi.fn((source: string, dark: boolean, document: string) =>
    inner(source, dark, document).then((value): DiagramRender =>
      typeof value === 'string' ? { svg: value, failedIncludes: new Map(), dependencies: [] } : value
    )
  );
  return {
    resolvePalette: (_source: string, dark: boolean) => Promise.resolve(dark),
    isDark: () => false,
    keepsDiagram: () => true,
    exportPng: vi.fn(() => Promise.resolve()),
    copySvgText: vi.fn(() => Promise.resolve()),
    showLine: vi.fn(() => Promise.resolve()),
    calls: vi.fn(() => Promise.resolve(null)),
    copyPng: vi.fn((_uri: string, diagram: { source: string }) =>
      Promise.resolve({ svg: `<svg>${diagram.source}</svg>`, width: 20, height: 10, background: '#FFFFFF' })
    ),
    labels: {
      errorMessage: (message) => message,
      diagram: (position) => `Diagram ${String(position)}`,
      unnamed: (position, file) => `Diagram ${String(position)} of ${file}`,
      entry: (name, line) => `${name} (line ${String(line)})`,
      rendering: 'rendering',
      rendered: (name) => `rendered ${name}`,
      unreadable: 'Could not render the diagram',
      gone: 'gone',
      choose: 'choose',
      empty: 'empty',
      remoteReference: 'remote',
      emojiUnavailable: 'emoji',
      pages: 'pages',
      formula: (tag) => `formula ${tag}`,
      embeddedDiagram: 'embedded',
      image: 'image',
      engineError: (message, line) => `engine: ${message} @ ${String(line)}`,
      otherPalette: (dark) => `other palette ${String(dark)}`,
      kept: 'kept',
    },
    ...overrides,
    render,
  } as ViewerDeps & { render: ReturnType<typeof vi.fn>; exportPng: ReturnType<typeof vi.fn>; copyPng: ReturnType<typeof vi.fn> };
}

const FLOWS = [
  '@startuml(id=orders)',
  'A -> B : orders',
  '@enduml',
  '',
  '@startuml',
  'C -> D : unnamed',
  '@enduml',
].join('\n');

/** The same file once its first diagram is deleted. */
const WITHOUT_FIRST = FLOWS.slice(FLOWS.indexOf('@startuml\nC'));

const of = (sent: unknown[], type: string): unknown[] =>
  sent.filter((message) => (message as { type: string }).type === type);

describe('parseRequest', () => {
  it('requires positive safe tokens, copy IDs and list revisions', () => {
    for (const message of [{ type: 'ready' }, { type: 'select', index: 0, listRevision: 2 },
      { type: 'copySvg', targetToken: 1 }, { type: 'exportPng', targetToken: 2 }, { type: 'copyPng', id: 1, targetToken: 3 }]) {
      expect(parseRequest(message)).toEqual(message);
    }
    for (const value of [undefined, 0, -1, '1', 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseRequest({ type: 'select', index: 0, listRevision: value })).toBeNull();
      expect(parseRequest({ type: 'copySvg', targetToken: value })).toBeNull();
      expect(parseRequest({ type: 'copyPng', id: value, targetToken: 1 })).toBeNull();
    }
    for (const value of [null, [], 'ready', {}, { type: 'select', index: -1, listRevision: 1 }]) {
      expect(parseRequest(value)).toBeNull();
    }
  });

  it('takes a place of a drawing by three whole numbers, the place from 0', () => {
    expect(parseRequest({ type: 'source', targetToken: 3, generation: 7, area: 0 })).toEqual({ type: 'source', targetToken: 3, generation: 7, area: 0 });
    // Nothing else of what the page says is kept.
    expect(parseRequest({ type: 'source', targetToken: 3, generation: 7, area: 12, line: 4, uri: 'file:///other.puml' })).toEqual({
      type: 'source',
      targetToken: 3,
      generation: 7,
      area: 12,
    });
    for (const value of [undefined, -1, '1', 0.5, Number.MAX_SAFE_INTEGER + 1, null]) {
      expect(parseRequest({ type: 'source', targetToken: 3, generation: 7, area: value })).toBeNull();
    }
    for (const value of [undefined, 0, -1, '1', 0.5]) {
      expect(parseRequest({ type: 'source', targetToken: value, generation: 7, area: 0 })).toBeNull();
      expect(parseRequest({ type: 'source', targetToken: 3, generation: value, area: 0 })).toBeNull();
    }
  });
});

describe('parsePlace', () => {
  it('reads the place the page put in the context of its menu, and nothing else', () => {
    expect(parsePlace('3:7:0')).toEqual({ targetToken: 3, generation: 7, area: 0 });
    expect(parsePlace('12:345:6789')).toEqual({ targetToken: 12, generation: 345, area: 6789 });
    for (const value of [undefined, null, 3, true, '', '3:7', '3:7:0:1', '0:7:0', '3:0:0', '-3:7:0', '3:7:-1', '3:7:x', ' 3:7:0', '3:7:0 ', '3.5:7:0', { area: 0 }, ['3:7:0'], '1e3:7:0', `${'9'.repeat(16)}:7:0`]) {
      expect(parsePlace(value)).toBeNull();
    }
  });
});

function last(panel: ReturnType<typeof makePanel>, type: string) {
  return of(panel.sent, type).at(-1) as { listRevision: number; targetToken: number; key: string };
}

describe('DiagramViewer', () => {
  it('opens the duplicate ID explicitly chosen by the cursor', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    const text = FLOWS.replace('@startuml\nC', '@startuml(id=orders)\nC');
    await viewer.show(text, 5);
    expect(deps.render.mock.lastCall?.[0]).toContain('C -> D');
  });

  it('rejects stale list choices and image actions without changing the displayed diagram', async () => {
    const panel = makePanel(), deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 5);
    const { listRevision, targetToken } = last(panel, 'diagrams');
    const prefix = "' comment\n";
    viewer.changed(prefix + FLOWS, [{ rangeOffset: 0, rangeLength: 0, text: prefix }], false, 'stale');
    await viewer.receive({ type: 'select', listRevision, index: 0 }, prefix + FLOWS);
    expect(last(panel, 'diagrams')).toMatchObject({ targetToken, selected: 1 });
    expect(deps.render).toHaveBeenCalledTimes(1);
    await viewer.receive({ type: 'copySvg', targetToken }, prefix + FLOWS);
    expect(deps.copySvgText).toHaveBeenCalledWith(expect.objectContaining({ block: expect.objectContaining({ openLine: 5 }) }));

    // Hold the host's list delivery while a newer choice renders.
    const oldKey = last(panel, 'render').key;
    let resume!: (ok: boolean) => void;
    panel.post.mockImplementationOnce(() => new Promise<boolean>(resolve => { resume = resolve; }));
    const old = viewer.update(prefix + FLOWS);
    await viewer.show(prefix + FLOWS, 2);
    resume(true);
    await old;
    expect(last(panel, 'render').key).not.toBe(oldKey);
    await viewer.receive({ type: 'copyPng', id: 1, targetToken }, prefix + FLOWS);
    expect(last(panel, 'copyFailed')).toMatchObject({ id: 1, targetToken });
    expect(deps.copyPng).not.toHaveBeenCalled();
  });

  it('draws the first diagram typed in an empty manual preview only once', async () => {
    const panel = makePanel(), deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show('', null);
    viewer.changed(FLOWS, [{ rangeOffset: 0, rangeLength: 0, text: FLOWS }], false, 'stale');
    await vi.waitFor(() => expect(of(panel.sent, 'render')).toHaveLength(1));
    // Written on, it waits to be asked for.
    const more = FLOWS.replace('A -> B : orders', 'A -> B : more');
    viewer.changed(more, [{ rangeOffset: FLOWS.indexOf('orders\n@end'), rangeLength: 6, text: 'more' }], false, 'stale');
    expect(last(panel, 'status')).toMatchObject({ text: 'stale' });
    expect(deps.render).toHaveBeenCalledTimes(1);
    // Gone, and back by an undo, where nothing is shown of it any more.
    viewer.changed('', [{ rangeOffset: 0, rangeLength: more.length, text: '' }], false, 'stale');
    expect(last(panel, 'status')).toMatchObject({ text: 'empty', clear: true });
    viewer.changed(more, [{ rangeOffset: 0, rangeLength: 0, text: more }], false, 'stale');
    await vi.waitFor(() => expect(of(panel.sent, 'render')).toHaveLength(2));
    expect(last(panel, 'diagrams')).toMatchObject({ selected: 0 });
  });

  it('lists the diagrams and draws the one at the cursor, on its palette', async () => {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ isDark: () => true }), 'flows', 'file:///flows.puml');

    await viewer.show(FLOWS, 5);

    expect(of(panel.sent, 'diagrams')).toMatchObject([
      {
        type: 'diagrams',
        items: ['orders (line 1)', 'Diagram 2 (line 5)'],
        selected: 1,
        keep: { uri: 'file:///flows.puml', name: null },
      },
    ]);
    expect(of(panel.sent, 'render')).toMatchObject([
      {
        type: 'render',
        svg: '<svg>@startuml\nC -> D : unnamed\n@enduml</svg>',
        backdrop: '#1b1b1b',
        // A panel-local key keeps this diagram's view apart from its list position.
        key: expect.any(String),
        // And a screen reader knows it by its place in the file.
        label: 'Diagram 2 of flows',
      },
    ]);
    // The last word is an empty status: drawn and current.
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: '', error: false, clear: false, spoken: 'rendered Diagram 2 of flows' });
  });

  it('waits for the page before drawing a diagram it was told to show', async () => {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps(), 'flows', 'file:///flows.puml');

    viewer.select(FLOWS, 1);
    expect(panel.post).not.toHaveBeenCalled();

    await viewer.receive({ type: 'ready' }, FLOWS);
    expect(of(panel.sent, 'render')).toHaveLength(1);
    expect(JSON.stringify(of(panel.sent, 'render'))).toContain('orders');
  });

  it('draws the diagram the page picks, and nothing for a message it does not know', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, null);

    await viewer.receive({ type: 'select', listRevision: last(panel, 'diagrams').listRevision, index: 1 }, FLOWS);
    expect(deps.render).toHaveBeenLastCalledWith('@startuml\nC -> D : unnamed\n@enduml', false, 'file:///flows.puml');

    const count = panel.sent.length;
    await viewer.receive({ type: 'select', listRevision: last(panel, 'diagrams').listRevision, index: 7 }, FLOWS);
    await viewer.receive({ type: 'reveal', line: 3 }, FLOWS);
    expect(panel.sent).toHaveLength(count);
  });

  it('exports the diagram shown when the page asks, and none in place of one that has gone', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 5);

    await viewer.receive({ type: 'exportPng', targetToken: last(panel, 'render').targetToken }, FLOWS);
    expect(deps.exportPng).toHaveBeenLastCalledWith(expect.objectContaining({ block: expect.objectContaining({ openLine: 4 }) }));
    await viewer.receive({ type: 'select', listRevision: last(panel, 'diagrams').listRevision, index: 0 }, FLOWS);
    await viewer.receive({ type: 'exportPng', targetToken: last(panel, 'render').targetToken }, FLOWS);
    expect(deps.exportPng).toHaveBeenLastCalledWith(expect.objectContaining({ block: expect.objectContaining({ openLine: 0 }) }));

    // Renamed since, it is the same diagram; deleted, none is taken for it.
    const renamed = FLOWS.replace('(id=orders)', '(id=renamed)');
    await viewer.receive({ type: 'exportPng', targetToken: last(panel, 'render').targetToken }, renamed);
    expect(deps.exportPng).toHaveBeenLastCalledWith(expect.objectContaining({ block: expect.objectContaining({ name: 'renamed' }) }));
    await viewer.receive({ type: 'exportPng', targetToken: last(panel, 'render').targetToken }, WITHOUT_FIRST);
    expect(deps.exportPng).toHaveBeenCalledTimes(3);
  });

  it('copies the diagram shown as SVG text when the page asks, and none in place of one that has gone', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 5);
    await viewer.receive({ type: 'copySvg', targetToken: last(panel, 'render').targetToken }, FLOWS);
    expect(deps.copySvgText).toHaveBeenLastCalledWith(expect.objectContaining({ block: expect.objectContaining({ openLine: 4 }) }));
    expect(deps.exportPng).not.toHaveBeenCalled();
    await viewer.receive({ type: 'select', listRevision: last(panel, 'diagrams').listRevision, index: 0 }, FLOWS);
    await viewer.receive({ type: 'copySvg', targetToken: last(panel, 'render').targetToken }, FLOWS);
    expect(deps.copySvgText).toHaveBeenLastCalledWith(expect.objectContaining({ block: expect.objectContaining({ openLine: 0 }) }));
    // The named diagram shown is gone: nothing is copied in its place.
    await viewer.receive({ type: 'copySvg', targetToken: last(panel, 'render').targetToken }, WITHOUT_FIRST);
    expect(deps.copySvgText).toHaveBeenCalledTimes(2);
  });

  it('answers a copy with what to draw of the diagram shown, under the number the page gave it', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 0);

    await viewer.receive({ type: 'copyPng', targetToken: last(panel, 'render').targetToken, id: 7 }, FLOWS);

    expect(deps.copyPng).toHaveBeenCalledWith('file:///flows.puml', expect.objectContaining({ name: 'orders', openLine: 0 }));
    expect(of(panel.sent, 'copy')).toMatchObject([
      {
        type: 'copy',
        id: 7,
        svg: '<svg>@startuml(id=orders)\nA -> B : orders\n@enduml</svg>',
        width: 20,
        height: 10,
        background: '#FFFFFF',
      },
    ]);
    // Only the initial preview was drawn.
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it('answers a copy that cannot be made with the reason, as for a diagram that has gone or an error', async () => {
    const panel = makePanel();
    const deps = makeDeps({
      copyPng: vi
        .fn()
        .mockResolvedValueOnce({ error: 'too large' })
        .mockRejectedValueOnce(new Error('worker stopped')),
    });
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 0);

    await viewer.receive({ type: 'copyPng', targetToken: last(panel, 'render').targetToken, id: 1 }, FLOWS);
    await viewer.receive({ type: 'copyPng', targetToken: last(panel, 'render').targetToken, id: 2 }, FLOWS);
    await viewer.receive({ type: 'copyPng', targetToken: last(panel, 'render').targetToken, id: 3 }, WITHOUT_FIRST);

    expect(of(panel.sent, 'copyFailed')).toMatchObject([
      { type: 'copyFailed', id: 1, message: 'too large' },
      { type: 'copyFailed', id: 2, message: 'worker stopped' },
      { type: 'copyFailed', id: 3, message: 'gone' },
    ]);
    expect(deps.copyPng).toHaveBeenCalledTimes(2);
  });

  it('sends a closed panel nothing, a copy under way included', async () => {
    const panel = makePanel();
    let closed = false;
    panel.post.mockImplementation((message: unknown) => {
      // As VS Code does, at whoever asks a closed panel for its webview.
      if (closed) {
        throw new Error('Webview is disposed');
      }
      panel.sent.push(message);
      return Promise.resolve(true);
    });
    let draw: (png: { svg: string; width: number; height: number; background: string }) => void = () => undefined;
    const deps = makeDeps({
      copyPng: vi.fn(
        () =>
          new Promise<{ svg: string; width: number; height: number; background: string }>((resolve) => {
            draw = resolve;
          })
      ),
    });
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 0);

    const copying = viewer.receive({ type: 'copyPng', targetToken: last(panel, 'render').targetToken, id: 1 }, FLOWS);
    await vi.waitFor(() => {
      expect(deps.copyPng).toHaveBeenCalledTimes(1);
    });
    closed = true;
    viewer.dispose();
    const sent = panel.sent.length;
    draw({ svg: '<svg/>', width: 20, height: 10, background: '#FFFFFF' });

    await expect(copying).resolves.toBeUndefined();
    expect(panel.sent).toHaveLength(sent);
  });

  it('follows a named diagram when diagrams move about', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 0);

    // A diagram inserted above: the one shown is still `orders`.
    await viewer.update(`@startuml(id=first)\nX -> Y\n@enduml\n${FLOWS}`);

    expect(deps.render).toHaveBeenLastCalledWith('@startuml(id=orders)\nA -> B : orders\n@enduml', false, 'file:///flows.puml');
    expect(of(panel.sent, 'diagrams').at(-1)).toMatchObject({ selected: 1 });
  });

  it('gives the page the file and the diagram to keep, for a restart', async () => {
    const panel = makePanel();
    await new DiagramViewer(panel, makeDeps(), 'flows', 'file:///flows.puml').show(FLOWS, 1);

    expect(of(panel.sent, 'diagrams')[0]).toMatchObject({ keep: { uri: 'file:///flows.puml', name: 'orders' } });
  });

  it('comes back after a restart on the diagram it was given by name', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');

    viewer.restore({ name: 'orders' }, `@startuml\nfirst\n@enduml\n${FLOWS}`);
    await viewer.receive({ type: 'ready' }, `@startuml\nfirst\n@enduml\n${FLOWS}`);

    expect(deps.render).toHaveBeenCalledWith('@startuml(id=orders)\nA -> B : orders\n@enduml', false, 'file:///flows.puml');
  });

  it('asks for a choice after a restart when the diagram had no name', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');

    viewer.restore({ name: null }, FLOWS);
    await viewer.receive({ type: 'ready' }, FLOWS);

    expect(deps.render).not.toHaveBeenCalled();
    expect(of(panel.sent, 'diagrams')[0]).toMatchObject({ selected: -1 });
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: 'choose', error: false, clear: true, spoken: 'choose' });

    // Picking one from the list draws it.
    await viewer.receive({ type: 'select', listRevision: last(panel, 'diagrams').listRevision, index: 1 }, FLOWS);
    expect(deps.render).toHaveBeenCalledWith('@startuml\nC -> D : unnamed\n@enduml', false, 'file:///flows.puml');
  });

  it('says so when the diagram shown has gone, rather than showing another', async () => {
    const panel = makePanel();
    const deps = makeDeps();
    const viewer = new DiagramViewer(panel, deps, 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 0);
    deps.render.mockClear();

    await viewer.update('@startuml(id=billing)\nE -> F\n@enduml');

    expect(deps.render).not.toHaveBeenCalled();
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: 'gone', error: true, clear: true, spoken: 'gone' });
  });

  it('explains what the engine cannot draw instead of drawing it', async () => {
    for (const [source, reason] of [
      ['@startuml\n!include https://example.com/x.puml\n@enduml', 'remote'],
      ['@startuml\nA -> B\nnewpage\nC -> D\n@enduml', 'pages'],
    ] as const) {
      const panel = makePanel();
      const deps = makeDeps();
      await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show(source, 0);

      expect(deps.render, reason).not.toHaveBeenCalled();
      expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: reason, error: true, clear: true, spoken: reason });
    }
  });

  it('shows the error the engine drew, naming the line of the file it points to', async () => {
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/syntax-error.svg'), 'utf8');
    const panel = makePanel();
    const source = ['@startuml(id=first)', 'A -> B', '@enduml', '', '@startuml', 'Alice -> Bob', 'this is not valid ;;; [[[', '@enduml'].join('\n');
    const viewer = new DiagramViewer(panel, makeDeps({ render: vi.fn(() => Promise.resolve(svg)) }), 'two', 'file:///two.puml');

    await viewer.show(source, 6);

    expect(of(panel.sent, 'render')).toHaveLength(1);
    expect(panel.sent.at(-1)).toMatchObject({
      type: 'status',
      text: 'engine: Syntax Error? (Assumed diagram type: sequence) @ 7',
      error: true,
      clear: false,
      spoken: 'engine: Syntax Error? (Assumed diagram type: sequence) @ 7',
    });
  });

  it('says why an include failed, for the file the engine asked for', async () => {
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/include-failure.svg'), 'utf8');
    const failedIncludes = new Map([['shared.puml', 'not found']]);
    const panel = makePanel();
    const deps = makeDeps({ render: vi.fn(() => Promise.resolve({ svg, failedIncludes, dependencies: [] })) });
    const viewer = new DiagramViewer(panel, deps, 'one', 'file:///one.puml');

    await viewer.show(['@startuml', '!include shared.puml', 'Alice -> Bob', '@enduml'].join('\n'), 0);

    expect(panel.sent.at(-1)).toMatchObject({
      type: 'status',
      text: 'engine: cannot include shared.puml: not found @ 2',
      error: true,
      clear: false,
      spoken: 'engine: cannot include shared.puml: not found @ 2',
    });
  });

  it('shows a translated warning alongside the palette notice', async () => {
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/warning.svg'), 'utf8');
    const panel = makePanel();
    const deps = makeDeps({
      render: () => Promise.resolve(svg),
      resolvePalette: () => Promise.resolve(true),
    });
    deps.labels.errorMessage = () => '行末に <<#pink>> を追加してください。';
    await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show('@startuml\nA -> B\n@enduml', 0);
    expect(panel.sent.at(-1)).toMatchObject({
      type: 'status',
      text: '行末に <<#pink>> を追加してください。 other palette true',
      error: false,
      clear: false,
    });
  });

  it('says in the status what the engine drew the diagram without', async () => {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps(), 'one', 'file:///one.puml');

    await viewer.show(
      ['@startuml', 'A -> B : <math>x</math>', 'note left', '{{', 'C -> D', '}}', 'end note', 'A -> B : <img:pic.png>', '@enduml'].join('\n'),
      0
    );

    expect(panel.sent.at(-1)).toMatchObject({
      type: 'status',
      text: 'formula <math> embedded image',
      error: false,
      clear: false,
      spoken: 'rendered one formula <math> embedded image',
    });
  });

  it('names an emoji as the reason when the engine fails on one', async () => {
    const panel = makePanel();
    const deps = makeDeps({
      render: vi.fn(() => Promise.reject(new Error('java.lang.RuntimeException: Failed to load emoji.js'))),
    });

    await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show('@startuml\nA -> B : <:smile:>\n@enduml', 0);

    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: 'emoji', error: true, clear: true, spoken: 'emoji' });
  });

  it('drops a drawing that finishes after a newer one was asked for', async () => {
    let finishFirst: (svg: string) => void = () => undefined;
    const render = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string>((resolve) => (finishFirst = resolve)))
      .mockImplementation((source: string) => Promise.resolve(`<svg>${source}</svg>`));
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ render }), 'one', 'file:///one.puml');

    const first = viewer.show('@startuml\nold\n@enduml', 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    viewer.sync('@startuml\nnew\n@enduml', [{ rangeOffset: 10, rangeLength: 3, text: 'new' }]);
    await viewer.update('@startuml\nnew\n@enduml');
    finishFirst('<svg>old</svg>');
    await first;

    expect(of(panel.sent, 'render')).toMatchObject([
      // The lone diagram of a file goes by the file's name.
      { type: 'render', svg: '<svg>@startuml\nnew\n@enduml</svg>', backdrop: '#FFFFFF', key: expect.any(String), label: 'one' },
    ]);
  });
});

describe('DiagramViewer and its context menu', () => {
  it('has the page do what the menu chose, and nothing else', async () => {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps(), 'flows', 'file:///flows.puml');

    for (const action of ['zoomToArea', 'fitWidth', 'top', 'bottom', 'left', 'right', 'centre'] as const) {
      await viewer.act(action);
    }

    expect(panel.sent).toEqual([
      { type: 'act', action: 'zoomToArea' },
      { type: 'act', action: 'fitWidth' },
      { type: 'act', action: 'top' },
      { type: 'act', action: 'bottom' },
      { type: 'act', action: 'left' },
      { type: 'act', action: 'right' },
      { type: 'act', action: 'centre' },
    ]);
    // Neither drawn nor listed again: the view moves, not the diagram.
    expect(of(panel.sent, 'render')).toMatchObject([]);
  });
});

describe('DiagramViewer and the source of its diagram', () => {
  const TWO = ['@startuml(id=overview)', 'A -> B : overview', '@enduml', '', '@startuml(id=detail)', 'A -> B : detail', '@enduml'].join('\n');
  const PLAIN = ['@startuml', 'A -> B', '@enduml', '', '@startuml', 'C -> D', '@enduml'].join('\n');
  const viewerOf = (deps = makeDeps()): DiagramViewer => new DiagramViewer(makePanel(), deps, 'flows', 'file:///flows.puml');

  it('names the line the diagram chosen starts on, before it is drawn and while it is', () => {
    // A render that never ends.
    const viewer = viewerOf(makeDeps({ render: () => new Promise(() => undefined) }));

    viewer.select(TWO, 5);
    expect(viewer.sourceLine()).toBe(4);

    void viewer.update(TWO);
    expect(viewer.sourceLine()).toBe(4);
  });

  it('follows the diagram, by its id or by its start line, as lines are typed above it', () => {
    const above = "' one\n' two\n";
    for (const text of [TWO, PLAIN]) {
      const viewer = viewerOf();
      viewer.select(text, 5);

      viewer.changed(above + text, [{ rangeOffset: 0, rangeLength: 0, text: above }], false, null);

      expect(viewer.sourceLine()).toBe(6);
    }
  });

  it('names the first line for a file that is one diagram with no start line', () => {
    const viewer = viewerOf();
    viewer.select('A -> B\nB -> C', 1);
    expect(viewer.sourceLine()).toBe(0);
  });

  it('names no line once the diagram chosen cannot be told from another, nor for a file with no diagram', () => {
    const viewer = viewerOf();
    viewer.select(TWO, 5);
    // The file read again with the id of the diagram chosen on both: told by its text.
    viewer.reconcile(TWO.replace('id=overview', 'id=detail'));
    expect(viewer.sourceLine()).not.toBeNull();
    // And with others in place of both.
    viewer.reconcile(['one', 'two', 'three'].map((label) => `@startuml\nX -> Y : ${label}\n@enduml\n`).join(''));
    expect(viewer.sourceLine()).toBeNull();

    const empty = viewerOf();
    empty.select('', 0);
    expect(empty.sourceLine()).toBeNull();
  });
});

describe('DiagramViewer not updated', () => {
  it.each(['engine', 'renderer'])('reports both a late %s error and the pending edit', async (kind) => {
    let finish = (): void => undefined;
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/syntax-error.svg'), 'utf8');
    const render = vi.fn(() => new Promise<string>((resolve, reject) => {
      finish = () => kind === 'engine' ? resolve(svg) : reject(new Error('drawing failed'));
    }));
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ render }), 'one', 'file:///one.puml');
    const drawing = viewer.show('@startuml\nA -> B\nbad\n@enduml', 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await viewer.stale('not updated');
    finish();
    await drawing;
    const reason = kind === 'engine' ? /Syntax Error.*not updated/ : /drawing failed.*not updated/;
    expect(panel.sent.at(-1)).toMatchObject({ error: true, text: expect.stringMatching(reason), spoken: expect.stringMatching(reason) });
  });

  it('keeps the diagram, saying it is not updated, also when a drawing lands afterwards', async () => {
    let finish: (svg: string) => void = () => undefined;
    const render = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string>((resolve) => (finish = resolve)))
      .mockImplementation((source: string) => Promise.resolve(`<svg>${source}</svg>`));
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ render }), 'one', 'file:///one.puml');

    const drawing = viewer.show('@startuml\nold\n@enduml', 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await viewer.stale('not updated');
    finish('<svg>old</svg>');
    await drawing;

    expect(of(panel.sent, 'render')).toHaveLength(1);
    // As it is told, and once the drawing lands, with it.
    expect(of(panel.sent, 'status').slice(-2)).toMatchObject([
      { type: 'status', text: 'not updated', error: false, clear: false, spoken: 'not updated' },
      { type: 'status', text: 'not updated', error: false, clear: false, spoken: 'rendered one not updated' },
    ]);

    // Drawn again, as on a save: the note goes.
    viewer.sync('@startuml\nnew\n@enduml', [{ rangeOffset: 10, rangeLength: 3, text: 'new' }]);
    await viewer.update('@startuml\nnew\n@enduml');
    expect(of(panel.sent, 'status').at(-1)).toMatchObject({ type: 'status', text: '', error: false, clear: false, spoken: 'rendered one' });
  });

  /** A viewer of FLOWS on its second diagram, and an edit of the file told to it, with a note for what it leaves undrawn. */
  async function edited(svg = '<svg>drawn</svg>'): Promise<{ viewer: DiagramViewer; edit: (from: string, to: string) => void; said: () => unknown }> {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ render: () => Promise.resolve(svg) }), 'flows', 'file:///flows.puml');
    await viewer.show(FLOWS, 5);
    let text = FLOWS;
    return {
      viewer,
      edit: (from, to) => {
        const at = text.indexOf(from);
        text = text.replace(from, () => to);
        expect(viewer.changed(text, [{ rangeOffset: at, rangeLength: from.length, text: to }], false, 'not updated')).toBe(false);
      },
      said: () => of(panel.sent, 'status').at(-1),
    };
  }

  it('says so of the diagram shown alone, and no longer once its edit is undone', async () => {
    const { viewer, edit, said } = await edited();
    const drawn = { text: '', error: false, clear: false, spoken: 'rendered Diagram 2 of flows' };
    expect(said()).toMatchObject(drawn);

    // The other diagram of the file.
    edit('A -> B : orders', 'A -> B : more');
    expect(said()).toMatchObject(drawn);
    edit('C -> D : unnamed', 'C -> D : more');
    expect(said()).toMatchObject({ text: 'not updated' });
    // The other one again: this one is as out of date as before.
    edit('A -> B : more', 'A -> B : most');
    expect(said()).toMatchObject({ text: 'not updated' });
    edit('C -> D : more', 'C -> D : unnamed');
    expect(said()).toMatchObject(drawn);

    // What it includes has changed: its own text says nothing of that.
    await viewer.stale('not updated');
    edit('A -> B : most', 'A -> B : orders');
    expect(said()).toMatchObject({ text: 'not updated' });
  });

  it('names the line of an error where it is now, as lines are written above the diagram', async () => {
    const { edit, said } = await edited(readFileSync(join(__dirname, 'fixtures/engine-output/syntax-error.svg'), 'utf8'));
    const line = (): number => Number(/@ (\d+)$/.exec((said() as { text: string }).text)?.[1]);
    const before = line();
    expect(before).toBeGreaterThan(4);
    edit('A -> B : orders', 'A -> B : orders\nA -> B : more');
    expect(line()).toBe(before + 1);
    expect(said()).toMatchObject({ error: true, clear: false });
  });

  it('keeps saying why a diagram is not drawn, and not of an edit that was undone', async () => {
    const panel = makePanel();
    const viewer = new DiagramViewer(panel, makeDeps({ render: () => Promise.reject(new Error('drawing failed')) }), 'one', 'file:///one.puml');
    const one = '@startuml\nA -> B\n@enduml';
    await viewer.show(one, 0);
    viewer.changed(one + ' ', [{ rangeOffset: one.length, rangeLength: 0, text: ' ' }], false, 'not updated');
    expect(of(panel.sent, 'status').at(-1)).toMatchObject({ text: 'not updated' });
    viewer.changed(one, [{ rangeOffset: one.length, rangeLength: 1, text: '' }], false, 'not updated');
    expect(of(panel.sent, 'status').at(-1)).toMatchObject({ text: 'drawing failed', error: true, clear: true });
  });
});

describe('viewerBody', () => {
  const escape = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const copy = {
    text: 'Copy',
    label: 'Copy Diagram as PNG',
    copying: 'Copying…',
    copied: 'Copied.',
    failed: 'Could not copy: {0}',
    unmade: 'No PNG.',
    unwritten: 'Not taken.',
  };

  const find = {
    button: 'Find', label: 'Find labels in diagram', next: 'Next label', previous: 'Previous label',
    source: 'Go to source of match',
    close: 'Close search', none: 'No matches', count: '{0} of {1}', partial: 'Some labels skipped', unavailable: 'No searchable labels',
  };

  it('has a toolbar whose buttons name what they do and the key that does it too', () => {
    const body = viewerBody(
      {
        selectDiagram: 'Select a diagram',
        toolbar: 'Diagram zoom',
        zoomOut: 'Zoom Out',
        zoomIn: 'Zoom In',
        fit: 'Fit to Window',
        actualSize: 'Actual Size',
        minimap: { label: 'Minimap', help: 'Overview', fits: 'Fits', small: 'Small' },
        zoomToArea: 'Zoom to Area',
        find,
        zoomLevel: 'Zoom {0}',
        exportPng: 'Export Diagram as PNG',
        copySvgText: 'Copy Diagram as SVG Text',
        copySvgButton: 'Copy SVG',
        copy,
        kept: 'Before the error',
      },
      escape
    );

    expect(body).toContain('<div id="tools" role="toolbar" aria-label="Diagram zoom">');
    expect(body).toContain('<button id="zoom-out" type="button" aria-label="Zoom Out" title="Zoom Out (-)">−</button>');
    // The zoom shown between them, with what the page tells a screen reader of it.
    expect(body).toContain('</button><span id="zoom" data-spoken="Zoom {0}"></span><button id="zoom-in"');
    expect(body).toContain('<button id="zoom-in" type="button" aria-label="Zoom In" title="Zoom In (+)">+</button>');
    // Fit is a toggle, pressed while the diagram is fitted.
    expect(body).toContain('<select id="diagrams" aria-label="Select a diagram" hidden>');
    expect(body).toContain('<button id="fit" type="button" aria-label="Fit to Window" title="Fit to Window (0)" aria-pressed="true">Fit to Window</button>');
    expect(body).toContain('<button id="actual" type="button" aria-label="Actual Size" title="Actual Size (1)">100%</button>');
    // Zoom to Area is a toggle too, pressed while a drag marks an area, the last of the zoom.
    expect(body).toContain(
      '>100%</button><button id="area" type="button" aria-label="Zoom to Area" title="Zoom to Area (Z)" aria-pressed="false">Zoom to Area</button><button id="minimap-toggle"'
    );
    // Beside the zoom, not in it, and kept together: the PNG button, then
    // Copy, which carries what the page says of a copy, then Copy SVG.
    expect(body).toContain('<div id="bar"><div id="tools" role="toolbar"');
    expect(body).toContain(
      '<div id="actions"><button id="export-png" type="button" aria-label="Export Diagram as PNG" title="Export Diagram as PNG">PNG</button>' +
        '<button id="copy-png" type="button" aria-label="Copy Diagram as PNG" title="Copy Diagram as PNG"' +
        ' data-copying="Copying…" data-copied="Copied." data-failed="Could not copy: {0}" data-unmade="No PNG." data-unwritten="Not taken.">Copy</button>' +
        '<button id="copy-svg" type="button" aria-label="Copy Diagram as SVG Text" title="Copy Diagram as SVG Text">Copy SVG</button></div></div></header>'
    );
    // Over the drawing area, the words that mark a diagram kept from before
    // an error: hidden, and no part of what describes the area, until then.
    expect(body).toContain('title="Find labels in diagram (/)"');
    expect(body).toContain('<div id="kept" hidden>Before the error</div><main id="stage" tabindex="0" aria-describedby="status">');
    // With the outline of an area being marked, over the diagram and hidden until then.
    expect(body).toContain(
      '<div id="canvas"><img id="diagram" alt="" hidden draggable="false"><div id="find-hit" hidden></div><div id="marquee" hidden></div></div></main>'
    );
  });

  it('reads out only what the page tells a screen reader, through two regions that take turns', () => {
    const body = viewerBody(
      {
        selectDiagram: 'Select a diagram',
        toolbar: 'Diagram zoom',
        zoomOut: 'Zoom Out',
        zoomIn: 'Zoom In',
        fit: 'Fit to Window',
        actualSize: 'Actual Size',
        minimap: { label: 'Minimap', help: 'Overview', fits: 'Fits', small: 'Small' },
        zoomToArea: 'Zoom to Area',
        find,
        zoomLevel: 'Zoom {0}',
        exportPng: 'Export Diagram as PNG',
        copySvgText: 'Copy Diagram as SVG Text',
        copySvgButton: 'Copy SVG',
        copy,
        kept: 'Before the error',
      },
      escape
    );

    // The status line shows a drawing under way, so it is not read out as
    // it changes; nor is the zoom, which fitting changes as the file does.
    expect(body).toContain('<header><select id="diagrams" aria-label="Select a diagram" hidden></select><span id="status"></span>');
    expect(body).not.toContain('aria-live');
    expect(body.match(/role="status"/g)).toHaveLength(2);
    expect(body).toContain('<div id="announcer"><div role="status"></div><div role="status"></div></div>');
  });

  it('escapes the labels it is given', () => {
    const body = viewerBody(
      {
        selectDiagram: 'a"&b',
        toolbar: '"><script>',
        zoomOut: 'a&b',
        zoomIn: 'in',
        fit: '<b>',
        actualSize: 'x',
        minimap: { label: 'Minimap', help: 'Overview', fits: 'Fits', small: 'Small' },
        zoomToArea: '<dfn>',
        find: { ...find, label: '<dfn>', count: '<kbd>{0}' },
        zoomLevel: '<kbd>{0}',
        exportPng: '<i>',
        copySvgText: '<svg>',
        copySvgButton: '<del>',
        copy: { text: '<u>', label: '"><s>', copying: '<em>', copied: '"x"', failed: '<q>{0}', unmade: '<p>', unwritten: '<ol>' },
        kept: '<mark>',
      },
      escape
    );

    for (const tag of ['<script>', '<b>', '<i>', '<u>', '<s>', '<em>', '<q>', '<p>', '<ol>', '<kbd>', '<dfn>', '<del>', '<mark>']) {
      expect(body).not.toContain(tag);
    }
    expect(body).toContain('title="&lt;svg&gt;">&lt;del&gt;</button>');
    expect(body).toContain('data-spoken="&lt;kbd&gt;{0}"');
    expect(body).toContain('data-copied="&quot;x&quot;"');
    expect(body).toContain('aria-label="&quot;&gt;&lt;script&gt;"');
    expect(body).toContain('aria-label="a&amp;b"');
    expect(body).toContain('<select id="diagrams" aria-label="a&quot;&amp;b"');
    expect(body).toContain('<div id="kept" hidden>&lt;mark&gt;</div>');
  });
});

describe('DiagramViewer and the files its diagram includes', () => {
  it.each([true, false])('reports a change during the first drawing even if it fails (saved: %s)', async (saved) => {
    const path = '/ws/docs/common.puml';
    let finish = (): void => undefined;
    const render = (): Promise<DiagramRender> => new Promise((resolve, reject) => {
      finish = () => saved
        ? reject(new DrawingFailure('page in fragment', { requests: [], libraries: [] }, [path]))
        : resolve({ svg: '<svg/>', failedIncludes: new Map(), dependencies: [path] });
    });
    const deps = makeDeps({ render });
    const viewer = new DiagramViewer(makePanel(), deps, 'one', 'file:///one.puml');
    const drawing = viewer.show('@startuml\n!include common.puml\n@enduml', 0);
    await vi.waitFor(() => expect(deps.render).toHaveBeenCalledOnce());
    const react = vi.fn();
    viewer.filesChanged(new Map([[path, saved]]), react);
    viewer.filesChanged(new Map([['/unrelated', true]]), react);
    expect(react).not.toHaveBeenCalled();
    finish();
    await drawing;
    expect(react).toHaveBeenCalledExactlyOnceWith(saved ? 'saved' : 'edited');
  });

  it('tracks dependencies even on the first failed draw', async () => {
    const path = '/ws/docs/common.puml';
    const error = new DrawingFailure('page in fragment', { requests: [], libraries: [] }, [path]);
    const viewer = new DiagramViewer(makePanel(), makeDeps({ render: () => Promise.reject(error) }), 'one', 'file:///one.puml');
    await viewer.show('@startuml\n!include common.puml\n@enduml', 0);
    expect(viewer.dependsOn(new Map([[path, true]]))).toBe('saved');
    expect(viewer.dependsOn(new Map([['/ws/docs/other.puml', true]]))).toBe('none');
  });

  it('tells whether changed files are ones the diagram shown includes', async () => {
    const panel = makePanel();
    const deps = makeDeps({
      render: () =>
        Promise.resolve({ svg: '<svg/>', failedIncludes: new Map(), dependencies: ['/ws/docs/common.puml'] }),
    });
    const viewer = new DiagramViewer(panel, deps, 'one', 'file:///one.puml');
    // Nothing drawn yet: nothing to depend on.
    expect(viewer.dependsOn(new Map([['/ws/docs/common.puml', true]]))).toBe('none');

    await viewer.show('@startuml\n!include common.puml\n@enduml', 0);
    expect(viewer.dependsOn(new Map([['/ws/docs/common.puml', false]]))).toBe('edited');
    expect(viewer.dependsOn(new Map([['/ws/docs/common.puml', true]]))).toBe('saved');
    expect(viewer.dependsOn(new Map([['/ws/docs/other.puml', true]]))).toBe('none');
  });
});

describe('DiagramViewer and the palette', () => {
  it('says so when the diagram is drawn in the palette other than the one asked for', async () => {
    const panel = makePanel();
    const deps = makeDeps({ isDark: () => true, resolvePalette: () => Promise.resolve(false) });
    await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show('@startuml\n!theme plain\nA -> B\n@enduml', 0);
    expect(panel.sent.at(-1)).toMatchObject({
      type: 'status',
      text: 'other palette false',
      error: false,
      clear: false,
      spoken: 'rendered one other palette false',
    });
  });

  it('says nothing when it is drawn as asked', async () => {
    const panel = makePanel();
    const deps = makeDeps({ isDark: () => true });
    await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show('@startuml\nA -> B\n@enduml', 0);
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: '', error: false, clear: false, spoken: 'rendered one' });
  });
});

describe('DiagramViewer and screen readers', () => {
  /** An SVG with the title the engine draws for `title Order\nflow`, on two lines. */
  const TITLED =
    '<svg><g><g class="title"><text x="10" y="21.2">Order</text><text x="10" y="37.5">flow</text></g>' +
    '<text x="5" y="60">A</text></g></svg>';

  it('names the diagram by the title it draws, else by its name, else by its place in the file', async () => {
    const titled = makePanel();
    const deps = makeDeps({ render: (source) => Promise.resolve(source.includes('A -> B') ? TITLED : `<svg>${source}</svg>`) });
    const viewer = new DiagramViewer(titled, deps, 'flows', 'file:///flows.puml');

    await viewer.show(FLOWS, 0);
    expect(of(titled.sent, 'render').at(-1)).toMatchObject({ key: expect.any(String), label: 'Order flow' });
    await viewer.receive({ type: 'select', listRevision: last(titled, 'diagrams').listRevision, index: 1 }, FLOWS);
    expect(of(titled.sent, 'render').at(-1)).toMatchObject({ key: expect.any(String), label: 'Diagram 2 of flows' });

    // An untitled diagram with a name goes by it, as a lone one goes by the file's.
    const named = makePanel();
    await new DiagramViewer(named, makeDeps(), 'flows', 'file:///flows.puml').show(FLOWS, 0);
    expect(of(named.sent, 'render').at(-1)).toMatchObject({ label: 'orders' });
    const lone = makePanel();
    await new DiagramViewer(lone, makeDeps(), 'one', 'file:///one.puml').show('@startuml\nX -> Y\n@enduml', 0);
    expect(of(lone.sent, 'render').at(-1)).toMatchObject({ label: 'one' });
  });

  it('names a diagram the engine drew as an error by its name, as the error has no title', async () => {
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/syntax-error.svg'), 'utf8');
    const panel = makePanel();
    const source = ['@startuml(id=first)', 'title Broken', 'this is not valid ;;; [[[', '@enduml'].join('\n');
    await new DiagramViewer(panel, makeDeps({ render: () => Promise.resolve(svg) }), 'one', 'file:///one.puml').show(source, 0);

    expect(of(panel.sent, 'render').at(-1)).toMatchObject({ label: 'first' });
  });

  it('has the page tell a screen reader what the drawing came to, and nothing while it is under way', async () => {
    const panel = makePanel();
    const deps = makeDeps({ render: () => Promise.resolve(TITLED) });
    await new DiagramViewer(panel, deps, 'one', 'file:///one.puml').show('@startuml\ntitle Order\\nflow\nA -> B\n@enduml', 0);

    expect(of(panel.sent, 'status')).toMatchObject([
      { type: 'status', text: 'rendering', error: false, clear: false, spoken: null },
      { type: 'status', text: '', error: false, clear: false, spoken: 'rendered Order flow' },
    ]);
  });
});

describe('DiagramViewer while the source of its diagram has an error', () => {
  const fixture = (name: string): string => readFileSync(join(__dirname, `fixtures/engine-output/${name}.svg`), 'utf8');
  // Named, so that the viewer follows it through a text handed over whole.
  const GOOD = '@startuml(id=flow)\nAlice -> Bob\n@enduml';
  const BAD = '@startuml(id=flow)\nAlice -> Bob\nthis is not valid ;;; [[[\n@enduml';
  const SYNTAX_ERROR = 'engine: Syntax Error? (Assumed diagram type: sequence) @ 3';

  interface Drawn {
    svg: string;
    kept: boolean;
    label: string;
    backdrop: string;
    key: string;
  }

  /** A viewer of one.puml whose engine draws `drawn.svg`, whatever the source. */
  function make(overrides?: Parameters<typeof makeDeps>[0]) {
    const panel = makePanel();
    const drawn: { svg: string | DiagramRender } = { svg: '<svg>first</svg>' };
    const deps = makeDeps({ render: () => Promise.resolve(drawn.svg), ...overrides });
    const viewer = new DiagramViewer(panel, deps, 'one', 'file:///one.puml');
    const renders = (): Drawn[] => of(panel.sent, 'render') as Drawn[];
    return { panel, drawn, deps, viewer, renders };
  }

  it('keeps the diagram as it was last drawn without one, says so and says the error, until it is drawn without one again', async () => {
    const { panel, drawn, viewer, renders } = make();
    await viewer.show(GOOD, 0);
    const first = renders().at(-1);
    expect(first).toMatchObject({ svg: '<svg>first</svg>', kept: false, label: 'flow' });

    drawn.svg = fixture('syntax-error');
    await viewer.update(BAD);

    // The drawing, its backdrop and its name are those of the diagram kept,
    // and the page keeps its zoom, as it is the same diagram.
    expect(renders()).toHaveLength(2);
    expect(renders().at(-1)).toMatchObject({ svg: '<svg>first</svg>', kept: true, label: first?.label, backdrop: first?.backdrop, key: first?.key });
    // The error is said as it is for a diagram not kept, and a screen reader
    // is told as well that the diagram is the one from before it.
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: SYNTAX_ERROR, error: true, clear: false, spoken: `${SYNTAX_ERROR} kept` });

    drawn.svg = '<svg>second</svg>';
    await viewer.update(GOOD);

    expect(renders().at(-1)).toMatchObject({ svg: '<svg>second</svg>', kept: false });
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: '', error: false, spoken: 'rendered flow' });

    // From then on, that is the one kept.
    drawn.svg = fixture('syntax-error');
    await viewer.update(BAD);

    expect(renders().at(-1)).toMatchObject({ svg: '<svg>second</svg>', kept: true });
  });

  it('keeps it for what the engine blames on the source itself: a line of it, or data it cannot read', async () => {
    for (const name of ['syntax-error', 'empty-diagram', 'json-error', 'ebnf-error']) {
      const { panel, drawn, viewer, renders } = make();
      await viewer.show(GOOD, 0);

      drawn.svg = fixture(name);
      await viewer.update(BAD);

      expect(renders().at(-1), name).toMatchObject({ svg: '<svg>first</svg>', kept: true });
      expect(panel.sent.at(-1), name).toMatchObject({ type: 'status', error: true, clear: false, spoken: expect.stringMatching(/ kept$/) });
    }
  });

  it('shows what the engine drew for anything else, keeping the diagram for the next error of the source', async () => {
    // How the engine words the place of an error in a library included.
    const inLibrary = fixture('syntax-error').replace('[From textarea (line 3) ]', '[From &lt;mylib/broken&gt; (line 1) ]');
    const others: [string, string | DiagramRender][] = [
      ['an include that failed', { svg: fixture('include-failure'), failedIncludes: new Map([['shared.puml', 'not found']]), dependencies: [] }],
      ['an error in a file included', inLibrary],
      ['a diagram type that is not drawn', fixture('not-supported')],
      ['a crash of the layout', fixture('graphviz-crash')],
    ];
    for (const [what, other] of others) {
      const { panel, drawn, viewer, renders } = make();
      await viewer.show(GOOD, 0);

      drawn.svg = other;
      await viewer.update(BAD);

      expect(renders().at(-1), what).toMatchObject({ svg: typeof other === 'string' ? other : other.svg, kept: false });
      expect(panel.sent.at(-1), what).toMatchObject({ type: 'status', error: true, clear: false, spoken: expect.not.stringMatching(/ kept$/) });

      drawn.svg = fixture('syntax-error');
      await viewer.update(BAD);

      expect(renders().at(-1), what).toMatchObject({ svg: '<svg>first</svg>', kept: true });
    }
  });

  it('shows nothing in place of a drawing that failed, as before', async () => {
    const { panel, viewer, renders } = make({
      render: vi.fn<() => Promise<string>>()
        .mockResolvedValueOnce('<svg>first</svg>')
        .mockRejectedValueOnce(new Error('Rendering timed out')),
    });
    await viewer.show(GOOD, 0);

    await viewer.update(BAD);

    expect(renders()).toHaveLength(1);
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: 'Rendering timed out', error: true, clear: true });
  });

  it('shows the error the engine drew for a diagram not drawn before it, and when the setting says not to keep one', async () => {
    const none = make();
    none.drawn.svg = fixture('syntax-error');
    await none.viewer.show(BAD, 0);

    expect(none.renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });
    expect(none.panel.sent.at(-1)).toMatchObject({ type: 'status', text: SYNTAX_ERROR, error: true, clear: false, spoken: SYNTAX_ERROR });

    let keeps = false;
    const keepsDiagram = vi.fn(() => keeps);
    const off = make({ keepsDiagram });
    await off.viewer.show(GOOD, 0);
    off.drawn.svg = fixture('syntax-error');
    await off.viewer.update(BAD);

    expect(off.renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });
    // Asked for the file of the viewer: a folder can set it for its files.
    expect(keepsDiagram).toHaveBeenLastCalledWith('file:///one.puml');

    // Turned on, there is nothing to show from while it was off.
    keeps = true;
    await off.viewer.update(BAD);

    expect(off.renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });

    // Turned off again, a diagram that was kept is not.
    off.drawn.svg = '<svg>second</svg>';
    await off.viewer.update(GOOD);
    keeps = false;
    off.drawn.svg = fixture('syntax-error');
    await off.viewer.update(BAD);

    expect(off.renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });
  });

  it('keeps a diagram for itself alone: not for another chosen, nor for one that could not be told apart', async () => {
    const { panel, drawn, viewer, renders } = make();
    await viewer.show(FLOWS, 0);

    // The second diagram of the file, never drawn without an error.
    drawn.svg = fixture('syntax-error');
    await viewer.show(FLOWS, 5);

    expect(renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });

    // Back on the first, the drawing kept is its own.
    await viewer.show(FLOWS, 0);

    expect(renders().at(-1)).toMatchObject({ svg: '<svg>first</svg>', kept: true, label: 'orders' });

    // Its id is given to the other diagram too: it is still told by its text.
    const twice = FLOWS.replace('@startuml\nC', '@startuml(id=orders)\nC');
    await viewer.update(twice);
    expect(renders().at(-1)).toMatchObject({ svg: '<svg>first</svg>', kept: true });

    // Once it is gone, choosing another starts with nothing kept.
    await viewer.update(WITHOUT_FIRST);
    expect(panel.sent.at(-1)).toMatchObject({ type: 'status', text: 'gone', clear: true });
    await viewer.receive({ type: 'select', index: 0, listRevision: last(panel, 'diagrams').listRevision }, WITHOUT_FIRST);

    expect(renders().at(-1)).toMatchObject({ svg: fixture('syntax-error'), kept: false });
  });

  it('takes the source as it is for the PNG and the copies, not the diagram kept', async () => {
    const { panel, drawn, deps, viewer } = make();
    await viewer.show(GOOD, 0);
    drawn.svg = fixture('syntax-error');
    await viewer.update(BAD);
    const token = last(panel, 'render').targetToken;

    expect(viewer.snapshot(token)).toMatchObject({ text: BAD, block: { source: expect.stringContaining('this is not valid') } });

    await viewer.receive({ type: 'exportPng', targetToken: token }, BAD);
    await viewer.receive({ type: 'copySvg', targetToken: token }, BAD);
    await viewer.receive({ type: 'copyPng', id: 1, targetToken: token }, BAD);

    expect(deps.exportPng).toHaveBeenCalledWith(expect.objectContaining({ text: BAD }));
    expect(deps.copySvgText).toHaveBeenCalledWith(expect.objectContaining({ text: BAD }));
    expect(deps.copyPng.mock.lastCall?.[1]).toMatchObject({ source: expect.stringContaining('this is not valid') });
  });

  it('sends the diagram kept again to a page created again, in the palette it was drawn in', async () => {
    let dark = false;
    const { drawn, viewer, renders } = make({ isDark: () => dark });
    await viewer.show(GOOD, 0);
    const first = renders().at(-1);
    drawn.svg = fixture('syntax-error');
    await viewer.update(BAD);

    // The theme changes, and the panel comes back into view.
    dark = true;
    await viewer.receive({ type: 'ready' }, BAD);

    expect(renders().at(-1)).toMatchObject({ svg: '<svg>first</svg>', kept: true, backdrop: first?.backdrop });
  });

  it('leaves a newer drawing as it is when an error asked for before it lands after it', async () => {
    let land!: (svg: string) => void;
    const late = new Promise<string>((resolve) => {
      land = resolve;
    });
    const { viewer, renders } = make({
      render: vi.fn<() => Promise<string>>()
        .mockResolvedValueOnce('<svg>first</svg>')
        .mockReturnValueOnce(late)
        .mockResolvedValueOnce('<svg>third</svg>'),
    });
    await viewer.show(GOOD, 0);

    const failing = viewer.update(BAD);
    // Its drawing is under way before the newer one is asked for.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await viewer.update(GOOD);
    land(fixture('syntax-error'));
    await failing;

    expect(renders().map(({ svg, kept }) => [svg, kept])).toEqual([['<svg>first</svg>', false], ['<svg>third</svg>', false]]);
  });
});

describe('DiagramViewer and the lines its drawing leads to', () => {
  const fixture = (name: string): string => readFileSync(join(__dirname, `fixtures/engine-output/${name}.svg`), 'utf8');
  // Named, so that the viewer follows it through a text handed over whole.
  const ORDERS = ['@startuml(id=orders)', 'class Order', 'class Line', 'Order --> Line', '@enduml'].join('\n');
  /** What the engine names a line for in ORDERS: the two classes, the link between them, and a class of a file it included. */
  const elements: DrawnElements = {
    width: 200,
    height: 100,
    elements: [
      { line: 1, kind: 'entity', name: 'Order', uid: 'e1', ends: null, texts: ['C', 'Order'], boxes: [10, 10, 40, 20] },
      { line: 2, kind: 'entity', name: 'Line', uid: 'e2', ends: null, texts: ['C', 'Line'], boxes: [10, 60, 40, 20] },
      { line: 3, kind: 'link', name: null, uid: 'l1', ends: ['e1', 'e2'], texts: [], boxes: [30, 30, 0, 12, 30, 42, 0, 18] },
      { line: 2, kind: 'entity', name: 'Far', uid: 'e3', ends: null, texts: ['C', 'Far'], boxes: [100, 10, 40, 20] },
    ],
  };
  const drawing = (svg = '<svg>orders</svg>'): DiagramRender => ({ svg, failedIncludes: new Map(), dependencies: [], elements });

  interface Sent {
    targetToken: number;
    generation: number;
    kept: boolean;
    areas?: { width: number; height: number; boxes: number[] };
  }

  function make(overrides?: Parameters<typeof makeDeps>[0]) {
    const panel = makePanel();
    const showLine = vi.fn((_line: number | null) => Promise.resolve());
    const drawn: { render: DiagramRender | string } = { render: drawing() };
    const deps = makeDeps({ render: () => Promise.resolve(drawn.render), showLine, ...overrides });
    const viewer = new DiagramViewer(panel, deps, 'orders', 'file:///orders.puml');
    const sent = (): Sent => of(panel.sent, 'render').at(-1) as Sent;
    /** Has the page name the place `area` of the drawing it was sent last, with the file reading `text`. */
    const choose = async (area: number, text: string, from: Partial<Sent> = {}): Promise<number | null | undefined> => {
      showLine.mockClear();
      const { targetToken, generation } = { ...sent(), ...from };
      await viewer.receive({ type: 'source', targetToken, generation, area }, text);
      expect(showLine).toHaveBeenCalledTimes(1);
      return showLine.mock.lastCall?.[0];
    };
    return { panel, deps, viewer, showLine, drawn, sent, choose };
  }

  it('tells the page where the drawing leads to a line, as rectangles and nothing else', async () => {
    const { viewer, sent } = make();
    await viewer.show(ORDERS, 0);

    // The class of the included file is on no line of this text, and has no place.
    expect(sent().areas).toEqual({ width: 200, height: 100, boxes: [10, 10, 40, 20, 10, 60, 40, 20, 30, 30, 0, 12, 30, 42, 0, 18] });
  });

  it('leads to the line of a name written with a no-break space, which the engine is given as a space', async () => {
    const { viewer, drawn, sent, choose } = make();
    const text = ORDERS.replaceAll('Order', `"Order${String.fromCharCode(0xa0)}form"`);
    drawn.render = {
      ...drawing(),
      elements: {
        ...elements,
        elements: [
          { line: 1, kind: 'entity', name: 'Order form', uid: 'e1', ends: null, texts: ['C', 'Order form'], boxes: [10, 10, 40, 20] },
          { line: 2, kind: 'entity', name: 'Line', uid: 'e2', ends: null, texts: ['C', 'Line'], boxes: [10, 60, 40, 20] },
          { line: 3, kind: 'link', name: null, uid: 'l1', ends: ['e1', 'e2'], texts: [], boxes: [30, 30, 0, 12] },
        ],
      },
    };
    await viewer.show(text, 0);

    expect(sent().areas?.boxes).toEqual([10, 10, 40, 20, 10, 60, 40, 20, 30, 30, 0, 12]);
    // Found in the text as it is written.
    expect(await choose(0, text)).toBe(1);
    expect(await choose(2, text)).toBe(3);
  });

  it('sends no places with a drawing that names no line', async () => {
    const { viewer, drawn, sent, choose } = make();
    drawn.render = '<svg>plain</svg>';
    await viewer.show(ORDERS, 0);

    expect(sent()).not.toHaveProperty('areas');
    expect(await choose(0, ORDERS)).toBeNull();
  });

  it('shows the line of the file that the place the page names is written on', async () => {
    const { viewer, choose } = make();
    const above = "' orders\n\n";
    await viewer.show(above + ORDERS, 3);

    expect(await choose(0, above + ORDERS)).toBe(3);
    expect(await choose(1, above + ORDERS)).toBe(4);
    // Either piece of the link.
    expect(await choose(2, above + ORDERS)).toBe(5);
    expect(await choose(3, above + ORDERS)).toBe(5);
  });

  it('finds the line again in a text that has changed since the diagram was drawn', async () => {
    const { viewer, sent, choose } = make();
    await viewer.show(ORDERS, 0);
    const renders = sent();

    // Lines typed above the diagram and inside it, above the line.
    const typed = "' above\n" + ORDERS.replace('class Line', 'class New\nclass Line');
    expect(await choose(1, typed)).toBe(4);
    expect(await choose(0, typed)).toBe(2);
    // Not drawn again for it: the place is of the drawing sent.
    expect(sent()).toBe(renders);

    // The line rewritten: nowhere else reads as it did.
    expect(await choose(1, ORDERS.replace('class Line', 'class Item'))).toBeNull();
    // It moved, and two lines read as it did: which one is not told.
    expect(await choose(1, ORDERS.replace('class Line', 'class New\nclass Line\nclass Line'))).toBeNull();
    // Where it was still reads the same, whatever else does.
    expect(await choose(1, ORDERS.replace('@enduml', 'class Line\n@enduml'))).toBe(2);
    // The diagram is no longer one the engine is given.
    expect(await choose(1, ORDERS.replace('class Line', 'newpage\nclass Line'))).toBeNull();
  });

  it('shows no line for a place of another drawing, or of none', async () => {
    const { viewer, sent, choose } = make();
    await viewer.show(ORDERS, 0);
    const first = sent();

    expect(await choose(4, ORDERS)).toBeNull();
    expect(await choose(0, ORDERS, { generation: first.generation + 1 })).toBeNull();
    expect(await choose(0, ORDERS, { targetToken: first.targetToken + 1 })).toBeNull();

    // Drawn again: the place named with the drawing before is no longer told.
    await viewer.update(ORDERS);
    expect(sent().generation).toBeGreaterThan(first.generation);
    expect(await choose(0, ORDERS, first)).toBeNull();
    expect(await choose(0, ORDERS)).toBe(1);
  });

  it('shows no line once another diagram is chosen, or the one shown is gone', async () => {
    const two = `${ORDERS}\n\n@startuml(id=other)\nclass Other\n@enduml`;
    const { viewer, sent, choose } = make();
    await viewer.show(two, 0);
    const first = sent();
    expect(await choose(0, two)).toBe(1);

    viewer.select(two, 7);
    expect(await choose(0, two, first)).toBeNull();

    const gone = make();
    await gone.viewer.show(ORDERS, 0);
    expect(await gone.choose(0, '')).toBeNull();
  });

  it('has a diagram kept from before an error lead nowhere, and the next one drawn lead again', async () => {
    const { viewer, drawn, sent, choose } = make();
    await viewer.show(ORDERS, 0);
    expect(sent().areas).toBeDefined();

    const broken = ORDERS.replace('class Line', 'class Line\nthis is not valid ;;; [[[');
    drawn.render = fixture('syntax-error');
    await viewer.update(broken);

    expect(sent()).toMatchObject({ kept: true });
    expect(sent()).not.toHaveProperty('areas');
    expect(await choose(0, broken)).toBeNull();

    drawn.render = drawing('<svg>again</svg>');
    await viewer.update(ORDERS);

    expect(sent()).toMatchObject({ kept: false, areas: { width: 200 } });
    expect(await choose(0, ORDERS)).toBe(1);
  });

  it('shows no line once the drawing is taken off the page', async () => {
    const { viewer, drawn, sent, choose } = make();
    await viewer.show(ORDERS, 0);
    const first = sent();

    // A diagram of several pages is not drawn, and the page is cleared.
    drawn.render = drawing();
    const pages = ORDERS.replace('class Line', 'newpage\nclass Line');
    await viewer.update(pages);

    expect(await choose(0, pages, first)).toBeNull();
  });

  describe('with the calls of the diagram', () => {
    const PEOPLE = ['@startuml(id=people)', '!include <C4/C4_Context>', 'Person(customer, "Customer")', '@enduml'].join('\n');
    /** What the engine names for PEOPLE: a line of the library. */
    const people = (): DiagramRender => ({
      svg: '<svg>people</svg>',
      failedIncludes: new Map(),
      dependencies: [],
      elements: {
        width: 100,
        height: 60,
        elements: [{ line: 377, kind: 'entity', name: 'customer', uid: 'e1', ends: null, texts: ['Customer'], boxes: [5, 5, 30, 20] }],
      },
    });
    const declared: DiagramCalls = { declared: [{ name: 'customer', line: 2 }], linked: [], procedures: [] };

    it('reads them while it draws, with the text drawn, and leads what they declare to the call', async () => {
      const calls = vi.fn((_source: string, _document: string, _stale: () => boolean) => Promise.resolve(declared));
      const { viewer, drawn, deps, sent, choose } = make({ calls });
      drawn.render = people();
      const above = "' people\n";
      await viewer.show(above + PEOPLE, 1);

      expect(calls).toHaveBeenCalledTimes(1);
      expect(calls.mock.lastCall?.slice(0, 2)).toEqual([PEOPLE, 'file:///orders.puml']);
      expect(deps.render.mock.lastCall?.[0]).toBe(PEOPLE);
      expect(sent().areas).toEqual({ width: 100, height: 60, boxes: [5, 5, 30, 20] });
      expect(await choose(0, above + PEOPLE)).toBe(3);
    });

    it('draws as before, and leads only where its lines tell, when they cannot be read', async () => {
      const { viewer, drawn, sent, choose, panel } = make({ calls: () => Promise.reject(new Error('unread')) });
      drawn.render = people();
      await viewer.show(PEOPLE, 0);

      expect(sent()).toMatchObject({ svg: '<svg>people</svg>', kept: false });
      expect(sent()).not.toHaveProperty('areas');
      expect(await choose(0, PEOPLE)).toBeNull();
      expect(of(panel.sent, 'status').at(-1)).toMatchObject({ error: false });
    });

    it('stops reading them once the diagram is drawn again, and leads by the reading of the text drawn last', async () => {
      const stale: (() => boolean)[] = [];
      const calls = vi.fn((_source: string, _document: string, said: () => boolean) => {
        stale.push(said);
        return Promise.resolve(declared);
      });
      const { viewer, drawn, choose } = make({ calls });
      drawn.render = people();
      await viewer.show(PEOPLE, 0);
      expect(stale.map((said) => said())).toEqual([false]);

      const moved = PEOPLE.replace('Person', "' moved\nPerson");
      await viewer.update(moved);
      expect(stale.map((said) => said())).toEqual([true, false]);
      // The reading of this text says line 2 too: the place leads where it says.
      expect(await choose(0, moved)).toBe(2);
    });
  });
});
