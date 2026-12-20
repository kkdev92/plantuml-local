// The zoom of the diagram viewer's page, viewer.js, which runs after this
// and takes it from here: how far the diagram zooms, the zoom that fits it
// in the stage or to its width, the view that shows an area marked on it,
// and which place of the drawing a point is in. Apart from the page, so that
// it is tested on its own.
//
// Points and boxes are in CSS pixels of the area the stage scrolls. A view is
// a zoom and the point of the diagram at the centre of the stage, at 100%.
/* exported viewerZoom */
const viewerZoom = (() => {
  const MIN_ZOOM = 0.01;
  const MAX_ZOOM = 16;
  /** Less wide or high than this, an area is too small to zoom to, as a click is. */
  const SMALLEST = 4;

  const clamp = (value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

  /**
   * The view that fits in `room` the area marked from `from` to `to`, or
   * null for none. The area is what of the rectangle is in sight, in
   * `visible`, and on the diagram, which fills `diagram` at `zoom`. Anything
   * not a finite number comes to null, rather than to a view that could not
   * be shown.
   */
  function toArea({ from, to, visible, diagram, zoom, room }) {
    const left = Math.max(Math.min(from.x, to.x), visible.left, diagram.left);
    const top = Math.max(Math.min(from.y, to.y), visible.top, diagram.top);
    const right = Math.min(Math.max(from.x, to.x), visible.left + visible.width, diagram.left + diagram.width);
    const bottom = Math.min(Math.max(from.y, to.y), visible.top + visible.height, diagram.top + diagram.height);
    // Asked this way round, NaN, which fails every comparison, is too small too.
    if (!(right - left >= SMALLEST && bottom - top >= SMALLEST && zoom > 0)) {
      return null;
    }
    const view = {
      zoom: clamp(Math.min((room.width * zoom) / (right - left), (room.height * zoom) / (bottom - top))),
      x: ((left + right) / 2 - diagram.left) / zoom,
      y: ((top + bottom) / 2 - diagram.top) / zoom,
    };
    return [view.zoom, view.x, view.y].every(Number.isFinite) ? view : null;
  }

  /**
   * The zoom that shows the whole of a diagram of `size` at 100% in the
   * stage, less `margin` each side; never past 100%. The stage's size need
   * not be whole pixels, as the height of the toolbar above it is not, and
   * its `client` size, clientWidth and clientHeight, rounds it either way: a
   * diagram fitted to a size rounded up would overhang by the fraction, and
   * scroll. So the room is the stage's `box` rounded down, where that is
   * less than the client size, which a scroll bar takes from.
   */
  function toFit({ client, box, size, margin }) {
    const width = Math.min(client.width, Math.floor(box.width)) - 2 * margin;
    const height = Math.min(client.height, Math.floor(box.height)) - 2 * margin;
    return clamp(Math.min(1, width / size.width, height / size.height));
  }

  /**
   * The zoom that shows a diagram of `size` at 100% as wide as the stage,
   * less `margin` each side, however high it is; never past 100%. The room
   * is measured as toFit measures it. Null where the stage has no room, or
   * a width is not a finite number above zero: there is no zoom to show.
   */
  function toWidth({ client, box, size, margin }) {
    const width = Math.min(client.width, Math.floor(box.width)) - 2 * margin;
    return [width, size.width].every((length) => Number.isFinite(length) && length > 0) ? clamp(Math.min(1, width / size.width)) : null;
  }

  /** Size of the overview and the visible rectangle relative to its actual image. */
  function minimap(size, zoom, at, visible) {
    const { width: sw, height: sh, left, top } = visible;
    const width = size.width * zoom, height = size.height * zoom;
    if (![sw, sh, width, height, zoom, size.width, size.height].every(n => Number.isFinite(n) && n > 0) ||
        ![left, top, at.left, at.top].every(Number.isFinite) || sw < 240 || sh < 180 ||
        (width <= sw + 1 && height <= sh + 1)) {
      return null;
    }

    const boxWidth = Math.min(180, sw * 0.35), boxHeight = Math.min(120, sh * 0.30);
    const scale = Math.min((boxWidth - 2) / size.width, (boxHeight - 2) / size.height);
    const iw = size.width * scale, ih = size.height * scale;
    const fraction = n => Math.min(1, Math.max(0, n));
    const x = fraction((left - at.left) / width), y = fraction((top - at.top) / height);
    const right = fraction((left + sw - at.left) / width), bottom = fraction((top + sh - at.top) / height);
    if (!(iw > 0 && ih > 0 && x < right && y < bottom)) {
      return null;
    }
    return { boxWidth, boxHeight, iw, ih, x: x * iw, y: y * ih, width: (right - x) * iw, height: (bottom - y) * ih };
  }

  /**
   * Which of `boxes` the point (`x`, `y`) is in, counted from 0, or -1 for
   * none: the smallest, as what is drawn inside something else is the
   * smaller. `boxes` holds the left, the top, the width and the height of
   * each, one after another, in the units of the point. A box less than
   * twice `reach` across counts as that wide, around its middle: a line has
   * no width to point at. With `unique`, reject overlapping targets.
   */
  function boxAt(boxes, x, y, reach, unique = false) {
    let found = -1;
    let smallest = Infinity;
    if (!(Number.isFinite(x) && Number.isFinite(y) && reach >= 0)) {
      return found;
    }
    for (let at = 0; at + 3 < boxes.length; at += 4) {
      const width = boxes[at + 2];
      const height = boxes[at + 3];
      const aside = Math.max(0, reach - width / 2);
      const above = Math.max(0, reach - height / 2);
      if (x >= boxes[at] - aside && x <= boxes[at] + width + aside && y >= boxes[at + 1] - above && y <= boxes[at + 1] + height + above) {
        if (unique && found !== -1) {
          return -1;
        }
        const area = (width + 2 * aside) * (height + 2 * above);
        if (area < smallest) {
          smallest = area;
          found = at / 4;
        }
      }
    }
    return found;
  }

  return { clamp, toArea, toFit, toWidth, minimap, boxAt };
})();
