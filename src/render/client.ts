import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { DEFAULT_MAX_SVG_SIZE, RENDER_TIMEOUT_MS, WORKER_IDLE_TIMEOUT_MS } from '../core/constants';
import { englishMessages, RENDER_STOPS, type MessageLocalizer } from '../core/messages';
import { recognizeGraphvizCrash } from './engine-error';
import { asWritten, forEngine, isCutShort, pathAsWritten } from './no-break-spaces';
import type {
  DrawnElements,
  IncludeLoader,
  IncludeRequestMessage,
  IncludeResponseMessage,
  LibraryRead,
  RenderLog,
  RenderRequestMessage,
  RenderResponseMessage,
} from '../core/types';

/**
 * Extension-host side of the render worker.
 *
 * The rest of the extension only sees `render()`; the DOM shims and
 * engine loading quirks stay inside src/worker/. The worker is started
 * lazily on the first render and restarted transparently if it dies —
 * or if it spends more than {@link RENDER_TIMEOUT_MS} on one render,
 * since renders are serialised inside the worker and a hung one would
 * wedge the queue, or if Graphviz crashes, since the WebAssembly Graphviz
 * does not recover and would fail every later layout in that worker.
 *
 * It is also shut down once it has been idle for
 * {@link WORKER_IDLE_TIMEOUT_MS}, which returns the engine and any
 * sprite libraries it loaded to the OS; the next render starts a fresh
 * one.
 *
 * A render given an {@link IncludeLoader} has its local includes answered
 * by it: the worker passes each file the engine asks for here, and the
 * answer goes back to the worker that asked.
 */

/** A diagram drawn, with the files of the bundled libraries the engine read. */
export interface Drawing {
  svg: string;
  libraries: readonly LibraryRead[];
  /** Where the engine drew what it names a line for, when it names any. */
  elements?: DrawnElements;
}

/** A render the engine failed, with the files of the bundled libraries it read first. */
export class RenderFailure extends Error {
  constructor(
    message: string,
    readonly libraries: readonly LibraryRead[]
  ) {
    super(message);
  }
}
/** What a {@link RendererClient} can be told besides where its worker is and where it logs. */
export interface RendererOptions {
  /** How long a render may take, in milliseconds: {@link RENDER_TIMEOUT_MS} when left out. */
  timeoutMs?: number;
  /** How long the worker may be idle before it is stopped, in milliseconds: {@link WORKER_IDLE_TIMEOUT_MS} when left out. */
  idleTimeoutMs?: number;
  /** The words of what is logged: English when left out. */
  l10n?: MessageLocalizer;
  /** The longest edge an SVG may have, asked at each render: {@link DEFAULT_MAX_SVG_SIZE} when left out. */
  maxSvgSize?: () => number;
}

/** A render asked for and not yet ended. */
interface Pending {
  resolve: (drawing: Drawing) => void;
  reject: (error: Error) => void;
  request: RenderRequestMessage;
  load: IncludeLoader | undefined;
  /** The texts the engine was given otherwise than they are written (no-break-spaces.ts). */
  written: string[];
  /** When it was asked for, on the clock of `performance.now()`. */
  asked: number;
  /**
   * When its turn came, on the same clock: when it became the oldest
   * pending render, which is when its time limit starts, or when it was
   * sent to a new worker as the oldest.
   */
  turn: number | undefined;
}

export class RendererClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private idleTimer: NodeJS.Timeout | null = null;
  private idleWaiters: (() => void)[] = [];
  private idleCheck: NodeJS.Immediate | null = null;
  private readonly pending = new Map<number, Pending>();
  /** The time limit that is running: that of the oldest pending render. */
  private limit: { id: number; timer: NodeJS.Timeout } | null = null;
  /**
   * Whether the worker took over the renders of one that ended on its own
   * and has not answered any of them yet.
   */
  private takingOver = false;

  private readonly timeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly l10n: MessageLocalizer;
  private readonly maxSvgSize: () => number;

  constructor(
    private readonly workerPath: string,
    private readonly log: RenderLog,
    options: RendererOptions = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? WORKER_IDLE_TIMEOUT_MS;
    this.l10n = options.l10n ?? englishMessages;
    this.maxSvgSize = options.maxSvgSize ?? ((): number => DEFAULT_MAX_SVG_SIZE);
  }

  /** Renders `source`; `load` answers its local includes, which fail without one. */
  render(source: string, dark: boolean, load?: IncludeLoader): Promise<string> {
    return this.draw(source, dark, load).then(({ svg }) => svg);
  }

  /** Renders `source` as {@link render} does, and tells which files of the bundled libraries it read. */
  draw(source: string, dark: boolean, load?: IncludeLoader): Promise<Drawing> {
    return new Promise<Drawing>((resolve, reject) => {
      const id = this.nextId++;
      const request: RenderRequestMessage = {
        id,
        source: forEngine(source),
        dark,
        maxSvgSize: this.maxSvgSize(),
        includes: load !== undefined,
      };
      const written = request.source === source ? [] : [source];
      this.pending.set(id, { resolve, reject, request, load, written, asked: performance.now(), turn: undefined });
      this.timeOldest();
      this.stopIdleTimer();
      try {
        this.getWorker().postMessage(request);
      } catch (error: unknown) {
        // No worker could be started for it: nothing will answer.
        this.settle(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /**
   * Resolves once no render is in flight: for work that is to wait its turn
   * behind whatever was asked for meanwhile — an SVG exported on save
   * behind the previews. Checked once the renders that finished have had
   * their say, so that one drawing several diagrams in a row asks for its
   * next before this resolves; a render asked for later waits at most for
   * the one this lets through.
   */
  whenIdle(): Promise<void> {
    if (this.pending.size === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  dispose(): void {
    this.stopIdleTimer();
    this.failAll(RENDER_STOPS.deactivated);
    void this.worker?.terminate();
    this.worker = null;
    // Nothing is drawn any more: what was waiting for a turn goes on, to find that out.
    if (this.idleCheck !== null) {
      clearImmediate(this.idleCheck);
      this.idleCheck = null;
    }
    this.wakeIdle();
  }

  /** Lets through what waits for no render to be in flight, once none is still. */
  private checkIdle(): void {
    if (this.pending.size > 0 || this.idleWaiters.length === 0 || this.idleCheck !== null) {
      return;
    }
    this.idleCheck = setImmediate(() => {
      this.idleCheck = null;
      if (this.pending.size === 0) {
        this.wakeIdle();
      }
    });
    // A wait for a turn must not hold the host open.
    this.idleCheck.unref();
  }

  private wakeIdle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const wake of waiters) {
      wake();
    }
  }

  /**
   * Starts the time limit of the oldest pending render, unless it is
   * running already. The worker draws one render after another, in the
   * order they were asked for, so the oldest is the one it is on. The ones
   * behind it are waiting, not hanging: each gets the whole limit when its
   * turn comes, however long the queue ahead of it was.
   */
  private timeOldest(): void {
    const oldest = this.pending.keys().next().value;
    if (oldest === this.limit?.id) {
      return;
    }
    this.stopTimer();
    if (oldest === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      this.onRenderTimeout(oldest);
    }, this.timeoutMs);
    // Do not let a pending render keep the extension host alive.
    timer.unref();
    this.limit = { id: oldest, timer };
    const entry = this.pending.get(oldest);
    if (entry !== undefined) {
      entry.turn = performance.now();
    }
  }

  private stopTimer(): void {
    if (this.limit !== null) {
      clearTimeout(this.limit.timer);
      this.limit = null;
    }
  }

  private stopIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  /** Arms the idle shutdown once nothing is in flight. */
  private restartIdleTimer(): void {
    this.stopIdleTimer();
    if (this.worker === null || this.pending.size > 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.worker === null || this.pending.size > 0) {
        return;
      }
      this.log.debug(this.l10n.t('Stopping the render worker after {0} ms of inactivity.', String(this.idleTimeoutMs)));
      const idle = this.worker;
      // Clear first: the 'exit' handler must not read this as a crash.
      this.worker = null;
      void idle.terminate();
    }, this.idleTimeoutMs);
    // An idle worker waiting to be reaped must not hold the host open.
    this.idleTimer.unref();
  }

  private settle(id: number): Pending | undefined {
    const entry = this.pending.get(id);
    if (entry === undefined) {
      return undefined;
    }
    this.pending.delete(id);
    this.timeOldest();
    this.restartIdleTimer();
    this.checkIdle();
    return entry;
  }

  /**
   * Writes, at the debug level, how long a render the worker answered took:
   * in all, of that behind the renders asked for before it, and of that on
   * its own turn. The turn holds whatever the worker did for it: starting
   * and loading the engine for the first one, the files it included, the
   * drawing. All of it is read on this side's clock. A render that ends
   * without an answer, by its time limit or with the worker, has a warning
   * of its own.
   */
  private logTime(id: number, entry: Pending): void {
    const now = performance.now();
    const turn = entry.turn ?? entry.asked;
    const ms = (duration: number): string => String(Math.round(duration));
    this.log.debug(
      this.l10n.t(
        'Render {0} was answered after {1} ms: {2} ms waiting behind other renders, {3} ms on its turn.',
        String(id),
        ms(now - entry.asked),
        ms(turn - entry.asked),
        ms(now - turn)
      )
    );
  }

  private failAll(reason: string): void {
    for (const id of [...this.pending.keys()]) {
      this.settle(id)?.reject(new Error(reason));
    }
  }

  private onRenderTimeout(id: number): void {
    if (!this.pending.has(id)) {
      return;
    }
    this.log.warn(this.l10n.t('Rendering timed out after {0} ms. Restarting the render worker.', String(this.timeoutMs)));
    this.settle(id)?.reject(new Error(RENDER_STOPS.timedOut));

    // The serial queue behind the hung render is wedged — replace the
    // worker. Requests still pending were queued behind the hung one and
    // never started.
    this.replaceWorker();
  }

  /**
   * The worker ended on its own, by an error nobody caught or by exiting.
   * The render it was on, the oldest, fails with `reason`. The ones behind
   * it never started: they go to a new worker, as they do behind a render
   * that timed out. If that worker ends too before it has answered any of
   * them, it is not one diagram that ends it, and they all fail rather
   * than take a worker with them each.
   */
  private onWorkerEnded(reason: string): void {
    const oldest = this.pending.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    if (this.takingOver) {
      this.takingOver = false;
      this.failAll(reason);
      return;
    }
    this.settle(oldest)?.reject(new Error(reason));
    if (this.pending.size > 0) {
      this.log.warn(this.l10n.t('The render worker stopped while drawing a diagram. Restarting the render worker.'));
      this.takingOver = true;
      this.replaceWorker();
    }
  }

  /**
   * Terminates the worker and sends the requests still pending to a new
   * one, which starts over with the oldest: so does its time limit.
   * Whatever the old worker drew for them is ignored (see the 'message'
   * handler).
   */
  private replaceWorker(): void {
    void this.worker?.terminate();
    this.worker = null;
    this.stopIdleTimer();
    this.stopTimer();
    try {
      for (const entry of this.pending.values()) {
        this.getWorker().postMessage(entry.request);
      }
    } catch (error: unknown) {
      // Without a worker, none of them would be answered.
      this.failAll(error instanceof Error ? error.message : String(error));
    }
    this.timeOldest();
  }

  private getWorker(): Worker {
    if (this.worker !== null) {
      return this.worker;
    }

    this.log.debug(this.l10n.t('Starting the render worker.'));
    const created = new Worker(this.workerPath);

    created.on('message', (message: RenderResponseMessage | IncludeRequestMessage) => {
      if ('type' in message) {
        this.answerInclude(created, message);
        return;
      }
      // A replaced worker can still deliver what it drew before it was
      // terminated; the requests it held have gone to its successor.
      if (this.worker !== created) {
        return;
      }
      // It draws, whatever ended the worker before it.
      this.takingOver = false;
      const entry = this.settle(message.id);
      if (entry === undefined) {
        return;
      }
      this.logTime(message.id, entry);
      const libraries = message.libraries ?? [];
      if (message.error !== undefined) {
        entry.reject(new RenderFailure(asWritten(message.error), libraries));
        return;
      }
      const svg = asWritten(message.svg ?? '');
      if (isCutShort(svg)) {
        const inC4 = libraries.some(({ library }) => library === 'c4');
        entry.reject(new RenderFailure(inC4 ? RENDER_STOPS.cutShortInC4 : RENDER_STOPS.cutShort, libraries));
      } else {
        entry.resolve(message.elements === undefined ? { svg, libraries } : { svg, libraries, elements: message.elements });
      }
      if (recognizeGraphvizCrash(svg)) {
        // The diagram keeps the engine's report; the renders queued behind
        // it would get the same one, so they go to a fresh Graphviz.
        this.log.warn(this.l10n.t('Graphviz crashed while laying out a diagram. Restarting the render worker.'));
        this.replaceWorker();
      }
    });

    created.on('error', (error: Error) => {
      this.log.error(error);
      if (this.worker === created) {
        this.worker = null;
        this.onWorkerEnded(error.message);
      }
    });

    created.on('exit', (code) => {
      this.log.debug(this.l10n.t('Render worker stopped (exit code: {0}).', String(code)));
      if (this.worker === created) {
        this.worker = null;
        this.onWorkerEnded(RENDER_STOPS.workerExited);
      }
    });

    // Never keep the extension host process alive on our account.
    created.unref();

    this.worker = created;
    return created;
  }

  /**
   * Answers a file the engine asks for in `worker`, through the loader of
   * the render it belongs to. A render that has ended, by a timeout or a
   * replaced worker, gets an error; the worker that asked may be gone by
   * the time the answer is ready, and then nobody is waiting for it.
   */
  private answerInclude(worker: Worker, message: IncludeRequestMessage): void {
    const reply = (answer: Omit<IncludeResponseMessage, 'type' | 'request'>): void => {
      if (this.worker === worker) {
        const response: IncludeResponseMessage = { type: 'include', request: message.request, ...answer };
        worker.postMessage(response);
      }
    };
    const entry = this.pending.get(message.render);
    if (entry?.load === undefined) {
      reply({ error: 'Local includes are not answered for this render' });
      return;
    }
    entry.load(pathAsWritten(message.path, entry.written), message.from, message.kind).then(
      (file) => {
        const text = forEngine(file.text);
        if (text !== file.text) {
          entry.written.push(file.text);
        }
        reply({ file: { ...file, text } });
      },
      (error: unknown) => {
        reply({ error: error instanceof Error ? error.message : String(error) });
      }
    );
  }
}

/** Resolves the worker bundle path relative to the compiled extension. */
export function defaultWorkerPath(): string {
  return join(__dirname, 'worker.js');
}
