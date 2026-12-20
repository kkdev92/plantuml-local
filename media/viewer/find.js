// Build a list only when the user searches the displayed image. Read the
// sanitised SVG as a separate XML document. No node from it enters the page.
// The boxes are fractions of the viewBox, so they also work with 'scale'.
/* exported viewerLabels */
function viewerLabels(svg) {
  /** @type {{text: string, left: number, top: number, width: number, height: number}[]} */
  const labels = [];
  const unavailable = { labels, partial: true };
  // Bound the extra XML tree and the work of measuring text on the UI thread.
  if (svg.length > 2 * 1024 * 1024 || /<!DOCTYPE/i.test(svg)) {
    return unavailable;
  }
  const root = /** @type {Element} */ (new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement);
  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  const [x0 = 0, y0 = 0, w = 0, h = 0] = box;
  if (root.localName !== 'svg' || box.length !== 4 || !box.every(Number.isFinite) || !(w > 0 && h > 0)) {
    return unavailable;
  }
  const pen = document.createElement('canvas').getContext('2d');
  let partial = false;
  let seen = 0;
  for (const node of root.querySelectorAll('text')) {
    if (++seen > 10000) {
      partial = true;
      break;
    }
    const text = node.textContent ?? '';
    const x = Number(node.getAttribute('x') ?? NaN);
    const y = Number(node.getAttribute('y') ?? NaN);
    const size = Number(node.getAttribute('font-size'));
    if (text === '') {
      continue;
    }
    if (node.childElementCount || text.length > 4096 || ![x, y, size].every(Number.isFinite) || size <= 0 ||
        node.closest('defs, clipPath, mask, symbol, [transform], [rotate], [display="none"], [visibility="hidden"], [opacity="0"]') ||
        node.parentElement?.closest('svg') !== root) {
      partial = true;
      continue;
    }
    // A label can be split at a change of emphasis, or into one element per
    // Japanese character. Only join neighbours on the same baseline.
    const bold = node.getAttribute('font-weight') === 'bold' ? 'bold ' : '';
    const family = node.getAttribute('font-family') === 'monospace' ? 'monospace' : 'sans-serif';
    if (pen) {
      pen.font = bold + size + 'px ' + family;
    }
    const width = pen?.measureText(text).width || text.length * size;
    const anchor = node.getAttribute('text-anchor');
    const left = x - x0 - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0);
    const top = y - y0 - size * (node.getAttribute('dominant-baseline') === 'central' ? 0.5 : 0.8);
    if (left + width <= 0 || left >= w || top + size <= 0 || top >= h) {
      partial = true;
      continue;
    }
    labels.push({ text, left, top, width, height: size });
  }
  labels.sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const label of labels) {
    const last = lines.at(-1);
    // A separately positioned space can have extra padding before it.
    // Allow that gap only for an explicit space, never between words.
    const gap = last ? label.left - (last.left + last.width) : Infinity;
    if (last && last.top === label.top && last.height === label.height &&
        gap >= -label.height * 0.2 && gap <= label.height * (label.text === ' ' ? 0.6 : 0.2)) {
      last.text += label.text;
      last.width = label.left + label.width - last.left;
    } else {
      lines.push(label);
    }
  }
  for (const line of lines) {
    line.text = line.text.normalize().toLowerCase();
    line.left /= w;
    line.width /= w;
    line.top /= h;
    line.height /= h;
  }
  return { labels: lines, partial };
}
