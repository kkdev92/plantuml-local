import { describe, expect, it, vi } from 'vitest';

import type { DiagramRender } from '../../src/core/types';
import { shareRenders } from '../../src/render/memo';

/** What the renderer gives for `svg`, with no include failed. */
const rendered = (svg: string): DiagramRender => ({ svg, failedIncludes: new Map(), dependencies: [] });

describe('shareRenders', () => {
  it('joins a render already running instead of starting it again', async () => {
    let finish: (result: DiagramRender) => void = () => undefined;
    const render = vi.fn(() => new Promise<DiagramRender>((resolve) => (finish = resolve)));
    const shared = shareRenders(render);

    const first = shared('@startuml\nA -> B\n@enduml', false);
    const second = shared('@startuml\nA -> B\n@enduml', false);
    finish(rendered('<svg/>'));

    expect((await first).svg).toBe('<svg/>');
    expect((await second).svg).toBe('<svg/>');
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('keeps results by source and palette, until cleared', async () => {
    const render = vi.fn((source: string, dark: boolean) =>
      Promise.resolve(rendered(`<svg>${source} ${String(dark)}</svg>`))
    );
    const shared = shareRenders(render);

    await shared('A', false);
    await shared('A', false);
    await shared('A', true);
    expect(render).toHaveBeenCalledTimes(2);

    shared.clear();
    await shared('A', false);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('shares a diagram without a local include between documents', async () => {
    const render = vi.fn(() => Promise.resolve(rendered('<svg/>')));
    const shared = shareRenders(render);

    await shared('A', false, 'file:///a.md');
    await shared('A', false, 'file:///b.md');
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('does not keep a failure, so the next request tries again', async () => {
    const render = vi
      .fn()
      .mockRejectedValueOnce(new Error('Rendering timed out'))
      .mockResolvedValueOnce(rendered('<svg/>'));
    const shared = shareRenders(render);

    await expect(shared('A', false)).rejects.toThrow('Rendering timed out');
    expect((await shared('A', false)).svg).toBe('<svg/>');
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('forgets the oldest result beyond its bound', async () => {
    const render = vi.fn((source: string) => Promise.resolve(rendered(source)));
    const shared = shareRenders(render, 2);

    await shared('A', false);
    await shared('B', false);
    await shared('C', false);
    await shared('A', false);
    expect(render).toHaveBeenCalledTimes(4);
  });
});

describe('shareRenders, cleared while a render runs', () => {
  it('neither joins the render nor keeps what it draws: it is from before', async () => {
    const finish: ((result: DiagramRender) => void)[] = [];
    const render = vi.fn(() => new Promise<DiagramRender>((resolve) => finish.push(resolve)));
    const shared = shareRenders(render);

    const before = shared('A', false);
    shared.clear();
    const after = shared('A', false);
    expect(render).toHaveBeenCalledTimes(2);

    finish[1]?.(rendered('<svg>after</svg>'));
    finish[0]?.(rendered('<svg>before</svg>'));
    expect((await before).svg).toBe('<svg>before</svg>');
    expect((await after).svg).toBe('<svg>after</svg>');
    expect((await shared('A', false)).svg).toBe('<svg>after</svg>');
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('shareRenders, holding what the check of a document asks for', () => {
  const draws = () => vi.fn((source: string) => Promise.resolve(rendered(source)));
  /** Asks for each of `sources` in turn, as a check does. */
  const check = async (render: (source: string, dark: boolean) => Promise<DiagramRender>, sources: string): Promise<void> => {
    for (const source of sources) {
      await render(source, false);
    }
  };

  it('holds it beyond the bound, for whoever asks', async () => {
    const render = draws();
    const shared = shareRenders(render, 2);

    const hold = shared.hold('file:///a.md');
    await check(hold.render, 'ABCD');
    hold.finish();
    expect(render).toHaveBeenCalledTimes(4);

    await check(shared.hold('file:///a.md').render, 'ABCD');
    expect((await shared('A', false)).svg).toBe('A');
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('lets go of what a check that finishes no longer asks for', async () => {
    const render = draws();
    const shared = shareRenders(render, 1);

    const first = shared.hold('file:///a.md');
    await check(first.render, 'ABC');
    first.finish();
    const second = shared.hold('file:///a.md');
    await check(second.render, 'AC');
    second.finish();
    expect(render).toHaveBeenCalledTimes(3);

    await check(shared, 'AC');
    expect(render).toHaveBeenCalledTimes(3);
    await shared('B', false);
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('keeps holding what a check given up half-way asked for, until a check finishes', async () => {
    const render = draws();
    const shared = shareRenders(render, 1);

    await check(shared.hold('file:///a.md').render, 'ABC');
    // Started over after an edit to the last diagram.
    const next = shared.hold('file:///a.md');
    await check(next.render, 'ABD');
    expect(render).toHaveBeenCalledTimes(4);
    next.finish();

    await check(shared, 'ABD');
    expect(render).toHaveBeenCalledTimes(4);
    await shared('C', false);
    await shared('C', false);
    expect(render).toHaveBeenCalledTimes(5);
  });

  it('holds by palette: the other one is another drawing', async () => {
    const render = draws();
    const shared = shareRenders(render, 1);

    const hold = shared.hold('file:///a.md');
    await hold.render('A', false);
    await hold.render('B', false);
    await hold.render('A', true);
    expect(render).toHaveBeenCalledTimes(3);

    await hold.render('A', false);
    await hold.render('A', true);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('holds what two documents ask for until both let go of it', async () => {
    const render = draws();
    const shared = shareRenders(render, 1);

    await check(shared.hold('file:///a.md').render, 'AB');
    await check(shared.hold('file:///b.md').render, 'AC');
    expect(render).toHaveBeenCalledTimes(3);

    shared.release('file:///a.md');
    await shared('A', false);
    expect(render).toHaveBeenCalledTimes(3);
    await shared('B', false);
    expect(render).toHaveBeenCalledTimes(4);

    shared.release('file:///b.md');
    await shared('C', false);
    await shared('A', false);
    expect(render).toHaveBeenCalledTimes(6);
  });

  it('holds nothing more for a document let go while it is checked', async () => {
    let finish: (result: DiagramRender) => void = () => undefined;
    const render = vi.fn(() => new Promise<DiagramRender>((resolve) => (finish = resolve)));
    const shared = shareRenders(render, 1);

    const hold = shared.hold('file:///a.md');
    const asked = hold.render('A', false);
    shared.release('file:///a.md');
    finish(rendered('A'));
    await asked;
    hold.finish();

    // Kept as the last result, and no longer once another is.
    void shared('B', false);
    finish(rendered('B'));
    await shared('B', false);
    void shared('A', false);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('does not hold a failure or a diagram with a local include', async () => {
    const INCLUDES = '@startuml\n!include common.puml\n@enduml';
    const render = vi.fn((source: string) =>
      source === 'A' ? Promise.reject(new Error('Rendering timed out')) : Promise.resolve(rendered(source))
    );
    const shared = shareRenders(render);

    const hold = shared.hold('file:///a.md');
    await expect(hold.render('A', false)).rejects.toThrow('Rendering timed out');
    await hold.render(INCLUDES, false, 'file:///a.md');
    hold.finish();

    await expect(shared('A', false)).rejects.toThrow('Rendering timed out');
    await shared(INCLUDES, false, 'file:///a.md');
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('holds nothing from before it was cleared, nor for a check that was running then', async () => {
    const render = draws();
    const shared = shareRenders(render, 1);

    const hold = shared.hold('file:///a.md');
    await check(hold.render, 'AB');
    shared.clear();
    await check(hold.render, 'CD');
    hold.finish();
    expect(render).toHaveBeenCalledTimes(4);

    // The last is kept, as the last result; the others are drawn again.
    await check(shared.hold('file:///a.md').render, 'DABC');
    expect(render).toHaveBeenCalledTimes(7);
  });
});

describe('shareRenders with a local include', () => {
  const SOURCE = '@startuml\n!include common.puml\nA -> B\n@enduml';

  it('shares only within a generation of the files read, without disturbing self-contained diagrams', async () => {
    const pending: ((result: DiagramRender) => void)[] = [];
    const shared = shareRenders(() => new Promise<DiagramRender>((resolve) => pending.push(resolve)));
    const local = (): Promise<DiagramRender> => shared(SOURCE, false, 'file:///a.md');
    const old = local();
    const plain = shared('A -> B', false);
    shared.filesChanged();
    const fresh = local();
    expect(fresh).not.toBe(old);
    expect(shared('A -> B', false)).toBe(plain);
    pending[0]!(rendered('old'));
    await old;
    expect(local()).toBe(fresh);
    pending[1]!(rendered('plain'));
    pending[2]!(rendered('new'));
    expect((await fresh).svg).toBe('new');
    expect((await plain).svg).toBe('plain');
  });

  it('joins a render running for the same document, and hands the renderer the document', async () => {
    let finish: (result: DiagramRender) => void = () => undefined;
    const render = vi.fn(() => new Promise<DiagramRender>((resolve) => (finish = resolve)));
    const shared = shareRenders(render);

    const first = shared(SOURCE, false, 'file:///docs/a.md');
    const second = shared(SOURCE, false, 'file:///docs/a.md');
    finish(rendered('<svg/>'));
    await Promise.all([first, second]);

    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith(SOURCE, false, 'file:///docs/a.md');
  });

  it('draws the same source again for another document, whose includes are other files', async () => {
    const render = vi.fn(() => Promise.resolve(rendered('<svg/>')));
    const shared = shareRenders(render);

    await Promise.all([shared(SOURCE, false, 'file:///a/doc.md'), shared(SOURCE, false, 'file:///b/doc.md')]);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('does not keep the result, as the files it read may change', async () => {
    const render = vi.fn(() => Promise.resolve(rendered('<svg/>')));
    const shared = shareRenders(render);

    await shared(SOURCE, false, 'file:///docs/a.md');
    await shared(SOURCE, false, 'file:///docs/a.md');
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('keeps a diagram that includes only a library or a URL', async () => {
    const render = vi.fn(() => Promise.resolve(rendered('<svg/>')));
    const shared = shareRenders(render);

    await shared('!include <azure/AzureCommon>\nA -> B', false, 'file:///a.md');
    await shared('!include <azure/AzureCommon>\nA -> B', false, 'file:///b.md');
    expect(render).toHaveBeenCalledTimes(1);
  });
});
