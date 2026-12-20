import { describe, expect, it } from 'vitest';

import { drawnElements } from '../../src/worker/elements';
import { measureTextWidth } from '../../src/worker/text-metrics';

const WRAP = (inner: string, root = 'viewBox="0 0 400 300" width="400" height="300"'): string =>
  `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" version="1.1" ${root}><defs/><g>${inner}</g></svg>`;

/** The rectangles of `boxes`, four numbers each. */
function rectangles(boxes: readonly number[]): number[][] {
  const out: number[][] = [];
  for (let at = 0; at < boxes.length; at += 4) {
    out.push(boxes.slice(at, at + 4));
  }
  return out;
}

describe('drawnElements', () => {
  it('reads an element with a name as one rectangle around its shapes, with its line and its texts', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="entity" data-qualified-name="Order" id="ent0002" data-source-line="3">' +
          '<rect x="10" y="20" width="80" height="40" fill="#F1F1F1"/>' +
          '<circle cx="25" cy="36" r="11"/>' +
          '<text x="40" y="41" font-size="14">Order</text>' +
          '<line x1="11" y1="52" x2="89" y2="52"/>' +
          '<ellipse cx="50" cy="70" rx="45" ry="4"/>' +
          '</g>'
      )
    );

    expect(drawn).toEqual({
      width: 400,
      height: 300,
      elements: [
        { line: 3, kind: 'entity', name: 'Order', uid: 'ent0002', ends: null, texts: ['Order'], boxes: [5, 20, 90, 54] },
      ],
    });
  });

  it('takes a text for as wide as the engine was told it is, from where its anchor puts it', () => {
    const text = (attributes: string, content: string): number[] => {
      const drawn = drawnElements(WRAP(`<g class="title" data-source-line="1"><text x="100" y="50" ${attributes}>${content}</text></g>`));
      return [...(drawn?.elements[0]?.boxes ?? [])];
    };
    const width = measureTextWidth('Orders', 20);

    expect(text('font-size="20"', 'Orders')).toEqual([100, 35, Math.round(width * 100) / 100, 20]);
    expect(text('font-size="20" text-anchor="middle"', 'Orders')[0]).toBeCloseTo(100 - width / 2, 2);
    expect(text('font-size="20" text-anchor="end"', 'Orders')[0]).toBeCloseTo(100 - width, 2);
    // Bold letters are wider, and a full-width character is one em.
    expect(text('font-size="20" font-weight="bold"', 'Orders')[2]).toBeCloseTo(measureTextWidth('Orders', 20, true), 2);
    expect(text('font-size="20" font-weight="700"', 'Orders')[2]).toBeCloseTo(measureTextWidth('Orders', 20, true), 2);
    expect(text('font-size="10"', '注文')[2]).toBe(20);
    // Written as the SVG writes it, measured as it is drawn.
    expect(text('font-size="20"', 'a &lt; b &amp; c &#x3042;')[2]).toBeCloseTo(measureTextWidth('a < b & c あ', 20), 2);
    // Without a size of its own, the engine's 14.
    expect(text('', 'x')[3]).toBe(14);
  });

  it('keeps the first texts of an element, each cut short, and not a tooltip', () => {
    const texts = Array.from({ length: 10 }, (_, index) => `<text x="0" y="${String(index * 10)}" font-size="10">t${String(index)}</text>`).join('');
    const drawn = drawnElements(
      WRAP(
        `<g class="entity" data-qualified-name="A" id="e1" data-source-line="0"><title>a tooltip</title>${texts}` +
          `<text x="0" y="200" font-size="10">${'x'.repeat(300)}</text><text x="0" y="210" font-size="10">   </text></g>`
      )
    );

    expect(drawn?.elements[0]?.texts).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']);

    const long = drawnElements(WRAP(`<g class="title" data-source-line="0"><text x="0" y="10" font-size="10">${'x'.repeat(300)}</text></g>`));
    expect(long?.elements[0]?.texts).toEqual(['x'.repeat(120)]);
  });

  it('reads a link as a rectangle for each shape, and a slanted line as a row of small ones', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="entity" data-qualified-name="A" id="ent1" data-source-line="1"><rect x="0" y="0" width="10" height="10"/></g>' +
          '<g class="link" data-entity-1="ent1" data-entity-2="ent2" id="lnk3" data-source-line="7" data-link-type="dependency">' +
          '<line x1="100" y1="100" x2="160" y2="130"/>' +
          '<polygon points="160,130 152,128 154,124"/>' +
          '<text x="120" y="90" font-size="10">uses</text>' +
          '<line x1="10" y1="200" x2="300" y2="200"/>' +
          '</g>'
      )
    );
    const link = drawn?.elements[1];

    expect(link).toMatchObject({ line: 7, kind: 'link', name: null, uid: 'lnk3', ends: ['ent1', 'ent2'], texts: ['uses'] });
    expect(rectangles(link?.boxes ?? [])).toEqual([
      // 30 down over 60 across: three pieces, 10 across the shorter side each.
      [100, 100, 20, 10],
      [120, 110, 20, 10],
      [140, 120, 20, 10],
      // The arrow head.
      [152, 124, 8, 6],
      // The label.
      [120, 82.5, Math.round(measureTextWidth('uses', 10) * 100) / 100, 10],
      // A level line is one, however long.
      [10, 200, 290, 0],
    ]);
  });

  it('follows a curve, so that what lies beside a link is not taken for it', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="link" data-entity-1="a" data-entity-2="b" id="l1" data-source-line="2">' +
          '<path d="M100,100 C100,200 300,200 300,100" fill="none"/></g>'
      )
    );
    const pieces = rectangles(drawn?.elements[0]?.boxes ?? []);

    // The curve dips to y = 175 half-way; its control points, at 200, are not on it.
    expect(Math.max(...pieces.map(([, top = 0, , height = 0]) => top + height))).toBeCloseTo(175, 1);
    expect(Math.min(...pieces.map(([left = 0]) => left))).toBe(100);
    expect(Math.max(...pieces.map(([left = 0, , width = 0]) => left + width))).toBe(300);
    // No piece measures more than 12 across its shorter side, and none takes in the middle of the arch.
    expect(pieces.every(([, , width = 0, height = 0]) => Math.min(width, height) <= 12.01)).toBe(true);
    expect(pieces.some(([left = 0, top = 0, width = 0, height = 0]) => left < 200 && left + width > 200 && top < 120 && top + height > 120)).toBe(false);
  });

  it('reads the commands of a path, relative ones too', () => {
    const around = (d: string): number[] => {
      const drawn = drawnElements(WRAP(`<g class="entity" data-qualified-name="A" id="e" data-source-line="0"><path d="${d}"/></g>`));
      return [...(drawn?.elements[0]?.boxes ?? [])];
    };

    expect(around('M10,10 L50,10 L50,30 Z')).toEqual([10, 10, 40, 20]);
    expect(around('M10,10 H50 V30 H10 Z')).toEqual([10, 10, 40, 20]);
    expect(around('m10,10 h40 v20 h-40 z')).toEqual([10, 10, 40, 20]);
    expect(around('M10 10 20 10 20 40')).toEqual([10, 10, 10, 30]);
    expect(around('m10,10 l10,0 l0,30')).toEqual([10, 10, 10, 30]);
    // A curve's control points count for the rectangle around an element.
    expect(around('M0,0 C0,50 100,50 100,0')).toEqual([0, 0, 100, 50]);
    expect(around('M0,0 Q50,80 100,0')).toEqual([0, 0, 100, 80]);
    expect(around('M0,0 Q50,80 100,0 T200,0')).toEqual([0, -80, 200, 160]);
    expect(around('M0,0 C0,50 100,50 100,0 S200,-50 200,0')).toEqual([0, -50, 200, 100]);
    // A rounded corner ends on the rectangle it rounds.
    expect(around('M12,10 L88,10 A2,2 0 0 1 90,12 L90,48 A2,2 0 0 1 88,50 L12,50 A2,2 0 0 1 10,48 L10,12 A2,2 0 0 1 12,10')).toEqual([10, 10, 80, 40]);
    expect(around('M1e1,1.5e1 L.5,-.5')).toEqual([0.5, -0.5, 9.5, 15.5]);
  });

  it('counts the shapes of an element inside another for both', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="cluster" data-qualified-name="shop" id="c1" data-source-line="1">' +
          '<rect x="10" y="10" width="200" height="100"/>' +
          '<g class="entity" data-qualified-name="shop.web" id="e2" data-source-line="2"><rect x="30" y="40" width="60" height="30"/><text x="35" y="60" font-size="10">web</text></g>' +
          '</g>'
      )
    );

    expect(drawn?.elements.map(({ name, boxes, texts }) => ({ name, boxes, texts }))).toEqual([
      { name: 'shop', boxes: [10, 10, 200, 100], texts: ['web'] },
      { name: 'shop.web', boxes: [30, 40, 60, 30], texts: ['web'] },
    ]);
  });

  it('gives the size and the places in the units of the view box', () => {
    const drawn = drawnElements(
      WRAP('<g class="entity" data-qualified-name="A" id="e" data-source-line="0"><rect x="15" y="30" width="20" height="10"/></g>', 'viewBox="5 10 89 232" width="133.5" height="348"')
    );

    expect(drawn).toMatchObject({ width: 89, height: 232, elements: [{ boxes: [10, 20, 20, 10] }] });

    const sized = drawnElements(WRAP('<g class="title" data-source-line="0"><rect x="1" y="2" width="3" height="4"/></g>', 'width="120px" height="80px"'));
    expect(sized).toMatchObject({ width: 120, height: 80, elements: [{ boxes: [1, 2, 3, 4] }] });
  });

  it('leaves out a shape that is not drawn where its numbers say', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="entity" data-qualified-name="A" id="e1" data-source-line="1">' +
          '<rect x="10" y="10" width="20" height="20"/>' +
          '<rect x="0" y="0" width="300" height="300" transform="scale(0.1)"/>' +
          '<g transform="translate(100,100)"><rect x="0" y="0" width="50" height="50"/><text x="0" y="0" font-size="10">moved</text></g>' +
          '<svg x="200" y="200" viewBox="0 0 10 10"><rect x="0" y="0" width="10" height="10"/></svg>' +
          '<defs><rect x="0" y="0" width="400" height="400"/></defs>' +
          '<clipPath id="c"><rect x="0" y="0" width="400" height="400"/></clipPath>' +
          '</g>' +
          '<g transform="rotate(90)"><g class="entity" data-qualified-name="B" id="e2" data-source-line="2"><rect x="0" y="0" width="5" height="5"/></g></g>' +
          '<g class="entity" data-qualified-name="C" id="e3" data-source-line="3" transform="scale(2)"><rect x="0" y="0" width="5" height="5"/></g>'
      )
    );

    expect(drawn?.elements).toEqual([
      { line: 1, kind: 'entity', name: 'A', uid: 'e1', ends: null, texts: [], boxes: [10, 10, 20, 20] },
    ]);
  });

  it('leaves out what has no shape, and what names no line', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="message" data-entity-1="p1" data-entity-2="p2" id="msg1" data-source-line="5"/>' +
          '<g class="entity" data-qualified-name="Empty" id="e0" data-source-line="1"></g>' +
          '<g class="entity" data-qualified-name="NoLine" id="e1"><rect x="0" y="0" width="5" height="5"/></g>' +
          '<g class="entity" data-qualified-name="Odd" id="e2" data-source-line="-1"><rect x="0" y="0" width="5" height="5"/></g>' +
          '<g class="message" data-entity-1="p1" data-entity-2="p2" id="msg1" data-source-line="5"><line x1="0" y1="9" x2="50" y2="9"/></g>' +
          '<rect x="0" y="0" width="400" height="300"/>'
      )
    );

    expect(drawn?.elements).toEqual([
      { line: 5, kind: 'message', name: null, uid: 'msg1', ends: ['p1', 'p2'], texts: [], boxes: [0, 9, 50, 0] },
    ]);
  });

  it('names a participant by what its messages name it by', () => {
    const drawn = drawnElements(
      WRAP(
        '<g class="participant participant-head" data-qualified-name=".." data-entity-uid="part1" id="part1-head" data-source-line="1">' +
          '<rect x="5" y="5" width="40" height="30"/><text x="12" y="25" font-size="14">窓口</text></g>' +
          '<g class="participant-lifeline" data-qualified-name=".." data-entity-uid="part1" id="part1-lifeline" data-source-line="1">' +
          '<g><title>窓口</title><rect x="21" y="36" width="8" height="200" fill="#000000" fill-opacity="0"/><line x1="25" y1="36" x2="25" y2="236"/></g></g>'
      )
    );

    expect(drawn?.elements).toEqual([
      { line: 1, kind: 'participant participant-head', name: '..', uid: 'part1', ends: null, texts: ['窓口'], boxes: [5, 5, 40, 30] },
      { line: 1, kind: 'participant-lifeline', name: '..', uid: 'part1', ends: null, texts: [], boxes: [21, 36, 8, 200] },
    ]);
  });

  it('reads past what is not an element, and a tag whose value holds its closing character', () => {
    const drawn = drawnElements(
      '<?xml version="1.0"?><!-- <g class="entity" data-qualified-name="No" id="x" data-source-line="9"><rect x="0" y="0" width="1" height="1"/></g> -->' +
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
        '<g class="entity" data-qualified-name="A" id="e1" data-source-line="1"><a title="a > b"><rect x="1" y="2" width="3" height="4"/></a>' +
        "<text x='10' y='20' font-size='10'>one</text><!-- <rect x=\"0\" y=\"0\" width=\"99\" height=\"99\"/> --></g>" +
        '<?plantuml-src <g class="entity" data-qualified-name="No" id="y" data-source-line="9"><rect x="0" y="0" width="1" height="1"/></g>?></svg>'
    );

    expect(drawn?.elements.map(({ name, texts }) => ({ name, texts }))).toEqual([{ name: 'A', texts: ['one'] }]);
    expect(drawn?.elements[0]?.boxes.slice(0, 2)).toEqual([1, 2]);
  });

  it('is undefined for a drawing that names no line, and for what is no drawing', () => {
    expect(drawnElements(WRAP('<rect x="0" y="0" width="10" height="10"/><text x="0" y="10">words</text>'))).toBeUndefined();
    expect(drawnElements('<html><g class="entity" data-qualified-name="A" data-source-line="1"><rect width="1" height="1"/></g></html>')).toBeUndefined();
    expect(drawnElements(WRAP('<g class="title" data-source-line="1"><rect x="0" y="0" width="1" height="1"/></g>', ''))).toBeUndefined();
    expect(drawnElements(WRAP('<g class="title" data-source-line="1"><rect x="0" y="0" width="1" height="1"/></g>', 'viewBox="0 0 0 10"'))).toBeUndefined();
    expect(drawnElements('')).toBeUndefined();
    expect(drawnElements('<svg viewBox="0 0 10 10"><g class="title" data-source-line="1"><rect x="0" y="0" width="1" height="1"')).toBeUndefined();
  });

  it('stops at five thousand elements', () => {
    const groups = Array.from(
      { length: 5003 },
      (_, index) => `<g class="entity" data-qualified-name="E${String(index)}" id="e${String(index)}" data-source-line="${String(index)}"><rect x="0" y="0" width="1" height="1"/></g>`
    ).join('');
    const drawn = drawnElements(WRAP(groups));

    expect(drawn?.elements).toHaveLength(5000);
    expect(drawn?.elements.at(-1)?.name).toBe('E4999');
  });
});
