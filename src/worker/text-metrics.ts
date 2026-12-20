/**
 * Approximate text measurement for the render worker.
 *
 * PlantUML measures label widths through a Canvas 2D context, which Node
 * does not provide. Instead of pulling in a native canvas binding, we
 * answer with approximate advance widths: the Helvetica/Arial metrics
 * (per mille of the font size) for Latin characters, and a full em for
 * CJK, kana and other full-width characters.
 *
 * Bold text has widths of its own. The engine writes each word of a label
 * as a text of its own, at the place the widths it was told add up to, and
 * bold letters are wider: measured as regular text, a bold "Online" was
 * given 2.779 em where it is drawn at 3.112, more than the space after it
 * makes up for, so the next word was drawn against it.
 *
 * The trade-off is documented in the README: boxes can be slightly wider
 * or narrower than a browser rendering of the same diagram.
 */

/** Advance widths as a fraction of the font size, keyed by character. */
const ADVANCE: Record<string, number> = Object.create(null) as Record<string, number>;
for (const c of '0123456789') {ADVANCE[c] = 0.556;}
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {ADVANCE[c] = 0.667;}
for (const c of 'abcdefghijklmnopqrstuvwxyz') {ADVANCE[c] = 0.556;}
for (const c of 'ilj') {ADVANCE[c] = 0.222;}
for (const c of 'mw') {ADVANCE[c] = 0.833;}
for (const c of ' !,.:;|') {ADVANCE[c] = 0.278;}
for (const c of '()[]{}') {ADVANCE[c] = 0.333;}
for (const c of '<=>+~') {ADVANCE[c] = 0.584;}
ADVANCE['-'] = 0.333;
ADVANCE['@'] = 1.015;
ADVANCE['M'] = 0.833;
ADVANCE['W'] = 0.944;

/**
 * Advance widths of the bold face, per mille of the font size, for U+0020
 * to U+007E in order: those of Helvetica Bold, which Arial Bold shares.
 */
const BOLD_PER_MILLE = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, //  !"#$%&'()
  389, 584, 278, 333, 278, 278, 556, 556, 556, 556, // *+,-./0123
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584, // 456789:;<=
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, // >?@ABCDEFG
  722, 278, 556, 722, 611, 833, 722, 778, 667, 778, // HIJKLMNOPQ
  722, 667, 611, 722, 667, 944, 667, 667, 611, 333, // RSTUVWXYZ[
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, // \]^_`abcde
  333, 611, 611, 278, 278, 556, 278, 889, 611, 611, // fghijklmno
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, // pqrstuvwxy
  500, 389, 280, 389, 584, // z{|}~
];

/** Advance widths of bold text as a fraction of the font size, keyed by character. */
const BOLD_ADVANCE: Record<string, number> = Object.create(null) as Record<string, number>;
BOLD_PER_MILLE.forEach((width, index) => {
  BOLD_ADVANCE[String.fromCharCode(0x20 + index)] = width / 1000;
});

/** Code points above this are treated as full-width (one em). */
const FULL_WIDTH_THRESHOLD = 0x2e80;

/** Fallback for Latin/asciiish characters missing from the table. */
const DEFAULT_ADVANCE = 0.556;

/** The same for bold text: the width of most bold lower-case letters. */
const DEFAULT_BOLD_ADVANCE = 0.611;

/**
 * The control characters an SVG cannot hold: all below U+0020 but tab,
 * line feed and carriage return. sanitizeSvg draws each as U+FFFD, so each
 * is measured as U+FFFD is, past the threshold: one em. The other
 * characters it replaces (U+FFFE, U+FFFF, unpaired surrogates) are past it
 * already.
 */
function isReplacedControl(codePoint: number): boolean {
  return codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d;
}

/** Measures the width of `text` at the given font size, in pixels, in the regular face or the bold one. */
export function measureTextWidth(text: string, fontSize: number, bold = false): number {
  const advances = bold ? BOLD_ADVANCE : ADVANCE;
  const fallback = bold ? DEFAULT_BOLD_ADVANCE : DEFAULT_ADVANCE;
  let width = 0;
  for (const ch of text) {
    const codePoint = ch.codePointAt(0) ?? 0;
    const advance = codePoint > FULL_WIDTH_THRESHOLD || isReplacedControl(codePoint) ? 1 : (advances[ch] ?? fallback);
    width += advance * fontSize;
  }
  return width;
}

/**
 * Whether the words a font is written with before its size ask for a bold
 * face: `bold`, as the engine writes it (`bold 16px sans-serif`), `bolder`,
 * or a weight of 600 and more.
 */
function asksForBold(beforeSize: string): boolean {
  return beforeSize.split(/\s+/).some((word) => word === 'bold' || word === 'bolder' || (/^\d+$/.test(word) && Number(word) >= 600));
}

export interface TextMetricsLike {
  width: number;
  actualBoundingBoxAscent: number;
  actualBoundingBoxDescent: number;
}

export interface Canvas2DContextStub {
  font: string;
  measureText(text: string): TextMetricsLike;
}

/**
 * Creates the minimal Canvas 2D context PlantUML needs: a `font` property
 * it assigns before measuring, and `measureText`. Of the font it reads the
 * size and the weight; a value without a size is left out whole, as a
 * canvas leaves out a font it cannot read.
 */
export function createCanvas2DContextStub(): Canvas2DContextStub {
  let fontSize = 14;
  let bold = false;

  return {
    set font(value: string) {
      const match = /(\d+(?:\.\d+)?)px/.exec(value);
      if (match?.[1] !== undefined) {
        fontSize = Number.parseFloat(match[1]);
        bold = asksForBold(value.slice(0, match.index));
      }
    },
    get font(): string {
      return `${bold ? 'bold ' : ''}${String(fontSize)}px sans-serif`;
    },
    measureText(text: string): TextMetricsLike {
      return {
        width: measureTextWidth(String(text), fontSize, bold),
        actualBoundingBoxAscent: fontSize * 0.75,
        actualBoundingBoxDescent: fontSize * 0.25,
      };
    },
  };
}
