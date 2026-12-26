import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { Worker } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { NAMED_COLORS, findColors } from '../../src/core/colors';
import { EMOJI_UNAVAILABLE } from '../../src/core/constants';
import { englishMessages, errorMessage } from '../../src/core/messages';
import type { DiagramCalls, DrawnElement, RenderResponseMessage } from '../../src/core/types';
import { SUPPORTED_DIAGRAMS } from '../../src/grammar/plantuml';
import { newNameRefusal, renameAt, type NamePlace, type RenameTarget } from '../../src/language/alias-rename';
import { DIRECTIVES, expandSnippet, SNIPPETS, TEMPLATES } from '../../src/language/completion';
import { diagramCalls } from '../../src/language/diagram-calls';
import { diagramKind, type DiagramKind } from '../../src/language/diagram-kind';
import { helpFor, type Help } from '../../src/language/hover';
import { LibraryDeclarations } from '../../src/language/macro-sources';
import { protect } from '../../src/language/protected';
import {
  EXAMPLE_BODIES,
  propertyHelp,
  selectorText,
  settingSuggestions,
  skinparamHelp,
  SKINPARAMS,
  STYLE_PROPERTIES,
  STYLE_RULES,
  styleExample,
  type OfferedSkinparam,
  type StyleNames,
  type ValueKind,
} from '../../src/language/style';
import { recognizeEngineError } from '../../src/render/engine-error';
import { drawnTitle } from '../../src/render/title';
import { elementLines } from '../../src/viewer/element-lines';
import {
  choosePalette,
  labelContrast,
  lightenLinks,
  MIN_DRAWN_CONTRAST,
  MIN_TEXT_CONTRAST,
  probeSource,
  ThemePalettes,
  weakestTextContrast,
} from '../../src/render/palette';

/**
 * Runs the built dist/worker.js as-is — WASM Graphviz, DOM shims and all.
 * Passing here means diagrams render with no Java and no network.
 * Requires `npm run bundle` (the npm test script does this).
 */
const workerPath = join(__dirname, '../../dist/worker.js');

let worker: Worker;
let nextId = 1;
const pending = new Map<number, { resolve: (message: RenderResponseMessage) => void; reject: (e: Error) => void }>();

/** What the worker answers for `source`: the SVG, and what it read from the drawing before cleaning it. */
function answer(source: string, dark = false): Promise<RenderResponseMessage> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, source, dark });
  });
}

function render(source: string, dark = false): Promise<string> {
  return answer(source, dark).then((message) => message.svg ?? '');
}

beforeAll(() => {
  expect(existsSync(workerPath), 'dist/worker.js missing — run `npm run bundle` first').toBe(true);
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
      entry.resolve(message);
    }
  });
});

afterAll(async () => {
  await worker.terminate();
});

describe('render worker (dist)', () => {
  it('renders a use-case diagram with Graphviz layout', async () => {
    const svg = await render(
      [
        '@startuml',
        'left to right direction',
        'actor "Guest" as Guest',
        'actor "Admin" as Admin',
        'rectangle "Product" {',
        '  usecase "Browse items" as View',
        '  usecase "Invite members" as Invite',
        '}',
        'Guest --> View',
        'Admin --> Invite',
        '@enduml',
      ].join('\n')
    );

    expect(svg).toMatch(/<svg/);
    expect(svg).toContain('Browse items');
    expect(svg).toContain('Invite members');
    // Ellipses only appear when the Graphviz (WASM) layout ran.
    expect(svg).toMatch(/<ellipse/);
  });

  it('renders a sequence diagram', async () => {
    const svg = await render('@startuml\nUser -> System : add item\nSystem --> User : done\n@enduml');
    expect(svg).toMatch(/<svg/);
    expect(svg).toContain('add item');
  });

  it('renders a state diagram', async () => {
    const svg = await render('@startuml\n[*] --> Draft\nDraft --> Confirmed : approve\n@enduml');
    expect(svg).toMatch(/<svg/);
    expect(svg).toContain('Draft');
  });

  it('renders CJK (full-width) labels without corruption', async () => {
    // CJK characters are the one fixture that cannot be expressed in
    // ASCII: they exercise the full-width branch of the text metrics.
    const svg = await render('@startuml\nactor "利用者" as U\nU -> B : 追加\n@enduml');
    expect(svg).toMatch(/<svg/);
    expect(svg).toContain('利用者');
    expect(svg).toContain('追加');
  });

  it('renders many diagrams back to back without mixing results', async () => {
    const sources = [1, 2, 3, 4, 5].map(
      (n) => `@startuml\nA${String(n)} -> B${String(n)} : m${String(n)}\n@enduml`
    );
    const results = await Promise.all(sources.map((source) => render(source)));

    expect(results).toHaveLength(5);
    for (const [index, svg] of results.entries()) {
      expect(svg).toMatch(/<svg/);
      // Serialisation guarantees each result carries its own label.
      expect(svg).toContain(`m${String(index + 1)}`);
    }
  });

  it('reads a diagram the same way whatever was rendered before it', async () => {
    // Ten lines of messages read as a sequence diagram — the engine's
    // first choice — and as a class diagram. The engine tries the diagram
    // type of the previous render first, for sources of ten lines or more.
    const messages = [
      '@startuml',
      'Alice -> Bob : request',
      'Bob -> Carol : forward',
      'Carol -> Dave : lookup',
      'Dave -> Carol : result',
      'Carol -> Bob : answer',
      'Bob -> Alice : response',
      'Alice -> Eve : notify',
      'Eve -> Alice : ack',
      '@enduml',
    ].join('\n');

    await render('@startuml\nAlice -> Bob : hi\n@enduml');
    const afterSequence = await render(messages);
    await render('@startuml\nclass Order\nclass Line\nOrder --> Line\n@enduml');
    const afterClass = await render(messages);

    expect(afterClass).toBe(afterSequence);
  });

  it('returns syntax errors as a diagram and keeps rendering afterwards', async () => {
    const broken = await render('@startuml\n@@@ not valid @@@\n@enduml');
    expect(broken).toMatch(/<svg/);
    expect(broken).toMatch(/Syntax Error|Error/i);

    const next = await render('@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(next).toMatch(/<svg/);
    expect(next).toContain('Hello');
  });

  // How the engine reads the shape of its input. The preview, the export and
  // the error messages are built around this, so it is re-checked on every
  // engine update. Upstream's TextareaSource (from 1.2026.9) ignores lines
  // before @startuml, puts one in front of a source without it, closes a
  // diagram that has no @enduml, and reads a start line only with `@`. When
  // an update fails here, take the new behaviour on purpose: adjust these,
  // src/core/shape.ts and the export tests, and say what changes for users in
  // the changelog.
  describe('the shape of the input (re-check on every engine update)', () => {
    it('draws only the first of two diagrams in one source', async () => {
      const svg = await render('@startuml\nAlice -> Bob : first\n@enduml\n@startuml\nCarol -> Dave : second\n@enduml');
      expect(svg).toContain('first');
      expect(svg).not.toContain('second');
    });

    it('draws only the first page unless the diagram starts with ignore newpage', async () => {
      for (const page of ['newpage', '@newpage', 'newpage:Next', '@NEWPAGE: 次']) {
        const body = `Alice -> Bob : page1\n${page}\nCarol -> Dave : page2`;
        const svg = await render(`@startuml\n${body}\n@enduml`);
        expect(svg).toContain('page1');
        expect(svg).not.toContain('page2');
        const single = await render(`@startuml\nignore newpage\n${body}\n@enduml`);
        expect(single).toContain('page1');
        expect(single).toContain('page2');
      }
    });

    it('draws only the first page when a variable joins literal strings into a page break', async () => {
      const body = '!$cut = "new" + "page"\nAlice -> Bob : first\n$cut\nBob -> Alice : second';
      const svg = await render(`@startuml\n${body}\n@enduml`);
      expect(svg).toContain('first');
      expect(svg).not.toContain('second');
      const single = await render(`@startuml\nignore newpage\n${body}\n@enduml`);
      expect(single).toContain('first');
      expect(single).toContain('second');
    });

    it('reads bare page breaks, commands after comments and messages from a participant named newpage', async () => {
      for (const page of ['newpage', "/' comment '/ @newpage", 'newpage -> next topic']) {
        const svg = await render(`A -> B : page1\n${page}\nB -> C : page2`);
        expect(svg).toContain('page1');
        expect(svg).not.toContain('page2');
      }
      const message = await render('newpage -->> Bob : first\nBob -> Alice : second');
      expect(message).toContain('first');
      expect(message).toContain('second');
    });

    it('does not end a diagram at an @enduml in a block comment or a string', async () => {
      const comment = await render("@startuml\nAlice -> Bob : before\n/'\n@enduml\n'/\nCarol -> Dave : after\n@enduml");
      expect(comment).toContain('after');
      const string = await render('@startuml\nAlice -> Bob : "@enduml"\nCarol -> Dave : after\n@enduml');
      expect(string).toContain('after');
    });

    it('takes the comment a line ends with off, in a note too, and draws one with more after it', async () => {
      // As the names on a line are read (src/language/protected.ts).
      const svg = await render(
        [
          '@startuml',
          "Alice -> Bob : one /' two '/",
          "Bob -> Alice : three /' four /' five '/",
          "Alice -> Bob : six /' seven '/ eight",
          "note over Bob /' nine '/",
          "ten /' eleven '/",
          "end note /' twelve '/",
          "Bob -> Alice : thir/'''teen'''/ty",
          '@enduml',
        ].join('\n')
      );
      expect(svg).not.toMatch(/Syntax Error/);
      for (const drawn of ['one', 'three', 'four', 'six', 'seven', 'eight', 'ten', 'thirty']) {
        expect(svg, drawn).toContain(drawn);
      }
      for (const off of ['two', 'five', 'nine', 'eleven', 'twelve', 'teen']) {
        expect(svg, off).not.toContain(off);
      }
    });

    it('reads start, end and newpage lines in a multi-line note or legend as its text', async () => {
      // What the extension reads as a note's text when it divides a source
      // into diagrams (see forEachShapeLine).
      const note = await render(
        '@startuml\nAlice -> Bob : before\nnote over Alice\n  @startuml\n  @enduml\nnewpage\nend note\nlegend right\n@enduml\nendlegend\nCarol -> Dave : after\n@enduml'
      );
      expect(note).toContain('after');
      expect(note).toContain('@startuml');
      expect(note).not.toMatch(/Syntax Error/);
      const braces = await render('@startuml\nclass Foo\nnote top of Foo {\n@enduml\n}\nclass After\n@enduml');
      expect(braces).toContain('After');
      expect(braces).not.toMatch(/Syntax Error/);
      // A note of one line has no text below it.
      const oneLine = await render('@startuml\nAlice -> Bob : first\nnote over Alice : hi\n@enduml\n@startuml\nCarol -> Dave : second\n@enduml');
      expect(oneLine).toContain('first');
      expect(oneLine).not.toContain('second');
    });

    it('ends a note only at an end line of its own, reading a note left open on into the next diagram', async () => {
      const spaced = await render('@startuml\nAlice -> Bob : x\nnote over Alice\n@enduml\n   End Note  \nCarol -> Dave : after\n@enduml');
      expect(spaced).toContain('after');
      expect(spaced).not.toMatch(/Syntax Error/);
      expect(await render('@startuml\nAlice -> Bob : x\nnote over Alice\n@enduml\nend  note\nCarol -> Dave : after\n@enduml')).toMatch(
        /Syntax Error/
      );
      expect(await render('@startuml\nAlice -> Bob : x\nnote over Alice\nunfinished\n@enduml')).toMatch(/Syntax Error/);
      // Which is why the extension reads such a note's lines as any others.
      const open = await render(
        '@startuml\nAlice -> Bob : first\nnote over Alice\nunfinished\n@enduml\n@startuml\nBob -> Alice : second\nnote over Bob\ndone\nend note\n@enduml'
      );
      expect(open).toContain('second');
      expect(open).not.toMatch(/Syntax Error/);
    });

    it('draws a source with a line before @startuml, without that line', async () => {
      const svg = await render('title Before\n@startuml\nAlice -> Bob : x\n@enduml');
      expect(svg).toContain('Alice');
      expect(svg).not.toContain('Before');
    });

    it('draws a source without @startuml as a diagram', async () => {
      const svg = await render('Alice -> Bob : no start line');
      expect(svg).toContain('no start line');
      expect(svg).not.toContain('Diagram not supported');
    });

    it('closes a diagram that has no @enduml', async () => {
      const svg = await render('@startuml\nAlice -> Bob : open');
      expect(svg).toContain('open');
    });

    it('does not read \\startuml as a start line', async () => {
      const svg = await render('\\startuml\nAlice -> Bob : x\n\\enduml');
      expect(svg).toMatch(/Syntax Error/);
    });
  });

  it('strips scripts and event handlers from the SVG', async () => {
    const svg = await render('@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son\w+=/i);
  });

  it('keeps nothing of the source that the picture does not show', async () => {
    // The engine embeds the source in a plantuml-src processing instruction
    // and tags elements with their names — aliases and hidden ones included.
    const svg = await render(
      [
        '@startuml',
        "' zq-line-comment",
        "/' zq-block-comment '/",
        '!$unused = "zq-variable"',
        'class "Order Service" as zq_alias',
        'class Customer',
        'class zq_hidden',
        'Customer --> zq_alias',
        'hide zq_hidden',
        '@enduml',
      ].join('\n')
    );

    // What is drawn stays.
    expect(svg).toContain('Order Service');
    expect(svg).toContain('Customer');
    // What is not drawn is gone, and so is what carried it.
    expect(svg).not.toMatch(/zq[-_]/);
    expect(svg).not.toMatch(/<\?|<!--/);
    expect(svg).not.toMatch(/\sdata-/);
  });

  it('keeps the label of a link and nothing of where it leads', async () => {
    // The engine wraps what a link draws in an <a> whose title repeats the target.
    const svg = await render(
      ['@startuml', 'participant Carol [[https://zq.example/c]]', 'Alice -> Carol : [[https://zq.example/b go]]', '@enduml'].join(
        '\n'
      )
    );

    expect(svg).toContain('Carol');
    expect(svg).toContain('go');
    expect(svg).not.toContain('zq.example');
    expect(svg).not.toMatch(/<a\b/);
  });

  it('writes the characters XML does not allow as U+FFFD, in labels and in tooltips', async () => {
    // One of them makes the whole file unreadable as XML (see sanitizeSvg).
    const svg = await render(
      ['@startuml', 'Alice -> Bob : [[#target{TIP(\u0001)} LNK(\u000b)]]', 'Bob -> Alice : NON[\uffff]', 'note right: NUL[\u0000]', '@enduml'].join(
        '\n'
      )
    );

    expect(svg).toContain('title="TIP(\ufffd)"');
    expect(svg).toContain('LNK(\ufffd)');
    expect(svg).toContain('NON[\ufffd]');
    expect(svg).toContain('NUL[\ufffd]');
    // eslint-disable-next-line no-control-regex -- the control characters are what it looks for.
    expect(svg).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u);
  });

  it('produces different output in dark mode', async () => {
    const light = await render('@startuml\nAlice -> Bob : Hello\n@enduml', false);
    const dark = await render('@startuml\nAlice -> Bob : Hello\n@enduml', true);
    expect(light).not.toBe(dark);
  });

  it('contains no external rendering service URLs', async () => {
    const svg = await render('@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(svg).not.toMatch(/plantuml\.com|kroki|unpkg|jsdelivr/i);
  });

  describe('themes, icons and emoji', () => {
    /** The fill colours an SVG uses. */
    function fills(svg: string): Set<string> {
      return new Set([...svg.matchAll(/fill="(#[0-9A-Fa-f]{3,8})"/g)].map((m) => m[1] ?? ''));
    }

    it('applies a !theme from the bundled theme library', async () => {
      const plain = fills(await render('@startuml\nAlice -> Bob : Hello\n@enduml'));
      const themed = fills(await render('@startuml\n!theme cerulean\nAlice -> Bob : Hello\n@enduml'));
      expect([...themed].filter((colour) => !plain.has(colour))).not.toEqual([]);
    });

    /** The licence each theme's header declares, from a script that fills PLANTUML_THEMES. */
    function themeLicences(path: string): Map<string, string> {
      const sandbox: { PLANTUML_THEMES?: Record<string, string> } = {};
      runInNewContext(readFileSync(path, 'utf8'), sandbox);
      const licences = new Map<string, string>();
      for (const [name, text] of Object.entries(sandbox.PLANTUML_THEMES ?? {})) {
        const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
        licences.set(name, /^license:[ \t]*(.*)$/m.exec(header)?.[1]?.trim() ?? '');
      }
      return licences;
    }

    it("ships only the themes under MIT or PlantUML's own", () => {
      const shipped = themeLicences(join(__dirname, '../../dist/engine/themes.cjs'));
      expect(shipped.size).toBeGreaterThan(0);
      expect([...shipped].filter(([, licence]) => licence !== '' && licence !== 'MIT')).toEqual([]);

      // The package's own library does hold themes under other licences, so
      // the filter in scripts/build.mjs is doing something.
      const all = themeLicences(createRequire(__filename).resolve('@plantuml/core/themes.js'));
      expect([...all.keys()].filter((name) => !shipped.has(name))).not.toEqual([]);
    });

    it('reports a theme that is not shipped the way the engine reports an unknown one', async () => {
      const svg = await render('@startuml\n!theme sunlust\nAlice -> Bob : Hello\n@enduml');
      expect(svg).toContain('Cannot load theme sunlust');
    });

    it('draws a themed diagram in a palette its theme can be read in', async () => {
      const palettes = new ThemePalettes(render);
      const themed = (name: string): string =>
        `@startuml\n!theme ${name}\nAlice -> Bob : Hello\n@enduml`;

      // Made for a white page: dark text and no background of its own.
      expect(await palettes.resolve(themed('plain'), true)).toBe(false);
      expect(await palettes.resolve(themed('plain'), false)).toBe(false);
      // Made for a dark page: white text and no background of its own.
      expect(await palettes.resolve(themed('cyborg'), false)).toBe(true);
      expect(await palettes.resolve(themed('cyborg'), true)).toBe(true);
      // Paints its own background: the same in either palette.
      expect(await palettes.resolve(themed('blueprint'), true)).toBe(true);
      expect(await palettes.resolve(themed('blueprint'), false)).toBe(false);
      // No theme, or one the engine cannot load: as asked.
      expect(await palettes.resolve('@startuml\nAlice -> Bob : Hello\n@enduml', true)).toBe(true);
      expect(await palettes.resolve(themed('sunlust'), true)).toBe(true);
    });

    it('never picks the palette a bundled theme is harder to read in', async () => {
      const names = [...themeLicences(join(__dirname, '../../dist/engine/themes.cjs')).keys()];
      expect(names.length).toBeGreaterThan(30);

      for (const name of names) {
        const probe = probeSource([`!theme ${name}`]);
        const light = labelContrast(await render(probe, false), false);
        const dark = labelContrast(await render(probe, true), true);
        // The probe's label is found for every theme, so each one is measured.
        expect(light, name).toBeDefined();
        expect(dark, name).toBeDefined();
        const measured = { light: light ?? 0, dark: dark ?? 0 };
        const reachable = Math.min(MIN_TEXT_CONTRAST, Math.max(measured.light, measured.dark));
        for (const asked of [false, true]) {
          const used = choosePalette(asked, measured) ? measured.dark : measured.light;
          expect(used, `${name}, ${asked ? 'dark' : 'light'} asked`).toBeGreaterThanOrEqual(reachable);
        }
      }
    });

    it('renders an OpenIconic icon', async () => {
      const plain = await render('@startuml\nAlice -> Bob : done\n@enduml');
      const icon = await render('@startuml\nAlice -> Bob : <&check> done\n@enduml');
      expect(icon.split('<path').length).toBeGreaterThan(plain.split('<path').length);
    });

    it('fails a diagram with an emoji with the error the extension explains', async () => {
      // The emoji images are not bundled; the preview and the export turn
      // this error into a message of their own.
      await expect(render('@startuml\nAlice -> Bob : <:smile:> hi\n@enduml')).rejects.toThrow(EMOJI_UNAVAILABLE);
    });
  });

  describe('a call that matches no definition (re-check on every engine update)', () => {
    const SEND = ['!procedure $send($from, $to, $text)', '$from -> $to : $text', '!endprocedure'];
    const failureOf = async (...lines: string[]): Promise<{ message: string; line: number | null } | null> => {
      const failure = recognizeEngineError(await render(['@startuml', ...SEND, ...lines, '@enduml'].join('\n')));
      return failure === null ? null : { message: failure.message, line: failure.line };
    };

    it('is told of the name, on the line of the call, in words the extension explains', async () => {
      // Too few arguments, too many, and one by a name the procedure does not have.
      for (const call of ['$send("A", "B")', '$send("A", "B", "hi", "more")', '$send("A", "B", $colour="red")']) {
        const failure = await failureOf('Alice -> Bob', call);
        expect(failure, call).toEqual({ message: 'Function not found $send', line: 6 });
        expect(errorMessage(failure?.message ?? '', englishMessages), call).toBe(
          'The call to $send does not match its definition. Check the number of arguments, and the names of any passed by name.'
        );
      }
      // The call that matches is drawn.
      expect(await failureOf('$send("A", "B", "hi")')).toBeNull();
    });

    it('is not what the engine says of a name it does not know', async () => {
      // A line it cannot read, not a call: the words for that stay.
      expect((await failureOf('$nothing("A")'))?.message).toMatch(/^Syntax Error\?/);
    });

    it('in an expression is told of the name in other words, for a name no function has too, and the extension explains them', async () => {
      const TWICE = ['!function $twice($a)', '!return $a * 2', '!endfunction'];
      const ADD = ['!function $add($a, $b = 1)', '!return $a + $b', '!endfunction'];
      const explained = (name: string): string =>
        `No function named ${name} takes these arguments. Check the name and the number of arguments. In an expression, pass each parameter that has no default value by position, not by name.`;
      // Too many arguments and too few, a parameter with no default passed by name, a name no
      // function has, and a function of the engine's own: one it does not have, and one given too many.
      for (const [call, name] of [
        ['$twice(1, 2)', '$twice'],
        ['$twice()', '$twice'],
        ['$add($a = 5)', '$add'],
        ['$nothing(1)', '$nothing'],
        ['%nothing("a")', '%nothing'],
        ['%strlen("a", "b")', '%strlen'],
      ] as const) {
        const failure = await failureOf(...TWICE, ...ADD, `!$x = ${call}`, 'Alice -> Bob : $x');
        expect(failure, call).toEqual({ message: `Unknown built-in function ${name}`, line: 11 });
        expect(errorMessage(failure?.message ?? '', englishMessages), call).toBe(explained(name));
      }
      // The same in a condition. Outside an expression the parameter passed by name is taken,
      // and the calls that match are drawn.
      expect((await failureOf(...TWICE, '!if $twice(1, 2) == 2', 'Alice -> Bob', '!endif'))?.message).toBe('Unknown built-in function $twice');
      expect(await failureOf(...ADD, 'Alice -> Bob : $add($a = 5)')).toBeNull();
      expect(await failureOf(...TWICE, ...ADD, '!$x = $twice(1) + $add(5, $b = 2)', 'Alice -> Bob : $x')).toBeNull();
    });
  });

  describe('the colours a diagram sets itself (re-check on every engine update)', () => {
    const diagram = (...lines: string[]): string => ['@startuml', ...lines, '@enduml'].join('\n');
    const inDark = async (source: string): Promise<number | undefined> =>
      weakestTextContrast(lightenLinks(await render(source, true)), true);

    it.each([
      ['a skinparam', ['skinparam participantBackgroundColor #DDEEFF', 'Alice -> Bob : hello']],
      ['a style', ['<style>', 'participant {', '  BackgroundColor #DDEEFF', '}', '</style>', 'Alice -> Bob : hello']],
      ['a colour on a participant', ['participant Alice #DDEEFF', 'Alice -> Bob : hello']],
      ['a colour on a class', ['class Foo #pink', 'class Bar', 'Foo --> Bar']],
      ['a colour on a use case', ['actor User', 'usecase (Do it) as UC #LightBlue', 'User --> UC']],
    ])('finds %s made for a white page hard to read in the dark palette, and easier in the light one', async (_what, lines) => {
      const source = diagram(...lines);
      const dark = (await inDark(source)) ?? Infinity;
      expect(dark).toBeLessThan(MIN_DRAWN_CONTRAST);
      expect(weakestTextContrast(await render(source, false), false)).toBeGreaterThan(dark);
    });

    it.each([
      ['a sequence', ['participant A', 'group Group', 'A -> B : message', 'ref over A, B : ref', 'end', '== Divider ==', 'note over A : note']],
      ['a header, a footer and a legend', ['header Header', 'footer Footer', 'title Title', 'legend', 'Legend', 'endlegend', 'A -> B']],
      ['a class', ['abstract class Abs', 'interface If', 'enum En {', 'ONE', '}', 'class Cls <<stereo>>', 'Abs <|-- Cls', 'note "note" as N']],
      ['an activity', ['start', 'partition Part {', ':step;', '}', 'if (test?) then (yes)', ':yes;', 'else (no)', ':no;', 'endif', 'note right: note', 'stop']],
      ['a component', ['package "Package" {', '[Component] as C', '}', 'node Node', 'database DB', 'cloud Cloud', 'C --> DB : uses', 'actor User', 'usecase (Use)']],
      ['a timing', ['robust "Web" as WB', 'concise "User" as WU', '@0', 'WU is Idle', 'WB is Idle', '@100', 'WU is Waiting', 'WB is Processing']],
    ])('leaves %s in the engine’s own colours in the dark palette, drawn once', async (_what, lines) => {
      expect(await inDark(diagram(...lines))).toBeGreaterThanOrEqual(MIN_DRAWN_CONTRAST);
    });

    it('leaves a Gantt chart, whose closed days are the faintest, in the dark palette', async () => {
      const gantt = '@startgantt\nProject starts 2026-01-01\n[Task] lasts 5 days\nsaturday are closed\n@endgantt';
      expect(await inDark(gantt)).toBeGreaterThanOrEqual(MIN_DRAWN_CONTRAST);
    });

    it('draws links, which the engine keeps blue in the dark palette, in a colour that reads there', async () => {
      const svg = await render(
        diagram('Alice -> Bob : see [[https://example.com docs]]', 'note right of Bob', '[[https://example.com in a note]]', 'end note'),
        true
      );
      expect(svg).toMatch(/fill="#0000FF"[^>]*text-decoration="underline"/);
      expect(weakestTextContrast(svg, true)).toBeLessThan(MIN_DRAWN_CONTRAST);
      expect(weakestTextContrast(lightenLinks(svg), true)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
  });

  describe('the bundled C4 library (re-check on every engine or library update)', () => {
    const diagram = (...lines: string[]): string => ['@startuml', ...lines, '@enduml'].join('\n');
    /** The texts a drawing shows, in order, entities decoded. */
    const texts = (svg: string): string[] =>
      [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(([, text]) =>
        (text ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      );
    /** What a drawing reads as: the engine writes each word of a label as a text of its own. */
    const shownIn = (svg: string): string => texts(svg).join(' ').replace(/\s+/g, ' ');
    const EXAMPLES: Record<string, string[]> = {
      C4_Context: [
        'Person(customer, "Customer", "Buys things")',
        'System(shop, "Online shop", "Takes orders")',
        'System_Ext(mail, "Mail service", "Sends email")',
        'Rel(customer, shop, "Places orders", "HTTPS")',
        'Rel(shop, mail, "Sends confirmations", "SMTP")',
      ],
      C4_Container: [
        'Person(customer, "Customer")',
        'System_Boundary(shop, "Online shop") {',
        '  Container(web, "Web app", "TypeScript", "Serves the shop")',
        '  ContainerDb(db, "Database", "PostgreSQL", "Holds orders")',
        '}',
        'Rel(customer, web, "Places orders", "HTTPS")',
        'Rel(web, db, "Reads and writes", "SQL")',
      ],
      C4_Component: [
        'Container_Boundary(api, "API") {',
        '  Component(orders, "Orders", "Controller", "Handles orders")',
        '  Component(repository, "Repository", "Data access")',
        '}',
        'ContainerDb(db, "Database", "PostgreSQL")',
        'Rel(orders, repository, "Uses")',
        'Rel(repository, db, "Reads and writes", "SQL")',
      ],
      C4_Dynamic: [
        'Person(customer, "Customer")',
        'Container(web, "Web app", "TypeScript")',
        'ContainerDb(db, "Database", "PostgreSQL")',
        'Rel(customer, web, "Submits an order")',
        'Rel(web, db, "Stores the order")',
      ],
      C4_Deployment: [
        'Deployment_Node(cloud, "Cloud", "Region") {',
        '  Deployment_Node(vm, "Virtual machine", "Linux") {',
        '    Container(web, "Web app", "TypeScript")',
        '  }',
        '  Deployment_Node(server, "Database server", "Managed") {',
        '    ContainerDb(db, "Database", "PostgreSQL")',
        '  }',
        '}',
        'Rel(web, db, "Reads and writes", "SQL")',
      ],
      C4_Sequence: [
        'Person(customer, "Customer")',
        'Container_Boundary(shop, "Online shop")',
        '  Container(web, "Web app", "TypeScript")',
        '  ContainerDb(db, "Database", "PostgreSQL")',
        'Boundary_End()',
        'Rel(customer, web, "Submits an order")',
        'Rel(web, db, "Stores the order")',
      ],
    };
    /** The labels of an example, each of which the drawing must show. */
    const labelsOf = (lines: readonly string[]): string[] =>
      lines.flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map(([, label]) => label ?? '')).filter((l) => !/^(?:HTTPS|SQL|SMTP)$/.test(l));

    it.each(Object.entries(EXAMPLES))('draws %s from the bundled library, every label in it', async (module, lines) => {
      const svg = await render(diagram(`!include <C4/${module}>`, ...lines));
      expect(recognizeEngineError(svg)).toBeNull();
      const shown = shownIn(svg);
      for (const label of labelsOf(lines)) {
        expect(shown, `${module}: ${label}`).toContain(label);
      }
    });

    it('draws nested boundaries, tags, a legend and relations, with definitions of the diagram’s own reused', async () => {
      const svg = await render(
        diagram(
          '!include <C4/C4_Container>',
          'AddElementTag("legacy", $bgColor="#7a3b2e", $legendText="legacy system")',
          'AddRelTag("async", $lineStyle=DashedLine(), $legendText="asynchronous")',
          '!procedure $service($alias, $label)',
          '  Container($alias, $label, "Go", "A service")',
          '!endprocedure',
          'Enterprise_Boundary(company, "Company") {',
          '  System_Boundary(shop, "Online shop") {',
          '    $service(orders, "Orders")',
          '    $service(billing, "Billing")',
          '    Container(old, "Old billing", "COBOL", $tags="legacy")',
          '  }',
          '}',
          'Rel(orders, billing, "Charges")',
          'Rel_D(billing, old, "Mirrors", $tags="async")',
          'BiRel(orders, old, "Reconciles")',
          'SHOW_LEGEND()'
        )
      );
      expect(recognizeEngineError(svg)).toBeNull();
      const shown = shownIn(svg);
      for (const label of ['Company', 'Online shop', 'Orders', 'Billing', 'Old billing', 'Charges', 'Mirrors', 'Reconciles', 'legacy system', 'asynchronous']) {
        expect(shown, label).toContain(label);
      }
      expect(svg).toMatch(/fill="#7A3B2E"/i);
    });

    it('reads the library whatever case its name is written in', async () => {
      const lines = EXAMPLES.C4_Context ?? [];
      const upper = await render(diagram('!include <C4/C4_Context>', ...lines));
      const lower = await render(diagram('!include <c4/C4_Context>', ...lines));
      expect(recognizeEngineError(lower)).toBeNull();
      expect(texts(lower)).toEqual(texts(upper));
    });

    it('places the words of a bold name by the widths of the bold face', async () => {
      // The engine writes each word as a text of its own, at the place the widths it
      // was told add up to. Measured as regular text, "Online" (2.779 em) is given less
      // room than its bold letters take (3.112 em), and "shop" is drawn against it.
      const svg = await render(diagram('!include <C4/C4_Context>', 'System(shop, "Online shop")'));
      expect(recognizeEngineError(svg)).toBeNull();
      const placeOf = (word: string): number => {
        const text = new RegExp(`<text\\b([^>]*)>${word}</text>`).exec(svg)?.[1] ?? '';
        expect(text, word).toMatch(/\bfont-weight="bold"/);
        expect(text, word).toMatch(/\bfont-size="16"/);
        return Number(/\sx="([\d.]+)"/.exec(text)?.[1]);
      };
      // "Online" and the space after it, bold, at 16 px.
      expect(placeOf('shop') - placeOf('Online')).toBeCloseTo((3.112 + 0.278) * 16, 1);
    });

    it('draws C4 and Azure in one diagram', async () => {
      const svg = await render(
        diagram(
          '!include <C4/C4_Container>',
          '!include <azure/AzureCommon>',
          '!include <azure/Compute/AzureFunction>',
          'Container(web, "Web app", "TypeScript")',
          'AzureFunction(fn, "Mailer", "Functions")',
          'Rel(web, fn, "Queues mail")'
        )
      );
      expect(recognizeEngineError(svg)).toBeNull();
      expect(svg).toContain('«AzureFunction»');
      expect(shownIn(svg)).toContain('Queues mail');
    });

    it.each(['constructor', '__proto__'])(
      'fails a file named %s, as every object has one, like a file the library leaves out',
      async (name) => {
        expect(recognizeEngineError(await render(diagram(`!include <azure/${name}>`, 'A -> B')))?.message).toBe(
          `cannot include <azure/${name}>`
        );
      }
    );

    it('fails a file the library leaves out, and a theme of it, with the engine’s error', async () => {
      expect(recognizeEngineError(await render(diagram('!include <C4/C4_Nope>', 'A -> B')))?.message).toBe(
        'cannot include <C4/C4_Nope>'
      );
      expect(
        recognizeEngineError(await render(diagram('!include <C4/C4_Context>', '!theme C4_united from <C4/themes>', 'Person(p, "P")')))?.message
      ).toBe('Cannot load theme C4_united in <C4/themes>');
    });

    // Why a diagram that includes the library is drawn in the light palette
    // (src/render/palette.ts): its colours are made for a white page.
    it.each(['C4_Container', 'C4_Component', 'C4_Sequence'])(
      'writes the names of %s boundaries in a grey the dark palette leaves hard to read',
      async (module) => {
        const source = diagram(`!include <C4/${module}>`, ...(EXAMPLES[module] ?? []));
        const dark = weakestTextContrast(lightenLinks(await render(source, true)), true) ?? Infinity;
        expect(dark).toBeLessThan(MIN_DRAWN_CONTRAST);
        expect(weakestTextContrast(await render(source, false), false)).toBeGreaterThan(dark);
      }
    );

    it('draws a legend whose title is black in either palette, and whose swatches no palette makes easier to read', async () => {
      const source = diagram(
        '!include <C4/C4_Context>',
        'Person(customer, "Customer")',
        'System_Ext(mail, "Mail service")',
        'Rel(customer, mail, "Reads")',
        'SHOW_LEGEND()'
      );
      const dark = lightenLinks(await render(source, true));
      const light = await render(source, false);
      expect(dark).toMatch(/<text\b[^>]*\sfill="#000000"[^>]*>Legend\s*<\/text>/);
      // So the light drawing reads no better by its weakest text, and looking
      // at the dark one alone would keep it.
      expect(weakestTextContrast(light, false)).toBeLessThanOrEqual(weakestTextContrast(dark, true) ?? 0);
    });
  });

  // What the warning about an image (src/core/notation.ts) says the engine does.
  describe('images (re-check on every engine update)', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=';
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64');
    const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>').toString('base64');
    const PLACEHOLDER = /\[img TBD\d*\]/;
    /** What a drawing reads as: C4 writes each word of a label, and each space, as a text of its own. */
    const shown = (svg: string): string =>
      [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)]
        .map(([, text]) => text ?? '')
        .join(' ')
        .replace(/\s+/g, ' ');

    it.each([
      ['a file', 'A -> B : see <img:pic.png> here'],
      ['a file named with src=', 'A -> B : see <img src="pic.png"> here'],
      ['a URL', 'A -> B : see <img:https://example.invalid/pic.png> here'],
      ['inline JPEG', `A -> B : see <img:data:image/jpeg;base64,${JPEG}> here`],
      ['inline SVG', `A -> B : see <img:data:image/svg+xml;base64,${SVG}> here`],
    ])('draws placeholder text for %s', async (_what, line) => {
      const svg = await render(`@startuml\n${line}\n@enduml`);
      expect(recognizeEngineError(svg)).toBeNull();
      expect(shown(svg)).toMatch(PLACEHOLDER);
      expect(svg).not.toMatch(/<image\b/);
    });

    it.each([
      ['in a label', `A -> B : see <img:${PNG}> here`],
      ['with src= and quotes', `A -> B : see <img src="${PNG}"> here`],
      ['as a C4 sprite', `!include <C4/C4_Context>\nPerson(p, "Customer", $sprite="img:${PNG}")`],
    ])('draws a PNG written inline %s, which the sanitiser keeps', async (_what, line) => {
      const svg = await render(`@startuml\n${line}\n@enduml`);
      expect(shown(svg)).not.toMatch(PLACEHOLDER);
      expect(svg).toContain(`href="${PNG}"`);
    });

    it('draws placeholder text for a C4 sprite from a file, by name or by position', async () => {
      for (const line of ['Person(p, "Customer", $sprite="img:pic.png")', 'Person(p, "Customer", "Buys", "img:pic.png")']) {
        const svg = await render(`@startuml\n!include <C4/C4_Context>\n${line}\n@enduml`);
        expect(shown(svg), line).toMatch(PLACEHOLDER);
      }
    });

    it('takes <img only in that case for an image', async () => {
      expect(shown(await render('@startuml\nA -> B : <Img:pic.png>\n@enduml'))).not.toMatch(PLACEHOLDER);
      expect(shown(await render('@startuml\nA -> B : <iMG:pic.png>\n@enduml'))).toMatch(PLACEHOLDER);
    });
  });

  describe('sprites and the bundled standard library', () => {
    it('renders an inline sprite as an embedded PNG', async () => {
      const svg = await render(
        [
          '@startuml',
          'sprite $box [8x8/16] {',
          'FFFFFFFF',
          'F000000F',
          'F0FFFF0F',
          'F0F00F0F',
          'F0F00F0F',
          'F0FFFF0F',
          'F000000F',
          'FFFFFFFF',
          '}',
          'rectangle "<$box>" as a',
          '@enduml',
        ].join('\n')
      );

      // Survives sanitisation only because the payload really is a PNG.
      expect(svg).toMatch(/<image[^>]*href="data:image\/png;base64,iVBORw0KGg/);
    });

    it('resolves !include <azure/…> from the bundled library', async () => {
      const svg = await render(
        [
          '@startuml',
          '!include <azure/AzureCommon>',
          '!include <azure/Compute/AzureFunction>',
          'AzureFunction(fn, "注文API", "Functions")',
          '@enduml',
        ].join('\n')
      );

      expect(svg).not.toMatch(/Fatal parsing error/i);
      // The stereotype comes from AzureCommon's AzureEntity macro, so it
      // only appears if the include resolved from the bundled library.
      expect(svg).toContain('«AzureFunction»');
      expect(svg).toContain('[Functions]');
      // PlantUML emits CJK one glyph per <text>, so match a single character.
      expect(svg).toContain('注');
      expect(svg).toMatch(/data:image\/png;base64,iVBORw0KGg/);
    });

    it('renders one distinct icon per sprite on a multi-icon diagram', async () => {
      const svg = await render(
        [
          '@startuml',
          '!include <azure/AzureCommon>',
          '!include <azure/Compute/AzureFunction>',
          '!include <azure/Databases/AzureCosmosDb>',
          'AzureFunction(fn, "API", "Functions")',
          'AzureCosmosDb(db, "DB", "Cosmos DB")',
          'fn --> db',
          '@enduml',
        ].join('\n')
      );

      // Per-canvas raster state: a shared buffer would emit one image twice.
      const payloads = new Set(svg.match(/base64,iVBORw0KGg[A-Za-z0-9+/=]+/g) ?? []);
      expect(payloads.size).toBe(2);
    });

    it('resolves !include <azure/all>, every category of icons at once', async () => {
      // azure/all reads the list of categories with %load_json and includes
      // the `all` of each, so two icons of different categories draw.
      const svg = await render(
        [
          '@startuml',
          '!include <azure/all>',
          'AzureFunction(fn, "API", "Functions")',
          'AzureCosmosDb(db, "DB", "Cosmos DB")',
          'fn --> db',
          '@enduml',
        ].join('\n')
      );

      expect(recognizeEngineError(svg)).toBeNull();
      expect(svg).toContain('«AzureFunction»');
      expect(svg).toContain('«AzureCosmosDb»');
      const payloads = new Set(svg.match(/base64,iVBORw0KGg[A-Za-z0-9+/=]+/g) ?? []);
      expect(payloads.size).toBe(2);
    });

    it.each([
      ['the list of categories', 'all', 'size 22'],
      ['a file the library does not have', 'nosuch', 'size 3'],
      ['a file named like a property every object has', 'constructor', 'size 3'],
      ['a file named like the prototype', '__proto__', 'size 3'],
    ])('loads %s as JSON, or the default it is given', async (_what, name, shown) => {
      const svg = await render(
        ['@startuml', `!$x = %load_json("<azure/${name}.json>", "[1, 2, 3]")`, 'rectangle "size %size($x)"', '@enduml'].join('\n')
      );

      expect(recognizeEngineError(svg)).toBeNull();
      expect(svg).toContain(`>${shown}<`);
    });

    it('fails fast on a library that is not bundled', async () => {
      // The engine falls back to injecting <script src="aws.min.js">. Left
      // alone that never settles and the render dies on the 30 s timeout.
      const started = Date.now();
      const svg = await render('@startuml\n!include <aws/AWSCommon>\nAlice -> Bob\n@enduml');

      expect(Date.now() - started).toBeLessThan(10_000);
      expect(svg).toMatch(/<svg/);
    });

    it('keeps rendering normally after a sprite diagram', async () => {
      await render('@startuml\n!include <azure/AzureCommon>\nAlice -> Bob\n@enduml');
      const svg = await render('@startuml\nAlice -> Bob : Hello\n@enduml');

      expect(svg).toContain('Hello');
      expect(svg).not.toContain('data:image');
    });
  });
});

describe('the colours the picker edits (dist, re-check on every engine update)', () => {
  // Each position the picker shows a colour at, with the colour the engine
  // paints there: the fill or the stroke of the element.
  it.each([
    ['a skinparam', ['skinparam rectangleBackgroundColor #AABBCC', 'rectangle R'], 'fill'],
    ['a skinparam block', ['skinparam rectangle {', '  BackgroundColor #AABBCC', '}', 'rectangle R'], 'fill'],
    ['an element', ['rectangle R #AABBCC'], 'fill'],
    ['an element with an alias', ['rectangle "Named" as r #AABBCC'], 'fill'],
    ['a class', ['class Foo #AABBCC'], 'fill'],
    ['a participant', ['participant Alice #AABBCC', 'Alice -> Bob'], 'fill'],
    ['a state', ['state S #AABBCC'], 'fill'],
    ['a style background', ['<style>', 'rectangle {', '  BackgroundColor #AABBCC', '}', '</style>', 'rectangle R'], 'fill'],
    ['a style line', ['<style>', 'rectangle {', '  LineColor #AABBCC;', '}', '</style>', 'rectangle R'], 'stroke'],
  ])('paints %s with the colour the source sets, which the picker finds there', async (_what, lines, attribute) => {
    const source = ['@startuml', ...lines, '@enduml'].join('\n');
    const svg = await render(source);
    expect(recognizeEngineError(svg)).toBeNull();
    expect(svg).toMatch(new RegExp(`${attribute}="#AABBCC"`, 'i'));
    expect(findColors(source).map((use) => use.hex)).toEqual(['#AABBCC']);
  });

  it('reads three digits and a name in any case as the picker does', async () => {
    expect(await render('@startuml\nrectangle R #ABC\n@enduml')).toMatch(/fill="#AABBCC"/i);
    expect(await render('@startuml\nrectangle R #pink\n@enduml')).toMatch(/fill="#FFC0CB"/i);
    expect(await render('@startuml\nrectangle R #PINK\n@enduml')).toMatch(/fill="#FFC0CB"/i);
  });

  it('draws a name it does not know as an error, and a colour with an alpha as given, which the picker leaves alone', async () => {
    expect(recognizeEngineError(await render('@startuml\nrectangle R #notacolour\n@enduml'))).not.toBeNull();
    const alpha = '@startuml\nrectangle R #80AABBCC\n@enduml';
    expect(await render(alpha)).toMatch(/fill="#80AABBCC"/i);
    expect(findColors(alpha)).toEqual([]);
  });

  it.each(Object.entries(NAMED_COLORS))('draws #%s as %s, as the picker shows it', async (name, hex) => {
    const svg = await render(`@startuml\nrectangle R #${name}\n@enduml`);
    expect(recognizeEngineError(svg)).toBeNull();
    expect(svg.toUpperCase()).toContain(`FILL="${hex}"`);
  });
});

// The style items and skinparams the completion offers and explains
// (src/language/style.ts): each property of each rule draws its value, in
// each kind of diagram the rule is offered for, written either way and in
// any case, as the help says. Names come from the engine at build time; this
// holds which rule offers which property to what the engine draws, so an
// engine update that stops drawing one fails here.
describe('the style items the completion offers (dist, re-check on every engine update)', () => {
  const names = JSON.parse(readFileSync(join(__dirname, '../../dist/engine/style-names.json'), 'utf8')) as StyleNames;
  /** What a value of each kind draws in the SVG: the colour, the font, the size of the text, the width of a line. */
  const MARKS: Readonly<Record<ValueKind, (value: string) => RegExp>> = {
    color: (value) => new RegExp(value, 'i'),
    font: (value) => new RegExp(`font-family="${value}"`),
    integer: (value) => new RegExp(`font-size="${value}"`),
    number: (value) => new RegExp(`stroke-width[:=]"?${value.replace('.', '\\.')}\\b`),
  };
  const controls = new Map<string, Promise<string>>();
  /** The diagram of kind `kind`, drawn without a style. */
  const control = (kind: keyof typeof EXAMPLE_BODIES): Promise<string> => {
    let drawn = controls.get(kind);
    if (drawn === undefined) {
      drawn = render(['@startuml', ...EXAMPLE_BODIES[kind], '@enduml'].join('\n'));
      controls.set(kind, drawn);
    }
    return drawn;
  };
  /** The lines of the style sheet in lower case. */
  const lowerCase = (lines: readonly string[]): string[] => {
    const end = lines.indexOf('</style>');
    return lines.map((line, at) => (at < end ? line.toLowerCase() : line));
  };

  it('offers only names the engine knows, which the build read from it', () => {
    expect(names.properties).toContain('Shadowing');
    expect(names.selectors).toContain('class_');
    for (const property of Object.keys(STYLE_PROPERTIES)) {
      expect(names.properties, property).toContain(property);
    }
    for (const { selectors } of STYLE_RULES) {
      for (const selector of selectors) {
        expect(names.selectors, selector).toContain(selector);
      }
    }
  });

  it.each(
    STYLE_RULES.flatMap((rule) =>
      rule.drawnIn.flatMap((kind) =>
        rule.properties.map((property) => [rule.selectors.map(selectorText).join(' > '), kind, property, rule] as const)
      )
    )
  )('draws %s in a %s diagram with %s, written either way and in any case', async (_path, kind, property, rule) => {
    const { kind: valueKind, example } = STYLE_PROPERTIES[property];
    const mark = MARKS[valueKind](example);
    expect(mark.test(await control(kind))).toBe(false);
    const colon = styleExample(rule, property, example, 'colon', kind);
    if (kind === rule.drawnIn[0]) {
      expect(propertyHelp(rule, property, englishMessages).example).toBe(colon.join('\n'));
    }
    for (const lines of [colon, styleExample(rule, property, example, 'space', kind), lowerCase(colon)]) {
      const svg = await render(['@startuml', ...lines, '@enduml'].join('\n'));
      expect(recognizeEngineError(svg), lines.join('\n')).toBeNull();
      expect(mark.test(svg), lines.join('\n')).toBe(true);
    }
  });

  it('draws no background for the arrows of a sequence diagram, which is why it is not offered there', async () => {
    const arrow = STYLE_RULES.find(({ selectors }) => selectors.at(-1) === 'arrow');
    expect(arrow?.properties).not.toContain('BackGroundColor');
    for (const form of ['colon', 'space'] as const) {
      const lines = styleExample({ ...(arrow ?? STYLE_RULES[0]!), properties: [] }, 'BackGroundColor', '#FFF3E0', form);
      const svg = await render(['@startuml', ...lines, '@enduml'].join('\n'));
      expect(recognizeEngineError(svg)).toBeNull();
      expect(svg).not.toMatch(/#FFF3E0/i);
    }
  });

  it('draws the fonts offered for a value as they are written', async () => {
    const element = STYLE_RULES[0]!;
    const fonts = settingSuggestions(
      { kind: 'value', rule: element, property: 'FontName', start: 0, end: 0 },
      '',
      names,
      englishMessages
    ).map(({ label }) => label);
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      const svg = await render(['@startuml', ...styleExample(element, 'FontName', font), '@enduml'].join('\n'));
      expect(svg, font).toMatch(MARKS.font(font));
    }
  });

  it.each(Object.entries(SKINPARAMS))('draws skinparam %s as its help shows it', async (name, { kind, example }) => {
    const mark = MARKS[kind](example);
    expect(mark.test(await control('sequence'))).toBe(false);
    const shown = skinparamHelp(name as OfferedSkinparam, englishMessages).example ?? '';
    const svg = await render(['@startuml', shown, '@enduml'].join('\n'));
    expect(recognizeEngineError(svg)).toBeNull();
    expect(mark.test(svg), name).toBe(true);
  });
});

describe('diagram templates (dist)', () => {
  it.each(TEMPLATES.map((template) => [template.kind, template.diagram]))(
    'draws the %s template as it is, its placeholders at their defaults',
    async (kind, diagram) => {
      // `${n:default}` -> `default`, as accepting the template without edits leaves it.
      const source = diagram.replace(/\$\{\d+:([^}]*)\}/g, '$1');
      // The names the template puts in: drawn as text, in a diagram of its kind.
      const names = [...diagram.matchAll(/\$\{\d+:([A-Za-z][A-Za-z ]+)\}/g)].map((match) => match[1] ?? '');
      expect(names.length).toBeGreaterThan(0);

      for (const dark of [false, true]) {
        const svg = await render(source, dark);
        expect(recognizeEngineError(svg)).toBeNull();
        if (kind.startsWith('c4-') || kind === 'azure-functions-storage') {
          const text = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(match => match[1]).join('');
          for (const name of names) {
            expect(text).toContain(name);
          }
          expect(text).toContain(kind === 'azure-functions-storage' ? 'stores images' : 'Places orders');
          if (kind === 'azure-functions-storage') {
            expect(svg).toContain('data:image/png;base64,');
          }
        }
        expect(names.some((name) => svg.includes(name)), `${source}\n${svg.slice(0, 400)}`).toBe(true);
      }
    }
  );
});

// The snippets of syntax are offered in a diagram whose type its lines tell
// (src/language/diagram-kind.ts). That rests on how the bundled engine reads
// a @startuml diagram: it draws it as the first type that reads every line.
// So it is re-checked on every engine update: each snippet draws in its type
// only, and each marker line draws in its type and turns every other type
// into an error. Every source here is under ten lines: from ten on, the
// engine tries the type it drew last before the others.
describe('snippets and the lines that tell a diagram type (dist, re-check on every engine update)', () => {
  /** The diagram `lines` draw, or null when the engine draws an error. */
  const drawn = async (lines: readonly string[]): Promise<string | null> => {
    const source = ['@startuml', ...lines, '@enduml'];
    expect(source.length).toBeLessThan(10);
    try {
      const svg = await render(source.join('\n'));
      return recognizeEngineError(svg) === null ? svg : null;
    } catch {
      return null;
    }
  };
  const OTHER: Record<DiagramKind, DiagramKind> = { sequence: 'activity', activity: 'sequence' };
  /** The smallest diagram of each type, with `text` in it. */
  const SMALLEST: Record<DiagramKind, (text: string) => string[]> = {
    sequence: (text) => ['A -> B : request', ...text.split('\n')],
    activity: (text) => ['start', ...text.split('\n'), 'stop'],
  };
  /** Whether an SVG is drawn as a sequence diagram, the class family, or the old activity syntax. */
  const looksLike = (svg: string): string =>
    /participant-head/.test(svg)
      ? 'sequence'
      : /class="entity"/.test(svg)
        ? 'entity'
        : /start_entity/.test(svg)
          ? 'old activity'
          : 'other';

  it.each(
    (Object.entries(SNIPPETS) as [DiagramKind, (typeof SNIPPETS)[DiagramKind]][]).flatMap(([kind, snippets]) =>
      snippets.map(({ label, body }) => [kind, label, body] as const)
    )
  )('draws the %s snippet %s as inserted, in its type only', async (kind, _label, body) => {
    // At its defaults, and with each choice of a choice placeholder.
    const choices = /\$\{\d+\|([^}|]*)\|\}/.exec(body)?.[1]?.split(',') ?? [];
    const texts = [body, ...choices.map((choice) => body.replace(/\$\{\d+\|[^}|]*\|\}/, choice))].map(expandSnippet);
    const defaults = [...body.matchAll(/\$\{\d+:([^}]*)\}/g)].map((match) => match[1] ?? '');
    for (const text of texts) {
      const svg = await drawn(SMALLEST[kind](text));
      expect(svg, text).not.toBeNull();
      expect(looksLike(svg ?? ''), text).toBe(kind === 'sequence' ? 'sequence' : 'other');
      // As text of its own, or in the brackets a group's condition is drawn in.
      for (const value of defaults) {
        expect(svg, `${value} in\n${text}`).toMatch(new RegExp(`>\\[?${value}\\]?<`));
      }
    }
    expect(await drawn(SMALLEST[OTHER[kind]](expandSnippet(body))), expandSnippet(body)).toBeNull();
  });

  /** A line of each other type, which draws alone as that type. */
  const OTHERS: Record<string, readonly string[]> = {
    sequence: ['participant P'],
    activity: ['start'],
    class: ['class C'],
    'old activity': ['(*) --> "a"'],
    'use case': ['usecase U'],
    component: ['[K]'],
    state: ['state S'],
    timing: ['concise "T" as t', '@0', 't is On'],
  };

  it.each(Object.entries(OTHERS))('draws the %s line on its own', async (_name, lines) => {
    expect(await drawn(lines)).not.toBeNull();
  });

  // Each form of marker: its type, its line, and a diagram of that type it draws in.
  const sequence = (marker: string, ...closing: string[]): readonly [DiagramKind, string, readonly string[]] => [
    'sequence',
    marker,
    ['A -> B : m', marker, ...closing],
  ];
  const activity = (marker: string, ...closing: string[]): readonly [DiagramKind, string, readonly string[]] => [
    'activity',
    marker,
    [':a;', marker, ...closing],
  ];
  const MARKERS: readonly (readonly [DiagramKind, string, readonly string[]])[] = [
    sequence('participant A'),
    sequence('create participant C'),
    sequence('activate A'),
    sequence('deactivate A'),
    sequence('destroy A'),
    sequence('autonumber'),
    sequence('alt x', 'end'),
    sequence('alt#Gold #LightBlue x', 'end'),
    sequence('opt x', 'end'),
    sequence('loop x', 'end'),
    sequence('par x', 'end'),
    sequence('critical x', 'end'),
    sequence('ref over A : x'),
    sequence('note over A : x'),
    sequence('== x =='),
    sequence('return x'),
    sequence('box "x"', 'end box'),
    sequence('hnote over A : x'),
    sequence('rnote over A : x'),
    sequence('[-> A'),
    sequence('A ->]'),
    activity('start'),
    activity('stop'),
    activity(':b;'),
    activity('if (x) then (yes)', 'endif'),
    activity('while (x)', 'endwhile'),
    activity('repeat', 'repeat while (x)'),
    activity('fork', 'fork again', 'end fork'),
    activity('split', 'split again', 'end split'),
    activity('switch (x)', 'case (a)', 'endswitch'),
    // A swimlane comes before the first action.
    ['activity', '|L|', ['|L|', ':a;']],
    ['activity', '|#pink|L|', ['|#pink|L|', ':a;']],
    activity('detach'),
    activity('kill'),
  ];

  it.each(MARKERS)('reads the %s marker %s in that type only', async (kind, marker, lines) => {
    expect(diagramKind(protect([marker], false))).toBe(kind);
    const svg = await drawn(lines);
    expect(svg).not.toBeNull();
    expect(looksLike(svg ?? '')).toBe(kind === 'sequence' ? 'sequence' : 'other');
    for (const [name, lines] of Object.entries(OTHERS)) {
      if (name !== kind) {
        expect(await drawn([...lines, marker]), name).toBeNull();
      }
    }
  });

  it('reads the lines a group goes on with as markers, each in that type only', async () => {
    for (const marker of ['fork again', 'split again', 'repeat while (x)']) {
      expect(diagramKind(protect([marker], false))).toBe('activity');
      for (const [name, lines] of Object.entries(OTHERS)) {
        if (name !== 'activity') {
          expect(await drawn([...lines, marker]), `${marker} with ${name}`).toBeNull();
        }
      }
    }
  });
});

// The .puml preview names a diagram after the title the engine draws
// (src/render/title.ts). That rests on how the bundled engine draws a title:
// in a group of its own, as text with its markup applied. So it is
// re-checked on every engine update, in each type of diagram.
describe('the title a screen reader is told (dist, re-check on every engine update)', () => {
  /** A diagram of each type, its title in place of `{title}`. */
  const KINDS: Record<string, string> = {
    sequence: '@startuml\ntitle {title}\nA -> B\n@enduml',
    class: '@startuml\ntitle {title}\nclass Foo\n@enduml',
    activity: '@startuml\ntitle {title}\nstart\n:a;\nstop\n@enduml',
    'old activity': '@startuml\ntitle {title}\n(*) --> "a"\n@enduml',
    'use case': '@startuml\ntitle {title}\nactor U\nU --> (case)\n@enduml',
    component: '@startuml\ntitle {title}\n[Comp] --> [Other]\n@enduml',
    state: '@startuml\ntitle {title}\n[*] --> S1\n@enduml',
    object: '@startuml\ntitle {title}\nobject o1\n@enduml',
    deployment: '@startuml\ntitle {title}\nnode n1\n@enduml',
    timing: '@startuml\ntitle {title}\nrobust "R" as R\n@0\nR is idle\n@enduml',
    C4: '@startuml\n!include <C4/C4_Context>\ntitle {title}\nPerson(p, "P")\n@enduml',
    gantt: '@startgantt\ntitle {title}\n[Task] lasts 3 days\n@endgantt',
    mindmap: '@startmindmap\ntitle {title}\n* root\n@endmindmap',
    wbs: '@startwbs\ntitle {title}\n* root\n** a\n@endwbs',
    json: '@startjson\ntitle {title}\n{"a": 1}\n@endjson',
    yaml: '@startyaml\ntitle {title}\na: 1\n@endyaml',
    salt: '@startsalt\ntitle {title}\n{\n  Login | "x"\n}\n@endsalt',
    chart: '@startchart\ntitle {title}\nh-axis [a, b]\nv-axis 0 --> 10\nbar "S" [1, 2]\n@endchart',
    ebnf: '@startebnf\ntitle {title}\nrule = "a";\n@endebnf',
    regex: '@startregex\ntitle {title}\n/ab+/\n@endregex',
  };

  it.each(Object.entries(KINDS))('reads the title of a %s diagram as drawn', async (_kind, diagram) => {
    const titled = (title: string): Promise<string> => render(diagram.replace('{title}', title));
    expect(drawnTitle(await titled('Order flow'))).toBe('Order flow');
    // Its markup applied, and a line break between its lines.
    expect(drawnTitle(await titled('<u>Order</u> **flow** & <b>more</b>\\nsecond'))).toBe('Order flow & more second');
  });

  it('reads a title however it is written, and nothing that is not one', async () => {
    const read = async (lines: readonly string[]): Promise<string | null> => drawnTitle(await render(lines.join('\n')));
    expect(await read(['@startuml', 'title: After a colon', 'A -> B', '@enduml'])).toBe('After a colon');
    expect(await read(['@startuml', 'TITLE "In quotes"', 'A -> B', '@enduml'])).toBe('In quotes');
    expect(await read(['@startuml', 'title', '  Over <b>lines</b>', '  of its own', 'end title', 'A -> B', '@enduml'])).toBe(
      'Over lines of its own'
    );
    // The last title is the one drawn.
    expect(await read(['@startuml', 'title First', 'title Second', 'A -> B', '@enduml'])).toBe('Second');
    // Text of a note, a name the diagram is given, no title, and an error
    // the engine drew in place of the diagram.
    expect(await read(['@startuml', 'A -> B', 'note left of A', '  title not a title', 'end note', '@enduml'])).toBeNull();
    expect(await read(['@startuml(id=checkout)', 'A -> B', '@enduml'])).toBeNull();
    expect(await read(['@startuml', 'A -> B', '@enduml'])).toBeNull();
    const error = await render(['@startuml', 'title Has an error', 'A -> B : x', 'foo bar baz qux', '@enduml'].join('\n'));
    expect(recognizeEngineError(error)).not.toBeNull();
    expect(drawnTitle(error)).toBeNull();
  });
});

// The rename of a participant's alias (src/language/alias-rename.ts) changes
// the alias where the module reads that the diagram names the participant,
// and nothing else. The engine draws a participant by the name it shows, and
// the drawing keeps no alias, so a diagram is drawn the same once renamed: a
// line the engine read otherwise than the module, a place missed or a label
// changed, would add, lose or change what is drawn. And a place the engine
// reads as the participant draws a new one when it alone is left out. So
// each form the module reads is drawn as written, as renamed, and with each
// place left out, and re-checked on every engine update.
describe('the rename of an alias (dist, re-check on every engine update)', () => {
  const NBSP = String.fromCharCode(0xa0);
  const ELLIPSIS = String.fromCharCode(0x2026);
  /** The alias at the cursor `§` in the diagram of `lines`, in a Markdown block, and the lines of the block without the cursor. */
  const aliasAt = (lines: readonly string[], start = '@startuml', end = '@enduml'): { found: RenameTarget; plain: string[] } => {
    const block = ['```plantuml', start, ...lines, end, '```', ''];
    const row = block.findIndex((line) => line.includes('§'));
    const plain = block.map((line) => line.replace('§', ''));
    const found = renameAt(plain.join('\n'), row, (block[row] ?? '').indexOf('§'));
    if (found === null || 'refused' in found) {
      throw new Error(`not renamed: ${JSON.stringify(found)}`);
    }
    return { found, plain };
  };
  /** The diagram of the block `plain`, with `name` at `places`. */
  const named = (plain: readonly string[], places: readonly NamePlace[], name: string): string => {
    const lines = [...plain];
    for (const { line, start, end } of [...places].reverse()) {
      const text = lines[line] ?? '';
      lines[line] = text.slice(0, start) + name + text.slice(end);
    }
    return lines.slice(1, -2).join('\n');
  };

  const DIAGRAMS: [string, string[]][] = [
    ['a declaration with the name shown first', ['participant "Orders desk" as §A', 'A -> B : x']],
    ['a declaration with the name shown after', ['participant §A as "Orders desk" order 20', 'participant B order 10', 'A -> B : x']],
    ['a declaration with an unquoted name shown', ['participant Desk As §A', 'A -> B : x']],
    [
      'each role',
      [
        'actor "Clerk" as §A',
        'boundary "Gate" as G',
        'control "Control" as C',
        'entity "Entity" as E',
        'database "Base" as D',
        'collections "Lists" as L',
        'queue "Queue" as Q',
        'A -> G : x',
        'A -> C : x',
        'A -> E : x',
        'A -> D : x',
        'A -> L : x',
        'A -> Q : x',
      ],
    ],
    ['a role in upper case', ['QUEUE "Orders desk" AS §A', 'A -> B : x']],
    [
      'each arrow',
      [
        'participant "Orders desk" as §A',
        'A -> B : 1',
        'A --> B : 2',
        'B <- A : 3',
        'B <-- A : 4',
        'A ->> B : 5',
        'A -->> B : 6',
        'B <<- A : 7',
        'B <<-- A : 8',
        'A->B:9',
        'A -> A : A',
      ],
    ],
    [
      'activations, creations and destructions',
      [
        'participant B',
        'participant "Orders desk" as §A',
        'create A',
        'B -> A : new',
        'activate A',
        'A -> B : x',
        'deactivate A',
        'create C',
        'A -> C : new',
        'destroy A',
      ],
    ],
    [
      'notes',
      [
        'participant "Orders desk" as §A',
        'participant B',
        'A -> B : x',
        'note left of A : A waits',
        'note right of A : r',
        'note over A : o',
        'note over A, B : ob',
        'note over B,A : ba',
        'noteleft of A : glued',
        'NOTE  OVER A : upper',
        'note left of A',
        'A -> B : in the note',
        'end note',
        'note over A, B',
        'A -> B : in the note',
        'end note',
      ],
    ],
    [
      'the text of notes, as the engine ends it',
      [
        'participant "Orders desk" as §A',
        'note left of A',
        'end  note',
        'A -> B : in the note',
        'end note',
        'note right of A',
        "/'",
        'end note',
        'A -> B : in a comment',
        "'/",
        "' end note",
        'A -> B : in the note',
        'end note',
        'note over A',
        'n',
        `end${NBSP}note`,
        'A -> B : after',
      ],
    ],
    [
      'references',
      [
        'participant "Orders desk" as §A',
        'participant B',
        'A -> B : x',
        'ref over A, B : r',
        'ref over B, A',
        'A -> B : in the reference',
        'end ref',
        'ref over A, B',
        'r',
        'end',
        'ref over A, B',
        'r',
        'endref',
      ],
    ],
    [
      'groups',
      [
        'participant "Orders desk" as §A',
        'participant B',
        'alt#Gold #LightBlue one',
        'A -> B : x',
        'else #Pink two',
        'A -> B : y',
        'end alt',
        'loop 3 times',
        'opt',
        'group Shop',
        'critical',
        'A -> B : z',
        'end',
        'end',
        'end',
        'end',
        'par',
        'A -> B : p',
        'end',
        'break',
        'A -> B : b',
        'end',
        'alt one',
        'note over A',
        'end',
        'end note',
        'A -> B : w',
        'end',
      ],
    ],
    [
      'lines that name no participant',
      [
        'autonumber',
        'autonumber 10 10 "<b>[000]"',
        'title Orders and A',
        'participant "Orders desk" as §A',
        '== A ==',
        'A -> B : order',
        'activate B',
        'return A done',
        '...',
        '...A waits...',
        ELLIPSIS,
        '|||',
        '||45||',
        'skinparam sequenceMessageAlign center',
        '<style>',
        'participant {',
        '  FontColor red',
        '}',
        '</style>',
        '<style>participant { FontColor red }</style>',
        'autonumber stop',
        'A -> B : x',
        'autonumber resume',
        'autonumber resume 10 "<b>(00)"',
        'A -> B : y',
        'autonumber 1.1.1',
        'autonumber inc A',
        'A -> B : z',
        "' A -> B : a comment",
        "/' A -> B '/",
        "/'",
        'A -> B : in a block comment',
        "and its end '/",
      ],
    ],
    [
      'a title that looks like a message, and names the engine keeps apart',
      [
        'title A -> B : not a message',
        'participant "Orders desk" as §A',
        'A -> B : x',
        'a -> B : lower case',
        'AB -> B : longer',
        'A. -> B : a dot',
        'A@ -> B : an at sign',
        'create participant',
        'B -> participant : new',
      ],
    ],
    [
      'keywords in any case, and indented lines',
      [
        'PARTICIPANT "Orders desk" AS §A',
        '  ACTIVATE A',
        '\tA -> B : x',
        `${NBSP}A -> B : y${NBSP}`,
        'NOTE LEFT OF A : n',
        'Ref Over A, B : r',
        'ALT one',
        '    A -> B : z',
        'ELSE two',
        'END',
      ],
    ],
    [
      'styles ended by an indented end, and by <style>',
      ['<style>', 'participant {', '}', '<style>', 'participant "Orders desk" as §A', 'A -> B : x', '<style>', 'arrow {', '}', '  </style>  '],
    ],
  ];

  it.each(DIAGRAMS)('draws %s the same once the alias is renamed, and differently with any place left out', async (_name, lines) => {
    const { found, plain } = aliasAt(lines);
    expect(newNameRefusal(found, 'Orders')).toBeNull();
    const drawn = await render(named(plain, [], 'Orders'));
    expect(recognizeEngineError(drawn), drawn.slice(0, 400)).toBeNull();
    expect(await render(named(plain, found.places, 'Orders'))).toBe(drawn);
    for (const left of found.places) {
      const others = found.places.filter((place) => place !== left);
      expect(await render(named(plain, others, 'Orders')), `${left.line}:${left.start} left out`).not.toBe(drawn);
    }
  });

  it('draws a diagram with its start line given an id, or indented, the same once renamed', async () => {
    for (const [start, end] of [
      ['@startuml(id=orders)', '@enduml'],
      ['  @startuml', ' @enduml '],
    ]) {
      const { found, plain } = aliasAt(['participant "Orders desk" as §A', 'A -> B : x'], start, end);
      const drawn = await render(named(plain, [], 'Orders'));
      expect(recognizeEngineError(drawn)).toBeNull();
      expect(await render(named(plain, found.places, 'Orders'))).toBe(drawn);
    }
  });

  it('draws differently a rename that changes a label', async () => {
    const drawn = await render(['@startuml', 'participant "Orders desk" as A', 'A -> B : A', '@enduml'].join('\n'));
    expect(await render(['@startuml', 'participant "Orders desk" as Orders', 'Orders -> B : Orders', '@enduml'].join('\n'))).not.toBe(
      drawn
    );
  });

  it.each([
    'title',
    'mainframe',
    'caption',
    'legend',
    'footer',
    'header',
    'leftfooter',
    'rightfooter',
    'centerfooter',
    'leftheader',
    'rightheader',
    'centerheader',
    'LeftHeader',
  ])('draws a message from a participant named %s as something else, so the rename refuses the name', async (word) => {
    const diagram = (alias: string): string =>
      ['@startuml', `participant "Orders desk" as ${alias}`, `${alias} -> B : x`, '@enduml'].join('\n');
    expect(await render(diagram(word))).not.toBe(await render(diagram('Orders')));
    const { found } = aliasAt(['participant "Orders desk" as §A', 'A -> B : x']);
    expect(newNameRefusal(found, word)).toEqual({ reason: 'reserved', name: word });
  });
});

// The built-in help of the hovers (src/language/hover.ts) shows how each
// directive and each kind of diagram is written, for the bundled engine. So
// each example is drawn as the hover shows it, and re-checked on every
// engine update: without an error, and drawing what it is there to show.
describe('the examples of the built-in help (dist, re-check on every engine update)', () => {
  /** The text of each `<text>` of an SVG, trimmed. */
  const texts = (svg: string): string[] =>
    [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => (match[1] ?? '').trim());
  /** The help of directive `name`. */
  const directive = (name: string): Help | null => helpFor({ kind: 'directive', name, start: 0, end: 0 }, englishMessages);
  /** The text drawn by the example of directive `name`, in a diagram of its own. */
  const drawnBy = async (name: string): Promise<string[]> => {
    const example = directive(name)?.example;
    expect(example, name).toBeDefined();
    const svg = await render(['@startuml', example ?? '', '@enduml'].join('\n'));
    expect(recognizeEngineError(svg), `${name}\n${svg.slice(0, 400)}`).toBeNull();
    return texts(svg);
  };

  it.each(DIRECTIVES)('has help for !%s, and draws its example as shown', async (name) => {
    const help = directive(name);
    expect(help?.title).toBe(`!${name}`);
    // An include needs a file to read: those are shown how they are written only.
    if (/^include/.test(name)) {
      expect(help?.example).toBeUndefined();
      return;
    }
    await drawnBy(name);
  });

  it('draws what each example is there to show', async () => {
    expect(await drawnBy('startsub')).toEqual(expect.arrayContaining(['User', 'System', 'request']));
    expect(await drawnBy('define')).toContain('Orders');
    expect(await drawnBy('definelong')).toContain('Orders');
    expect(await drawnBy('undef')).toContain('no mode');
    const branches = await drawnBy('if');
    expect(branches).toContain('second');
    expect(branches).not.toContain('first');
    expect(branches).not.toContain('other');
    expect(await drawnBy('ifdef')).toContain('run the tests');
    expect(await drawnBy('ifndef')).toContain('no tests');
    expect(await drawnBy('while')).toEqual(expect.arrayContaining(['step 1', 'step 2', 'step 3']));
    expect(await drawnBy('foreach')).toEqual(expect.arrayContaining(['Alice', 'Bob', 'Carol']));
    expect(await drawnBy('function')).toContain('42');
    expect(await drawnBy('procedure')).toEqual(expect.arrayContaining(['Orders', 'Billing']));
    expect(await drawnBy('unquoted')).toContain('Orders');
    expect(await drawnBy('final')).toContain('Orders');
    // The local variable in the procedure, then the global one after it.
    const scopes = (await drawnBy('local')).filter((text) => text === 'local' || text === 'global');
    expect(scopes).toEqual(['local', 'global']);
    expect(await drawnBy('global')).toContain('1');
    for (const name of ['assert', 'log', 'dump_memory', 'option', 'theme']) {
      expect(await drawnBy(name), name).toContain('hello');
    }
  });

  it('stops on an assertion that is false, as the help says', async () => {
    const svg = await render(['@startuml', '!assert 1 == 2 : "not equal"', 'Alice -> Bob : hello', '@enduml'].join('\n'));
    expect(recognizeEngineError(svg)?.message).toContain('Assertion error');
  });

  it('renders formula source as plain text in the MIT build', async () => {
    const svg = await render('@startuml\nAlice -> Bob : <math>x^2</math> <latex>y^3</latex>\n@enduml');
    expect(svg).toContain('x^2');
    expect(svg).toContain('y^3');
  });

  it('writes explicit !log output but keeps formulas and !dump_memory out of the log', async () => {
    // A worker of its own, whose standard error the test reads.
    const logging = new Worker(workerPath, { stderr: true });
    let written = '';
    logging.stderr.setEncoding('utf8');
    logging.stderr.on('data', (chunk: string) => {
      written += chunk;
    });
    const draw = (id: number, source: string): Promise<void> =>
      new Promise((resolve) => {
        logging.on('message', (message: RenderResponseMessage) => {
          if (message.id === id) {
            resolve();
          }
        });
        logging.postMessage({ id, source, dark: false });
      });
    try {
      await draw(1, ['@startuml', '!$kept = "dumped-value"', '!dump_memory', 'Alice -> Bob : hello', '@enduml'].join('\n'));
      await draw(2, '@startuml\nA -> B : <math>private123</math> <latex>private456</latex>\n@enduml');
      await draw(3, ['@startuml', '!$who = "Alice"', '!log said by $who', 'Alice -> Bob : hello', '@enduml'].join('\n'));
      // The stream keeps its order: once the text of !log is there, anything !dump_memory wrote before it is too.
      await expect.poll(() => written, { timeout: 10_000 }).toContain('[Log] said by Alice');
    } finally {
      await logging.terminate();
    }
    expect(written).not.toContain('dumped-value');
    expect(written).not.toContain('private');
    expect(written).not.toContain('Latex=');
  });

  it.each(SUPPORTED_DIAGRAMS.flatMap(({ names }) => names))('draws the diagram the help of @start%s shows', async (name) => {
    const help = helpFor({ kind: 'diagram', name, start: 0, end: 0 }, englishMessages);
    expect(help?.title).toBe(`@start${name}`);
    const svg = await render(help?.syntax ?? '');
    expect(recognizeEngineError(svg), `${name}\n${svg.slice(0, 400)}`).toBeNull();
  });

  it('draws each way the help of an icon writes it, in its colour', async () => {
    const help = helpFor({ kind: 'icon', name: 'star', start: 0, end: 0 }, englishMessages);
    const svg = await render(['@startuml', `Alice -> Bob : ${(help?.syntax ?? '').split('\n').join(' ')}`, '@enduml'].join('\n'));
    expect(recognizeEngineError(svg)).toBeNull();
    expect([...svg.matchAll(/<path\b[^>]*fill="([^"]*)"/g)].map((match) => match[1])).toEqual(['#000000', '#FF0000']);
  });
});

describe('the lines a drawing leads to (dist, re-check on every engine update)', () => {
  interface Led {
    /** The lines of the source that a place of the drawing leads to, in order, each once. */
    lines: number[];
    /** The rectangles that lead to `line`, each as its left, top, width and height. */
    boxesOf(line: number): number[][];
    width: number;
    height: number;
    svg: string;
  }

  /** Draws `lines` and reads where the drawing leads, as the viewer does, with what `calls` tells of the calls of its lines. */
  const lead = async (lines: readonly string[], dark = false, calls: DiagramCalls | null = null): Promise<Led> => {
    const source = lines.join('\n');
    const { svg = '', elements } = await answer(source, dark);
    const places = elementLines(elements, source, calls);
    const boxes = places?.boxes ?? [];
    return {
      lines: [...new Set(places?.lines ?? [])].sort((a, b) => a - b),
      boxesOf: (line) => (places?.lines ?? []).flatMap((at, index) => (at === line ? [boxes.slice(index * 4, index * 4 + 4)] : [])),
      width: places?.width ?? 0,
      height: places?.height ?? 0,
      svg,
    };
  };

  it('leads from the elements, the links, the notes and the title of a class diagram to their lines', async () => {
    const led = await lead([
      '@startuml',
      'title Orders',
      'package shop {',
      '  class Order',
      '  class "Order line" as Line',
      '}',
      'Order --> Line : has',
      'note right of Order : paid',
      '@enduml',
    ]);

    expect(led.lines).toEqual([1, 2, 3, 4, 6, 7]);
    // What is drawn inside something else is inside its rectangle, and is the smaller.
    const [shop] = led.boxesOf(2);
    for (const line of [3, 4]) {
      const [inner] = led.boxesOf(line);
      expect(led.boxesOf(line)).toHaveLength(1);
      expect(inner![0]).toBeGreaterThanOrEqual(shop![0]!);
      expect(inner![1]).toBeGreaterThanOrEqual(shop![1]!);
      expect(inner![0]! + inner![2]!).toBeLessThanOrEqual(shop![0]! + shop![2]!);
      expect(inner![1]! + inner![3]!).toBeLessThanOrEqual(shop![1]! + shop![3]!);
    }
    // The SVG itself keeps nothing of what they were read from.
    expect(led.svg).not.toMatch(/\sdata-/);
  });

  it('leads from a note to the line that starts it, of one line or of several', async () => {
    const lines = [
      '@startuml',
      'class Order',
      'note right of Order',
      '',
      '  paid in full',
      'end note',
      'note left of Order : short',
      'note as N2',
      '  on its own',
      'end note',
      '@enduml',
    ];
    // The engine names a note of several lines by the line after the one that starts it, blank or not.
    const { elements } = await answer(lines.join('\n'));
    expect(elements?.elements.filter((element) => /^(?:GMN\d+|N2)$/.test(element.name ?? '')).map((element) => element.line)).toEqual([3, 6, 8]);

    const led = await lead(lines);
    expect(led.lines).toEqual([1, 2, 6, 7]);
    for (const line of led.lines) {
      expect(led.boxesOf(line)).toHaveLength(1);
    }
  });

  it('leads from the participants and the messages of a sequence diagram to their lines', async () => {
    const led = await lead([
      '@startuml',
      'participant Alice',
      'actor "Bob B" as Bob',
      'Alice -> Bob : hello',
      'activate Bob',
      'return done',
      'Carol -> Alice',
      '@enduml',
    ]);

    // Carol is declared by the message that names her.
    expect(led.lines).toEqual([1, 2, 3, 5, 6]);
  });

  it('leads from the states of a state diagram, its start and its end included', async () => {
    const led = await lead(['@startuml', '[*] --> Idle', 'Idle --> Busy : work', 'state Busy {', '  state Inner', '}', 'Busy --> [*]', '@enduml']);

    expect(led.lines).toEqual([1, 2, 3, 4, 6]);
  });

  it('leads from what a component diagram draws, however its names are written', async () => {
    const led = await lead([
      '@startuml',
      'actor User',
      '[Web app] as web',
      'database "Orders DB" as db',
      'node server {',
      '  component api',
      '}',
      'User --> web',
      'web --> api : calls',
      'api --> db',
      '(Sign in) as login',
      'User --> login',
      '@enduml',
    ]);

    expect(led.lines).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10, 11]);
  });

  it('leads from names the engine tells only the shape of, by what it draws', async () => {
    const led = await lead(['@startuml', 'class 注文', 'class 明細', '注文 --> 明細 : 含む', '@enduml']);

    expect(led.lines).toEqual([1, 2, 3]);
    expect(led.boxesOf(1)).toHaveLength(1);
    expect(led.boxesOf(2)).toHaveLength(1);
  });

  it('counts the lines from the start of the text it is given', async () => {
    const led = await lead(["' a comment", '', '@startuml', 'skinparam shadowing false', 'class Order', '@enduml']);

    expect(led.lines).toEqual([4]);
  });

  const libraries = new LibraryDeclarations(join(__dirname, '../../dist/declarations'));
  /** As {@link lead}, with the calls of the diagram read as the viewer reads them; local includes are not read. */
  const leadByCalls = async (lines: readonly string[]): Promise<Led> => {
    const calls = await diagramCalls(lines.join('\n'), () =>
      Promise.resolve({
        file: () => Promise.resolve(null),
        library: (library: string, key: string) => libraries.declared(library, key),
        cancelled: () => false,
      })
    );
    return lead(lines, false, calls);
  };

  it('leads from what a call of C4 declares, and from what a procedure of the diagram makes, to the call, with the calls read', async () => {
    const library = await leadByCalls([
      '@startuml',
      '!include <C4/C4_Container>',
      'Person(user, "User")',
      'System_Boundary(shop, "Shop") {',
      '  Container(web, "Web", "Vue")',
      '}',
      'Rel(user, web, "uses")',
      'user --> web : plain',
      '@enduml',
    ]);
    // The Rel draws a link from a line of the library, which leads to the call too.
    expect(library.lines).toEqual([2, 3, 4, 6, 7]);

    const procedure = await leadByCalls([
      '@startuml',
      '!procedure $box($name)',
      '  class $name',
      '!endprocedure',
      '$box("Order")',
      'class Line',
      'Order --> Line',
      '@enduml',
    ]);
    expect(procedure.lines).toEqual([4, 5, 6]);

    // The icons of Azure are macros, which the engine tells the line of the call for, read or not.
    const azure = ['@startuml', '!include <azure/AzureCommon>', '!include <azure/Compute/AzureFunction>', 'AzureFunction(fn, "Orders", "Node")', '@enduml'];
    expect((await lead(azure)).lines).toEqual([3]);
    expect((await leadByCalls(azure)).lines).toEqual([3]);
  });

  it('leads from the link a call of C4 draws to that call, whichever way the engine turns it and however it draws its label', async () => {
    const lines = [
      '@startuml',
      '!include <C4/C4_Container>',
      'Person(user, "User")',
      'Container(web, "Web", "Vue")',
      'ContainerDb(注文, "Orders", "SQL")',
      'Rel(user, web, "Uses", "HTTPS")',
      'Rel_U(注文, web, "Notifies the page")',
      'Rel_L(web, 注文, "読み書きする")',
      'Rel(user, web, "Uses again")',
      'Lay_R(user, 注文)',
      '@enduml',
    ];
    // What element-lines.ts goes by: a line of the library for each link, the
    // two elements as the drawing names them, the one that goes up turned
    // around, and the label in pieces. What only lays out is not drawn.
    const { elements } = await answer(lines.join('\n'));
    const uid = (name: string): string => elements?.elements.find((element) => element.name === name)?.uid ?? name;
    const links = elements?.elements.filter((element) => element.ends !== null) ?? [];
    expect(links.map((element) => element.line >= lines.length)).toEqual([true, true, true, true]);
    // In the order of the calls, which is not the order they are drawn in.
    const drawnAs = ['Uses [HTTPS]', 'Notifies the page', '読 み 書 き す る', 'Uses again'];
    const link = (text: string): DrawnElement | undefined => links.find((element) => element.texts.join(' ') === text);
    expect(links.map((element) => element.texts.join(' ')).sort()).toEqual([...drawnAs].sort());
    expect(link('Uses [HTTPS]')?.ends).toEqual([uid('user'), uid('web')]);
    // Written from 注文 up to web, and from web left to 注文.
    expect(link('Notifies the page')?.ends).toEqual([uid('web'), uid('..')]);
    expect(link('読 み 書 き す る')?.ends).toEqual([uid('..'), uid('web')]);

    const led = await leadByCalls(lines);
    expect(led.lines).toEqual([2, 3, 4, 5, 6, 7, 8]);
    for (const [at, text] of drawnAs.entries()) {
      expect(led.boxesOf(5 + at)).toHaveLength((link(text)?.boxes.length ?? 0) / 4);
    }

    // The steps of a dynamic diagram are numbered, and those of a sequence diagram are messages.
    const steps = ['Person(user, "User")', 'Container(web, "Web", "Vue")', 'Rel(user, web, "Opens")', 'Rel(web, user, "Answers")', '@enduml'];
    const dynamic = ['@startuml', '!include <C4/C4_Dynamic>', ...steps];
    expect((await answer(dynamic.join('\n'))).elements?.elements.filter((element) => element.ends !== null).map((element) => element.texts)).toEqual([
      ['1:', 'Opens'],
      ['2:', 'Answers'],
    ]);
    expect((await leadByCalls(dynamic)).lines).toEqual([2, 3, 4, 5]);
    expect((await leadByCalls(['@startuml', '!include <C4/C4_Sequence>', ...steps])).lines).toEqual([2, 3, 4, 5]);
  });

  it('leads from a link and from a message a procedure of the diagram makes to the call that makes it', async () => {
    const flows = await leadByCalls([
      '@startuml',
      '!procedure $flow($a, $b, $what="uses")',
      '$a --> $b : $what',
      '!endprocedure',
      'class Order',
      'class Line',
      '$flow(Order, Line)',
      '$flow(Line, Order, "belongs to")',
      '@enduml',
    ]);
    // Both calls name the two classes: each link goes by the text its call gives.
    expect(flows.lines).toEqual([4, 5, 6, 7]);

    const lines = [
      '@startuml',
      '!procedure $ask($from, $to, $text)',
      '$from -> $to : $text',
      '$to --> $from : done',
      '!endprocedure',
      'participant Web',
      'participant Api',
      '$ask(Web, Api, "price?")',
      '@enduml',
    ];
    const { elements } = await answer(lines.join('\n'));
    const messages = elements?.elements.filter((element) => element.ends !== null) ?? [];
    // The engine names the line of the body that draws each.
    expect(messages.map((element) => element.line)).toEqual([2, 3]);
    const asked = await leadByCalls(lines);
    expect(asked.lines).toEqual([5, 6, 7]);
    expect(asked.boxesOf(7)).toHaveLength(messages.reduce((count, element) => count + element.boxes.length / 4, 0));
    // Without the calls read, neither leads anywhere.
    expect((await lead(lines)).lines).toEqual([5, 6]);
  });

  it('leads nowhere from what a procedure or a bundled library draws where the calls are not read, and to its line from what the diagram writes between them', async () => {
    const procedure = await lead([
      '@startuml',
      '!procedure $box($name)',
      '  class $name',
      '!endprocedure',
      '$box("Order")',
      'class Line',
      'Order --> Line',
      '@enduml',
    ]);
    expect(procedure.lines).toEqual([5, 6]);

    const library = await lead([
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(user, "User")',
      'System(shop, "Shop")',
      'Rel(user, shop, "orders")',
      'user --> shop : plain',
      '@enduml',
    ]);
    expect(library.lines).toEqual([5]);
  });

  it('reads nothing from a drawing that names no line: an activity diagram, and an error', async () => {
    for (const source of ['@startuml\nstart\n:work;\nstop\n@enduml', '@startuml\nthis is not valid ;;; [[[\n@enduml']) {
      const { svg, elements } = await answer(source);
      expect(svg).toContain('<svg');
      expect(elements).toBeUndefined();
    }
  });

  it('gives the rectangles in the units of the drawing, whatever its scale and its palette', async () => {
    const lines = ['@startuml', 'class Order', 'class Line', 'Order --> Line', '@enduml'];
    const plain = await lead(lines);
    const scaled = await lead(['@startuml', 'scale 2', ...lines.slice(1)]);
    const dark = await lead(lines, true);

    // Drawn twice as large, in the same units: those of its viewBox.
    const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(scaled.svg);
    expect(Number(/\swidth="([\d.]+)(?:px)?"/.exec(scaled.svg)?.[1])).toBeCloseTo(2 * Number(viewBox?.[1]), 0);
    expect([scaled.width, scaled.height]).toEqual([Number(viewBox?.[1]), Number(viewBox?.[2])]);
    expect([scaled.width, scaled.height]).toEqual([plain.width, plain.height]);
    expect(scaled.lines).toEqual([2, 3, 4]);
    expect(scaled.boxesOf(2)).toEqual(plain.boxesOf(1));
    expect(scaled.boxesOf(4)).toEqual(plain.boxesOf(3));

    expect(dark.lines).toEqual(plain.lines);
    expect(dark.boxesOf(1)).toEqual(plain.boxesOf(1));

    // Every rectangle is within the drawing.
    for (const line of plain.lines) {
      for (const [left, top, width, height] of plain.boxesOf(line)) {
        expect(left).toBeGreaterThanOrEqual(0);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(left! + width!).toBeLessThanOrEqual(plain.width);
        expect(top! + height!).toBeLessThanOrEqual(plain.height);
      }
    }
  });
});
