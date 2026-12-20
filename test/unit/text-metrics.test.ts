import { describe, expect, it } from 'vitest';

import { createCanvas2DContextStub, measureTextWidth } from '../../src/worker/text-metrics';

describe('measureTextWidth', () => {
  it('scales with the font size', () => {
    const at14 = measureTextWidth('Hello', 14);
    const at28 = measureTextWidth('Hello', 28);
    expect(at28).toBeCloseTo(at14 * 2, 6);
  });

  it('treats CJK and kana as full-width', () => {
    // CJK fixture characters are required to exercise the full-width branch.
    expect(measureTextWidth('あ', 14)).toBe(14);
    expect(measureTextWidth('日本語ラベル', 14)).toBe(6 * 14);
  });

  it('gives narrow characters less width than wide ones', () => {
    expect(measureTextWidth('i', 14)).toBeLessThan(measureTextWidth('W', 14));
  });

  it('measures a control character the SVG cannot hold as the U+FFFD drawn in its place', () => {
    // sanitizeSvg replaces it, after the layout made room for it.
    expect(measureTextWidth('\ufffd', 14)).toBe(14);
    for (const control of ['\u0000', '\u0001', '\u000b', '\u000c', '\u001f']) {
      expect(measureTextWidth(control, 14)).toBe(14);
    }
    // Tab and the line breaks are left to the engine, and stay as they were.
    expect(measureTextWidth('\t', 14)).toBe(measureTextWidth('x', 14));
  });

  it('measures the empty string as zero', () => {
    expect(measureTextWidth('', 14)).toBe(0);
    expect(measureTextWidth('', 14, true)).toBe(0);
  });

  describe('bold text', () => {
    it('gives a bold word the width its bold letters are drawn at', () => {
      // O 778, n 611, l 278, i 278, n 611, e 556: 3.112 em, against the 2.779 em of the regular face.
      expect(measureTextWidth('Online', 16, true)).toBeCloseTo(3.112 * 16, 6);
      expect(measureTextWidth('Online', 16)).toBeCloseTo(2.779 * 16, 6);
      expect(measureTextWidth('Online', 16, false)).toBe(measureTextWidth('Online', 16));
    });

    it('takes each printable ASCII character at the width of the bold face', () => {
      const widths: Record<string, number> = {
        ' ': 0.278,
        "'": 0.238,
        '`': 0.333,
        '-': 0.333,
        '0': 0.556,
        '@': 0.975,
        I: 0.278,
        M: 0.833,
        W: 0.944,
        f: 0.333,
        i: 0.278,
        m: 0.889,
        r: 0.389,
        t: 0.333,
        z: 0.5,
        '|': 0.28,
        '~': 0.584,
      };
      for (const [character, width] of Object.entries(widths)) {
        expect(measureTextWidth(character, 1000, true), character).toBeCloseTo(width * 1000, 6);
      }
      // All 95 of them are in the table: none falls back.
      const ascii = Array.from({ length: 95 }, (_, index) => String.fromCharCode(0x20 + index)).join('');
      expect(measureTextWidth(ascii, 1000, true)).toBeCloseTo(52_367, 6);
    });

    it('scales with the font size', () => {
      expect(measureTextWidth('Hello', 28, true)).toBeCloseTo(measureTextWidth('Hello', 14, true) * 2, 6);
    });

    it('keeps full-width characters and replaced control characters at one em', () => {
      expect(measureTextWidth('日本語ラベル', 14, true)).toBe(6 * 14);
      expect(measureTextWidth('\u0001', 14, true)).toBe(14);
    });

    it('takes a character the table does not hold at the width of most bold lower-case letters', () => {
      expect(measureTextWidth('é', 1000, true)).toBeCloseTo(611, 6);
      expect(measureTextWidth('é', 1000)).toBeCloseTo(556, 6);
    });
  });
});

describe('createCanvas2DContextStub', () => {
  it('honours the font size assigned via the font property', () => {
    const context = createCanvas2DContextStub();

    context.font = 'normal 20px sans-serif';
    const at20 = context.measureText('abc');

    context.font = '10px sans-serif';
    const at10 = context.measureText('abc');

    expect(at20.width).toBeCloseTo(at10.width * 2, 6);
    expect(at20.actualBoundingBoxAscent).toBe(15);
    expect(at20.actualBoundingBoxDescent).toBe(5);
  });

  it('keeps the previous size when the font string has no pixel value', () => {
    const context = createCanvas2DContextStub();
    context.font = '18px serif';
    context.font = 'sans-serif';
    expect(context.font).toBe('18px sans-serif');
  });

  it('measures with the bold face when the font assigned is bold, as the engine writes it', () => {
    const context = createCanvas2DContextStub();

    context.font = 'bold 16px sans-serif';
    expect(context.measureText('Online').width).toBeCloseTo(3.112 * 16, 6);
    expect(context.font).toBe('bold 16px sans-serif');

    // The next font takes the place of the whole of the one before.
    context.font = 'normal 16px sans-serif';
    expect(context.measureText('Online').width).toBeCloseTo(2.779 * 16, 6);
    expect(context.font).toBe('16px sans-serif');
  });

  it('reads the weight before the size only, and a weight written as a number', () => {
    const context = createCanvas2DContextStub();

    context.font = 'normal 14px bold-looking-family';
    expect(context.measureText('Online').width).toBeCloseTo(2.779 * 14, 6);

    context.font = 'italic 700 14px sans-serif';
    expect(context.measureText('Online').width).toBeCloseTo(3.112 * 14, 6);

    context.font = '400 14px sans-serif';
    expect(context.measureText('Online').width).toBeCloseTo(2.779 * 14, 6);
  });

  it('keeps the weight with the size when the font string has no pixel value', () => {
    const context = createCanvas2DContextStub();
    context.font = 'bold 18px serif';
    context.font = 'sans-serif';
    expect(context.font).toBe('bold 18px sans-serif');
    expect(context.measureText('Online').width).toBeCloseTo(3.112 * 18, 6);
  });

  it('gives bold text the same height as regular text', () => {
    const context = createCanvas2DContextStub();
    context.font = 'bold 20px sans-serif';
    const bold = context.measureText('abc');
    expect(bold.actualBoundingBoxAscent).toBe(15);
    expect(bold.actualBoundingBoxDescent).toBe(5);
  });
});
