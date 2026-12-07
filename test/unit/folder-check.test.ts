import { describe, expect, it } from 'vitest';

import { checkDiagrams, type DocumentToCheck } from '../../src/diagnostics/folder-check';
import { PROBLEM_CODES, type ProblemLabels, type RenderOutcome } from '../../src/diagnostics/problems';
import { findFileDiagrams, findPlantUmlBlocks } from '../../src/document/blocks';

const LABELS: ProblemLabels = {
  errorMessage: (message) => message,
  remoteReference: 'remote',
  severalDiagrams: 'several',
  pages: 'pages',
  missingEnd: (end) => `no ${end}`,
  beforeStart: (start) => `above ${start}`,
  formula: (tag) => `formula ${tag}`,
  embeddedDiagram: 'embedded',
  image: 'image',
  themeFrom: 'bundled themes only',
  libraryNotBundled: (library) => `${library} not bundled`,
  emojiUnavailable: 'emoji',
};

const fence = (name: string, ...source: string[]): string => ['```plantuml' + (name === '' ? '' : ` ${name}`), ...source, '```'].join('\n');

/** The engine's error layout (see problems.test.ts). */
const errorImage = (line: number, message: string): string =>
  '<svg><text font-style="italic">PlantUML version 1</text>' +
  `<text>[From textarea (line ${String(line)}) ]</text><text fill="#FF0000">${message}</text></svg>`;

/** a.md: a diagram without a name that is fine, and a named one the engine rejects on its second line. */
const A: DocumentToCheck = {
  document: 'file:///c/docs/a.md',
  blocks: findPlantUmlBlocks(
    ['# A', '', fence('', '@startuml', 'A -> B', '@enduml'), '', fence('broken', '@startuml', 'A -> B', 'not a line', '@enduml')].join('\n')
  ),
};
/** b.puml: a diagram with no end line, and two diagrams in one, which is not drawn. */
const B: DocumentToCheck = {
  document: 'file:///c/docs/b.puml',
  blocks: findFileDiagrams(['@startuml(id=open)', 'C -> D'].join('\n'), 'b'),
};
const C: DocumentToCheck = {
  document: 'file:///c/docs/c.md',
  blocks: findPlantUmlBlocks(fence('two', '@startuml', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml')),
};

/** Draws as the engine would: an error on line 3 for the source with `not a line`, a drawing for the rest. */
function engine(asked: string[] = []): (source: string, document: string) => Promise<RenderOutcome> {
  return (source, document) => {
    asked.push(`${document.slice(document.lastIndexOf('/') + 1)}: ${source.split('\n')[1] ?? ''}`);
    return Promise.resolve({ svg: source.includes('not a line') ? errorImage(3, 'Syntax Error?') : '<svg></svg>' });
  };
}

describe('checkDiagrams', () => {
  it('checks every diagram of every document in order, named or not, and tells errors from warnings', async () => {
    const asked: string[] = [];

    const found = await checkDiagrams({ labels: LABELS, draw: engine(asked) }, [A, B, C]);

    // The two diagrams in one block are told from the source, and not drawn.
    expect(asked).toEqual(['a.md: A -> B', 'a.md: A -> B', 'b.puml: C -> D']);
    expect(found).toMatchObject({ total: 4, checked: 4, failing: 2, warned: 1 });
    expect(found.problems.map(({ document, line, severity, code, message }) => ({ document, line, severity, code, message }))).toEqual([
      { document: A.document, line: 11, severity: 'error', code: PROBLEM_CODES.SYN001, message: 'Syntax Error?' },
      { document: B.document, line: 0, severity: 'warning', code: PROBLEM_CODES.DOC002, message: 'no @enduml' },
      { document: C.document, line: 4, severity: 'error', code: PROBLEM_CODES.DOC003, message: 'several' },
    ]);
  });

  it('counts a diagram with an error once, whatever else it has, and a failed drawing as its error', async () => {
    const warnedAndBroken: DocumentToCheck = {
      document: 'file:///c/docs/d.puml',
      blocks: findFileDiagrams(['@startuml', 'A -> B', 'not a line'].join('\n'), 'd'),
    };

    const found = await checkDiagrams(
      {
        labels: LABELS,
        draw: (source) => (source.includes('not a line') ? Promise.reject(new Error('The worker stopped.')) : Promise.resolve({ svg: '<svg></svg>' })),
      },
      [warnedAndBroken, B]
    );

    expect(found).toMatchObject({ total: 2, checked: 2, failing: 1, warned: 1 });
    expect(found.problems.map(({ document, severity, code, message }) => `${document.slice(-6)} ${severity} ${code} ${message}`)).toEqual([
      'd.puml warning PLLOCAL-DOC002 no @enduml',
      'd.puml error PLLOCAL-RUN002 The worker stopped.',
      'b.puml warning PLLOCAL-DOC002 no @enduml',
    ]);
  });

  it('asks for no further diagram once stopped, and counts the one that was being drawn', async () => {
    const asked: string[] = [];
    let stopped = false;
    const draw = engine(asked);

    const found = await checkDiagrams(
      {
        labels: LABELS,
        draw: (source, document) => {
          // Stopped while the second diagram is drawn.
          stopped = asked.length === 1;
          return draw(source, document);
        },
        stopped: () => stopped,
      },
      [A, B, C]
    );

    expect(asked).toEqual(['a.md: A -> B', 'a.md: A -> B']);
    expect(found).toMatchObject({ total: 4, checked: 2, failing: 1, warned: 0 });
    expect(found.problems).toHaveLength(1);
  });

  it('says which document it is at and how far, before each diagram', async () => {
    const steps: string[] = [];

    await checkDiagrams(
      { labels: LABELS, draw: engine(), progress: (document, done, total) => steps.push(`${document.slice(-6)} ${String(done)}/${String(total)}`) },
      [A, B, C]
    );

    expect(steps).toEqual(['s/a.md 0/4', 's/a.md 1/4', 'b.puml 2/4', 's/c.md 3/4']);
  });

  it('finds nothing in no documents', async () => {
    expect(await checkDiagrams({ labels: LABELS, draw: engine() }, [])).toEqual({ total: 0, checked: 0, failing: 0, warned: 0, problems: [] });
  });
});
