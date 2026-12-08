/**
 * The page that copies a diagram as a PNG (media/png/copy.js): the body the
 * extension writes for it, and what the page may ask. No vscode dependency.
 */

/** The words of the page, in the panel's language. */
export interface PngCopyWords {
  /** The button. */
  copy: string;
  copying: string;
  copied: string;
  /** Why a copy failed; the page puts the reason in place of `{0}`. */
  failed: string;
  /** The reason when the PNG did not come out as asked. */
  unmade: string;
  /** The reason when the clipboard did not take the image. */
  unwritten: string;
  /** The reason when the diagram is no longer the one shown. */
  stale: string;
}

/**
 * The body of the page: the diagram's name, the size of its PNG, what it was
 * drawn without, the button, a status line a screen reader is told of, and
 * the picture. The button carries the words of a copy, and is enabled once
 * a picture is shown.
 */
export function pngCopyBody(words: PngCopyWords, escape: (text: string) => string): string {
  const { copy, ...said } = words;
  const data = Object.entries(said)
    .map(([key, text]) => ` data-${key}="${escape(text)}"`)
    .join('');
  return (
    '<main><h1 id="name"></h1><p id="size"></p><p id="notes" hidden></p>' +
    `<p><button id="copy" type="button" disabled${data}>${escape(copy)}</button></p>` +
    '<p id="status" role="status" aria-live="polite"></p><div id="frame"><img id="preview" alt=""></div></main>'
  );
}

/**
 * What the page may send: that it is loaded, that a press asks to copy the
 * picture `token` names, or that the copy `id` is on the clipboard.
 */
export type PngCopyRequest = { type: 'ready' } | { type: 'copy' | 'copied'; token: number; id: number };

/** Reads a message of the page, which is untrusted: null for anything but a request in full. */
export function parsePngCopyRequest(message: unknown): PngCopyRequest | null {
  const { type, token, id } = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>;
  if (type === 'ready') {
    return { type };
  }
  const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  return (type === 'copy' || type === 'copied') && whole(token) && whole(id) ? { type, token, id } : null;
}
