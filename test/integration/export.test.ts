import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RenderResponseMessage } from '../../src/core/types';
import { findFileDiagrams, findPlantUmlBlocks } from '../../src/document/blocks';
import { exportAll, svgSize, type ExporterDeps } from '../../src/export/exporter';

/**
 * Exports through the built dist/worker.js, so what lands on disk is the
 * SVG the preview would show — sanitised, sprites rasterised and all.
 * Requires `npm run bundle` (the npm test script does this).
 */

const workerPath = join(__dirname, '../../dist/worker.js');

/**
 * Document-wide namespace check, strict-XML-parser stand-in: every prefix
 * in use as an element or attribute name must be declared somewhere.
 */
function hasUndeclaredPrefix(svg: string): boolean {
  const declared = new Set(['xml', 'xmlns']);
  for (const match of svg.matchAll(/xmlns:([A-Za-z_][\w.-]*)=/g)) {
    declared.add(match[1] ?? '');
  }
  for (const match of svg.matchAll(/[<\s]\/?([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*[=\s>/]/g)) {
    if (!declared.has(match[1] ?? '')) {
      return true;
    }
  }
  return false;
}

let worker: Worker;
let workspace: string;
let nextId = 1;
const pending = new Map<number, { resolve: (svg: string) => void; reject: (e: Error) => void }>();

function render(source: string): Promise<string> {
  return new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { resolve: res, reject: rej });
    worker.postMessage({ id, source, dark: false });
  });
}

/** Writes to real files, resolving relative paths against the document. */
const deps: ExporterDeps = {
  errorMessage: (message) => message,
  render: async (source) => ({ svg: await render(source), failedIncludes: new Map(), dependencies: [] }),
  isDark: () => false,
  resolvePalette: (_source, dark) => Promise.resolve(dark),
  remoteReferenceMessage: 'URL-based external references are not supported.',
  emojiUnavailableMessage: 'Emoji are not supported.',
  invalidNameMessage: 'Use letters, digits, hyphens and underscores only.',
  severalDiagramsMessage: 'This block holds more than one diagram.',
  pagesMessage: 'Pages after newpage cannot be drawn.',
  formulaMessage: (tag) => `Formulas in ${tag} are not drawn.`,
  embeddedDiagramMessage: 'Embedded diagrams are not drawn.',
  imageMessage: 'Images other than inline PNG are not drawn.',
  engineErrorMessage: (message, line) =>
    line === null ? `PlantUML reported an error: ${message}` : `PlantUML reported an error at line ${String(line)}: ${message}`,
  pngTooLargeMessage: (width, height) => `The PNG would be ${String(width)}×${String(height)} pixels.`,
  pngFailedMessage: 'Could not create a valid PNG image. Try exporting as SVG.',
  svgTooLargeMessage: (bytes) => `The SVG text is ${String(bytes)} bytes, over what can be copied.`,
  sameFileMessage: 'Multiple diagrams would be saved to the same file. Give each diagram a unique name or use separate export folders.',
  changedMessage: 'The destination file changed during export and was not overwritten. Check its contents before exporting again.',
  dirtyMessage: 'The image file is open with unsaved changes, so it was not overwritten.',
  spoolChangedMessage: 'The temporary copy of the image changed during export, so it was not written. Export again.',
  // These tests draw far less than is held in memory.
  spool: () => Promise.reject(new Error('unexpected: more drawn than is held in memory')),
  readSpool: () => Promise.resolve(null),
  deleteSpool: () => Promise.resolve(),
  deleteFolder: () => Promise.resolve(),
  pngScale: () => 2,
  // No canvas here: these tests export SVG.
  toPng: () => Promise.reject(new Error('no canvas')),
  resolve: (documentPath, relative) => resolve(dirname(documentPath), relative),
  readExisting: (path) =>
    import('node:fs/promises').then((fs) =>
      fs.readFile(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null;
        }
        throw error;
      })
    ),
  // Every test writes under a name of its own.
  ownerOf: () => null,
  wroteBefore: () => false,
  isDirty: () => false,
  // Nothing drawn here says what it was drawn from, so no renderer is asked for.
  rendererIdentity: () => Promise.resolve(null),
  staleInputs: () => Promise.resolve(null),
  record: () => Promise.resolve('recorded'),
  lock: (_path, task) => task(),
  confirmReplace: () => Promise.reject(new Error('unexpected question: a file already exists')),
  writeFile: (path, content) =>
    import('node:fs/promises').then(async (fs) => {
      await fs.mkdir(dirname(path), { recursive: true });
      await fs.writeFile(path, content, 'utf8');
    }),
};

beforeAll(() => {
  expect(existsSync(workerPath), 'dist/worker.js missing — run `npm run bundle` first').toBe(true);
  workspace = mkdtempSync(join(tmpdir(), 'plantuml-export-'));
  mkdirSync(join(workspace, 'docs'), { recursive: true });
  worker = new Worker(workerPath);
  worker.on('message', (message: RenderResponseMessage) => {
    const entry = pending.get(message.id);
    if (entry === undefined) {
      return;
    }
    pending.delete(message.id);
    if (message.error !== undefined) {
      entry.reject(new Error(message.error));
    } else {
      entry.resolve(message.svg ?? '');
    }
  });
});

afterAll(async () => {
  await worker.terminate();
  rmSync(workspace, { recursive: true, force: true });
});

describe('export (dist worker)', () => {
  it('gives a PNG the size the SVG gives itself, `scale` included', async () => {
    const plain = svgSize(await render('@startuml\nA -> B\n@enduml'));
    const scaled = svgSize(await render('@startuml\nscale 2\nA -> B\n@enduml'));

    expect(plain).not.toBeNull();
    expect(scaled).toEqual({ width: plain!.width * 2, height: plain!.height * 2 });
  });

  it('writes real SVG files beside the document', async () => {
    const document = join(workspace, 'docs/design.md');
    const text = [
      '# Design',
      '',
      '```plantuml sequence',
      '@startuml',
      'actor "利用者" as U',
      'U -> B : 追加',
      '@enduml',
      '```',
      '',
      '```plantuml unnamed-is-skipped-because-it-has-no-name',
      '@startuml',
      'A -> B',
      '@enduml',
      '```',
    ].join('\n');

    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks(text));

    expect(outcome?.failed).toHaveLength(0);
    expect(outcome?.written).toHaveLength(2);

    const svg = readFileSync(join(workspace, 'docs/images/sequence.svg'), 'utf8');
    expect(svg).toMatch(/^<svg/);
    // The exported file is the sanitised output, not the raw engine SVG.
    expect(svg).not.toMatch(/<script/i);
    expect(svg).toContain('利用者');
    // An opaque backdrop is baked in, first in paint order: the engine
    // leaves the canvas transparent, which reads as black-on-black on a
    // dark host page.
    expect(svg).toMatch(/^<svg[^>]*><rect [^>]*fill="#FFFFFF"\/>/);
  });

  it('exports a sprite diagram with its icon embedded', async () => {
    const document = join(workspace, 'docs/azure.md');
    const text = [
      '```plantuml orders-api',
      '@startuml',
      '!include <azure/AzureCommon>',
      '!include <azure/Compute/AzureFunction>',
      'AzureFunction(fn, "Orders", "Functions")',
      '@enduml',
      '```',
    ].join('\n');

    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks(text));

    expect(outcome?.written.map((r) => r.name)).toEqual(['orders-api']);
    const svg = readFileSync(join(workspace, 'docs/images/orders-api.svg'), 'utf8');
    // Survives export only because the sanitiser keeps sprite PNGs.
    expect(svg).toMatch(/<image[^>]*href="data:image\/png;base64,iVBORw0KGg/);
    // The engine emits xlink:href on sprites without declaring the prefix.
    // In the preview (HTML) nobody notices; a standalone .svg is strict
    // XML, and a browser shows a broken image for the whole file.
    expect(svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(hasUndeclaredPrefix(svg)).toBe(false);
  });

  it('writes nothing of the source that the picture does not show', async () => {
    const document = join(workspace, 'docs/hidden.md');
    const text = [
      '```plantuml hidden',
      '@startuml',
      "' zq-line-comment",
      '!$unused = "zq-variable"',
      'class "Order Service" as zq_alias',
      'class zq_hidden',
      'hide zq_hidden',
      '@enduml',
      '```',
    ].join('\n');

    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks(text));

    expect(outcome?.written.map((r) => r.name)).toEqual(['hidden']);
    const svg = readFileSync(join(workspace, 'docs/images/hidden.svg'), 'utf8');
    expect(svg).toContain('Order Service');
    expect(svg).not.toMatch(/zq[-_]/);
    expect(svg).not.toMatch(/<\?|<!--|\sdata-/);
  });

  it.each([
    ['a syntax error', ['@startuml', 'Alice -> Bob', 'this is not valid ;;; [[[', '@enduml'], /at line 5: Syntax Error\?/],
    ['a local include', ['@startuml', '!include shared.puml', 'Alice -> Bob', '@enduml'], /at line 4: cannot include shared\.puml/],
    ['an empty diagram', ['@startuml', '@enduml'], /at line 4: Empty description/],
    ['a diagram type it does not draw', ['@startdot', 'digraph { a -> b }', '@enddot'], /error: Diagram not supported by this release of PlantUML/],
    ['a library that is not bundled', ['@startuml', '!include <aws/AWSCommon>', '@enduml'], /at line 4: cannot include <aws\/AWSCommon>/],
    ['a file the C4 library leaves out', ['@startuml', '!include <C4/C4_Nope>', '@enduml'], /at line 4: cannot include <C4\/C4_Nope>/],
    ['unreadable JSON', ['@startjson', '{ "a": ', '@endjson'], /error: Your data does not sound like JSON data/],
    ['an EBNF syntax error', ['@startebnf', 'rule = "a" | ;;;', '@endebnf'], /error: Syntax error!/],
  ])('refuses the drawing the engine makes for %s instead of writing it', async (_what, lines, reason) => {
    const document = join(workspace, 'docs/broken.md');
    // Two lines above the source, so a located error lands on source line + 2.
    const text = ['# Broken', '```plantuml broken', ...lines, '```'].join('\n');

    for (const dark of [false, true]) {
      rmSync(join(workspace, 'docs/images/broken.svg'), { force: true });
      const outcome = await exportAll({ ...deps, isDark: () => dark }, document, 'images', findPlantUmlBlocks(text));

      expect(outcome?.written, `dark=${String(dark)}`).toHaveLength(0);
      expect(outcome?.failed.map((r) => r.name)).toEqual(['broken']);
      expect(outcome?.failed[0]?.error).toMatch(reason);
      expect(existsSync(join(workspace, 'docs/images/broken.svg'))).toBe(false);
    }
  });

  it('refuses a URL-based include instead of writing the engine error diagram', async () => {
    const document = join(workspace, 'docs/remote.md');
    const text = '```plantuml remote\n@startuml\n!include https://evil.example/x.puml\n@enduml\n```';

    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks(text));

    // The preview refuses these before the engine sees them; export has to
    // agree, or the block that shows an explanation on screen would write
    // out PlantUML's "cannot include" error diagram as a real file.
    expect(outcome?.written).toHaveLength(0);
    expect(outcome?.failed.map((r) => r.name)).toEqual(['remote']);
    expect(existsSync(join(workspace, 'docs/images/remote.svg'))).toBe(false);
  });

  it('refuses a diagram that makes Graphviz crash instead of writing the crash report', async () => {
    // A worker of its own: once Graphviz has crashed, every later layout in
    // the worker that drew it fails too (the client replaces such a worker).
    const own = new Worker(workerPath);
    const renderOwn = (source: string): Promise<string> =>
      new Promise((res, rej) => {
        own.on('message', (message: RenderResponseMessage) => {
          if (message.id !== 1) {
            return;
          }
          if (message.error !== undefined) {
            rej(new Error(message.error));
          } else {
            res(message.svg ?? '');
          }
        });
        own.postMessage({ id: 1, source, dark: false });
      });
    try {
      const nested = [
        '@startuml',
        ...Array.from({ length: 100 }, (_, i) => `package p${String(i)} {`),
        'class Leaf',
        ...Array.from({ length: 100 }, () => '}'),
        '@enduml',
      ].join('\n');
      const document = join(workspace, 'docs/crash.md');
      const ownDeps: ExporterDeps = {
        ...deps,
        render: async (source) => ({ svg: await renderOwn(source), failedIncludes: new Map(), dependencies: [] }),
      };

      const outcome = await exportAll(ownDeps, document, 'images', findPlantUmlBlocks('```plantuml nested\n' + nested + '\n```'));

      expect(outcome?.written).toHaveLength(0);
      expect(outcome?.failed[0]?.engineError).toEqual({ message: 'For some reason, dot/GraphViz has crashed.', line: null });
      expect(existsSync(join(workspace, 'docs/images/nested.svg'))).toBe(false);
    } finally {
      await own.terminate();
    }
  });

  it('writes a diagram missing its end line', async () => {
    const document = join(workspace, 'docs/open.md');
    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks('```plantuml open\n@startuml\nAlice -> Bob : unterminated\n```'));

    expect(outcome?.failed).toHaveLength(0);
    expect(readFileSync(join(workspace, 'docs/images/open.svg'), 'utf8')).toContain('unterminated');
  });

  it('writes a block without @startuml, which the engine draws as a diagram', async () => {
    const document = join(workspace, 'docs/bare.md');
    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks('```plantuml bare\nAlice -> Bob : no start line\n```'));

    expect(outcome?.failed).toHaveLength(0);
    expect(readFileSync(join(workspace, 'docs/images/bare.svg'), 'utf8')).toContain('no start line');
  });

  it('refuses a block with two diagrams or with pages, which the engine would cut short', async () => {
    const document = join(workspace, 'docs/cut.md');
    const text = [
      '```plantuml two',
      '@startuml',
      'Alice -> Bob : first',
      '@enduml',
      '@startuml',
      'Carol -> Dave : second',
      '@enduml',
      '```',
      '',
      '```plantuml paged',
      '@startuml',
      'Alice -> Bob : page1',
      'newpage',
      'Carol -> Dave : page2',
      '@enduml',
      '```',
    ].join('\n');

    const outcome = await exportAll(deps, document, 'images', findPlantUmlBlocks(text));

    expect(outcome?.written).toHaveLength(0);
    expect(outcome?.failed.map((r) => r.name)).toEqual(['two', 'paged']);
    expect(existsSync(join(workspace, 'docs/images/two.svg'))).toBe(false);
    expect(existsSync(join(workspace, 'docs/images/paged.svg'))).toBe(false);
  });

  it('never writes just the first page, but exports both messages with ignore newpage', async () => {
    const document = join(workspace, 'docs/pages.puml');
    const blocks = findFileDiagrams([
      '@startuml(id=at)',
      'A -> B : first',
      '@newpage',
      'B -> C : second',
      '@enduml',
      '@startuml(id=colon)',
      'A -> B : first',
      'newpage:Next',
      'B -> C : second',
      '@enduml',
      '@startuml(id=whole)',
      'ignore newpage',
      'A -> B : first',
      'newpage',
      'B -> C : second',
      '@enduml',
    ].join('\n'), 'pages');
    const outcome = await exportAll(deps, document, 'images', blocks);
    expect(outcome?.failed.map((failure) => failure.name)).toEqual(['at', 'colon']);
    expect(existsSync(join(workspace, 'docs/images/at.svg'))).toBe(false);
    expect(existsSync(join(workspace, 'docs/images/colon.svg'))).toBe(false);
    const svg = readFileSync(join(workspace, 'docs/images/whole.svg'), 'utf8');
    expect(svg).toContain('first');
    expect(svg).toContain('second');
  });

  it('keeps the second message or refuses the diagram when a definition supplies the page break', async () => {
    const document = join(workspace, 'docs/expanded.puml');
    const blocks = findFileDiagrams([
      '@startuml(id=defined)', '!define BREAK newpage', 'A -> B : first', 'BREAK', 'B -> A : second', '@enduml',
      '@startuml(id=assigned)', '!$cut = "newpage"', 'A -> B : first', '$cut', 'B -> A : second', '@enduml',
      '@startuml(id=joined)', '!$cut = "new" + "page"', 'A -> B : first', '$cut', 'B -> A : second', '@enduml',
      '@startuml(id=inactive)', 'A -> B : first', '!if 0', 'newpage', '!endif', 'B -> A : second', '@enduml',
    ].join('\n'), 'expanded');
    const outcome = await exportAll(deps, document, 'images', blocks);
    expect(outcome?.failed.map(({ name }) => name)).toEqual(['defined', 'assigned', 'joined']);
    for (const name of ['defined', 'assigned', 'joined']) {
      expect(existsSync(join(workspace, 'docs/images', name + '.svg'))).toBe(false);
    }
    const svg = readFileSync(join(workspace, 'docs/images/inactive.svg'), 'utf8');
    expect(svg).toContain('first');
    expect(svg).toContain('second');
  });

  it('keeps the last complete image when a replacement starts a second page', async () => {
    const document = join(workspace, 'docs/orders.puml');
    const image = join(workspace, 'docs/images/order.svg');
    const replacing = { ...deps, confirmReplace: () => Promise.resolve('replace' as const) };
    const exportWith = (command: string) => exportAll(replacing, document, 'images', findFileDiagrams(
      ['@startuml(id=order)', 'A -> B : first', command, 'B -> A : second', '@enduml'].join('\n'), 'orders'
    ));
    expect((await exportWith(''))?.written).toHaveLength(1);
    const complete = readFileSync(image, 'utf8');
    expect(complete).toContain('second');
    for (const command of [
      "!$cut = 'newpage'\n$cut", '!$cut ?= "newpage"\n$cut', '!define CUT() newpage\nCUT()',
      "! $cut = 'newpage'\n$cut", "! global $cut ?= 'newpage'\n$cut",
    ]) {
      const outcome = await exportWith(command);
      expect(outcome?.failed.map(({ name }) => name)).toEqual(['order']);
      expect(outcome?.written).toHaveLength(0);
      expect(readFileSync(image, 'utf8')).toEqual(complete);
    }
    expect((await exportWith('!if 1\n!else\nnewpage\n!endif'))?.unchanged).toHaveLength(1);
  });

  it('writes each diagram of a PlantUML file to a file of its own', async () => {
    const document = join(workspace, 'docs/flows.puml');
    const text = [
      '@startuml(id=orders)',
      'Alice -> Bob : first diagram',
      '@enduml',
      '',
      '@startuml(id=billing)',
      'Carol -> Dave : second diagram',
      '@enduml',
    ].join('\n');

    const outcome = await exportAll(deps, document, 'images', findFileDiagrams(text, 'flows'));

    expect(outcome?.failed).toHaveLength(0);
    // Given the whole file, the engine would draw the first diagram twice.
    const orders = readFileSync(join(workspace, 'docs/images/orders.svg'), 'utf8');
    const billing = readFileSync(join(workspace, 'docs/images/billing.svg'), 'utf8');
    expect(orders).toContain('first diagram');
    expect(orders).not.toContain('second diagram');
    expect(billing).toContain('second diagram');
    expect(billing).not.toContain('first diagram');
  });

  it('writes every diagram of a PlantUML file whose lines end with a lone CR', async () => {
    // Saved with the classic Mac OS line ending and never opened: the folder
    // export reads such a file from disk as it is.
    const document = join(workspace, 'docs/classic.puml');
    const text = [
      '@startuml(id=first)',
      'Alice -> Bob : first diagram',
      '@enduml',
      '@startuml(id=second)',
      'Carol -> Dave : second diagram',
      '@enduml',
      '',
    ].join(String.fromCharCode(13));

    const outcome = await exportAll(deps, document, 'images', findFileDiagrams(text, 'classic'));

    expect(outcome?.failed).toHaveLength(0);
    expect(outcome?.written.map((r) => r.name)).toEqual(['first', 'second']);
    expect(readFileSync(join(workspace, 'docs/images/first.svg'), 'utf8')).toContain('first diagram');
    expect(readFileSync(join(workspace, 'docs/images/second.svg'), 'utf8')).toContain('second diagram');
  });
});
