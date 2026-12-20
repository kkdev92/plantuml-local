import { diagramShape } from '../core/shape';
import type { DiagramCalls } from '../core/types';
import { calledElements, calledLinks, procedureCalls, startsCalls } from './called-elements';
import { diagramLinesAt, readDiagram } from './macro-help';
import { diagramReading, pastAnalysisLimits, type MacroSources } from './macros';

/**
 * What the calls of `source`, the text of one diagram as the engine is
 * given it, declare, link and make, by its lines counted from 0, for the preview
 * to lead from what the drawing shows to the line that writes it
 * (src/viewer/element-lines.ts): the engine names a line of the library or
 * of the procedure for what a call draws, not the line of the call.
 *
 * `sources` is asked for where to read the definitions only once a line
 * starts with a call. Null for none to tell: no line starts with a call,
 * the text is larger than what the background reads, the diagram is data,
 * or the reading was cancelled.
 */
export async function diagramCalls(source: string, sources: () => Promise<MacroSources>): Promise<DiagramCalls | null> {
  const shape = diagramShape(source);
  if (shape.kind !== 'drawable' || pastAnalysisLimits(source)) {
    return null;
  }
  // The lines after the start line; without one, every line, as the engine
  // draws them.
  const start = shape.startLine;
  const found = diagramLinesAt(source, start === null ? 0 : start + 1, { bare: start === null, first: 0 });
  if (found === null) {
    return null;
  }
  const read = readDiagram(found.diagram);
  if (!startsCalls(read)) {
    return null;
  }
  const whole = await diagramReading(found.diagram, await sources());
  const at = (line: number): ReturnType<typeof whole.at> => whole.at(line);
  const declared = await calledElements(read, at);
  const linked = declared === null ? null : await calledLinks(read, at);
  const procedures = linked === null ? null : await procedureCalls(read, at);
  return declared === null || linked === null || procedures === null
    ? null
    : { declared: declared.map(({ name, line }) => ({ name, line })), linked, procedures };
}
