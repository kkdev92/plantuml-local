import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RENDER_STOPS } from '../../src/core/messages';
import { RendererClient } from '../../src/render/client';
import { recognizeEngineError, recognizeGraphvizCrash } from '../../src/render/engine-error';

/**
 * Exercises the extension-host worker client directly (it has no vscode
 * dependency): the timeout path against a worker that never answers, and
 * the recovery path against the real built worker.
 */

const hangWorkerPath = join(__dirname, 'helpers/hang-worker.cjs');
const wedgeWorkerPath = join(__dirname, 'helpers/wedge-worker.cjs');
const stepWorkerPath = join(__dirname, 'helpers/step-worker.cjs');
const graphvizCrashWorkerPath = join(__dirname, 'helpers/graphviz-crash-worker.cjs');
const exitWorkerPath = join(__dirname, 'helpers/exit-worker.cjs');
const realWorkerPath = join(__dirname, '../../dist/worker.js');

const log = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };

let client: RendererClient | null = null;

afterEach(() => {
  client?.dispose();
  client = null;
  vi.useRealTimers();
});

describe('RendererClient', () => {
  it('rejects a hung render after the timeout instead of waiting forever', async () => {
    client = new RendererClient(hangWorkerPath, log, { timeoutMs: 250 });

    await expect(client.render('@startuml\nA -> B\n@enduml', false)).rejects.toThrow(
      'Rendering timed out'
    );
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });

  it('logs timeouts in Japanese without changing the renderer error used by callers', async () => {
    const japanese = JSON.parse(readFileSync(join(__dirname, '../../l10n/bundle.l10n.ja.json'), 'utf8')) as Record<string, string>;
    client = new RendererClient(hangWorkerPath, log, {
      timeoutMs: 250,
      l10n: {
        t: (message, ...args) => (japanese[message] ?? message).replace(/\{(\d+)\}/g,
          (placeholder, index: string) => args[Number(index)] ?? placeholder),
      },
    });
    await expect(client.render('@startuml\nA -> B\n@enduml', false)).rejects.toThrow('Rendering timed out');
    expect(log.warn).toHaveBeenCalledWith('描画が 250 ミリ秒以内に完了しなかったため、描画用ワーカーを再起動します。');
  });

  it('fails a render that no worker can be started for at once, and lets what waits for its end go on', async () => {
    // Not a path Node starts a worker from: it throws, as it does when it has no memory for one.
    client = new RendererClient('worker.js', log);
    const asked = performance.now();
    await expect(client.render('@startuml\nA -> B\n@enduml', false)).rejects.toThrow('worker');
    await client.whenIdle();
    expect(performance.now() - asked).toBeLessThan(5_000);
  });

  it('fails the renders behind a hung one when no other worker can be started for them', async () => {
    client = new RendererClient(hangWorkerPath, log, { timeoutMs: 250 });
    const renders = [1, 2].map((n) => client!.render(`@startuml\nA -> B : ${String(n)}\n@enduml`, false));
    Object.assign(client, { workerPath: 'worker.js' });
    const ended = await Promise.allSettled(renders);
    expect(ended.map((each) => (each.status === 'rejected' ? String(each.reason) : 'drawn'))).toEqual([
      expect.stringContaining('timed out'),
      expect.stringContaining('worker'),
    ]);
    await client.whenIdle();
  });

  it('sends the renders queued behind a hung one to a fresh worker', async () => {
    // Only the client's time limits are faked. They then expire when the
    // test moves the clock, never while the new worker is still starting,
    // which on a busy machine can take longer than the limit itself.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    client = new RendererClient(wedgeWorkerPath, log, { timeoutMs: 250 });

    const hung = client.render('@startuml\nHANG\n@enduml', false);
    const queued = client.render('@startuml\nA -> B\n@enduml', false);

    const timedOut = expect(hung).rejects.toThrow('Rendering timed out');
    await vi.advanceTimersByTimeAsync(250);
    await timedOut;
    // It never started, so it is not failed with the hung one: the new
    // worker draws it, within a time limit of its own.
    await expect(queued).resolves.toBe('<svg>@startuml\nA -> B\n@enduml</svg>');
    // And so does the next request.
    await expect(client.render('@startuml\nC -> D\n@enduml', false)).resolves.toBe(
      '<svg>@startuml\nC -> D\n@enduml</svg>'
    );
  });

  it('does not count the time a render waits behind others against its time limit', async () => {
    // The worker draws one diagram at a time, so the renders a long
    // document asks for at once wait in a queue, and waiting is not
    // hanging. The second render here ends 400 ms after it was asked for,
    // under a limit of 250 ms: it waited 200 ms behind the first and then
    // took 200 ms itself.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    client = new RendererClient(stepWorkerPath, log, { timeoutMs: 250 });

    const first = client.render('first', false);
    const second = expect(client.render('second', false)).resolves.toBe('<svg>second</svg>');

    await vi.advanceTimersByTimeAsync(200);
    await client.render('NEXT', false);
    await expect(first).resolves.toBe('<svg>first</svg>');

    await vi.advanceTimersByTimeAsync(200);
    await client.render('NEXT', false);
    await second;
  });

  it('stops a render that hangs a full time limit after its turn came', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    client = new RendererClient(stepWorkerPath, log, { timeoutMs: 250 });

    const first = client.render('first', false);
    let ended = false;
    const hung = client.render('second', false).finally(() => {
      ended = true;
    });
    const timedOut = expect(hung).rejects.toThrow('Rendering timed out');

    await vi.advanceTimersByTimeAsync(200);
    await client.render('NEXT', false);
    await expect(first).resolves.toBe('<svg>first</svg>');

    // The worker has been on the second render since the first one ended:
    // its limit runs from then, not from when it was asked for.
    await vi.advanceTimersByTimeAsync(249);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await timedOut;
  });

  describe('the time a render took', () => {
    /** The lines of the log that tell how long a render took, in the order they were written. */
    const timings = (): string[] =>
      log.debug.mock.calls.map(([message]) => String(message)).filter((message) => /answered|応答/.test(message));

    it('is logged for each render answered: in all, behind the others, and on its own turn', async () => {
      // The clock the durations are read from moves only when the test moves it.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      log.debug.mockClear();
      client = new RendererClient(stepWorkerPath, log, { timeoutMs: 10_000 });

      const first = client.render('first', false);
      const second = client.render('second', false);
      await vi.advanceTimersByTimeAsync(200);
      await client.render('NEXT', false);
      await first;
      await vi.advanceTimersByTimeAsync(300);
      await client.render('NEXT', false);
      await second;

      // The first was drawn from the start. The second waited the 200 ms the
      // first took, and its own turn took 300 ms. The two that had the
      // fixture let them through were answered at once.
      expect(timings()).toEqual([
        'Render 1 was answered after 200 ms: 0 ms waiting behind other renders, 200 ms on its turn.',
        'Render 3 was answered after 0 ms: 0 ms waiting behind other renders, 0 ms on its turn.',
        'Render 2 was answered after 500 ms: 200 ms waiting behind other renders, 300 ms on its turn.',
        'Render 4 was answered after 0 ms: 0 ms waiting behind other renders, 0 ms on its turn.',
      ]);
      // Nothing of what was drawn is in the log.
      expect(log.debug.mock.calls.flat().join('\n')).not.toMatch(/first|second/);
    });

    it('is logged in Japanese', async () => {
      const japanese = JSON.parse(readFileSync(join(__dirname, '../../l10n/bundle.l10n.ja.json'), 'utf8')) as Record<string, string>;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      log.debug.mockClear();
      client = new RendererClient(stepWorkerPath, log, {
        timeoutMs: 10_000,
        l10n: {
          t: (message, ...args) => (japanese[message] ?? message).replace(/\{(\d+)\}/g,
            (placeholder, index: string) => args[Number(index)] ?? placeholder),
        },
      });

      const first = client.render('first', false);
      await vi.advanceTimersByTimeAsync(120);
      await client.render('NEXT', false);
      await first;

      expect(timings()[0]).toBe('描画 1 は 120 ミリ秒で応答しました（ほかの描画の後ろで待った時間 0 ミリ秒、順番が来てからの時間 120 ミリ秒）。');
    });

    it('counts the turn of a render sent to a new worker from when that worker got it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      log.debug.mockClear();
      client = new RendererClient(wedgeWorkerPath, log, { timeoutMs: 250 });

      const hung = expect(client.render('@startuml\nHANG\n@enduml', false)).rejects.toThrow('Rendering timed out');
      const queued = client.render('@startuml\nA -> B\n@enduml', false);
      await vi.advanceTimersByTimeAsync(250);
      await hung;
      await queued;

      // The render that hung has the warning of its timeout and no such
      // line. The one behind it waited the 250 ms of the limit.
      expect(timings()).toEqual(['Render 2 was answered after 250 ms: 250 ms waiting behind other renders, 0 ms on its turn.']);
    });
  });

  it('renders through the real worker within the default timeout', async () => {
    expect(existsSync(realWorkerPath), 'dist/worker.js missing — run `npm run bundle` first').toBe(
      true
    );
    client = new RendererClient(realWorkerPath, log);

    const svg = await client.render('@startuml\nAlice -> Bob : Hello\n@enduml', false);
    expect(svg).toMatch(/<svg/);
    expect(svg).toContain('Hello');
  });

  it('passes the configured SVG edge limit to the engine on each render', async () => {
    let maxSvgSize = 1;
    client = new RendererClient(realWorkerPath, log, { maxSvgSize: () => maxSvgSize });

    await expect(client.render('@startuml\nAlice -> Bob : Hello\n@enduml', false)).rejects.toThrow('max 1');

    maxSvgSize = 8192;
    await expect(client.render('@startuml\nAlice -> Bob : Hello\n@enduml', false)).resolves.toContain('Hello');
  });

  describe('a no-break space', () => {
    const NBSP = String.fromCharCode(0xa0);
    const labels = (svg: string): string[] => [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1] ?? '');

    it('is drawn as a space, in the diagram and in a file it includes, with what follows it', async () => {
      client = new RendererClient(realWorkerPath, log);
      const source = [
        '@startuml',
        `title Orders${NBSP}today`,
        `Alice -> Bob : one${NBSP}two`,
        '!include part.puml',
        'Bob -> Carol : last',
        '@enduml',
      ].join('\r\n');

      const svg = await client.render(source, false, () =>
        Promise.resolve({ id: '/ws/part.puml', text: `Alice -> Bob : three${NBSP}four\n` })
      );

      expect(labels(svg)).toEqual(expect.arrayContaining(['Orders today', 'one two', 'three four', 'last']));
    });

    // Observed with the engine given these lines as they are.
    it.each([
      [[`!include my${NBSP}part.puml`], `my${NBSP}part.puml`],
      [[`!include my${NBSP}part.puml!2`], `my${NBSP}part.puml`],
      [[`!includesub my${NBSP}part.puml!PART`], `my${NBSP}part.puml`],
      [[`!include "my${NBSP}part.puml"`], `"my${NBSP}part.puml"`],
      [[`!theme my${NBSP}theme from my${NBSP}folder`], `my${NBSP}folder/puml-theme-my${NBSP}theme.puml`],
      [[`${NBSP}!include part.puml${NBSP}`], 'part.puml'],
      [[`!include part.puml${NBSP}/' a${NBSP}note '/`], 'part.puml'],
      [[`!include${NBSP}part.puml`], `${NBSP}part.puml`],
      [[`!$file = "my${NBSP}part.puml"`, '!include $file'], `my${NBSP}part.puml`],
      [[`!$folder = "my${NBSP}parts"`, `!include $folder/a${NBSP}b.puml`], `my${NBSP}parts/a${NBSP}b.puml`],
      [['!procedure $read($file)', '!include $file', '!endprocedure', `$read("my${NBSP}part.puml")`], `my${NBSP}part.puml`],
      [[`title my${NBSP}part`, '!include my part.puml'], 'my part.puml'],
    ])('leaves the file that %j asks for as it is written', async (lines, path) => {
      client = new RendererClient(realWorkerPath, log);
      const asked: string[] = [];
      await client.render(['@startuml', ...lines, 'Alice -> Bob', '@enduml'].join('\n'), false, (name) => {
        asked.push(name);
        return Promise.resolve({ id: `/ws/${name}`, text: '' });
      });
      expect(asked).toEqual([path]);
    });

    it('in the name of a file is in the error that names the file', async () => {
      client = new RendererClient(realWorkerPath, log);
      const source = `@startuml\n!include my${NBSP}part.puml\n@enduml`;

      const missing = await client.render(source, false, () => Promise.reject(new Error('missing')));
      expect(recognizeEngineError(missing)).toEqual({ message: `cannot include my${NBSP}part.puml`, line: 2 });

      const broken = await client.render(source, false, (name) =>
        Promise.resolve({ id: `/ws/${name}`, text: `Alice -> Bob : one${NBSP}two\nthis is not valid` })
      );
      expect(recognizeEngineError(broken)).toMatchObject({ line: null, origin: `my${NBSP}part.puml` });
    });

    it.each([
      ['an escape', ['Alice -> Bob : one<U+00A0>two'], 'one two', RENDER_STOPS.cutShort],
      ['a character reference', ['class A {', '  &#160;', '}'], ' ', RENDER_STOPS.cutShort],
      ['a function', ['Alice -> Bob : one%chr(160)two'], 'one two', RENDER_STOPS.cutShort],
      [
        'an empty line in a C4 label',
        ['!include <C4/C4_Container>', 'Person(u, "User")', 'System(s, "Shop")', 'Rel(u, s, "one\\n\\ntwo")'],
        'two',
        RENDER_STOPS.cutShortInC4,
      ],
    ])('the engine makes from %s fails the render, which would come out cut short', async (_what, lines, shown, reason) => {
      client = new RendererClient(realWorkerPath, log);
      await expect(client.render(['@startuml', ...lines, '@enduml'].join('\n'), false)).rejects.toThrow(reason);
      // Written the way the reason says, it is drawn.
      const mended = lines.map((line) => line.replace(/<U\+00A0>|&#160;|%chr\(160\)/, '<U+0020>').replace('\\n\\n', '\\n<U+0020>\\n'));
      const svg = await client.render(['@startuml', ...mended, '@enduml'].join('\n'), false);
      expect(recognizeEngineError(svg)).toBeNull();
      expect(labels(svg)).toContain(shown);
    });

    it('is not seen in a diagram that shows the words of a broken drawing', async () => {
      client = new RendererClient(realWorkerPath, log);
      const svg = await client.render(
        '@startuml\nAlice -> Bob : <parsererror xmlns="x">&nbsp;</parsererror>\nBob -> Carol : last\n@enduml',
        false
      );
      expect(labels(svg)).toContain('last');
    });
  });

  describe('after Graphviz crashes', () => {
    // The bundled Graphviz (WebAssembly) runs out of bounds of its memory
    // laying out 100 nested packages, and then fails every later layout in
    // the same worker with the same report.
    const crashing = [
      '@startuml',
      ...Array.from({ length: 100 }, (_, i) => `package p${String(i)} {`),
      'class Leaf',
      ...Array.from({ length: 100 }, () => '}'),
      '@enduml',
    ].join('\n');
    const classes = '@startuml\nclass Alpha\nclass Beta\nAlpha --> Beta\n@enduml';

    it('lays out the next diagram with a fresh Graphviz', async () => {
      client = new RendererClient(realWorkerPath, log);

      // The diagram must still crash the bundled Graphviz for this to test
      // anything. If an engine update stops that, find one that does.
      expect(recognizeGraphvizCrash(await client.render(crashing, false))).toBe(true);

      const next = await client.render(classes, false);
      expect(recognizeGraphvizCrash(next)).toBe(false);
      expect(next).toContain('Alpha');
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Graphviz crashed'));
    });

    it('sends the renders queued behind the crash to a fresh worker', async () => {
      client = new RendererClient(realWorkerPath, log);

      const crashed = client.render(crashing, false);
      const queued = client.render(classes, false);

      expect(recognizeGraphvizCrash(await crashed)).toBe(true);
      const drawn = await queued;
      expect(recognizeGraphvizCrash(drawn)).toBe(false);
      expect(drawn).toContain('Alpha');
    });

    it('ignores what the replaced worker drew after the crash', async () => {
      // This worker answers the request queued behind the crash at once,
      // with the crash report, before the client has replaced it. That
      // answer must not settle the request; the new worker's does.
      client = new RendererClient(graphvizCrashWorkerPath, log);

      const crashed = client.render('CRASH', false);
      const queued = client.render('A -> B', false);

      expect(recognizeGraphvizCrash(await crashed)).toBe(true);
      await expect(queued).resolves.toBe('<svg>A -> B</svg>');
    });
  });

  describe('after the worker ends on its own', () => {
    const starts = (): number =>
      log.debug.mock.calls.filter(([message]) => message === 'Starting the render worker.').length;

    it('draws the renders queued behind the one it ended on with a new worker', async () => {
      log.debug.mockClear();
      client = new RendererClient(exitWorkerPath, log, { timeoutMs: 60_000 });

      const lost = expect(client.render('EXIT', false)).rejects.toThrow('Render worker exited');
      // It never started, so it is not failed with the one the worker ended on.
      const queued = expect(client.render('A -> B', false)).resolves.toBe('<svg>A -> B</svg>');
      await lost;
      await queued;
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('stopped while drawing'));

      // The new worker has drawn, so the same holds when it ends in its turn.
      const lostAgain = expect(client.render('EXIT', false)).rejects.toThrow('Render worker exited');
      const queuedAgain = expect(client.render('C -> D', false)).resolves.toBe('<svg>C -> D</svg>');
      await lostAgain;
      await queuedAgain;
      expect(starts()).toBe(3);
    });

    it('does the same when the worker ends by an error', async () => {
      client = new RendererClient(exitWorkerPath, log, { timeoutMs: 60_000 });

      const lost = expect(client.render('THROW', false)).rejects.toThrow('worker broke');
      const queued = expect(client.render('A -> B', false)).resolves.toBe('<svg>A -> B</svg>');
      await lost;
      await queued;
    });

    it('fails the renders that wait when the new worker ends too before it has drawn any', async () => {
      log.debug.mockClear();
      client = new RendererClient(exitWorkerPath, log, { timeoutMs: 60_000 });

      const first = expect(client.render('EXIT', false)).rejects.toThrow('Render worker exited');
      const second = expect(client.render('EXIT', false)).rejects.toThrow('Render worker exited');
      // Not a third worker for the third: two in a row drew nothing.
      const third = expect(client.render('A -> B', false)).rejects.toThrow('Render worker exited');
      await first;
      await second;
      await third;
      expect(starts()).toBe(2);

      // The next request starts over.
      await expect(client.render('C -> D', false)).resolves.toBe('<svg>C -> D</svg>');
    });
  });

  it('rejects everything outstanding on dispose', async () => {
    client = new RendererClient(hangWorkerPath, log, { timeoutMs: 60_000 });
    const pending = client.render('@startuml\nA -> B\n@enduml', false);

    client.dispose();
    await expect(pending).rejects.toThrow('Extension deactivated');
    client = null;
  });

  describe('waiting for a turn', () => {
    it('lets through at once when nothing is in flight', async () => {
      client = new RendererClient(wedgeWorkerPath, log, { timeoutMs: 60_000 });
      await expect(client.whenIdle()).resolves.toBeUndefined();
    });

    it('waits for the renders in flight, and lets a caller drawing one after another ask for its next first', async () => {
      client = new RendererClient(wedgeWorkerPath, log, { timeoutMs: 60_000 });
      const renderer = client;
      const order: string[] = [];
      // A caller drawing two diagrams in a row, as a preview does.
      const previews = (async (): Promise<void> => {
        order.push(await renderer.render('@startuml\nA\n@enduml', false));
        order.push(await renderer.render('@startuml\nB\n@enduml', false));
      })();
      const turn = renderer.whenIdle().then(() => {
        order.push('turn');
      });
      await Promise.all([previews, turn]);
      expect(order).toEqual(['<svg>@startuml\nA\n@enduml</svg>', '<svg>@startuml\nB\n@enduml</svg>', 'turn']);
    });

    it('keeps waiting while a render hangs, and lets through once it has timed out', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      client = new RendererClient(wedgeWorkerPath, log, { timeoutMs: 250 });
      const hung = client.render('@startuml\nHANG\n@enduml', false);
      const timedOut = expect(hung).rejects.toThrow('Rendering timed out');
      let through = false;
      const turn = client.whenIdle().then(() => {
        through = true;
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(through).toBe(false);
      await vi.advanceTimersByTimeAsync(150);
      await timedOut;
      await turn;
      expect(through).toBe(true);
    });

    it('lets through what waits once the client is disposed', async () => {
      client = new RendererClient(hangWorkerPath, log, { timeoutMs: 60_000 });
      const pending = client.render('@startuml\nA -> B\n@enduml', false);
      const turn = client.whenIdle();
      client.dispose();
      await expect(pending).rejects.toThrow('Extension deactivated');
      await expect(turn).resolves.toBeUndefined();
      client = null;
    });
  });

  describe('idle shutdown', () => {
    it('shuts the worker down once it has been idle, and restarts on demand', async () => {
      // The worker holds the engine, the WASM and any sprite library a
      // diagram pulled in; that should not outlive the editing session.
      client = new RendererClient(realWorkerPath, log, { timeoutMs: 30_000, idleTimeoutMs: 150 });

      const first = await client.render('@startuml\nAlice -> Bob : Hello\n@enduml', false);
      expect(first).toContain('Hello');

      await vi.waitFor(
        () => {
          expect(log.debug).toHaveBeenCalledWith(expect.stringContaining('inactivity'));
        },
        { timeout: 5_000 }
      );

      // A fresh worker serves the next request transparently.
      const second = await client.render('@startuml\nCarol -> Dave : Bye\n@enduml', false);
      expect(second).toContain('Bye');
    });

    it('does not shut down while a render is still in flight', async () => {
      // Idle window far shorter than the render it must not interrupt.
      client = new RendererClient(hangWorkerPath, log, { timeoutMs: 800, idleTimeoutMs: 100 });

      await expect(client.render('@startuml\nA -> B\n@enduml', false)).rejects.toThrow(
        'Rendering timed out'
      );
      // Reaching the render timeout proves the idle timer did not fire
      // underneath it and reject the request early with another message.
    });
  });
});
