import { splitLines } from '../core/lines';
import { firstLocalIncludeLine } from '../core/local-files';
import { diagramShape } from '../core/shape';
import type { DiagramCalls } from '../core/types';
import { calledElements, calledLinks, procedureCalls, startsCalls } from './called-elements';
import { conditionalLines } from './declarations';
import { givenTexts, uncertainCalls } from './given-texts';
import { diagramLinesAt, readDiagram } from './macro-help';
import { diagramReading, pastAnalysisLimits, type MacroSources } from './macros';
import { declarations, type Declaration } from './symbols';

/** What is declared with a keyword inside each of `declared`, at any depth. */
const inside = (declared: readonly Declaration[]): Declaration[] => declared.flatMap(({ children }) => [...children, ...inside(children)]);

/**
 * What the calls of `source`, the text of one diagram as the engine is
 * given it, declare, link and make, by its lines counted from 0, and what
 * the local files it includes may draw, for the preview
 * to lead from what the drawing shows to the line that writes it
 * (src/viewer/element-lines.ts): the engine names a line of the library, of
 * the procedure or of the file for that, not the line of the call or of the
 * include.
 *
 * `sources` is asked for where to read the definitions only once a line
 * starts with a call or includes a local file. Null for none to tell: no
 * line does, the text is larger than what the background reads, the diagram
 * is data, or the reading was cancelled.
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
  const include = firstLocalIncludeLine(source);
  if (include === -1 && !startsCalls(read)) {
    return null;
  }
  const from = await sources();
  const texts = new Map<string, string>();
  const whole = await diagramReading(found.diagram, {
    file: async (path, by, kind) => {
      const file = await from.file(path, by, kind);
      if (file !== null) {
        texts.set(file.id, file.text);
      }
      return file;
    },
    library: (library, key) => from.library(library, key),
    cancelled: () => from.cancelled(),
  });
  if (whole.macros.status === 'cancelled') {
    return null;
  }
  const files = [...whole.files].map(([id, numbers]) =>
    splitLines(texts.get(id) ?? '').map((line, number) => (numbers.has(number) ? line : ''))
  );
  const given = givenTexts(read, files, include);
  const uncertain = uncertainCalls(read, files, given);
  const certain = <Call extends { line: number }>(calls: readonly Call[]): Call[] => calls.filter(({ line }) => !uncertain.has(line));
  const at = (line: number): ReturnType<typeof whole.at> => whole.at(line);
  const declared = await calledElements(read, at);
  const linked = declared === null ? null : await calledLinks(read, at);
  const procedures = linked === null ? null : await procedureCalls(read, at);
  if (declared === null || linked === null || procedures === null) {
    return null;
  }
  const calls = {
    declared: certain(declared).map(({ name, line }) => ({ name, line })),
    linked: certain(linked),
    procedures: certain(procedures),
  };
  if (files.length === 0) {
    return calls;
  }
  const own = inside(declarations(source));
  for (const { name } of own) {
    given.delete(name);
  }
  const { lines, numbers } = found.diagram;
  const always = new Set(conditionalLines(lines).flatMap((leftOut, index) => (leftOut ? [] : [numbers[index] ?? index])));
  return {
    ...calls,
    included: {
      files,
      given: new Map([...given].map(([text, [first = 0]]) => [text, first])),
      above: new Map(own.filter(({ start }) => start < include && always.has(start)).map(({ name, start }) => [name, start])),
    },
  };
}
