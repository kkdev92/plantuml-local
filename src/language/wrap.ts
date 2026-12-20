/** Decide whether a single selection consists of whole sequence messages.
 * Keep document coordinates throughout so the edit preserves indentation. */
import { splitLines } from '../core/lines';
import type { PlantUmlBlock } from '../document/blocks';
import { diagramAt } from './completion';
import { diagramKind, inBodies } from './diagram-kind';
import { protect } from './protected';

interface Point {
  line: number;
  character: number;
}

export interface MessageGroup {
  first: number;
  last: number;
  indent: string;
  lines: string[];
}

// Keep the initial set to simple participant names and ordinary message
// arrows. Do not move group boundaries, directives or a note's contents.
const MESSAGE = /^\s*[\p{L}\p{N}_.]+[ \t]*(?:-+>>?|<<?-+)[ \t]*[\p{L}\p{N}_.]+[ \t]*(?::.*)?$/u;

export function selectedMessages(
  text: string,
  blocks: readonly PlantUmlBlock[],
  start: Point,
  end: Point
): MessageGroup | null {
  const first = start.line;
  // A line selection often ends at the start of the following line.
  const last = end.line - Number(end.character === 0);
  const block = blocks.find((item) => item.openLine < first && last < item.closeLine);
  if (block?.closed !== true || block.container !== '' || last < first || first < block.sourceLine) {
    return null;
  }
  const diagram = diagramAt(block.source, first - block.sourceLine, true);
  if (!diagram || diagram.open !== 'uml' || last >= block.sourceLine + diagram.to) {
    return null;
  }
  const from = block.sourceLine + diagram.from;
  const all = splitLines(text);
  const body = all.slice(from, block.sourceLine + diagram.to);
  const code = protect(body, false);
  if (diagramKind(code) !== 'sequence') {
    return null;
  }
  const nested = inBodies(code);
  const lines = all.slice(first, last + 1);
  const indent = /^[ \t]*/.exec(lines[0] ?? '')?.[0] ?? '';
  if (start.character > indent.length || (end.character > 0 && lines.at(-1)?.slice(end.character).trim() !== '')) {
    return null;
  }
  for (const [offset, line] of lines.entries()) {
    const index = first + offset - from;
    const part = code[index];
    if (!part || part.whole || nested[index] !== false || !MESSAGE.test(part.code) || !line.startsWith(indent)) {
      return null;
    }
  }
  return { first, last, indent, lines };
}
