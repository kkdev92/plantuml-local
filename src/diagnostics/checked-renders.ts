import { hasLocalInclude } from '../includes/describe';
import type { RenderOutcome } from './problems';

/**
 * What the engine gave the last check of each document, so that the next
 * check draws only the diagrams that changed.
 *
 * The renders shared with the previews keep the last results of every
 * document together, a fixed number of them. A check asks for a document's
 * diagrams in order, so in a document with more diagrams than that, each one
 * it asks for is the one forgotten last, and every edit drew them all again.
 * What is kept here for a document is what its last check used: no more
 * than its own diagrams, replaced by the next check.
 *
 * Kept as the shared renders keep results: not a failure, which is worth
 * trying again, and not a diagram with a local include, which the next
 * change to a file it reads makes stale. Everything kept is dropped once the
 * shared renders are cleared, as they are when what a drawing gives may have
 * changed (the size limit, the search folders) or the user asks.
 *
 * No dependency on the `vscode` module.
 */

/** What the engine gave for a diagram, with the files its local includes looked at. */
export interface CheckedRender {
  readonly outcome: RenderOutcome;
  readonly read: readonly string[];
}

/** One check of a document's diagrams. */
export interface DocumentCheck {
  /** What this check, or the document's last one, got for `source` in this palette. */
  get(source: string, dark: boolean): CheckedRender | undefined;
  /** Keeps what the engine gave for `source`, for the next check, when it may be kept. */
  put(source: string, dark: boolean, render: CheckedRender): void;
  /**
   * Ends a check that saw every diagram of the document: what it used is
   * what the next check starts from. `clears` is how many times the shared
   * renders have been cleared now; when that changed during the check,
   * nothing is kept.
   */
  finish(clears: number): void;
}

const keyOf = (source: string, dark: boolean): string => `${dark ? 'dark' : 'light'}\n${source}`;

export class CheckedRenders {
  /** By document: what its last finished check used, and the shared renders' clears then. */
  private readonly documents = new Map<string, { clears: number; renders: ReadonlyMap<string, CheckedRender> }>();

  /** Starts a check of `document`, with the shared renders cleared `clears` times so far. */
  start(document: string, clears: number): DocumentCheck {
    const last = this.documents.get(document);
    const before: ReadonlyMap<string, CheckedRender> =
      last !== undefined && last.clears === clears ? last.renders : new Map();
    const used = new Map<string, CheckedRender>();
    return {
      get: (source, dark): CheckedRender | undefined => {
        const key = keyOf(source, dark);
        const found = used.get(key) ?? before.get(key);
        if (found !== undefined) {
          used.set(key, found);
        }
        return found;
      },
      put: (source, dark, render): void => {
        if ('error' in render.outcome || hasLocalInclude(source)) {
          return;
        }
        used.set(keyOf(source, dark), render);
      },
      finish: (now): void => {
        if (now === clears) {
          this.documents.set(document, { clears, renders: used });
        } else {
          this.documents.delete(document);
        }
      },
    };
  }

  /** Forgets what was kept for `document`, closed or no longer checked. */
  forget(document: string): void {
    this.documents.delete(document);
  }
}
