import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { RendererClient } from '../../src/render/client';
import { recognizeEngineError } from '../../src/render/engine-error';
import { drawReadable, ThemePalettes } from '../../src/render/palette';
import { includeDirectives, includedFileOf, includeLineOf, includePathOf } from '../../src/includes/directives';
import { IncludeSession, type IncludeAccess } from '../../src/includes/session';
import { withIncludeReason } from '../../src/includes/describe';
import { diagramCalls } from '../../src/language/diagram-calls';
import { LibraryDeclarations, macroSources } from '../../src/language/macro-sources';
import { elementLines } from '../../src/viewer/element-lines';

/**
 * Local includes through the built worker and the bundled engine: the
 * engine asks, the worker passes the request on, the session answers.
 */

const workerPath = join(__dirname, '../../dist/worker.js');

const log = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** The text of the drawing's labels, in order. */
function labels(svg: string): string[] {
  return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1] ?? '');
}

describe('local includes through the built worker', () => {
  let client: RendererClient;
  let temp: string;
  let root: string;
  let access: IncludeAccess;

  beforeAll(async () => {
    expect(existsSync(workerPath), 'dist/worker.js missing — run `npm run bundle` first').toBe(true);
    client = new RendererClient(workerPath, log);
    temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-include-it-')));
    root = join(temp, 'ws');
    const docs = join(root, 'docs');
    await mkdir(join(docs, 'parts'), { recursive: true });
    await mkdir(join(root, 'styles'), { recursive: true });
    await mkdir(join(temp, 'outside'), { recursive: true });
    await writeFile(join(docs, 'common.puml'), 'Alice -> Bob : fromCommon\n');
    await writeFile(join(docs, 'shapes.puml'), "' shared\nclass 明細\n明細 --> 注文\n");
    await writeFile(join(docs, 'parts', 'outer.puml'), '!include ./inner.puml\n');
    await writeFile(join(docs, 'parts', 'inner.puml'), 'Carol -> Dave : fromInner\n');
    await writeFile(join(docs, 'whole.puml'), "' a whole diagram\n@startuml\nEve -> Frank : fromWhole\n@enduml\n");
    await writeFile(join(docs, 'two.puml'), '@startuml\nA -> B\n@enduml\n@startuml\nC -> D\n@enduml\n');
    await writeFile(join(root, 'styles', 'skin.iuml'), 'Gina -> Hal : fromSearchFolder\n');
    await writeFile(join(temp, 'outside', 'secret.puml'), 'Mallory -> Bob : secret\n');
    await symlink(join(temp, 'outside'), join(docs, 'linked'), 'junction');
    access = {
      available: true,
      scope: { root, documentFolder: docs, searchFolders: [join(root, 'styles')] },
    };
  });

  afterAll(async () => {
    client.dispose();
    await rm(temp, { recursive: true, force: true });
  });

  const draw = async (
    ...lines: string[]
  ): Promise<{ svg: string; session: IncludeSession }> => {
    const session = new IncludeSession(access, () => undefined);
    const svg = await client.render(['@startuml', ...lines, '@enduml'].join('\n'), false, session.load);
    return { svg, session };
  };

  it('draws the lines of an included file', async () => {
    const { svg, session } = await draw('!include common.puml');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg)).toContain('fromCommon');
    expect(session.failures).toEqual([]);
  });

  it('reads a local directive after a closed leading comment', async () => {
    const { svg, session } = await draw("/' shared '/ !include common.puml", 'Bob -> Alice : next');
    expect(labels(svg)).toEqual(expect.arrayContaining(['fromCommon', 'next']));
    expect(session.requests.map(({ path }) => path)).toEqual(['common.puml']);
  });

  it('leads from the drawing to the lines of the diagram, and to none for what an included file draws', async () => {
    // The engine counts the lines of an included file from that file's start,
    // and tells only the shape of these names: the class the file declares on
    // its second line is not the one the diagram declares on its own.
    const source = ['@startuml', 'class 注文', '!include shapes.puml', 'class 部品', '部品 --> 注文', '@enduml'].join('\n');
    const session = new IncludeSession(access, () => undefined);

    const { svg, elements } = await client.draw(source, false, session.load);

    expect(session.failures).toEqual([]);
    expect(labels(svg)).toEqual(expect.arrayContaining(['注文', '明細', '部品']));
    // The three classes and the two links are all read from the drawing.
    expect(elements?.elements.map((element) => element.line).sort()).toEqual([1, 1, 2, 3, 4]);
    const places = elementLines(elements, source);
    expect([...new Set(places?.lines)].sort()).toEqual([1, 3, 4]);
    // One class leads to the second line, not two; the link of the file leads nowhere.
    expect(places?.lines.filter((line) => line === 1)).toHaveLength(1);
    expect(places?.lines.filter((line) => line === 3)).toHaveLength(1);
  });

  it('leads nowhere from what an included file draws, though the line of that number uses it', async () => {
    const libraries = new LibraryDeclarations(join(__dirname, '../../dist/declarations'));
    /** The line of the diagram each element with a name leads to, after `!include model.puml` on its line 1. */
    const led = async (file: readonly string[], ...lines: string[]): Promise<Record<string, number | null>> => {
      await writeFile(join(root, 'docs', 'model.puml'), file.join('\n'));
      const source = ['@startuml', '!include model.puml', ...lines, '@enduml'].join('\n');
      const session = new IncludeSession(access, () => undefined);
      const { svg, elements } = await client.draw(source, false, session.load);
      expect(recognizeEngineError(svg)).toBeNull();
      const calls = await diagramCalls(source, () =>
        Promise.resolve(macroSources(new IncludeSession(access, () => undefined), libraries, () => false))
      );
      const places = elementLines(elements, source, calls);
      return Object.fromEntries(
        (elements?.elements ?? []).flatMap(({ name, boxes }) => {
          const at = places?.boxes.findIndex((_, index) => index % 4 === 0 && [0, 1, 2, 3].every((side) => places.boxes[index + side] === boxes[side])) ?? -1;
          return name === null || boxes.length === 0 ? [] : [[name, places?.lines[at / 4] ?? null]];
        })
      );
    };

    // Declared in the file, used on the lines of those numbers here.
    expect(
      await led(["' shared", 'participant shop', 'participant customer', 'participant db'], 'shop -> customer : order', 'customer -> db : save', 'db -> web : ask')
    ).toEqual({ shop: null, customer: null, db: null, web: 4 });
    // Drawn by a line of a procedure of the file, a value or a constant of it.
    const procedure = ["' shared", '', '!procedure $service($name)', 'participant $name', '!endprocedure'];
    expect(await led(procedure, '$service(shop)', 'shop -> web : ask', 'web -> db : save')).toEqual({ shop: null, web: 3, db: 4 });
    expect(await led(['!$name = "shop"', '', 'participant $name'], 'shop -> web : ask')).toEqual({ shop: null, web: 2 });
    expect(await led(['!define SHOP shop', '', 'participant SHOP'], 'shop -> web : ask')).toEqual({ shop: null, web: 2 });
    // An icon of a bundled library, named by the line of the file that calls it.
    expect(
      await led(
        ['!include <azure/AzureCommon>', '!include <azure/Compute/AzureFunction>', 'AzureFunction(fn, "Orders", "Node")'],
        'fn --> [store]',
        'rectangle web'
      )
    ).toEqual({ fn: null, store: 2, web: 3 });
    // A file that only sets the look takes nothing from the diagram.
    expect(await led(['skinparam shadowing false', '!$color = "red"', 'skinparam participant {', 'BackgroundColor $color', '}'], 'participant shop', 'shop -> web : ask')).toEqual({
      shop: 2,
      web: 3,
    });
  });

  it('keeps only local message boxes when an include reuses both the line and the participants', async () => {
    const source = ['@startuml', 'participant A', 'participant B', 'A -> B : local', '!include events.iuml',
      'A -> B : reply', '@enduml'].join('\n');
    await writeFile(join(root, 'docs', 'events.iuml'), '\n\n\nA -> B : remote\nA -> B : extra\nB -> A : other\n');
    const session = new IncludeSession(access, () => undefined);
    const { elements } = await client.draw(source, false, session.load);
    const messages = elements?.elements.filter((element) => element.ends !== null) ?? [];
    expect(messages.map(({ line, texts }) => [line, ...texts])).toEqual([
      [3, 'local'], [3, 'remote'], [4, 'extra'], [5, 'other'], [5, 'reply'],
    ]);
    const places = elementLines(elements, source);
    for (const line of [3, 5]) {
      const local = messages.find((item) => item.texts.includes(line === 3 ? 'local' : 'reply'));
      const boxes = places?.lines.flatMap((at, i) => at === line ? places.boxes.slice(i * 4, i * 4 + 4) : []);
      expect(boxes).toEqual(local?.boxes);
    }
  });

  it('keeps the local arrow to a quoted participant when its name contains a colon', async () => {
    const source = [
      '@startuml', 'participant "A:B"', 'participant B', '"A:B" -> B : local',
      '!include colon.iuml', 'B -> "A:B" : reply', '@enduml',
    ].join('\n');
    await writeFile(join(root, 'docs', 'colon.iuml'), '\n\n\n"A:B" -> B : remote\n');
    const session = new IncludeSession(access, () => undefined);
    const { elements, svg } = await client.draw(source, false, session.load);
    expect(session.failures).toEqual([]);
    expect(labels(svg)).toEqual(expect.arrayContaining(['A:B', 'local', 'remote', 'reply']));
    const messages = elements?.elements.filter((element) => element.ends !== null) ?? [];
    expect(messages.map(({ line, texts }) => [line, ...texts])).toEqual([
      [3, 'local'], [3, 'remote'], [5, 'reply'],
    ]);
    const places = elementLines(elements, source);
    for (const line of [3, 5]) {
      const local = messages.find((item) => item.texts.includes(line === 3 ? 'local' : 'reply'));
      const boxes = places?.lines.flatMap((at, i) => at === line ? places.boxes.slice(i * 4, i * 4 + 4) : []);
      expect(boxes).toEqual(local?.boxes);
    }
  });

  it('follows an include written in an included file, next to that file', async () => {
    const { svg } = await draw('!include parts/outer.puml');
    expect(labels(svg)).toContain('fromInner');
  });

  it('keeps the failure reason and location of a nested include', async () => {
    await writeFile(join(root, 'docs', 'parts', 'broken.puml'), '!include absent.puml');
    const { svg, session } = await draw('!include parts/broken.puml');
    const failure = recognizeEngineError(svg);
    expect(failure?.line).toBeNull();
    expect(failure?.message).toContain('broken.puml, line 1)');
    expect(session.failures).toEqual([{ path: 'absent.puml', reason: { kind: 'missing', searched: true } }]);
    const explained = withIncludeReason(failure?.message ?? '', new Map([['absent.puml', 'File not found.']]));
    expect(explained).toMatch(/^cannot include absent\.puml: File not found\. \(.+broken\.puml, line 1\)$/);
  });

  describe('an error in an included file', () => {
    const WRONG = 'this is ~~ not valid';

    beforeAll(async () => {
      const docs = join(root, 'docs');
      await mkdir(join(docs, 'themes'), { recursive: true });
      await writeFile(join(docs, 'faulty.puml'), `Alice -> Bob\n${WRONG}\n`);
      await writeFile(join(docs, 'parts', 'faulty.puml'), `Carol -> Dave\n\n${WRONG}\n`);
      await writeFile(join(docs, 'parts', 'through.puml'), 'Eve -> Frank\n!include ./faulty.puml\n');
      await writeFile(join(docs, 'sections.puml'), `@startuml\n!startsub PART\nA -> B\n${WRONG}\n!endsub\n@enduml\n`);
      await writeFile(join(docs, 'themes', 'puml-theme-faulty.puml'), `skinparam backgroundColor #EEE\n${WRONG}\n`);
      await mkdir(join(docs, 'one'), { recursive: true });
      await mkdir(join(docs, 'two'), { recursive: true });
      await writeFile(join(docs, 'one', 'common.puml'), '!include util.puml\n');
      await writeFile(join(docs, 'one', 'util.puml'), 'Ida -> Jon\n');
      await writeFile(join(docs, 'two', 'common.puml'), 'Kim -> Lou\n!include util.puml\n');
      await writeFile(join(docs, 'two', 'util.puml'), `Mia -> Ned\n${WRONG}\n`);
      // A byte order mark, CRLF, a comment over two lines and an empty line above the wrong one.
      const marked = ["/' shared", "lines '/", '', 'Oda -> Pat', WRONG, ''].join('\r\n');
      await writeFile(join(docs, 'marked.puml'), `${String.fromCharCode(0xfeff)}${marked}`);
      await writeFile(join(docs, 'again.puml'), `!if ($again == 1)\n${WRONG}\n!endif\nSam -> Tia\n`);
      await writeFile(join(docs, 'macro.puml'), `!procedure $wrong()\n${WRONG}\n!endprocedure\n`);
      await writeFile(join(docs, 'faulty-whole.puml'), `@startuml\nQuin -> Rae\n${WRONG}\n@enduml\n`);
      await writeFile(join(docs, 'faulty-two.puml'), `@startuml\nA -> B\n@enduml\n@startuml(id=SECOND)\n${WRONG}\n@enduml\n`);
    });

    // The line the engine names is the line of the file as it is written,
    // and the requests of the drawing tell which file it read for the name.
    it.each([
      ['a file', ['Zed -> Yan', '!include faulty.puml'], ['faulty.puml'], 1],
      ['a file below an empty line', ['!include parts/faulty.puml'], ['parts', 'faulty.puml'], 2],
      ['a file included by an included file', ['Zed -> Yan', '!include parts/through.puml'], ['parts', 'faulty.puml'], 2],
      ['a file two files include by one name', ['!include one/common.puml', '!include two/common.puml'], ['two', 'util.puml'], 1],
      ['a file with a byte order mark and CRLF', ['!include marked.puml'], ['marked.puml'], 4],
      ['a section of a file', ['!includesub sections.puml!PART'], ['sections.puml'], 3],
      ['a file named through a variable', ['!$file = "faulty.puml"', '!include $file'], ['faulty.puml'], 1],
      ['a file included twice', ['!include_many faulty.puml', '!include_many faulty.puml'], ['faulty.puml'], 1],
      ['the procedure of a file, called from the diagram', ['!include macro.puml', '$wrong()'], ['macro.puml'], 1],
    ])('is traced to its line in %s, read as the file the drawing asked for', async (_what, lines, file, line) => {
      const { svg, session } = await draw(...lines);
      const asked = session.requests.map(({ path, from, answer }) => ({
        path,
        from,
        ...('delivered' in answer ? { id: answer.delivered, file: answer.delivered } : {}),
      }));
      const trail = recognizeEngineError(svg)?.trail;
      expect(trail).toBeDefined();
      expect(includedFileOf(trail ?? [], asked)).toEqual({ file: join(root, 'docs', ...file), line });
    });

    it.each([
      ['a file', ['Zed -> Yan', '!include faulty.puml'], 3],
      ['a file included by an included file', ['Zed -> Yan', '!include parts/through.puml'], 3],
      ['a file named through a variable', ['!$file = "faulty.puml"', '!include $file'], 3],
      ['a file wrong the second time it is included', ['!$again = 0', '!include_many again.puml', '!$again = 1', '!include_many again.puml'], 5],
      ['a file included on the other side of a condition', ['!if (1 == 2)', '!include faulty.puml', '!else', '!include faulty.puml', '!endif'], 5],
      ['a file a procedure includes', ['!procedure $load($file)', '!include $file', '!endprocedure', '$load("faulty.puml")'], 3],
      ['a file of a list', ['!$files = ["parts/inner.puml", "faulty.puml"]', '!foreach $file in $files', '!include $file', '!endfor'], 4],
    ])('is traced to the line of the diagram that includes %s', async (_what, lines, line) => {
      const { svg } = await draw(...lines);
      expect(recognizeEngineError(svg)).toMatchObject({ line: null, sourceLine: line });
    });

    it.each([
      ['a whole diagram of a file', ['!include faulty-whole.puml'], 'desc2'],
      ['a diagram of a file by its number', ['!include faulty-two.puml!1'], 'desc2'],
      ['a diagram of a file by its id', ['!include faulty-two.puml!SECOND'], 'desc2'],
      ['a theme of a folder', ['!theme faulty from themes'], 'faulty from themes'],
    ])('is not traced back to the diagram in %s, so to no file', async (_what, lines, origin) => {
      const { svg } = await draw(...lines);
      const failure = recognizeEngineError(svg);
      expect(failure).toMatchObject({ line: null, origin });
      expect(failure).not.toHaveProperty('trail');
    });

    // The engine names the file as the line that includes it wrote it; a
    // change to that, in an engine update, shows here.
    it.each([
      ['a file', ['Zed -> Yan', '!include faulty.puml'], 'faulty.puml', 2],
      ['a file in a folder', ['!include parts/faulty.puml'], 'parts/faulty.puml', 1],
      ['a file included by an included file', ['Zed -> Yan', '!include parts/through.puml'], './faulty.puml', 2],
      ['a section of a file', ['!includesub sections.puml!PART'], 'sections.puml!PART', 1],
      ['a theme of a folder', ['!theme faulty from themes'], 'faulty from themes', 1],
      ['a file named through a variable', ['!$file = "faulty.puml"', '!include $file'], 'faulty.puml', null],
    ])('is blamed on %s by the name its include wrote, which tells the line of the diagram', async (_what, lines, origin, line) => {
      const { svg, session } = await draw(...lines);
      expect(recognizeEngineError(svg)).toMatchObject({ line: null, origin });
      const asked = session.requests.map(({ path, from, answer }) => ({
        path,
        from,
        ...('delivered' in answer ? { id: answer.delivered } : {}),
      }));
      expect(includeLineOf(['@startuml', ...lines, '@enduml'].join('\n'), origin, asked)).toBe(line);
    });
  });

  it('takes a path from a variable, and a bare name from a search folder', async () => {
    const { svg } = await draw('!$file = "skin.iuml"', '!include $file');
    expect(labels(svg)).toContain('fromSearchFolder');
  });

  it('includes a file again only with !include_many', async () => {
    const once = await draw('!include common.puml', '!include common.puml');
    expect(labels(once.svg).filter((label) => label === 'fromCommon')).toHaveLength(1);
    const many = await draw('!include_many common.puml', '!include_many common.puml');
    expect(labels(many.svg).filter((label) => label === 'fromCommon')).toHaveLength(2);
  });

  it('fails a second !include_once of the same file, spelled another way', async () => {
    const { svg } = await draw('!include_once common.puml', '!include_once ./common.puml');
    expect(recognizeEngineError(svg)).not.toBeNull();
  });

  it('does not ask for a file behind a branch the diagram does not take', async () => {
    const { svg, session } = await draw('!if (0)', '!include missing.puml', '!endif', 'A -> B');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(session.dependencies.size).toBe(0);
  });

  it('takes the inside of a file that holds a whole diagram', async () => {
    const { svg } = await draw('!include whole.puml');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg)).toContain('fromWhole');
  });

  it.each([
    ['../../outside/secret.puml', { kind: 'outside' }],
    ['linked/secret.puml', { kind: 'read', refusal: 'link' }],
    ['missing.puml', { kind: 'missing', searched: true }],
  ])('refuses %s, naming the same path the engine names', async (path, reason) => {
    const { svg, session } = await draw(`!include ${path}`);
    expect(labels(svg)).not.toContain('secret');
    expect(recognizeEngineError(svg)?.message).toBe(`cannot include ${path}`);
    expect(session.failures).toEqual([{ path, reason }]);
  });

  it('refuses every include of a document that gets none', async () => {
    const session = new IncludeSession({ available: false, why: 'untrusted' }, () => undefined);
    const svg = await client.render('@startuml\n!include common.puml\n@enduml', false, session.load);
    expect(recognizeEngineError(svg)?.message).toBe('cannot include common.puml');
    expect(session.failures).toEqual([{ path: 'common.puml', reason: { kind: 'unavailable', why: 'untrusted' } }]);
  });

  it('fails a local include of a render given no loader, as before', async () => {
    const svg = await client.render('@startuml\n!include common.puml\n@enduml', false);
    expect(recognizeEngineError(svg)?.message).toBe('cannot include common.puml');
  });
});

describe('the palette of a diagram whose included file picks a theme or a library', () => {
  let client: RendererClient;
  let temp: string;
  let root: string;

  beforeAll(async () => {
    client = new RendererClient(workerPath, log);
    temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-include-palette-')));
    root = join(temp, 'ws');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'white-page.iuml'), '!theme cerulean\n');
    await writeFile(join(root, 'c4.iuml'), '!include <C4/C4_Container>\n');
  });

  afterAll(async () => {
    client.dispose();
    await rm(temp, { recursive: true, force: true });
  });

  it.each([
    ['a theme made for a white page', '!include white-page.iuml\nAlice -> Bob : hello'],
    ['the C4 library', '!include c4.iuml\nContainer(web, "Web app", "TypeScript")'],
  ])('is drawn again, in the light palette, when the dark one is asked for: %s', async (_what, body) => {
    const access: IncludeAccess = { available: true, scope: { root, documentFolder: root, searchFolders: [] } };
    const palettes = new ThemePalettes((source, dark) => client.render(source, dark));
    const source = `@startuml\n${body}\n@enduml`;
    const asked: boolean[] = [];
    const { palette, result } = await drawReadable(
      source,
      true,
      (themed, dark, included) => palettes.resolve(themed, dark, included),
      async (dark) => {
        asked.push(dark);
        const session = new IncludeSession(access, () => undefined);
        const svg = await client.render(source, dark, session.load);
        return {
          svg,
          failedIncludes: new Map(),
          dependencies: [],
          includedStyle: { themes: session.themes, whitePageLibrary: session.whitePageLibrary },
        };
      }
    );
    expect(asked).toEqual([true, false]);
    expect(palette).toBe(false);
    expect(recognizeEngineError(result.svg)).toBeNull();
  });
});

describe('a library made for a white page, with a theme read from a folder', () => {
  let client: RendererClient;
  let temp: string;
  let access: IncludeAccess;

  beforeAll(async () => {
    client = new RendererClient(workerPath, log);
    temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-include-library-theme-')));
    const root = join(temp, 'ws');
    await mkdir(join(root, 'themes'), { recursive: true });
    // A theme that sets words and no colour, as the language themes of the library do.
    await writeFile(join(root, 'themes', 'puml-theme-words.puml'), '!$LEGEND_TITLE_TEXT ?= "Words"\n');
    access = { available: true, scope: { root, documentFolder: root, searchFolders: [] } };
  });

  afterAll(async () => {
    client.dispose();
    await rm(temp, { recursive: true, force: true });
  });

  /** Draws the lines as the extension does, the dark palette asked for: the palettes drawn in, the one taken, and the drawing. */
  const drawn = async (...lines: string[]): Promise<{ asked: boolean[]; palette: boolean; svg: string; themes: readonly string[] }> => {
    const palettes = new ThemePalettes((source, dark) => client.render(source, dark));
    const source = ['@startuml', ...lines, '@enduml'].join('\n');
    const asked: boolean[] = [];
    let themes: readonly string[] = [];
    const { palette, result } = await drawReadable(
      source,
      true,
      (themed, dark, included) => palettes.resolve(themed, dark, included),
      async (dark) => {
        asked.push(dark);
        const session = new IncludeSession(access, () => undefined);
        const svg = await client.render(source, dark, session.load);
        themes = [...session.themes];
        return {
          svg,
          failedIncludes: new Map(),
          dependencies: [],
          includedStyle: { themes: session.themes, whitePageLibrary: session.whitePageLibrary },
        };
      }
    );
    return { asked, palette, svg: result.svg, themes };
  };
  const C4 = ['!include <C4/C4_Context>', 'Person(customer, "Customer")', 'System(shop, "Shop")', 'Rel(customer, shop, "Orders")', 'SHOW_LEGEND()'];

  it('is drawn once, in the light palette, when the theme sets words and no colour', async () => {
    const themed = await drawn('!theme words from themes', ...C4);
    expect(recognizeEngineError(themed.svg)).toBeNull();
    // The theme was read, and its word is the legend's title.
    expect(themed.themes).toEqual(['!$LEGEND_TITLE_TEXT ?= "Words"']);
    expect(labels(themed.svg).map((label) => label.trim())).toContain('Words');
    // The library decides before the theme's lines are known, and they do not turn it.
    expect(themed.asked).toEqual([false]);
    expect(themed.palette).toBe(false);
    // As the library alone does.
    const alone = await drawn(...C4);
    expect(alone.asked).toEqual([false]);
    expect(alone.palette).toBe(false);
  });

  it('leaves a diagram without the library, with the same theme, in the palette asked for', async () => {
    const other = await drawn('!theme words from themes', 'Alice -> Bob : hello');
    expect(recognizeEngineError(other.svg)).toBeNull();
    expect(other.themes).toEqual(['!$LEGEND_TITLE_TEXT ?= "Words"']);
    expect(other.palette).toBe(true);
  });
});

describe('the path an include line asks for', () => {
  let client: RendererClient;

  beforeAll(() => {
    client = new RendererClient(workerPath, log);
  });

  afterAll(() => {
    client.dispose();
  });

  /** The paths the engine asks the loader for while it draws `lines`. */
  const askedFor = async (...lines: string[]): Promise<string[]> => {
    const asked: string[] = [];
    await client.render(['@startuml', ...lines, '@enduml'].join('\n'), false, (path) => {
      asked.push(path);
      return Promise.resolve({ id: `/ws/${String(asked.length)}`, text: '' });
    });
    return asked;
  };

  const space = (code: number): string => String.fromCharCode(code);

  it.each([
    '!include common.puml',
    '!include_once common.puml',
    '!include_many common.puml',
    '  \t!include indented.puml',
    `!include${space(0x3000)}ideographic.puml`,
    `!include${space(0x2003)}em.puml`,
    `!include common.puml${space(0xa0)}`,
    `!include common.puml${space(0x3000)}`,
    "!include common.puml /' note '/",
    "!include common.puml\t/' note '/\t",
    `!include common.puml /' note '/${space(0xa0)}`,
    "!include common.puml /' a '/ /' b '/",
    "!include common.puml /' note '/ x",
    "!include /' note '/ common.puml",
    "!include common.puml ' not a comment",
    '!include common.puml!PART',
    '!include a!b!c.puml',
    '!include common.puml !PART',
    '!include "quoted name.puml"',
  ])('is read from %j as the engine reads it', async (line) => {
    const path = includePathOf(line)?.path;
    expect(path).toBeDefined();
    await expect(askedFor(line)).resolves.toEqual([path]);
  });

  it.each(['!INCLUDE common.puml', '!includedef common.puml'])(
    'is not read from %j, for which the engine asks for no file',
    async (line) => {
      expect(includePathOf(line)).toBeNull();
      await expect(askedFor(line)).resolves.toEqual([]);
    }
  );

  it.each([
    ['!include common.puml', true],
    ['!common = "other"\n!include common.puml', false],
    ['!define common other\n!include common.puml', false],
    ['!puml = "z"\n!include common.puml', false],
    ['!$f = "common.puml"\n!include $f', false],
  ])('is taken as written from %j only when the engine asks for it as written', async (source, literal) => {
    const [directive] = includeDirectives(source);
    expect(directive?.literal).toBe(literal);
    const asked = await askedFor(...source.split('\n'));
    expect(asked[0] === directive?.path).toBe(literal);
  });
});

describe('a selector, !includesub and !theme … from through the session', () => {
  let client: RendererClient;
  let temp: string;
  let root: string;
  let access: IncludeAccess;

  beforeAll(async () => {
    client = new RendererClient(workerPath, log);
    temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-include-sections-')));
    root = join(temp, 'ws');
    await mkdir(join(root, 'themes'), { recursive: true });
    await writeFile(
      join(root, 'ids.puml'),
      '@startuml(id=FIRST)\nAlice -> Bob : fromFirst\n@enduml\n@startuml(id=SECOND)\nCarol -> Dave : fromSecond\n@enduml\n'
    );
    await writeFile(
      join(root, 'subs.puml'),
      '!startsub PART\nEve -> Frank : fromSub\n!endsub\nGina -> Hal : outsideTheSub\n'
    );
    // A painted page: the engine leaves a white one unpainted, as its own.
    await writeFile(join(root, 'themes', 'puml-theme-whitepage.puml'), '---\nname: whitepage\n---\nskinparam backgroundColor #FEFEFE\n');
    await writeFile(join(root, 'themes', 'puml-theme-ink.puml'), 'skinparam defaultFontColor #202020\nskinparam ArrowColor #202020\n');
    await writeFile(join(root, 'puml-theme-sections.puml'), '@startuml\n!theme cerulean\nAlice -> Bob : fromOrdinaryInclude\n@enduml\n');
    await writeFile(join(root, 'style.iuml'), '!theme ink from themes\n');
    access ={ available: true, scope: { root, documentFolder: root, searchFolders: [] } };
  });

  afterAll(async () => {
    client.dispose();
    await rm(temp, { recursive: true, force: true });
  });

  const draw = async (
    ...lines: string[]
  ): Promise<{ svg: string; session: IncludeSession }> => {
    const session = new IncludeSession(access, () => undefined);
    const svg = await client.render(['@startuml', ...lines, '@enduml'].join('\n'), false, session.load);
    return { svg, session };
  };

  it.each(['SECOND', '1', 'SE.OND'])('draws the diagram chosen by %s in a file of several', async (selector) => {
    const { svg, session } = await draw(`!include ids.puml!${selector}`);
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg)).toContain('fromSecond');
    expect(labels(svg)).not.toContain('fromFirst');
    expect(session.failures).toEqual([]);
  });

  it.each(['THIRD', '2', '(', '999999999999999999999'])('reports the invalid selector %s', async (selector) => {
    const { svg, session } = await draw(`!include ids.puml!${selector}`);
    expect(recognizeEngineError(svg)?.message).toBe(`cannot include ids.puml!${selector}`);
    expect(session.failures).toEqual([]);
    expect(session.dependencies).toContain(join(root, 'ids.puml'));
  });

  it('includes different selections of the same file, keeping duplicate detection in the engine', async () => {
    const { svg } = await draw('!include ids.puml!FIRST', '!include ids.puml!SECOND', '!include ./ids.puml!FIRST');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg).filter((label) => label === 'fromFirst')).toHaveLength(1);
    expect(labels(svg).filter((label) => label === 'fromSecond')).toHaveLength(1);
  });

  it('uses the first diagram when no selector is given', async () => {
    const { svg } = await draw('!include ids.puml');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg)).toContain('fromFirst');
    expect(labels(svg)).not.toContain('fromSecond');
  });

  it('draws the sub !includesub takes from a file, and nothing else of it', async () => {
    const { svg, session } = await draw('!includesub subs.puml!PART');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(labels(svg)).toContain('fromSub');
    expect(labels(svg)).not.toContain('outsideTheSub');
    expect(session.failures).toEqual([]);
  });

  it('fails an !includesub of a sub the file does not have, saying why', async () => {
    const { svg, session } = await draw('!includesub subs.puml!OTHER');
    expect(recognizeEngineError(svg)?.message).toBe('cannot include subs.puml!OTHER');
    expect(session.failures).toEqual([]);
  });

  it('draws with a theme read from a folder, and keeps its lines for the palette', async () => {
    const { svg, session } = await draw('!theme whitepage from themes', 'Alice -> Bob : themed');
    expect(recognizeEngineError(svg)).toBeNull();
    expect(svg.toUpperCase()).toContain('#FEFEFE');
    expect(session.themes).toEqual(['skinparam backgroundColor #FEFEFE']);
  });

  it('says which theme file was not found', async () => {
    const { svg, session } = await draw('!theme missing from themes');
    expect(recognizeEngineError(svg)?.message).toBe('Cannot load theme missing in themes');
    expect(session.failures).toEqual([
      { path: 'themes/puml-theme-missing.puml', reason: { kind: 'missing', searched: false } },
    ]);
  });

  it.each([
    ['a local theme with a background', '!theme whitepage from themes'],
    ['a local theme with fixed dark text', '!theme ink from themes'],
    ['a variable theme name', '!$theme = "ink"\n!theme $theme from themes'],
    ['an ordinary include with a theme-shaped name', '!include puml-theme-sections.puml'],
    ['an included file that reads a theme from a folder', '!include style.iuml'],
  ])('chooses a readable palette for %s', async (_what, directive) => {
    const palettes = new ThemePalettes((source, dark) => client.render(source, dark));
    const source = `@startuml\n${directive}\nAlice -> Bob : hello\n@enduml`;
    const asked: boolean[] = [];
    const { palette, result } = await drawReadable(
      source,
      true,
      (themed, dark, included) => palettes.resolve(themed, dark, included),
      async (dark) => {
        asked.push(dark);
        const session = new IncludeSession(access, () => undefined);
        const svg = await client.render(source, dark, session.load);
        return {
          svg,
          failedIncludes: new Map(),
          dependencies: [],
          includedStyle: { themes: session.themes, whitePageLibrary: session.whitePageLibrary },
        };
      }
    );
    expect(asked).toEqual([true, false]);
    expect(palette).toBe(false);
    expect(recognizeEngineError(result.svg)).toBeNull();
  });
});
