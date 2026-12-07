// Shows the picture of a diagram the extension drew for the clipboard, and
// copies it as a PNG when its button is pressed (src/features/png-copy.ts).
// An image reaches the clipboard only while a page handles a press, so the
// write is started in the press, with a promise of the PNG: the extension is
// asked whether the diagram is still the one drawn, and the PNG is drawn
// once it says so. The SVG is read as an image from a Blob URL, so nothing
// in it runs.
(function () {
  const vscode = acquireVsCodeApi();
  const button = /** @type {HTMLButtonElement} */ (document.getElementById('copy'));
  /** The words of a copy, which the button carries in the panel's language. */
  const words = /** @type {{ copying: string, copied: string, failed: string, unmade: string, unwritten: string, stale: string }} */ (button.dataset);
  const status = /** @type {HTMLElement} */ (document.getElementById('status'));
  const name = /** @type {HTMLElement} */ (document.getElementById('name'));
  const size = /** @type {HTMLElement} */ (document.getElementById('size'));
  const notes = /** @type {HTMLElement} */ (document.getElementById('notes'));
  const preview = /** @type {HTMLImageElement} */ (document.getElementById('preview'));

  /** The picture shown: what the extension sent, and the URL the image reads it from. */
  let shown = null;
  let stale = false;
  /** How to go on with each copy under way, by its number. */
  const copies = new Map();
  let copied = 0;

  function say(text, error) {
    status.textContent = text;
    status.classList.toggle('error', error);
  }

  /** Why a copy was refused, in words fit to show: the extension's, or the page's own. */
  class Refusal extends Error {}

  // Anything else, such as the clipboard declining the image, is told in the
  // panel's words rather than the browser's.
  function fail(error) {
    say(words.failed.replace('{0}', error instanceof Refusal ? error.message : words.unwritten), true);
  }

  function refuseAll(reason) {
    for (const copy of copies.values()) {
      copy.reject(new Refusal(reason));
    }
    copies.clear();
  }

  /** Draws the PNG of the picture, as media/png/png.js draws an exported one. */
  async function toPng(drawing) {
    const url = URL.createObjectURL(new Blob([drawing.svg], { type: 'image/svg+xml' }));
    try {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      const surface = document.createElement('canvas');
      surface.width = drawing.width;
      surface.height = drawing.height;
      const context = /** @type {CanvasRenderingContext2D} */ (surface.getContext('2d'));
      context.fillStyle = drawing.background;
      context.fillRect(0, 0, surface.width, surface.height);
      context.drawImage(picture, 0, 0, surface.width, surface.height);
      const png = await new Promise((resolve) => surface.toBlob(resolve, 'image/png'));
      // A canvas past what the browser can draw stops drawing without saying
      // so: the size in the PNG's header is checked, not assumed.
      const header = png === null ? null : new DataView(await png.slice(0, 24).arrayBuffer());
      if (header === null || header.byteLength < 24 || header.getUint32(16) !== drawing.width || header.getUint32(20) !== drawing.height) {
        throw new Refusal(words.unmade);
      }
      return png;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function show(message) {
    refuseAll(words.stale);
    if (shown !== null) {
      URL.revokeObjectURL(shown.url);
    }
    shown = {
      token: message.token,
      svg: message.svg,
      width: message.width,
      height: message.height,
      background: message.background,
      url: URL.createObjectURL(new Blob([message.svg], { type: 'image/svg+xml' })),
    };
    stale = false;
    name.textContent = message.name;
    size.textContent = message.size;
    notes.textContent = message.notes;
    notes.hidden = message.notes === '';
    preview.alt = message.name;
    preview.style.background = message.background;
    preview.src = shown.url;
    button.disabled = false;
    say('', false);
    button.focus();
  }

  function copy() {
    if (shown === null || stale) {
      return;
    }
    const drawing = shown;
    const id = ++copied;
    const allowed = new Promise((resolve, reject) => copies.set(id, { resolve, reject }));
    const png = allowed.then(() => toPng(drawing));
    png.catch(() => undefined);
    let written;
    try {
      written = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch (error) {
      copies.get(id).reject(error);
      copies.delete(id);
      fail(error);
      return;
    }
    vscode.postMessage({ type: 'copy', token: drawing.token, id });
    say(words.copying, false);
    // One reason is given: the drawing's, or else the clipboard's.
    Promise.all([written, png])
      .then(() => {
        if (shown !== drawing) {
          return;
        }
        say(words.copied, false);
        vscode.postMessage({ type: 'copied', token: drawing.token, id });
      }, (error) => {
        copies.get(id)?.reject(error);
        if (shown === drawing) {
          fail(error);
        }
      })
      .finally(() => copies.delete(id));
  }

  button.addEventListener('click', copy);

  // VS Code gives a panel it comes back to the focus of its page, not of the
  // element that had it: the button takes it again, so that Enter copies as
  // it does when the panel opens. A disabled button takes none.
  window.addEventListener('focus', () => {
    if (document.activeElement === null || document.activeElement === document.body) {
      button.focus();
    }
  });

  // Ctrl+C (Cmd+C on macOS) reaches the page as its copy command: it copies
  // the picture too, unless text is selected.
  document.addEventListener('copy', (event) => {
    if (shown === null || stale || document.getSelection()?.isCollapsed === false) {
      return;
    }
    event.preventDefault();
    copy();
  });

  window.addEventListener('message', (event) => {
    // VS Code's frame around the page posts the extension's messages with
    // the page's own origin; anything else is not from the extension.
    const message = event.data;
    if (event.origin !== window.origin || message === null || typeof message !== 'object') {
      return;
    }
    if (message.type === 'show') {
      show(message);
      return;
    }
    if (shown === null || message.token !== shown.token) {
      return;
    }
    if (message.type === 'stale') {
      stale = true;
      button.disabled = true;
      refuseAll(words.stale);
      say(words.stale, true);
    } else if (message.type === 'fresh') {
      stale = false;
      button.disabled = false;
      say('', false);
    } else if (message.type === 'go') {
      copies.get(message.id)?.resolve();
    } else if (message.type === 'refuse') {
      copies.get(message.id)?.reject(new Refusal(String(message.message)));
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
