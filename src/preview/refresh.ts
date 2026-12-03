/**
 * A refresh of VS Code's Markdown previews that is not lost when it follows
 * another closely.
 *
 * VS Code puts a preview's new content in a frame out of sight and shows it
 * once it has loaded, or 200 ms later when it loads slowly. Content shown
 * that way is still loading. When its load ends while the content of the
 * next refresh waits its 200 ms, VS Code stops that wait and never shows
 * the next content: the preview stays on the content before it, with a
 * diagram that has been drawn still on "Rendering…", until something
 * refreshes the preview again.
 *
 * Which content a preview shows cannot be seen from here. So a refresh that
 * runs soon after another is followed by one more, late enough for the
 * content it may have been lost behind to have loaded.
 */

/** When a refresh is followed by one more. */
export interface RefreshOnceMore {
  /** A refresh this soon after the one before it is followed by one more, in milliseconds. */
  readonly within: number;
  /** How long after such a refresh the one more runs, in milliseconds. */
  readonly after: number;
  /** The time now, in milliseconds. */
  readonly now?: () => number;
}

/** Refreshes now; `cancel` drops the one more that is still to run. */
export type Refresh = (() => void) & { cancel(): void };

/**
 * Wraps `run`, the refresh itself: a call that comes within `within` of the
 * call before it runs `run` once more `after` later, unless another call
 * comes first.
 */
export function refreshOnceMore(run: () => void, { within, after, now = Date.now }: RefreshOnceMore): Refresh {
  let last: number | undefined;
  let more: ReturnType<typeof setTimeout> | undefined;

  const drop = (): void => {
    clearTimeout(more);
    more = undefined;
  };
  const refresh = (): void => {
    // This refresh takes the place of the one more that was waiting.
    drop();
    const at = now();
    const close = last !== undefined && at - last < within;
    last = at;
    run();
    if (close) {
      more = setTimeout(() => {
        more = undefined;
        // To the refresh that comes next this was one like any other. It is
        // not followed by one more itself: nothing would end the row.
        last = now();
        run();
      }, after);
    }
  };
  return Object.assign(refresh, { cancel: drop });
}
