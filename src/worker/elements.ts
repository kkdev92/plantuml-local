import type { DrawnElement, DrawnElements } from '../core/types';
import { measureTextWidth } from './text-metrics';

/**
 * Where the engine drew what it names a line of the source for.
 *
 * The engine tags what it draws: an element with `data-qualified-name` and
 * `data-source-line`, a link or a message with the two elements it joins.
 * The sanitiser takes all of it out of the SVG, which is shared with people
 * who were never meant to see the source (sanitize.ts). Read here first, it
 * goes to the extension next to the SVG and never in it, so that a place in
 * the drawing can be answered with a line.
 *
 * Nothing is laid out to find where something is: its shapes say so. A
 * rectangle, a circle, a line, a polygon and a path are where their numbers
 * put them, the control points of a curve included, which makes a curve's
 * place no smaller than it is; a text is as wide as the engine was told it
 * is (text-metrics.ts), from 0.75 em above its baseline to 0.25 em below. A
 * shape under a `transform`, or inside an `<svg>` or a definition of its
 * own, is not where its numbers say, and is left out.
 *
 * An element with a name is one rectangle around its shapes. A link or a
 * message is a rectangle for each of its shapes, and each of its lines a row
 * of small ones along it: one rectangle around a slanted line would take in
 * everything beside the line.
 *
 * The worker reads the SVG as text, tag by tag. The attributes are
 * the engine's own writing, and what does not read as
 * expected only leaves an element out.
 */

/** The most elements read from one drawing; those after are left out. */
const MAX_ELEMENTS = 5000;
/** The most rectangles in all: once reached, no further element is read. */
const MAX_BOXES = 60_000;
/** The most texts kept of one element, and the most characters of each. */
const MAX_TEXTS = 8;
const MAX_TEXT_LENGTH = 120;
/** The most a piece of a slanted line measures across its shorter side, in the units of the drawing. */
const PIECE = 12;
/** The most pieces one curve is cut into. */
const MAX_CURVE_PIECES = 24;

/** Elements whose content is not drawn where its numbers say. */
const ELSEWHERE = new Set(['svg', 'defs', 'clipPath', 'mask', 'pattern', 'marker', 'symbol', 'foreignObject']);

type Point = readonly [number, number];

/** A shape as drawn: the rectangle around it, and the lines it is made of when it is a line. */
interface Shape {
  left: number;
  top: number;
  right: number;
  bottom: number;
  lines?: readonly (readonly Point[])[];
}

/** What is being read of an element whose tag is open. */
interface Collector {
  line: number;
  kind: string;
  name: string | null;
  uid: string | null;
  ends: readonly [string, string] | null;
  texts: string[];
  /** The rectangles of a link or a message. */
  boxes: number[];
  /** The rectangle around the shapes of anything else, once it has one. */
  around: Shape | null;
}

/** A `<text>` whose content is being read. */
interface OpenText {
  /** How many elements were open once it was. */
  level: number;
  x: number;
  y: number;
  size: number;
  bold: boolean;
  anchor: string;
  content: string;
}

const ATTRIBUTE = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const PATH_TOKEN = /([MLHVCSQTAZmlhvcsqtaz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
/** How many numbers each path command takes. */
const PATH_ARITY: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

const ENTITY = /&(?:(lt|gt|amp|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;
const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.includes('&')
    ? text.replace(ENTITY, (whole, named?: string, decimal?: string, hex?: string) => {
        if (named !== undefined) {
          return NAMED[named] ?? whole;
        }
        const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex ?? '', 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      })
    : text;
}

function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of tag.matchAll(ATTRIBUTE)) {
    attributes.set(match[1] ?? '', match[2] ?? match[3] ?? '');
  }
  return attributes;
}

function numbersOf(text: string): number[] {
  return (text.match(NUMBER) ?? []).map(Number);
}

/** Where the tag that starts before `from` ends: its `>`, which a quoted value can hold too. */
function tagEnd(svg: string, from: number): number {
  let quote = '';
  for (let at = from; at < svg.length; at++) {
    const char = svg[at];
    if (quote !== '') {
      if (char === quote) {
        quote = '';
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return at;
    }
  }
  return -1;
}

function shapeOf(points: readonly Point[], lines?: readonly (readonly Point[])[]): Shape | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  if (![left, top, right, bottom].every(Number.isFinite)) {
    return null;
  }
  return lines === undefined ? { left, top, right, bottom } : { left, top, right, bottom, lines };
}

/** The points of a curve from `from`, by its control points `controls` and its end `to`, as many as its length asks for. */
function curve(from: Point, controls: readonly Point[], to: Point): Point[] {
  const through = [from, ...controls, to];
  let length = 0;
  for (let index = 1; index < through.length; index++) {
    const [ax, ay] = through[index - 1] as Point;
    const [bx, by] = through[index] as Point;
    length += Math.hypot(bx - ax, by - ay);
  }
  const pieces = Math.min(MAX_CURVE_PIECES, Math.max(1, Math.ceil(length / PIECE)));
  const points: Point[] = [];
  for (let piece = 1; piece <= pieces; piece++) {
    // De Casteljau's construction, for two control points or one.
    let level: Point[] = through;
    const t = piece / pieces;
    while (level.length > 1) {
      const next: Point[] = [];
      for (let index = 1; index < level.length; index++) {
        const [ax, ay] = level[index - 1] as Point;
        const [bx, by] = level[index] as Point;
        next.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      }
      level = next;
    }
    points.push(level[0] as Point);
  }
  return points;
}

/**
 * A path as drawn: the lines it is made of, each curve as the points along
 * it, and every point it names for the rectangle around it. An arc is taken
 * for the line to where it ends: the engine draws rounded corners with
 * them, which end on the rectangle they round.
 */
function pathOf(d: string): Shape | null {
  const named: Point[] = [];
  const lines: Point[][] = [];
  let line: Point[] = [];
  let command = '';
  let relative = false;
  let numbers: number[] = [];
  let at: Point = [0, 0];
  let start: Point = [0, 0];
  /** The last control point of the curve before, which S and T mirror. */
  let control: Point | null = null;
  let before = '';

  const to = (point: Point, through?: readonly Point[]): void => {
    if (line.length === 0) {
      line.push(at);
      named.push(at);
    }
    if (through === undefined) {
      line.push(point);
    } else {
      line.push(...curve(at, through, point));
      named.push(...through);
    }
    named.push(point);
    at = point;
  };
  const apply = (): void => {
    const [ox, oy] = relative ? at : [0, 0];
    const point = (index: number): Point => [(numbers[index] ?? 0) + ox, (numbers[index + 1] ?? 0) + oy];
    const mirrored = (kinds: string): Point =>
      control !== null && kinds.includes(before) ? [2 * at[0] - control[0], 2 * at[1] - control[1]] : at;
    let last: Point | null = null;
    switch (command) {
      case 'M':
        if (line.length > 1) {
          lines.push(line);
        }
        line = [];
        at = point(0);
        start = at;
        // The pairs after the first are lines.
        command = 'L';
        break;
      case 'L':
      case 'T':
        if (command === 'T') {
          last = mirrored('QT');
          to(point(0), [last]);
        } else {
          to(point(0));
        }
        break;
      case 'H':
        to([(numbers[0] ?? 0) + ox, at[1]]);
        break;
      case 'V':
        to([at[0], (numbers[0] ?? 0) + oy]);
        break;
      case 'C':
        last = point(2);
        to(point(4), [point(0), last]);
        break;
      case 'S':
        last = point(0);
        to(point(2), [mirrored('CS'), last]);
        break;
      case 'Q':
        last = point(0);
        to(point(2), [last]);
        break;
      case 'A':
        to(point(5));
        break;
      default:
        break;
    }
    control = last;
    before = command;
    numbers = [];
  };

  for (const token of d.matchAll(PATH_TOKEN)) {
    if (token[1] !== undefined) {
      command = token[1].toUpperCase();
      relative = token[1] !== command;
      numbers = [];
      if (command === 'Z') {
        to(start);
        control = null;
        before = 'Z';
      }
    } else if (command !== '' && command !== 'Z') {
      numbers.push(Number(token[2]));
      if (numbers.length === PATH_ARITY[command]) {
        apply();
      }
    }
  }
  if (line.length > 1) {
    lines.push(line);
  }
  return shapeOf(named, lines);
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** The rectangles along `line`, moved by (-`dx`, -`dy`), none wider than a piece across its shorter side. */
function alongLine(line: readonly Point[], into: number[], dx: number, dy: number): void {
  for (let index = 1; index < line.length; index++) {
    const [ax, ay] = line[index - 1] as Point;
    const [bx, by] = line[index] as Point;
    const pieces = Math.max(1, Math.ceil(Math.min(Math.abs(bx - ax), Math.abs(by - ay)) / PIECE));
    for (let piece = 0; piece < pieces; piece++) {
      const fromX = ax + ((bx - ax) * piece) / pieces;
      const fromY = ay + ((by - ay) * piece) / pieces;
      const toX = ax + ((bx - ax) * (piece + 1)) / pieces;
      const toY = ay + ((by - ay) * (piece + 1)) / pieces;
      into.push(
        round(Math.min(fromX, toX) - dx),
        round(Math.min(fromY, toY) - dy),
        round(Math.abs(toX - fromX)),
        round(Math.abs(toY - fromY))
      );
    }
  }
}

/** The size an `<svg>` gives its content: its `viewBox`, or else its width and height. */
function sizeOf(attributes: ReadonlyMap<string, string>): { left: number; top: number; width: number; height: number } | null {
  const box = numbersOf(attributes.get('viewBox') ?? '');
  const [left, top, width, height] =
    box.length === 4 ? box : [0, 0, Number.parseFloat(attributes.get('width') ?? ''), Number.parseFloat(attributes.get('height') ?? '')];
  return left !== undefined && top !== undefined && width !== undefined && height !== undefined &&
    [left, top, width, height].every(Number.isFinite) && width > 0 && height > 0
    ? { left, top, width, height }
    : null;
}

/**
 * What `svg`, as the engine wrote it, draws that it names a line for, and
 * where. Undefined for a drawing with nothing of the kind.
 */
export function drawnElements(svg: string): DrawnElements | undefined {
  let size: ReturnType<typeof sizeOf> = null;
  let rooted = false;
  const found: Collector[] = [];
  /** Each element open, with what it collects and whether its content is drawn elsewhere. */
  const open: { collector: Collector | null; elsewhere: boolean }[] = [];
  const collecting: Collector[] = [];
  let elsewhere = 0;
  let text: OpenText | null = null;
  let boxes = 0;

  const take = (shape: Shape | null): void => {
    if (shape === null) {
      return;
    }
    for (const collector of collecting) {
      if (collector.ends === null) {
        const around = collector.around;
        collector.around =
          around === null
            ? { left: shape.left, top: shape.top, right: shape.right, bottom: shape.bottom }
            : {
                left: Math.min(around.left, shape.left),
                top: Math.min(around.top, shape.top),
                right: Math.max(around.right, shape.right),
                bottom: Math.max(around.bottom, shape.bottom),
              };
      } else if (boxes < MAX_BOXES && size !== null) {
        const before = collector.boxes.length;
        if (shape.lines === undefined) {
          collector.boxes.push(
            round(shape.left - size.left),
            round(shape.top - size.top),
            round(shape.right - shape.left),
            round(shape.bottom - shape.top)
          );
        } else {
          for (const line of shape.lines) {
            alongLine(line, collector.boxes, size.left, size.top);
          }
        }
        boxes += (collector.boxes.length - before) / 4;
      }
    }
  };

  const closeText = (): void => {
    if (text === null) {
      return;
    }
    const content = decode(text.content);
    const width = measureTextWidth(content, text.size, text.bold);
    const left = text.anchor === 'middle' ? text.x - width / 2 : text.anchor === 'end' ? text.x - width : text.x;
    take({ left, top: text.y - 0.75 * text.size, right: left + width, bottom: text.y + 0.25 * text.size });
    const shown = content.trim();
    if (shown !== '') {
      for (const collector of collecting) {
        if (collector.texts.length < MAX_TEXTS) {
          collector.texts.push(shown.slice(0, MAX_TEXT_LENGTH));
        }
      }
    }
    text = null;
  };

  let at = 0;
  while (at < svg.length) {
    const start = svg.indexOf('<', at);
    if (text !== null && start !== at) {
      text.content += svg.slice(at, start === -1 ? svg.length : start);
    }
    if (start === -1) {
      break;
    }
    // What is not an element: a comment, a processing instruction (the
    // engine ends the SVG with the source in one), a declaration.
    const skipped = svg.startsWith('<!--', start) ? '-->' : svg.startsWith('<?', start) ? '?>' : svg.startsWith('<![CDATA[', start) ? ']]>' : svg.startsWith('<!', start) ? '>' : null;
    if (skipped !== null) {
      const end = svg.indexOf(skipped, start + 2);
      at = end === -1 ? svg.length : end + skipped.length;
      continue;
    }
    const end = tagEnd(svg, start + 1);
    if (end === -1) {
      break;
    }
    const tag = svg.slice(start + 1, end);
    at = end + 1;

    if (tag.startsWith('/')) {
      const closed = open.pop();
      if (text !== null && open.length < text.level) {
        closeText();
      }
      if (closed !== undefined && closed.elsewhere) {
        elsewhere--;
      }
      if (closed !== undefined && closed.collector !== null) {
        collecting.pop();
      }
      continue;
    }

    const selfClosing = tag.endsWith('/');
    const name = (/^[^\s/]+/.exec(tag)?.[0] ?? '').replace(/^.*:/, '');
    if (!rooted) {
      // The root: what gives the drawing its size.
      rooted = true;
      if (name !== 'svg') {
        return undefined;
      }
      size = sizeOf(attributesOf(tag));
      if (size === null) {
        return undefined;
      }
      if (!selfClosing) {
        open.push({ collector: null, elsewhere: false });
      }
      continue;
    }

    const moved = ELSEWHERE.has(name) || tag.includes('transform');
    let collector: Collector | null = null;
    if (tag.includes('data-source-line') && !selfClosing && elsewhere === 0 && !moved && found.length < MAX_ELEMENTS && boxes < MAX_BOXES) {
      const attributes = attributesOf(tag);
      const line = attributes.get('data-source-line') ?? '';
      if (/^\d{1,9}$/.test(line)) {
        const first = attributes.get('data-entity-1');
        const second = attributes.get('data-entity-2');
        collector = {
          line: Number(line),
          kind: (attributes.get('class') ?? '').slice(0, 60),
          name: attributes.get('data-qualified-name') ?? null,
          uid: attributes.get('data-entity-uid') ?? attributes.get('id') ?? null,
          ends: first !== undefined && second !== undefined ? [first, second] : null,
          texts: [],
          boxes: [],
          around: null,
        };
        found.push(collector);
      }
    } else if (collecting.length > 0 && elsewhere === 0 && !moved && size !== null) {
      const attributes = attributesOf(tag);
      const number = (key: string): number => Number.parseFloat(attributes.get(key) ?? '0') || 0;
      switch (name) {
        case 'rect':
        case 'image':
          take(shapeOf([[number('x'), number('y')], [number('x') + number('width'), number('y') + number('height')]]));
          break;
        case 'circle':
          take(shapeOf([[number('cx') - number('r'), number('cy') - number('r')], [number('cx') + number('r'), number('cy') + number('r')]]));
          break;
        case 'ellipse':
          take(shapeOf([[number('cx') - number('rx'), number('cy') - number('ry')], [number('cx') + number('rx'), number('cy') + number('ry')]]));
          break;
        case 'line': {
          const line: Point[] = [[number('x1'), number('y1')], [number('x2'), number('y2')]];
          take(shapeOf(line, [line]));
          break;
        }
        case 'polygon':
        case 'polyline': {
          const values = numbersOf(attributes.get('points') ?? '');
          const points: Point[] = [];
          for (let index = 0; index + 1 < values.length; index += 2) {
            points.push([values[index] as number, values[index + 1] as number]);
          }
          // An arrow head is a polygon; only a polyline is a line.
          take(name === 'polyline' ? shapeOf(points, [points]) : shapeOf(points));
          break;
        }
        case 'path':
          take(pathOf(attributes.get('d') ?? ''));
          break;
        case 'text':
          if (!selfClosing && text === null) {
            const weight = attributes.get('font-weight') ?? '';
            text = {
              level: open.length + 1,
              x: number('x'),
              y: number('y'),
              size: Number.parseFloat(attributes.get('font-size') ?? '') || 14,
              bold: weight === 'bold' || weight === 'bolder' || Number(weight) >= 600,
              anchor: attributes.get('text-anchor') ?? 'start',
              content: '',
            };
          }
          break;
        default:
          break;
      }
    }

    if (!selfClosing) {
      open.push({ collector, elsewhere: moved });
      if (moved) {
        elsewhere++;
      }
      if (collector !== null) {
        collecting.push(collector);
      }
    }
  }

  if (size === null) {
    return undefined;
  }
  const { left, top, width, height } = size;
  const elements: DrawnElement[] = [];
  for (const { around, boxes: along, ...element } of found) {
    const drawn =
      element.ends !== null
        ? along
        : around === null
          ? []
          : [round(around.left - left), round(around.top - top), round(around.right - around.left), round(around.bottom - around.top)];
    if (drawn.length > 0) {
      elements.push({ ...element, boxes: drawn });
    }
  }
  return elements.length === 0 ? undefined : { width, height, elements };
}
