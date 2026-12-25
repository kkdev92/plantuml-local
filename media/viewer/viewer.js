// The diagram viewer's page (src/viewer/viewer.ts is the extension side).
// The SVG arrives as text and is shown through an <img> holding a Blob URL:
// as an image, nothing in it can run. The page asks for everything again
// whenever it is created, as it is each time the panel comes back into
// view. All it keeps is which file and diagram it shows, which VS Code
// hands back to bring the panel back after a restart, and how each diagram
// was zoomed.
//
// 100% is the size the SVG gives itself in its width and height, which is
// what PlantUML's `scale` sets. The stage scrolls; zooming resizes the
// image and keeps the point under the pointer, or at the centre, in place.
// A drag moves the view, or, once Zoom to Area is pressed, marks the area to
// zoom to; zoom.js, which runs first, has how far to zoom and to what.
//
// With a drawing, the extension may send where it leads to a line of the
// file: rectangles, and nothing of what is drawn in them. A click on one with
// Ctrl held (Cmd on macOS), where the pointer is a hand while the key is
// down, is told to the extension by the number of the rectangle and the
// drawing it is of, and so is the one the context menu is opened on.
//
// A screen reader is told what comes of things, not what is under way: what
// a drawing comes to once drawing settles, and only when it is not what it
// was told last, as the file is drawn again each time it stops changing; the
// zoom the buttons and keys leave; and what came of a copy.
(function () {
  const vscode = acquireVsCodeApi();
  // The page has each of these (src/viewer/viewer.ts writes it).
  const select = /** @type {HTMLSelectElement} */ (document.getElementById('diagrams'));
  const status = /** @type {HTMLElement} */ (document.getElementById('status'));
  const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
  const canvas = /** @type {HTMLElement} */ (document.getElementById('canvas'));
  const image = /** @type {HTMLImageElement} */ (document.getElementById('diagram'));
  const marquee = /** @type {HTMLElement} */ (document.getElementById('marquee'));
  const zoomText = /** @type {HTMLElement & { dataset: { spoken: string } }} */ (document.getElementById('zoom'));
  const regions = /** @type {[HTMLElement, HTMLElement]} */ ([...document.querySelectorAll('#announcer [role="status"]')]);
  const buttons = {
    out: /** @type {HTMLButtonElement} */ (document.getElementById('zoom-out')),
    in: /** @type {HTMLButtonElement} */ (document.getElementById('zoom-in')),
    fit: /** @type {HTMLButtonElement} */ (document.getElementById('fit')),
    actual: /** @type {HTMLButtonElement} */ (document.getElementById('actual')),
    area: /** @type {HTMLButtonElement} */ (document.getElementById('area')),
  };

  const miniButton = /** @type {HTMLButtonElement} */ (document.getElementById('minimap-toggle'));
  const miniHelp = /** @type {HTMLElement} */ (document.getElementById('minimap-help'));
  const mini = /** @type {HTMLElement} */ (document.getElementById('minimap'));
  const miniImage = /** @type {HTMLImageElement} */ (document.getElementById('minimap-image'));
  const miniView = /** @type {HTMLElement} */ (document.getElementById('minimap-view'));
  let miniEnabled = null; // The panel answers ready, including after the page is recreated.
  let miniLoad = null;
  let miniFrame = null;
  let failedMiniUrl = null;
  let leftPage = false;

  /** What marks a diagram shown as it was before an error. */
  const keptMark = /** @type {HTMLElement} */ (document.getElementById('kept'));

  /** Space between the diagram and the edges of the stage, in CSS pixels. */
  const MARGIN = 16;
  /** The factor of one step of the buttons and keys. */
  const STEP = 1.25;
  /** How many diagrams' views are kept, the least recently shown dropped first. */
  const KEPT = 200;
  /** How long a drawing's result stands, in milliseconds, before a screen reader is told it. */
  const SETTLE = 1000;
  /** How long the zoom stands before a screen reader is told it, so that a held key says it once. */
  const ZOOM_SETTLE = 500;
  /** How far from a line a click still counts as on it, and how far a click may move, in CSS pixels. */
  const REACH = 4;
  /** Whether the key that makes a click lead to a line is down in `event`: Cmd on macOS, where Ctrl+click opens the context menu, and Ctrl elsewhere. */
  const onMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const leads = (event) => (onMac ? event.metaKey : event.ctrlKey);

  const saved = /** @type {Record<string, unknown>} */ (vscode.getState() || {});
  /** What the extension asks to be kept, for a restart. */
  let keep = {};
  let listRevision = 0;
  let targetToken = null;
  let imageToken = null;
  /** Which drawing the image shown is, as the extension numbers them. */
  let imageGeneration = null;
  /** Where the image shown leads to a line: the size it gives the drawing, and rectangles in that size; or null. */
  let areas = null;
  /** The rectangle a click that leads to a line went down on, and where, until it comes up. */
  let pressed = null;
  /** Where the pointer last was over the stage, and whether the key that leads to a line was down; or null. */
  let pointer = null;
  let generation = 0;
  let selecting = false;
  /** How each diagram was last shown: fitted, or a zoom and the point at the centre, at 100%. */
  const views = new Map(saved.stateVersion === 2 && Array.isArray(saved.views) ? saved.views.slice(-KEPT).filter(isEntry) : []);
  let key = null;
  /** The diagram's size at 100%, or null while none is shown. */
  let size = null;
  let view = { fit: true };
  let zoom = 1;
  /** Where the image's top-left corner is in the scrolled area. */
  let at = { left: 0, top: 0 };
  /**
   * The stage's size when the page last put the view in place, and the
   * scroll that left until the user scrolls: a scroll event with another
   * size, or with that scroll, is not the user's (the scroll listener).
   */
  let placed = { width: 0, height: 0, left: NaN, top: NaN };
  let shown = null;
  let latest = null;
  // A successful render can arrive before the image is usable.
  let afterDecode = null;
  let unreadable = false;
  let drag = null;
  /** Whether a drag marks an area to zoom to, rather than moving the view. */
  let marking = false;
  /** Where the area being marked starts, in the scrolled area, or null. */
  let mark = null;
  /** Where the pointer last was with its button down while marking it. */
  let reach = null;
  let saving = undefined;
  /** The result of a drawing a screen reader was told last, which it is not told again. */
  let told = null;
  let settling = undefined;
  let zooming = undefined;

  const findButton = /** @type {HTMLButtonElement} */ (document.getElementById('find'));
  const findBar = /** @type {HTMLElement} */ (document.getElementById('find-bar'));
  const query = /** @type {HTMLInputElement} */ (document.getElementById('find-input'));
  const count = /** @type {HTMLElement} */ (document.getElementById('find-count'));
  const previous = /** @type {HTMLButtonElement} */ (document.getElementById('find-previous'));
  const nextMatch = /** @type {HTMLButtonElement} */ (document.getElementById('find-next'));
  const findSource = /** @type {HTMLButtonElement} */ (document.getElementById('find-source'));
  const hit = /** @type {HTMLElement} */ (document.getElementById('find-hit'));
  // Never part of the saved state or a message to the extension.
  let searchable = '';
  /** @type {ReturnType<typeof viewerLabels> | null} */
  let index = null;
  /** @type {ReturnType<typeof viewerLabels>['labels']} */
  let matches = [];
  let current = 0;

  function highlight() {
    const box = matches[current];
    hit.hidden = !box || size === null;
    if (box && size !== null) {
      const width = size.width * zoom;
      const height = size.height * zoom;
      hit.style.left = `${at.left + box.left * width}px`;
      hit.style.top = `${at.top + box.top * height}px`;
      hit.style.width = `${box.width * width}px`;
      hit.style.height = `${box.height * height}px`;
    }
  }

  // A search has no pointer to disambiguate overlapping elements.
  function matchArea() {
    const box = matches[current];
    if (!box || !areas || !searchable || selecting || marking || imageToken === null ||
        imageToken !== targetToken || imageGeneration !== generation) {
      return -1;
    }
    return viewerZoom.boxAt(areas.boxes, (box.left + box.width / 2) * areas.width,
      (box.top + box.height / 2) * areas.height, 0, true);
  }

  function followMatch() {
    const area = matchArea();
    if (area === -1) {
      return false;
    }
    vscode.postMessage({ type: 'source', targetToken: imageToken, generation: imageGeneration, area });
    return true;
  }

  /** The middle of `box`, a label, on the diagram at 100%. */
  function middleOf(box) {
    return size === null ? null : { x: (box.left + box.width / 2) * size.width, y: (box.top + box.height / 2) * size.height };
  }

  /** Goes to the match at `position`, brought into view unless `stay`: the diagram was only drawn again. */
  function revealMatch(position, stay = false) {
    current = matches.length === 0 ? 0 : (position + matches.length) % matches.length;
    findSource.hidden = matchArea() === -1;
    previous.disabled = nextMatch.disabled = matches.length === 0;
    const box = matches[current];
    const middle = box && !stay ? middleOf(box) : null;
    if (middle !== null) {
      // A long diagram can fit at just a few percent. Bring the label up
      // to its natural size, but keep a closer view the user has chosen.
      view = { fit: false, zoom: Math.max(1, zoom), ...middle };
      apply();
      remember();
    } else {
      highlight();
      scheduleMinimap();
    }
    const words = count.dataset;
    const before = count.textContent;
    let result;
    if (index !== null && index.labels.length === 0) {
      result = words.unavailable;
    } else if (query.value) {
      result = !box ? words.none : words.count?.replace('{0}', String(current + 1)).replace('{1}', String(matches.length));
      if (index?.partial) {
        result += ' · ' + words.partial;
      }
    }
    count.textContent = result ?? '';
    if (result && !(stay && result === before)) {
      announce(result);
    }
  }

  /**
   * Finds the labels that hold the term, and goes to the match at
   * `position`; or, in the same diagram drawn again, to the one nearest to
   * `last`, the middle of the match before, the view staying where it is.
   * @param {number} [position]
   * @param {{ x: number, y: number } | null} [last]
   */
  function findLabels(position = 0, last) {
    if (findBar.hidden) {
      return;
    }
    const term = query.value.normalize().toLowerCase();
    if (term && !index) {
      index = viewerLabels(searchable);
    }
    matches = term && index ? index.labels.filter((label) => label.text.includes(term)) : [];
    if (last === undefined) {
      revealMatch(Math.min(position, Math.max(0, matches.length - 1)));
      return;
    }
    const away = matches.map((box) => {
      const middle = middleOf(box);
      return middle === null || last === null ? 0 : Math.hypot(middle.x - last.x, middle.y - last.y);
    });
    revealMatch(Math.max(0, away.indexOf(Math.min(...away))), true);
  }

  function closeFind() {
    if (findBar.contains(document.activeElement)) {
      stage.focus({ preventScroll: true });
    }
    findButton.setAttribute('aria-expanded', 'false');
    findBar.hidden = true;
    findSource.hidden = true;
    query.value = '';
    count.textContent = '';
    index = null;
    matches = [];
    current = 0;
    hit.hidden = true;
    scheduleMinimap();
  }

  function openFind() {
    if (findButton.disabled) {
      return;
    }
    setMarking(false);
    findBar.hidden = false;
    findButton.setAttribute('aria-expanded', 'true');
    previous.disabled = nextMatch.disabled = matches.length === 0;
    query.focus();
    query.select();
  }

  findButton.addEventListener('click', () => findBar.hidden ? openFind() : closeFind());
  findSource.addEventListener('click', followMatch);
  document.getElementById('find-close')?.addEventListener('click', closeFind);
  query.addEventListener('input', (event) => {
    if (!event.isComposing) {
      findLabels();
    }
  });
  query.addEventListener('compositionend', () => findLabels());
  previous.addEventListener('click', () => revealMatch(current - 1));
  nextMatch.addEventListener('click', () => revealMatch(current + 1));

  /**
   * Tells a screen reader `text`. The two regions take turns, so that the
   * same words said again are said again; the one not used is emptied, which
   * is not said. VS Code's own announcements do the same.
   */
  function announce(text) {
    const [now, other] = regions[0].textContent === text ? [regions[1], regions[0]] : regions;
    other.textContent = '';
    now.textContent = text;
  }

  /**
   * Tells a screen reader what a drawing came to, `spoken`, once nothing
   * newer has come for a while, unless it is what it was told last. Null,
   * for a drawing under way, tells it nothing: what it comes to will follow.
   */
  function settle(spoken) {
    clearTimeout(settling);
    if (typeof spoken !== 'string' || spoken === '') {
      return;
    }
    settling = setTimeout(() => {
      if (spoken !== told) {
        told = spoken;
        announce(spoken);
      }
    }, SETTLE);
  }

  /**
   * Marks the diagram shown as the one from before an error, or as drawn
   * as asked. The mark describes the drawing area, ahead of the status
   * line, only while it shows: hidden, it would be read out all the same.
   */
  function markKept(kept) {
    keptMark.hidden = !kept;
    stage.setAttribute('aria-describedby', kept ? 'kept status' : 'status');
  }

  /** Whether `value` is where a drawing leads to a line, as the extension sends it. */
  function isAreas(value) {
    return (
      !!value && Number.isFinite(value.width) && value.width > 0 && Number.isFinite(value.height) && value.height > 0 &&
      Array.isArray(value.boxes) && value.boxes.length % 4 === 0 && value.boxes.every(Number.isFinite)
    );
  }

  function isEntry(entry) {
    return (
      Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && !Array.isArray(entry[1]) &&
      (entry[1].fit === true || (entry[1].fit === false && [entry[1].zoom, entry[1].x, entry[1].y].every(Number.isFinite)))
    );
  }

  const clamp = viewerZoom.clamp;

  /** The zoom showing the whole diagram, but never past 100%. */
  function fitZoom() {
    const box = stage.getBoundingClientRect();
    return viewerZoom.toFit({
      client: { width: stage.clientWidth, height: stage.clientHeight },
      box: { width: box.width, height: box.height },
      size,
      margin: MARGIN,
    });
  }

  /**
   * Sizes the image at `zoom`, and the area around it. The stylesheet keeps
   * the area at least as large as the stage, scroll bars or not, and centres
   * the image in it; where it ended up is read back once laid out.
   */
  function layout() {
    // An area being marked was marked on the layout this replaces.
    unmark();
    const width = size.width * zoom;
    const height = size.height * zoom;
    canvas.style.width = `${width + 2 * MARGIN}px`;
    canvas.style.height = `${height + 2 * MARGIN}px`;
    image.style.width = `${width}px`;
    image.style.height = `${height}px`;
    at = { left: image.offsetLeft, top: image.offsetTop };
  }

  /** The point of the diagram at the centre of the stage, at 100%. */
  function centre() {
    return {
      x: (stage.scrollLeft + stage.clientWidth / 2 - at.left) / zoom,
      y: (stage.scrollTop + stage.clientHeight / 2 - at.top) / zoom,
    };
  }

  /** Shows the diagram as `view` says: fitted, or at its zoom around its centre. */
  function apply() {
    if (size === null) {
      return;
    }
    const manual = view.fit !== true && [view.zoom, view.x, view.y].every(Number.isFinite);
    if (!manual) {
      view = { fit: true };
      // Measured without the scroll bars a larger zoom may have left.
      canvas.style.width = '0';
      canvas.style.height = '0';
    }
    zoom = manual ? clamp(view.zoom) : fitZoom();
    layout();
    if (manual) {
      stage.scrollLeft = at.left + view.x * zoom - stage.clientWidth / 2;
      stage.scrollTop = at.top + view.y * zoom - stage.clientHeight / 2;
    }
    placed = { width: stage.clientWidth, height: stage.clientHeight, left: stage.scrollLeft, top: stage.scrollTop };
    indicate();
  }

  /**
   * Zooms to `next`, keeping the point of the diagram at (`x`, `y`) of the
   * stage where it is; at the centre of the stage without them, measured
   * again once scroll bars may have come or gone.
   */
  function zoomAt(next, x, y) {
    if (size === null) {
      return;
    }
    const before = { x: x ?? stage.clientWidth / 2, y: y ?? stage.clientHeight / 2 };
    const point = { x: (stage.scrollLeft + before.x - at.left) / zoom, y: (stage.scrollTop + before.y - at.top) / zoom };
    zoom = clamp(next);
    layout();
    const after = { x: x ?? stage.clientWidth / 2, y: y ?? stage.clientHeight / 2 };
    stage.scrollLeft = at.left + point.x * zoom - after.x;
    stage.scrollTop = at.top + point.y * zoom - after.y;
    view = { fit: false, zoom, ...centre() };
    indicate();
    remember();
    tellZoom();
  }

  const zoomBy = (factor) => zoomAt(zoom * factor);
  const actual = () => zoomAt(1);

  function fit() {
    if (size !== null) {
      view = { fit: true };
      apply();
      remember();
      tellZoom();
    }
  }

  /** The zoom showing the diagram as wide as the stage, never past 100%; null in a stage with no room. */
  function widthZoom() {
    return viewerZoom.toWidth({
      client: { width: stage.clientWidth },
      box: { width: stage.getBoundingClientRect().width },
      size,
      margin: MARGIN,
    });
  }

  /**
   * Zooms the diagram to the width of the stage, never past 100%, to read a
   * long one down at a size its text is read at: from its top while that is
   * in sight, as when the whole of it is, and around what is in the middle
   * of the stage once it is not. A zoom as the buttons leave: it does not
   * follow the panel as Fit does.
   */
  function fitWidth() {
    if (size === null) {
      return;
    }
    const top = (stage.scrollTop - at.top) / zoom;
    const middle = centre().y;
    // Measured without the scroll bars a larger zoom may have left, then once
    // more: higher than the stage at that zoom, the diagram brings a scroll
    // bar down the side, which takes from the width.
    canvas.style.width = '0';
    canvas.style.height = '0';
    const wide = widthZoom();
    if (wide === null) {
      apply();
      return;
    }
    zoom = wide;
    layout();
    const narrow = widthZoom();
    if (narrow !== null && narrow < zoom) {
      zoom = narrow;
      layout();
    }
    stage.scrollLeft = at.left + (size.width * zoom - stage.clientWidth) / 2;
    stage.scrollTop = top > 0 ? at.top + middle * zoom - stage.clientHeight / 2 : 0;
    view = { fit: false, zoom, ...centre() };
    indicate();
    remember();
    tellZoom();
  }

  /**
   * Tells a screen reader the zoom the buttons, keys or wheel left, once it
   * stands. Fitting a diagram drawn again is not said: it follows typing.
   */
  function tellZoom() {
    clearTimeout(zooming);
    zooming = setTimeout(() => announce(zoomText.dataset.spoken.replace('{0}', /** @type {string} */ (zoomText.textContent))), ZOOM_SETTLE);
  }

  function indicate() {
    zoomText.textContent = size === null ? '' : `${Math.round(zoom * 100)}%`;
    buttons.fit.setAttribute('aria-pressed', String(size !== null && view.fit === true));
    for (const button of Object.values(buttons)) {
      button.disabled = size === null;
    }
    miniButton.disabled = size === null || miniEnabled === null;
    scheduleMinimap();
    const disabled = selecting || imageToken === null || imageToken !== targetToken || size === null;
    findButton.disabled = disabled || !searchable;
    if (findButton.disabled && !findBar.hidden) {
      closeFind();
    } else if (!findBar.hidden) {
      findSource.hidden = matchArea() === -1;
    }
    highlight();
    for (const id of ['export-png', 'copy-svg', 'copy-png']) {
      /** @type {HTMLButtonElement} */ (document.getElementById(id)).disabled = disabled;
    }
    // The panel's context menu acts on the file's diagram once one is shown
    // (package.json), and is told which file it is.
    stage.dataset.vscodeContext = JSON.stringify(menuContext(-1));
    point();
  }

  /**
   * What the panel's context menu is told: the file, once a diagram is
   * shown, and with `area`, a rectangle that leads to a line, which place of
   * which drawing that is.
   */
  function menuContext(area) {
    if (size === null) {
      return {};
    }
    const context = { 'plantumlLocal.viewerUri': keep.uri };
    if (area !== -1) {
      context['plantumlLocal.viewerElement'] = `${imageToken}:${imageGeneration}:${area}`;
    }
    return context;
  }

  function hideMinimap() {
    mini.hidden = true;
    miniLoad = null;
    miniImage.removeAttribute('src');
    if (miniFrame !== null) {
      cancelAnimationFrame(miniFrame);
    }
    miniFrame = null;
  }

  function scheduleMinimap() {
    if (!leftPage && miniFrame === null) {
      miniFrame = requestAnimationFrame(updateMinimap);
    }
  }

  function updateMinimap() {
    miniFrame = null;
    const small = stage.clientWidth < 240 || stage.clientHeight < 180;
    const box = size && viewerZoom.minimap(size, zoom, at, visible());
    const reason = small ? miniHelp.dataset.small : box ? '' : miniHelp.dataset.fits;
    const help = [miniHelp.dataset.help, reason].filter(Boolean).join(' ');
    if (miniHelp.textContent !== help) {
      miniHelp.textContent = help;
    }
    miniButton.title = help;
    if (!miniEnabled || leftPage || document.hidden || !shown || !box) {
      hideMinimap();
      return;
    }
    if (failedMiniUrl === shown) {
      return;
    }
    if (miniLoad?.url !== shown) {
      hideMinimap();
      const load = { url: shown, decoded: false };
      miniLoad = load;
      miniImage.src = shown;
      miniImage.decode().then(() => {
        if (miniLoad === load) {
          load.decoded = true;
          scheduleMinimap();
        }
      }, () => {
        if (miniLoad === load) {
          failedMiniUrl = load.url;
          miniImage.removeAttribute('src');
        }
      });
    }
    if (!miniLoad.decoded) {
      return;
    }
    const rect = stage.getBoundingClientRect();
    const px = n => n + 'px';
    const left = rect.left + stage.clientLeft + stage.clientWidth - box.boxWidth - 8;
    const top = rect.top + stage.clientTop + stage.clientHeight - box.boxHeight - 8;
    // At the end of a scroll range the match cannot always be centred.
    // Leave room for its outline as well as the letters.
    const match = hit.hidden ? null : hit.getBoundingClientRect();
    const overlaps = match && match.right + 4 > left && match.left - 4 < left + box.boxWidth &&
      match.bottom + 4 > top && match.top - 4 < top + box.boxHeight;
    Object.assign(mini.style, {
      width: px(box.boxWidth), height: px(box.boxHeight),
      left: px(left),
      top: px(overlaps ? rect.top + stage.clientTop + 8 : top),
    });
    Object.assign(miniImage.style, { width: px(box.iw), height: px(box.ih), background: image.style.background });
    Object.assign(miniView.style, { left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height) });
    mini.hidden = false;
  }

  miniButton.addEventListener('click', () => {
    if (miniEnabled === null || size === null) {
      return;
    }
    miniEnabled = !miniEnabled;
    failedMiniUrl = null;
    miniButton.setAttribute('aria-pressed', String(miniEnabled));
    if (miniEnabled) {
      scheduleMinimap();
    } else {
      hideMinimap();
    }
    vscode.postMessage({ type: 'setMinimap', enabled: miniEnabled });
  });

  miniImage.addEventListener('click', event => {
    if (event.button !== 0 || mini.hidden || !miniLoad?.decoded || miniLoad.url !== shown || !size) {
      return;
    }
    const rect = miniImage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
      return;
    }
    setMarking(false);
    stopDrag();
    view = { fit: false, zoom, x: x * size.width, y: y * size.height };
    apply();
    view = { fit: false, zoom, ...centre() };
    remember();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hideMinimap();
    } else {
      scheduleMinimap();
    }
  });
  window.addEventListener('resize', scheduleMinimap);

  /** Turns marking an area to zoom to on or off, letting go of one being marked. */
  function setMarking(on) {
    marking = on && size !== null;
    unmark();
    stage.classList.toggle('marking', marking);
    buttons.area.setAttribute('aria-pressed', String(marking));
    if (!findBar.hidden) {
      findSource.hidden = matchArea() === -1;
    }
  }

  function unmark() {
    mark = null;
    reach = null;
    marquee.hidden = true;
  }

  /** Where the pointer of `event` is, in the scrolled area. */
  function pointOf(event) {
    const box = stage.getBoundingClientRect();
    return { x: stage.scrollLeft + event.clientX - box.left, y: stage.scrollTop + event.clientY - box.top };
  }

  /** Which of the rectangles that lead to a line the pointer of `event` is in, or -1. */
  function areaAt(event) {
    if (areas === null || size === null || imageToken === null || imageToken !== targetToken || selecting) {
      return -1;
    }
    const point = pointOf(event);
    // From CSS pixels of the image as zoomed to the units of the rectangles.
    const unit = areas.width / (size.width * zoom);
    return viewerZoom.boxAt(areas.boxes, (point.x - at.left) * unit, (point.y - at.top) * unit, REACH * unit);
  }

  /** Shows a hand where a click would lead to a line: over such a place, with the key down, and no drag under way. */
  function point() {
    stage.classList.toggle('leading', pointer !== null && pointer.held && !marking && drag === null && areaAt(pointer) !== -1);
  }

  /** The part of the scrolled area in sight. */
  function visible() {
    return { left: stage.scrollLeft, top: stage.scrollTop, width: stage.clientWidth, height: stage.clientHeight };
  }

  /** Shows the rectangle from where the area being marked starts to `to`, as much of it as is in sight. */
  function outline(to) {
    const sight = visible();
    const left = Math.max(Math.min(mark.x, to.x), sight.left);
    const top = Math.max(Math.min(mark.y, to.y), sight.top);
    marquee.style.left = `${left}px`;
    marquee.style.top = `${top}px`;
    marquee.style.width = `${Math.max(0, Math.min(Math.max(mark.x, to.x), sight.left + sight.width) - left)}px`;
    marquee.style.height = `${Math.max(0, Math.min(Math.max(mark.y, to.y), sight.top + sight.height) - top)}px`;
    marquee.hidden = false;
  }

  /**
   * Zooms to the area marked, which ends at `to`, and stops marking. An area
   * too small to zoom to, as a click is, or off the diagram, changes nothing.
   */
  function zoomToMark(to) {
    const next = viewerZoom.toArea({
      from: mark,
      to,
      visible: visible(),
      diagram: { left: at.left, top: at.top, width: size.width * zoom, height: size.height * zoom },
      zoom,
      room: { width: stage.clientWidth - 2 * MARGIN, height: stage.clientHeight - 2 * MARGIN },
    });
    unmark();
    if (next !== null) {
      setMarking(false);
      view = { fit: false, ...next };
      apply();
      remember();
      tellZoom();
    }
  }

  /**
   * Moves the view to an edge of the diagram, or puts its centre in the
   * middle, at the same zoom. Where the diagram fits, there is nowhere to go.
   */
  function moveTo(place) {
    if (size === null) {
      return;
    }
    if (place === 'top') {
      stage.scrollTop = 0;
    } else if (place === 'bottom') {
      stage.scrollTop = stage.scrollHeight;
    } else if (place === 'left') {
      stage.scrollLeft = 0;
    } else if (place === 'right') {
      stage.scrollLeft = stage.scrollWidth;
    } else if (place === 'centre') {
      stage.scrollLeft = at.left + (size.width * zoom - stage.clientWidth) / 2;
      stage.scrollTop = at.top + (size.height * zoom - stage.clientHeight) / 2;
    }
  }

  /** Keeps this diagram's view, and saves everything the page keeps. */
  function remember() {
    clearTimeout(saving);
    saving = undefined;
    if (key !== null) {
      views.delete(key);
      views.set(key, view);
      while (views.size > KEPT) {
        views.delete(views.keys().next().value);
      }
    }
    vscode.setState({ ...keep, currentView: imageToken === targetToken && key !== null ? view : undefined, views: [...views] });
  }

  buttons.out.addEventListener('click', () => zoomBy(1 / STEP));
  buttons.in.addEventListener('click', () => zoomBy(STEP));
  buttons.fit.addEventListener('click', fit);
  buttons.actual.addEventListener('click', actual);
  buttons.area.addEventListener('click', () => setMarking(!marking));

  // The zoom buttons are a toolbar, one stop for Tab: the button used last,
  // the first until then. The left and right arrow keys move between them
  // (the keydown listener).
  const tools = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('#tools button')]);
  function rove(to) {
    for (const button of tools) {
      button.tabIndex = button === to ? 0 : -1;
    }
  }
  rove(tools[0]);
  /** @type {HTMLElement} */ (document.getElementById('tools')).addEventListener('focusin', (event) => {
    if (tools.includes(/** @type {HTMLButtonElement} */ (event.target))) {
      rove(event.target);
    }
  });

  // A plain wheel scrolls, and Shift sideways, as anywhere. With Ctrl (Cmd
  // on macOS), or as a touchpad pinch, which arrives the same way, it zooms
  // at the pointer.
  stage.addEventListener(
    'wheel',
    (event) => {
      if (size === null || !(event.ctrlKey || event.metaKey)) {
        return;
      }
      event.preventDefault();
      const box = stage.getBoundingClientRect();
      zoomAt(zoom * Math.exp(-event.deltaY / 500), event.clientX - box.left, event.clientY - box.top);
    },
    { passive: false }
  );

  stage.addEventListener('pointerdown', (event) => {
    stage.focus({ preventScroll: true });
    const box = stage.getBoundingClientRect();
    // Not on a scroll bar, which moves the view by itself.
    const onBar = event.clientX - box.left >= stage.clientWidth || event.clientY - box.top >= stage.clientHeight;
    if (size === null || event.button !== 0 || onBar) {
      return;
    }
    stage.setPointerCapture(event.pointerId);
    if (marking) {
      mark = pointOf(event);
      reach = mark;
      outline(mark);
      return;
    }
    // With the key down on a place that leads to a line, a click and not a drag.
    const area = leads(event) ? areaAt(event) : -1;
    if (area !== -1) {
      pressed = { area, x: event.clientX, y: event.clientY };
      return;
    }
    drag = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.classList.add('dragging');
    point();
  });
  stage.addEventListener('pointermove', (event) => {
    pointer = { clientX: event.clientX, clientY: event.clientY, held: leads(event) };
    point();
    if (mark !== null) {
      if ((event.buttons & 1) === 0) {
        // Let go where the page did not hear it, as lostpointercapture says.
        zoomToMark(reach);
      } else {
        reach = pointOf(event);
        outline(reach);
      }
    } else if (drag !== null) {
      if ((event.buttons & 1) === 0) {
        // The same for a drag that moves the view: it ends where it is.
        stopDrag();
      } else {
        stage.scrollLeft = drag.left - (event.clientX - drag.x);
        stage.scrollTop = drag.top - (event.clientY - drag.y);
      }
    }
  });
  const stopDrag = () => {
    drag = null;
    pressed = null;
    stage.classList.remove('dragging');
    point();
  };
  stage.addEventListener('pointerup', (event) => {
    if (mark !== null) {
      zoomToMark(pointOf(event));
    }
    // Up where it went down, on the same place of the same drawing: the
    // extension is told which, and shows the line.
    if (pressed !== null && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= REACH && areaAt(event) === pressed.area) {
      vscode.postMessage({ type: 'source', targetToken: imageToken, generation: imageGeneration, area: pressed.area });
    }
    stopDrag();
  });
  stage.addEventListener('pointercancel', () => {
    unmark();
    stopDrag();
  });
  stage.addEventListener('pointerleave', () => {
    pointer = null;
    point();
  });
  // The key goes down or comes up with the pointer where it was.
  /** @param {KeyboardEvent} event */
  function keyed(event) {
    if (pointer !== null && (event.key === 'Control' || event.key === 'Meta')) {
      pointer.held = leads(event);
      point();
    }
  }
  document.addEventListener('keydown', keyed);
  document.addEventListener('keyup', keyed);
  window.addEventListener('blur', () => {
    if (pointer !== null) {
      pointer.held = false;
      point();
    }
  });
  // The context menu is told what it was opened on, when that leads to a
  // line: VS Code reads the context once this has run. A menu opened from the
  // keyboard is opened on nothing.
  stage.addEventListener('contextmenu', (event) => {
    const area = event.button === 2 || event.ctrlKey ? areaAt(event) : -1;
    stage.dataset.vscodeContext = JSON.stringify(menuContext(area));
  });
  // Let go outside the panel, the button can come up with no pointerup for
  // the page, which hears of it only when the pointer comes back, by the
  // capture it has lost. The area then ends where the pointer last was with
  // the button down, kept to what is in sight, as it would have on pointerup;
  // a drag that moves the view ends where it is.
  stage.addEventListener('lostpointercapture', () => {
    if (mark !== null) {
      zoomToMark(reach);
    }
    stopDrag();
  });

  // However the user moved the view, the new centre is kept.
  // A scroll event is told at the next frame, before the ResizeObserver: as
  // the panel resizes, one comes for the scroll the page made to keep the
  // view, or the browser made to keep it in the stage, once the stage has
  // taken its next size, and the centre measured then would move the view a
  // little each time. Those are left to the ResizeObserver, which keeps the
  // centre meant.
  stage.addEventListener('scroll', () => {
    scheduleMinimap();
    if (size === null || view.fit === true) {
      return;
    }
    if (stage.clientWidth !== placed.width || stage.clientHeight !== placed.height) {
      return;
    }
    if (Math.abs(stage.scrollLeft - placed.left) < 0.5 && Math.abs(stage.scrollTop - placed.top) < 0.5) {
      return;
    }
    placed = { ...placed, left: NaN, top: NaN };
    view = { fit: false, zoom, ...centre() };
    // While it goes on too: the panel may be hidden before it stops.
    saving ??= setTimeout(remember, 200);
  });

  // The panel resized, or scroll bars came or went: fitted again, or around the same centre.
  new ResizeObserver(apply).observe(stage);

  canvas.style.padding = `${MARGIN}px`;

  // Unmodified keys only, so that VS Code's own shortcuts still work, and
  // not while the list of diagrams has the focus. Shift takes Home and End
  // sideways, as it does the wheel.
  document.addEventListener('keydown', (event) => {
    if (size === null || event.isComposing || event.altKey || event.target === select) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.target === query && event.key === 'Enter' && !event.shiftKey && leads(event) && followMatch()) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === 'Escape' && !findBar.hidden && !marking) {
      closeFind();
      event.preventDefault();
      return;
    }
    if (event.target === query) {
      if (event.key === 'Enter') {
        revealMatch(current + (event.shiftKey ? -1 : 1));
        event.preventDefault();
      }
      return;
    }
    // On the toolbar, left and right go to the button before or after,
    // round from either end, rather than scrolling.
    const tool = tools.indexOf(/** @type {HTMLButtonElement} */ (event.target));
    if (tool !== -1 && !event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      /** @type {HTMLButtonElement} */ (tools[(tool + (event.key === 'ArrowRight' ? 1 : tools.length - 1)) % tools.length]).focus();
      event.preventDefault();
      return;
    }
    const step = event.shiftKey ? 200 : 40;
    switch (event.key) {
      case '/':
        openFind();
        break;
      case '+':
      case '=':
        zoomBy(STEP);
        break;
      case '-':
        zoomBy(1 / STEP);
        break;
      case '0':
        fit();
        break;
      case '1':
        actual();
        break;
      case 'ArrowLeft':
        stage.scrollBy(-step, 0);
        break;
      case 'ArrowRight':
        stage.scrollBy(step, 0);
        break;
      case 'ArrowUp':
        stage.scrollBy(0, -step);
        break;
      case 'ArrowDown':
        stage.scrollBy(0, step);
        break;
      case 'Home':
        moveTo(event.shiftKey ? 'left' : 'top');
        break;
      case 'End':
        moveTo(event.shiftKey ? 'right' : 'bottom');
        break;
      case 'c':
      case 'C':
        moveTo('centre');
        break;
      case 'w':
      case 'W':
        fitWidth();
        break;
      case 'z':
      case 'Z':
        setMarking(!marking);
        break;
      case 'Escape':
        if (!marking) {
          return;
        }
        setMarking(false);
        break;
      default:
        return;
    }
    event.preventDefault();
  });

  select.addEventListener('change', () => {
    selecting = true;
    cancelCopies();
    indicate();
    vscode.postMessage({ type: 'select', listRevision, index: Number(select.value) });
  });

  /** @type {HTMLButtonElement} */ (document.getElementById('export-png')).addEventListener('click', () => {
    if (!selecting && imageToken !== null && imageToken === targetToken) {
      vscode.postMessage({ type: 'exportPng', targetToken: imageToken });
    }
  });

  // Copy SVG puts the SVG text on the clipboard, which the extension writes
  // itself: the text needs no drawing, so the page has nothing to add.
  /** @type {HTMLButtonElement} */ (document.getElementById('copy-svg')).addEventListener('click', () => {
    if (!selecting && imageToken !== null && imageToken === targetToken) {
      vscode.postMessage({ type: 'copySvg', targetToken: imageToken });
    }
  });

  // Copy puts on the clipboard the PNG the PNG button would write. The
  // extension has no clipboard for images, so the page writes it: the write
  // starts at once, while the page has the focus, and takes the PNG once the
  // extension has drawn the diagram for it.
  const copyButton = /** @type {HTMLButtonElement} */ (document.getElementById('copy-png'));
  /** The words of a copy, which the button carries in the panel's language. */
  const copyText = /** @type {{ failed: string, unwritten: string, unmade: string, copying: string, copied: string }} */ (copyButton.dataset);
  /** How to answer each copy under way, by its number. */
  const copies = new Map();
  let copied = 0;
  /** What the extension last said in the status line, which a copy's word stands over for a while. */
  let said = { text: '', error: false };
  let restoring = undefined;

  function say(text, error, fade) {
    clearTimeout(restoring);
    status.textContent = text;
    status.classList.toggle('error', error);
    if (fade) {
      restoring = setTimeout(() => {
        if (status.textContent === text) {
          status.textContent = said.text;
          status.classList.toggle('error', said.error);
        }
      }, 4000);
    }
  }

  /** Why a copy was refused, in words fit to show: the extension's, or the page's own. */
  class Refusal extends Error {}

  // Anything else, such as the clipboard declining the image, is told in the
  // panel's words rather than the browser's.
  function fail(error) {
    const text = copyText.failed.replace('{0}', error instanceof Refusal ? error.message : copyText.unwritten);
    say(text, true, false);
    announce(text);
  }

  /** Draws the PNG of a copy, as media/png/png.js draws an exported one. */
  async function toPng(drawing, cancelled) {
    const url = URL.createObjectURL(new Blob([drawing.svg], { type: 'image/svg+xml' }));
    try {
      const picture = new Image();
      picture.src = url;
      await Promise.race([picture.decode(), cancelled]);
      const surface = document.createElement('canvas');
      surface.width = drawing.width;
      surface.height = drawing.height;
      const context = /** @type {CanvasRenderingContext2D} */ (surface.getContext('2d'));
      context.fillStyle = drawing.background;
      context.fillRect(0, 0, surface.width, surface.height);
      context.drawImage(picture, 0, 0, surface.width, surface.height);
      const png = await Promise.race([new Promise((resolve) => surface.toBlob(resolve, 'image/png')), cancelled]);
      // A canvas past what the browser can draw stops drawing without saying
      // so: the size in the PNG's header is checked, not assumed.
      const header = png === null ? null : new DataView(await Promise.race([png.slice(0, 24).arrayBuffer(), cancelled]));
      if (header === null || header.byteLength < 24 || header.getUint32(16) !== drawing.width || header.getUint32(20) !== drawing.height) {
        throw new Refusal(copyText.unmade);
      }
      return png;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function copy() {
    if (selecting || imageToken === null || imageToken !== targetToken) {
      return;
    }
    const token = imageToken;
    const id = ++copied;
    let cancel;
    const cancelled = new Promise((_, reject) => { cancel = reject; });
    const drawing = new Promise((resolve, reject) => copies.set(id, { token, resolve, reject, cancel }));
    const png = Promise.race([drawing.then(result => toPng(result, cancelled)), cancelled]);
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
    vscode.postMessage({ type: 'copyPng', id, targetToken: token });
    say(copyText.copying, false, false);
    // One reason is given: the drawing's, or else the clipboard's.
    Promise.all([written, png])
      .then(() => {
        if (targetToken !== token) {
          return;
        }
        say(copyText.copied, false, true);
        announce(copyText.copied);
      }, error => {
        copies.get(id)?.reject(error);
        cancel(error);
        if (targetToken === token) {
          fail(error);
        }
      }).finally(() => copies.delete(id));
  }

  copyButton.addEventListener('click', copy);

  // Ctrl+C (Cmd+C on macOS) and Copy in the panel's context menu reach the
  // page as its copy command: they copy the diagram too, unless text is
  // selected.
  document.addEventListener('copy', (event) => {
    if (event.target === query || document.activeElement === query) {
      return;
    }
    if (selecting || imageToken === null || imageToken !== targetToken || size === null || document.getSelection()?.isCollapsed === false) {
      return;
    }
    event.preventDefault();
    copy();
  });

  function cancelCopies() {
    for (const item of copies.values()) {
      const error = new Refusal(copyText.unwritten);
      item.reject(error);
      item.cancel(error);
    }
    copies.clear();
  }

  function discardPendingImage() {
    afterDecode = null;
    unreadable = false;
    if (latest !== null && latest !== shown) {
      URL.revokeObjectURL(latest);
    }
    latest = shown;
  }

  function clearImage() {
    searchable = '';
    closeFind();
    hideMinimap();
    failedMiniUrl = null;
    cancelCopies();
    discardPendingImage();
    latest = null;
    imageToken = null;
    imageGeneration = null;
    areas = null;
    pressed = null;
    size = null;
    setMarking(false);
    image.hidden = true;
    markKept(false);
    image.removeAttribute('src');
    if (shown !== null) {
      URL.revokeObjectURL(shown);
    }
    shown = null;
    stage.removeAttribute('aria-label');
    canvas.style.width = '0';
    canvas.style.height = '0';
    indicate();
  }

  window.addEventListener('pagehide', () => { leftPage = true; clearImage(); });

  window.addEventListener('message', (event) => {
    // VS Code's frame around the page posts the extension's messages with
    // the page's own origin; anything else is not from the extension.
    if (event.origin !== window.origin) {
      return;
    }
    const message = event.data;
    if (message.type === 'minimapState' && typeof message.enabled === 'boolean') {
      miniEnabled = message.enabled;
      miniButton.setAttribute('aria-pressed', String(miniEnabled));
      indicate();
    } else if (message.type === 'diagrams') {
      if (message.listRevision < listRevision || message.generation < generation) {
        return;
      }
      if (message.targetToken !== targetToken) {
        clearImage();
      } else if (message.generation > generation) {
        discardPendingImage();
      }
      selecting = false;
      generation = message.generation;
      targetToken = message.targetToken;
      listRevision = message.listRevision;
      select.replaceChildren(
        ...message.items.map((label, index) => {
          const option = document.createElement('option');
          option.value = String(index);
          option.textContent = label;
          return option;
        })
      );
      if (message.selected < 0 && message.items.length) {
        const placeholder = document.createElement('option');
        placeholder.value = '-1';
        placeholder.disabled = true;
        placeholder.textContent = select.getAttribute('aria-label');
        select.prepend(placeholder);
      }
      select.value = String(message.selected);
      select.hidden = !message.items.length || (message.items.length === 1 && message.selected === 0);
      if (message.resetViews) {
        views.clear();
        key = null;
        const previous = saved.currentView;
        if (message.keep.name && saved.stateVersion === 2 && saved.name === message.keep.name &&
            saved.nameBasis === message.keep.nameBasis && typeof message.viewKey === 'string' && isEntry(['current', previous])) {
          views.set(message.viewKey, previous);
        }
      }
      keep = message.keep;
      indicate();
      remember();
    } else if (message.type === 'render') {
      if (message.targetToken !== targetToken || message.generation !== generation) {
        return;
      }
      discardPendingImage();
      const url = URL.createObjectURL(new Blob([message.svg], { type: 'image/svg+xml' }));
      latest = url;
      const next = new Image();
      next.src = url;
      // Its size is known once it is decoded; until then the last drawing stays.
      next
        .decode()
        .then(() => {
          if (url !== latest) {
            return;
          }
          hideMinimap();
          failedMiniUrl = null;
          if (shown !== null) {
            URL.revokeObjectURL(shown);
          }
          shown = url;
          if (afterDecode !== null) {
            settle(afterDecode);
            afterDecode = null;
          }
          imageToken = message.targetToken;
          imageGeneration = message.generation;
          // With the image they are of, and no sooner: until it is decoded the last drawing stays.
          areas = isAreas(message.areas) ? message.areas : null;
          pressed = null;
          image.src = url;
          image.alt = message.label;
          stage.setAttribute('aria-label', message.label);
          image.hidden = false;
          image.style.background = message.backdrop;
          image.style.boxShadow = `0 0 0 8px ${message.backdrop}`;
          // Before the view is put in place: the mark takes room from the stage.
          markKept(message.kept === true);
          searchable = message.kept === true ? '' : message.svg;
          index = null;
          const last = matches[current] ? middleOf(matches[current]) : null;
          const again = message.key === key;
          size = { width: next.naturalWidth || 1, height: next.naturalHeight || 1 };
          // The same diagram drawn again keeps its view; another gets its own.
          if (!again) {
            key = message.key;
            view = views.get(key) || { fit: true };
          }
          apply();
          findLabels(current, again ? last : undefined);
          remember();
        }, () => {
          if (latest === url) {
            clearImage();
            unreadable = true;
            clearTimeout(restoring);
            said = { text: message.unreadable, error: true };
            status.textContent = said.text;
            status.classList.add('error');
            settle(said.text);
          }
        });
    } else if (message.type === 'copy' || message.type === 'copyFailed') {
      const waiting = copies.get(message.id);
      if (!waiting || waiting.token !== message.targetToken) {
        return;
      }
      if (waiting !== undefined && message.type === 'copy') {
        waiting.resolve(message);
      } else if (waiting !== undefined) {
        waiting.reject(new Refusal(message.message));
      }
    } else if (message.type === 'status') {
      if (message.targetToken !== targetToken || message.generation !== generation) {
        return;
      }
      if (unreadable && message.clear !== true && message.error !== true) {
        return;
      }
      clearTimeout(restoring);
      said = { text: message.text, error: message.error === true };
      status.textContent = message.text;
      status.classList.toggle('error', message.error === true);
      if (latest !== shown && message.clear !== true && message.error !== true) {
        afterDecode = message.spoken;
        settle(null);
      } else {
        settle(message.spoken);
      }
      if (message.clear === true) {
        clearImage();
      }
    } else if (message.type === 'act') {
      // Chosen in the panel's context menu.
      if (message.action === 'zoomToArea') {
        setMarking(true);
      } else if (message.action === 'fitWidth') {
        fitWidth();
      } else {
        moveTo(message.action);
      }
    }
  });

  indicate();
  vscode.postMessage({ type: 'ready' });
})();
