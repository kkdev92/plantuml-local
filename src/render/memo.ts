import { hasLocalInclude } from '../core/local-files';
import type { DiagramRender } from '../core/types';

/**
 * Lets the preview and the diagnostics share renders.
 *
 * Both draw the same blocks in the same palette, often at the same moment:
 * a document opened with its preview asks for every diagram twice. A render
 * already running is joined rather than started again, and the last results
 * are kept, so whichever asks second gets the first one's answer. Failures
 * are not kept: a timeout is worth trying again.
 *
 * The last results are a fixed number, of all documents together. A check
 * asks for a document's diagrams in order, so in a document with more
 * diagrams than that, each one it asks for would be the one forgotten last,
 * and every check would draw them all again. What a check asks for is
 * therefore held for its document beyond that number, until a check of the
 * document that finishes no longer asks for it, or the document is let go:
 * no more than the diagrams of the documents being checked, and there for
 * whoever asks, a preview opened later as well.
 *
 * A diagram with a local include draws what the files hold at the time,
 * which the next change to one of them makes stale: it is shared while it
 * runs, but neither kept nor held. Its document is part of what it is
 * shared by, as its includes are looked for next to the document.
 */

/** Draws `source`, written in `document` (a URI). */
export type Render = (source: string, dark: boolean, document?: string) => Promise<DiagramRender>;

/** One check of the diagrams of a holder, a document. */
export interface Hold {
  /** Draws as the shared renders do, and holds the result for the holder. */
  readonly render: Render;
  /**
   * Ends a check that asked for every diagram of the holder: what is held
   * for it and this check did not ask for is let go. A check given up
   * half-way does not call it, and what it asked for stays held until a
   * later one does.
   */
  finish(): void;
}

export interface SharedRender extends Render {
  /**
   * Forgets every result, kept or held, and the renders running, which are
   * not joined from then on: for a re-render the user asked for, or once
   * what a drawing gives may have changed.
   */
  clear(): void;
  /** Stop joining renders that may already have read an old version of an include. */
  filesChanged(): void;
  /** Starts a check of the diagrams of `holder`. */
  hold(holder: string): Hold;
  /** Lets go of what is held for `holder`; a check of it still running holds nothing more. */
  release(holder: string): void;
}

export function shareRenders(render: Render, maxEntries = 64, maxSize = 16 * 1024 * 1024): SharedRender {
  const running = new Map<string, Promise<DiagramRender>>();
  const reading = new Map<string, Promise<DiagramRender>>();
  /** Insertion order doubles as eviction order, as in the preview's cache. */
  const kept = new Map<string, DiagramRender>();
  let size = 0;
  /** What is held, with how many holders it is held for. */
  const held = new Map<string, { result: DiagramRender; holders: number }>();
  /** Holder → what is held for it. */
  const holds = new Map<string, Set<string>>();

  function keep(key: string, result: DiagramRender): void {
    kept.set(key, result);
    size += result.svg.length;
    while (kept.size > maxEntries || (size > maxSize && kept.size > 1)) {
      const oldest = kept.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      size -= kept.get(oldest)?.svg.length ?? 0;
      kept.delete(oldest);
    }
  }

  function letGo(key: string): void {
    const holding = held.get(key);
    if (holding !== undefined && --holding.holders === 0) {
      held.delete(key);
    }
  }

  /** The drawing of a diagram and what it is shared by; `local` when it is neither kept nor held. */
  function ask(
    source: string,
    dark: boolean,
    document?: string
  ): { key: string; local: boolean; drawn: Promise<DiagramRender> } {
    const local = hasLocalInclude(source);
    const key = `${dark ? 'dark' : 'light'}\n${local ? (document ?? '') : ''}\n${source}`;
    const done = kept.get(key);
    if (done !== undefined) {
      // Re-insert so a result in use counts as the newest.
      kept.delete(key);
      kept.set(key, done);
      return { key, local, drawn: Promise.resolve(done) };
    }
    const holding = held.get(key);
    if (holding !== undefined) {
      return { key, local, drawn: Promise.resolve(holding.result) };
    }
    const pool = local ? reading : running;
    const pending = pool.get(key);
    if (pending !== undefined) {
      return { key, local, drawn: pending };
    }
    // Once cleared meanwhile, it is no longer the render running for the
    // key: what it draws is from before, and is not kept.
    const started: Promise<DiagramRender> = render(source, dark, document).then(
      (result) => {
        if (pool.get(key) === started) {
          pool.delete(key);
          if (!local) {
            keep(key, result);
          }
        }
        return result;
      },
      (error: unknown) => {
        if (pool.get(key) === started) {
          pool.delete(key);
        }
        throw error;
      }
    );
    pool.set(key, started);
    return { key, local, drawn: started };
  }

  const shared = (source: string, dark: boolean, document?: string): Promise<DiagramRender> =>
    ask(source, dark, document).drawn;

  return Object.assign(shared, {
    clear(): void {
      kept.clear();
      size = 0;
      held.clear();
      holds.clear();
      running.clear();
      reading.clear();
    },
    filesChanged(): void {
      reading.clear();
    },
    hold(holder: string): Hold {
      const keys = holds.get(holder) ?? new Set<string>();
      holds.set(holder, keys);
      const asked = new Set<string>();
      // Another set, or none, once the holder is let go or all is cleared.
      const holding = (): boolean => holds.get(holder) === keys;
      return {
        render: (source, dark, document): Promise<DiagramRender> => {
          const { key, local, drawn } = ask(source, dark, document);
          if (local) {
            return drawn;
          }
          return drawn.then((result) => {
            if (holding()) {
              asked.add(key);
              if (!keys.has(key)) {
                keys.add(key);
                const already = held.get(key);
                if (already === undefined) {
                  held.set(key, { result, holders: 1 });
                } else {
                  already.holders++;
                }
              }
            }
            return result;
          });
        },
        finish: (): void => {
          if (!holding()) {
            return;
          }
          for (const key of [...keys]) {
            if (!asked.has(key)) {
              keys.delete(key);
              letGo(key);
            }
          }
        },
      };
    },
    release(holder: string): void {
      const keys = holds.get(holder);
      holds.delete(holder);
      for (const key of keys ?? []) {
        letGo(key);
      }
    },
  });
}
