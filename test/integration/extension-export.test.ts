import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';

import {
  api,
  context,
  makeEditor,
  makeMd,
  NAMED_BLOCK,
  recordOf,
  require,
  vscodeStub,
  waitFor,
  waitForRender,
} from './helpers/extension-harness';
import { asSeen, MESSAGE_LINK, type TextEditorStub, type WebviewPanelStub } from './helpers/vscode-stub';
import { isInputManifest, shippedRenderer } from '../../src/export/manifest';
import { HELP_ENGINE } from '../../src/language/hover';

describe('export (dist)', () => {
  it('resets the export menu when the same path is reopened at the same version', () => {
    const uri = 'file:///c/docs/reopen.md';
    vscodeStub._test.setActiveEditor(makeEditor(uri, NAMED_BLOCK, 1));
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(true);
    vscodeStub._test.setActiveEditor(makeEditor(uri, '# plain text\n', 1));
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(false);
  });

  it('updates the export menu after an edit without a selection event', () => {
    const editor = makeEditor('file:///c/docs/edit.md', NAMED_BLOCK, 1);
    vscodeStub._test.setActiveEditor(editor);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(true);
    editor.document.setText('# text\n');
    editor.document.version++;
    vscodeStub._test.changeDocument(editor.document);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(false);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(false);
  });

  it('keeps the active editor menu on a selection change in another editor', () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/docs/current.md', NAMED_BLOCK, 1));
    vscodeStub._test.fireSelection(makeEditor('file:///c/docs/other.md', '# plain text', 0));
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(true);
  });

  it('tracks the context keys behind the editor menu as the cursor moves', () => {
    const editor = makeEditor('file:///c/docs/design.md', `intro\n\n${NAMED_BLOCK}\n\nafter`, 3);
    vscodeStub._test.setActiveEditor(editor);

    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(true);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(true);

    // Cursor out of the block: same document, so the scan is reused.
    editor.selection.active.line = 0;
    vscodeStub._test.fireSelection(editor);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(true);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(false);

    // A document without diagrams clears both.
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/docs/plain.md', '# prose only', 0));
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(false);
    expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(false);
  });

  it('exports at the active cursor when a split editor shows the same file first', async () => {
    const uri = 'file:///c/split/doc.md';
    const text = '~~~plantuml left\nA -> B : left\n~~~\n~~~plantuml right\nB -> A : right\n~~~';
    const editor = makeEditor(uri, text, 4);
    const other = { ...makeEditor(uri, text, 1), document: editor.document };
    vscodeStub._test.setActiveEditor(editor);
    const visible = vi.spyOn(vscodeStub.window, 'visibleTextEditors', 'get').mockReturnValue([other, editor]);
    const output = 'file:///c/split/images/right.svg';
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      expect(vscodeStub._test.writtenFiles.get(output)).toContain('right');
      expect(vscodeStub._test.writtenFiles.has('file:///c/split/images/left.svg')).toBe(false);
    } finally {
      visible.mockRestore();
      vscodeStub._test.writtenFiles.delete(output);
      vscodeStub._test.writtenBytes.delete(output);
      vscodeStub._test.setActiveEditor(undefined);
    }
  });

  it('export command renders through the worker and writes beside the document', async () => {
    vscodeStub._test.setActiveEditor(
      makeEditor('file:///c/docs/design.md', `intro\n\n${NAMED_BLOCK}`, 3)
    );

    const command = vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg');
    expect(command).toBeDefined();
    await command?.();

    const svg = vscodeStub._test.writtenFiles.get('file:///c/docs/images/orders.svg');
    expect(svg, 'expected images/orders.svg beside the document').toBeDefined();
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain('hi');
    expect(svg).not.toMatch(/<script/i);
  });

  it('export-all writes every named block and warns about unnamed ones', async () => {
    const text = [
      '```plantuml first',
      '@startuml',
      'A -> B : one',
      '@enduml',
      '```',
      '',
      '```plantuml second',
      '@startuml',
      'C -> D : two',
      '@enduml',
      '```',
      '',
      '```plantuml',
      '@startuml',
      'E -> F : anonymous',
      '@enduml',
      '```',
    ].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/notes/multi.md', text, 0));

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();

    expect(vscodeStub._test.writtenFiles.get('file:///c/notes/images/first.svg')).toContain('one');
    expect(vscodeStub._test.writtenFiles.get('file:///c/notes/images/second.svg')).toContain('two');
    // The unnamed block is skipped, not guessed at, and the summary says so.
    expect(vscodeStub._test.writtenFiles.size).toBe(3); // orders.svg + these two
    expect(vscodeStub._test.notifications.warn.some((m) => m.includes('Unnamed'))).toBe(true);
    // Each recorded with what it was drawn from.
    for (const output of ['file:///c/notes/images/first.svg', 'file:///c/notes/images/second.svg']) {
      const record = recordOf(output);
      expect(isInputManifest(record?.input, record!.key), output).toBe(true);
    }
  });

  it('refuses a document of more than 1000 named diagrams before drawing any, and exports one of 1000 with an unnamed block besides', async () => {
    // Each refused for its URL without being drawn, so that a thousand take no time.
    const blocks = (count: number): string =>
      Array.from({ length: count }, (_, index) =>
        ['```plantuml d' + String(index), '@startuml', '!include https://example.com/x.puml', '@enduml', '```'].join('\n')
      ).join('\n\n');
    const warnings = vscodeStub._test.notifications.warn.length;

    for (const command of ['plantumlLocal.exportAllSvg', 'plantumlLocal.exportAllAndUpdateRefs']) {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/crowd/many.md', blocks(1001), 0));
      await vscodeStub._test.registeredCommands.get(command)?.();
    }
    // The unnamed block is not one of those counted.
    const unnamed = ['```plantuml', '@startuml', 'A -> B : unnamed', '@enduml', '```'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/crowd/many.md', `${blocks(1000)}\n\n${unnamed}`, 0));
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();

    const refused = 'crowd/many.md has more than 1000 named diagrams, too many to export at once. Export them one at a time instead.';
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
      refused,
      refused,
      'Diagrams that could not be exported: 1000. See the Output panel for the reasons. · ' +
        'Unnamed code blocks were not exported: 1. Add a name after ```plantuml, for example: "```plantuml my-diagram".',
    ]);
    expect([...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/crowd/'))).toEqual([]);
  });

  describe('diagnostics', () => {
    const DOCUMENT = [
      '# Doc',
      '',
      '```plantuml syntax',
      '@startuml',
      'Alice -> Bob',
      'this is not valid ;;; [[[',
      '@enduml',
      '```',
      '',
      '> ```plantuml quoted',
      '> @startuml',
      '> Alice -> Bob',
      '> !include shared.puml',
      '> @enduml',
      '> ```',
      '',
      '```plantuml two',
      '@startuml',
      'A -> B',
      '@enduml',
      '@startuml',
      'C -> D',
      '@enduml',
      '```',
      '',
      '```plantuml sub',
      '@startuml',
      '!includesub shared.puml!PART',
      'Alice -> Bob',
      '@enduml',
      '```',
      '',
      '```plantuml open',
      '@startuml',
      'Alice -> Bob',
      '```',
      '',
      '```plantuml warned',
      '@startuml',
      'start',
      '#pink:deprecated colour',
      'second line;',
      'stop',
      '@enduml',
      '```',
    ].join('\n');

    /** Waits until the document's problems satisfy `ready`, then returns them. */
    async function problemsOf(
      uri: string,
      ready: (found: readonly { message: string; code?: unknown }[]) => boolean
    ): Promise<{ line: number; character: number; code: unknown; severity: number; message: string }[]> {
      for (let waited = 0; waited < 30_000; waited += 100) {
        const found = vscodeStub._test.diagnostics.get(uri);
        if (found !== undefined && ready(found)) {
          return found.map((d) => ({
            line: d.range.start.line,
            character: d.range.start.character,
            code: d.code,
            severity: d.severity,
            message: d.message,
          }));
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`no problems for ${uri}: ${JSON.stringify(vscodeStub._test.diagnostics.get(uri))}`);
    }

    it('starts a problem past its per-line quote markers', async () => {
      const uri = 'file:///c/diag/mixed.md';
      const text = ['> ~~~plantuml', '> @startuml', '>A -> B', '>newpage', '>B -> A', '>@enduml', '> ~~~'].join('\n');
      const document = makeEditor(uri, text, 0).document;
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length > 0);
        expect(found).toMatchObject([{ code: 'PLLOCAL-CAP001', line: 3, character: 1 }]);
      } finally {
        vscodeStub._test.closeDocument(document);
      }
    });

    it('puts each problem on its line: engine errors and warnings, and what the engine drops', async () => {
      const uri = 'file:///c/diag/doc.md';
      const document = makeEditor(uri, DOCUMENT, 0).document;
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length >= 6);
        const ERROR = vscodeStub.DiagnosticSeverity.Error;
        const WARNING = vscodeStub.DiagnosticSeverity.Warning;
        expect(found.map((p) => [p.line, p.code, p.severity])).toEqual([
          [5, 'PLLOCAL-SYN001', ERROR],
          // The host refuses the include, saying why: /c is no folder on disk.
          [12, 'PLLOCAL-INC001', ERROR],
          [20, 'PLLOCAL-DOC003', ERROR],
          // !includesub reads its file through the loader too, which refuses it.
          [27, 'PLLOCAL-INC001', ERROR],
          [33, 'PLLOCAL-DOC002', WARNING],
          [38, 'PLLOCAL-WRN001', WARNING],
        ]);
        expect(found[0]?.message).toContain('Syntax error.');
        // In the quote, past the marker; and an explanation, not the engine's bare words.
        expect(found[1]?.character).toBe(2);
        // Worded as the preview's note words it, for the file the engine asked for.
        expect(found[1]?.message).toBe(
          "Could not include shared.puml: Open the folder containing this document as a workspace. Included files must be within that workspace folder."
        );
        expect(found[3]?.message).toBe(
          "Could not include shared.puml: Open the folder containing this document as a workspace. Included files must be within that workspace folder."
        );
        expect(found[found.length - 2]?.message).toContain('@enduml');
        expect(found[found.length - 1]?.message).toContain('deprecated');
      } finally {
        vscodeStub._test.closeDocument(document);
      }
      // Closing the document takes its problems away.
      expect(vscodeStub._test.diagnostics.has(uri)).toBe(false);
    });

    it('warns about an image the engine does not draw, and names the file the C4 library leaves out', async () => {
      const uri = 'file:///c/diag/c4.md';
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=';
      const text = [
        '```plantuml images',
        '@startuml',
        '!include <C4/C4_Context>',
        'Person(customer, "Customer", $sprite="img:customer.png")',
        `System(shop, "Online shop", $sprite="img:${png}")`,
        'Rel(customer, shop, "Places orders")',
        '@enduml',
        '```',
        '',
        '```plantuml left-out',
        '@startuml',
        '!include <C4/C4_Nope>',
        '@enduml',
        '```',
      ].join('\n');
      const document = makeEditor(uri, text, 0).document;
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length >= 2);
        expect(found.map((p) => [p.line, p.code, p.severity])).toEqual([
          [3, 'PLLOCAL-CAP001', vscodeStub.DiagnosticSeverity.Warning],
          [11, 'PLLOCAL-CAP001', vscodeStub.DiagnosticSeverity.Error],
        ]);
        expect(found[0]?.message).toBe(
          'The bundled engine draws only images written inline as PNG (data:image/png;base64,…); any other image is drawn as placeholder text.'
        );
        expect(found[1]?.message).toBe(
          'The C4 library bundled with this extension does not include <C4/C4_Nope>. ' +
            'It includes C4, C4_Context, C4_Container, C4_Component, C4_Dynamic, C4_Deployment, C4_Sequence.'
        );
      } finally {
        vscodeStub._test.closeDocument(document);
      }
    });

    it('drops a document’s problems as soon as it changes, then checks it again', async () => {
      const uri = 'file:///c/diag/edit.md';
      const editor = makeEditor(uri, '```plantuml broken\n@startuml\nthis is not valid ;;; [[[\n@enduml\n```', 0);
      vscodeStub._test.openDocument(editor.document);
      try {
        await problemsOf(uri, (items) => items.length === 1);

        editor.document.setText('```plantuml broken\n@startuml\nAlice -> Bob\n@enduml\n```');
        vscodeStub._test.changeDocument(editor.document);
        expect(vscodeStub._test.diagnostics.has(uri)).toBe(false);

        expect(await problemsOf(uri, () => true)).toEqual([]);
      } finally {
        vscodeStub._test.closeDocument(editor.document);
      }
    });

    // The renders shared with the previews keep the last 64 results, and
    // what the checks of the open documents hold. A check asks for a
    // document's diagrams in order, so past 64, without the hold, each one it
    // asks for is the one forgotten last.
    const MANY = 70;

    /** A Markdown document of {@link MANY} diagrams, each its own, the first as given. */
    const manyDiagrams = (name: string, first: string): string =>
      Array.from({ length: MANY }, (_, i) =>
        ['```plantuml', '@startuml', i === 0 ? first : `${name}${i} -> Again${i}`, '@enduml', '```'].join('\n')
      ).join('\n\n');

    /** Counts the renders asked of the render worker: each is a message to it. */
    const countRenders = (): { asked: () => number; stop: () => void } => {
      const posted = vi.spyOn(Worker.prototype, 'postMessage');
      return {
        asked: () =>
          posted.mock.calls.filter(([message]) => typeof (message as { source?: unknown }).source === 'string').length,
        stop: () => {
          posted.mockRestore();
        },
      };
    };

    it('draws again only the diagram an edit changed, in a document with more diagrams than the shared renders keep', async () => {
      const uri = 'file:///c/diag/many.md';
      const editor = makeEditor(uri, manyDiagrams('Checked', 'Checked0 -> Again0'), 0);
      const renders = countRenders();
      vscodeStub._test.openDocument(editor.document);
      try {
        await problemsOf(uri, () => true);
        const opened = renders.asked();
        expect(opened).toBe(MANY);

        editor.document.setText(manyDiagrams('Checked', 'Checked0 -> Changed0'));
        vscodeStub._test.changeDocument(editor.document);
        expect(await problemsOf(uri, () => true)).toEqual([]);
        expect(renders.asked() - opened).toBe(1);
      } finally {
        renders.stop();
        vscodeStub._test.closeDocument(editor.document);
      }
    });

    it('does not draw again what a check had drawn when an edit ends it early', async () => {
      // Typing in a document that is still being checked starts its check
      // again, each time. Starting from nothing each time, the check of a
      // long document would not end until the typing stops for as long as
      // drawing all of it takes.
      const uri = 'file:///c/diag/many-typed.md';
      const editor = makeEditor(uri, manyDiagrams('Typed', 'Typed0 -> Again0'), 0);
      const renders = countRenders();
      vscodeStub._test.openDocument(editor.document);
      try {
        // Past what the shared renders keep, and before the check ends or just as it does.
        expect(await waitFor(() => renders.asked() >= 66)).toBe(true);
        editor.document.setText(manyDiagrams('Typed', 'Typed0 -> Changed0'));
        vscodeStub._test.changeDocument(editor.document);

        expect(await problemsOf(uri, () => true)).toEqual([]);
        expect(renders.asked()).toBe(MANY + 1);
      } finally {
        renders.stop();
        vscodeStub._test.closeDocument(editor.document);
      }
    });

    it('gives the preview what the check of an open document holds, beyond what the shared renders keep', async () => {
      const uri = 'file:///c/diag/many-shown.md';
      const document = makeEditor(uri, manyDiagrams('Shown', 'Shown0 -> Again0'), 0).document;
      const md = makeMd();
      api.extendMarkdownIt(md);
      const renders = countRenders();
      vscodeStub._test.openDocument(document);
      try {
        await problemsOf(uri, () => true);
        expect(renders.asked()).toBe(MANY);

        // One of the first: 64 others were drawn after it.
        expect(await waitForRender(md, 'plantuml', '@startuml\nShown1 -> Again1\n@enduml')).toContain('Shown1');
        expect(renders.asked()).toBe(MANY);
      } finally {
        renders.stop();
        vscodeStub._test.closeDocument(document);
      }
    });

    it('does not publish an old check after the same path was reopened', async () => {
      const uri = 'file:///c/diag/same-path.md';
      const source = '@startuml\nReopened -> Older\ninvalid ;;; [[[\n@enduml';
      const old = makeEditor(uri, '```plantuml\n' + source + '\n```', 0).document;
      const fresh = makeEditor(uri, '# Replacement', 0).document;
      const md = makeMd();
      api.extendMarkdownIt(md);
      const post = Worker.prototype.postMessage;
      let resume: (() => void) | undefined;
      const delayed = vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, message: unknown) {
        if ((message as { source?: string }).source === source && !resume) {
          resume = () => post.call(this, message);
        } else {
          post.call(this, message);
        }
      });
      vscodeStub._test.openDocument(old);
      try {
        expect(await waitFor(() => resume !== undefined)).toBe(true);
        vscodeStub._test.closeDocument(old);
        vscodeStub._test.openDocument(fresh);
        expect(await problemsOf(uri, () => true)).toEqual([]);
        delayed.mockRestore();
        resume?.();
        // The preview receives the result of the very same delayed draw.
        expect(await waitForRender(md, 'plantuml', source)).toContain('Syntax Error');
        expect(vscodeStub._test.diagnostics.get(uri)).toEqual([]);
      } finally {
        delayed.mockRestore();
        vscodeStub._test.closeDocument(fresh);
      }
    });

    it('reports nothing when turned off', async () => {
      const uri = 'file:///c/diag/off.md';
      vscodeStub._test.setConfiguration('diagnostics.enabled', false);
      const document = makeEditor(uri, '```plantuml broken\n@startuml\nthis is not valid ;;; [[[\n@enduml\n```', 0).document;
      try {
        vscodeStub._test.openDocument(document);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(vscodeStub._test.diagnostics.has(uri)).toBe(false);
      } finally {
        vscodeStub._test.closeDocument(document);
        vscodeStub._test.setConfiguration('diagnostics.enabled', undefined);
      }
    });

    it('checks open documents again when maxSvgSize changes', async () => {
      const uri = 'file:///c/diag/limit.md';
      const document = makeEditor(uri, '```plantuml small\n@startuml\nAlice -> Bob : limit\n@enduml\n```', 0).document;
      vscodeStub._test.openDocument(document);
      try {
        expect(await problemsOf(uri, () => true)).toEqual([]);

        vscodeStub._test.setConfiguration('maxSvgSize', 1);
        const limited = await problemsOf(uri, (items) => items.length === 1);
        expect(limited.map((p) => p.code)).toEqual(['PLLOCAL-LIM001']);
        expect(limited[0]?.message).toContain('The maximum width or height is 1 pixels.');

        vscodeStub._test.setConfiguration('maxSvgSize', undefined);
        expect(await problemsOf(uri, (items) => items.length === 0)).toEqual([]);
      } finally {
        vscodeStub._test.closeDocument(document);
        vscodeStub._test.setConfiguration('maxSvgSize', undefined);
      }
    });

    it('checks each diagram of a PlantUML file on its own, on the lines of the file', async () => {
      const uri = 'file:///c/diag/flows.puml';
      const text = [
        '@startuml(id=good)',
        'Alice -> Bob',
        '@enduml',
        '',
        '@startuml(id=bad)',
        'Alice -> Bob',
        'this is not valid ;;; [[[',
        '@enduml',
        '',
        '@startuml(id=paged)',
        'Alice -> Bob',
        'newpage',
        'Carol -> Dave',
        '@enduml',
        '',
        '@startuml(id=open)',
        'Alice -> Bob',
      ].join('\n');
      const document = makeEditor(uri, text, 0, { languageId: 'plantuml' }).document;
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length >= 3);
        expect(found.map((p) => [p.line, p.code, p.severity])).toEqual([
          [6, 'PLLOCAL-SYN001', vscodeStub.DiagnosticSeverity.Error],
          [11, 'PLLOCAL-CAP001', vscodeStub.DiagnosticSeverity.Error],
          [15, 'PLLOCAL-DOC002', vscodeStub.DiagnosticSeverity.Warning],
        ]);
        // The whole line, from its first character: a PlantUML file has no fence to be inside.
        expect(found[0]?.character).toBe(0);
      } finally {
        vscodeStub._test.closeDocument(document);
      }
      expect(vscodeStub._test.diagnostics.has(uri)).toBe(false);
    });

    it('reads start and end lines in a note or legend as its text, in a PlantUML file and in Markdown', async () => {
      const file = 'file:///c/diag/notes.puml';
      const fileText = [
        '@startuml(id=noted)',
        'Alice -> Bob',
        'note over Alice',
        'Write a diagram as',
        '  @startuml',
        '  A -> B',
        '  @enduml',
        'end note',
        'legend right',
        '@enduml',
        'endlegend',
        'Bob -> Alice',
        '@enduml',
        '',
        '@startuml(id=bad)',
        'this is not valid ;;; [[[',
        '@enduml',
      ].join('\n');
      const markdown = 'file:///c/diag/notes.md';
      const markdownText = [
        '```plantuml noted',
        '@startuml',
        'Alice -> Bob',
        'note over Alice',
        '@startuml',
        'end note',
        '@enduml',
        '```',
        '',
        '```plantuml bad',
        '@startuml',
        'this is not valid ;;; [[[',
        '@enduml',
        '```',
      ].join('\n');
      const fileDocument = makeEditor(file, fileText, 0, { languageId: 'plantuml' }).document;
      const markdownDocument = makeEditor(markdown, markdownText, 0).document;
      vscodeStub._test.openDocument(fileDocument);
      vscodeStub._test.openDocument(markdownDocument);
      try {
        const ERROR = vscodeStub.DiagnosticSeverity.Error;
        const inFile = await problemsOf(file, (items) => items.length >= 1);
        const inMarkdown = await problemsOf(markdown, (items) => items.length >= 1);
        // Only the diagram that is wrong: the one with the note is a diagram
        // of its own, drawn whole.
        expect({
          file: inFile.map((p) => [p.line, p.code, p.severity]),
          markdown: inMarkdown.map((p) => [p.line, p.code, p.severity]),
        }).toEqual({ file: [[15, 'PLLOCAL-SYN001', ERROR]], markdown: [[11, 'PLLOCAL-SYN001', ERROR]] });
      } finally {
        vscodeStub._test.closeDocument(fileDocument);
        vscodeStub._test.closeDocument(markdownDocument);
      }
    });

    it('leaves a PlantUML file with no start line alone: its lines are meant to be included', async () => {
      const uri = 'file:///c/diag/shared.iuml';
      const document = makeEditor(uri, '!procedure $greet($who)\n$who -> World : hello\n!endprocedure\n', 0, {
        languageId: 'plantuml',
      }).document;
      vscodeStub._test.openDocument(document);
      try {
        expect(await problemsOf(uri, () => true)).toEqual([]);
      } finally {
        vscodeStub._test.closeDocument(document);
      }
    });

    it('checks a PlantUML file with no start line while its preview shows it as a diagram', async () => {
      const uri = 'file:///c/diag/loose.puml';
      const editor = makeEditor(uri, 'Alice -> Bob\nthis is not valid ;;; [[[\n', 0, { languageId: 'plantuml' });
      vscodeStub._test.openDocument(editor.document);
      const before = vscodeStub._test.webviewPanels.length;
      try {
        expect(await problemsOf(uri, () => true)).toEqual([]);

        vscodeStub._test.setActiveEditor(editor);
        await vscodeStub._test.registeredCommands.get('plantumlLocal.openPreviewToSide')?.();
        const panel = vscodeStub._test.webviewPanels[before];
        expect(panel?.title).toBe('Preview: loose.puml');
        const shown = await problemsOf(uri, (items) => items.length === 1);
        expect(shown.map((p) => [p.line, p.code])).toEqual([[1, 'PLLOCAL-SYN001']]);

        // Closing the preview takes the check away with it.
        panel?.dispose();
        expect(await problemsOf(uri, (items) => items.length === 0)).toEqual([]);
      } finally {
        vscodeStub._test.setActiveEditor(undefined);
        vscodeStub._test.closeDocument(editor.document);
      }
    });

    it.each(['after', 'during'])('clears a page error when the included file is repaired %s the first render', async (when) => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-diag-')));
      const folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = vscodeStub.Uri.file(root).toString() + '/';
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
      const part = join(root, 'part.iuml');
      const onDisk = (file: string, text: string): TextEditorStub['document'] => {
        const made = makeEditor(vscodeStub.Uri.file(file).toString(), text, 0).document;
        return { ...made, uri: { ...made.uri, fsPath: file } };
      };
      const document = onDisk(join(root, 'doc.md'), ['```plantuml', '@startuml', 'Alice -> Bob', '!include part.iuml', 'Bob -> Alice', '@enduml', '```'].join('\n'));
      const uri = document.uri.toString();
      const post = Worker.prototype.postMessage;
      let resume: (() => void) | undefined;
      const delayed = vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, message: unknown) {
        if (when === 'during' && (message as { type?: string }).type === 'include' && !resume) {
          resume = () => post.call(this, message);
        } else {
          post.call(this, message);
        }
      });
      try {
        await writeFile(part, 'newpage\n');
        vscodeStub._test.openDocument(document);
        if (when === 'during') {
          expect(await waitFor(() => resume !== undefined)).toBe(true);
        } else {
          const errors = await problemsOf(uri, (items) => items.length > 0);
          expect(errors[0]?.message).toContain('newpage');
        }
        await writeFile(part, 'Bob -> Carol\n');
        vscodeStub._test.saveDocument(onDisk(part, 'Bob -> Carol\n'));
        if (when === 'during') {
          // Let the watcher gather and deliver the save before the old drawing finishes.
          await new Promise((resolve) => setTimeout(resolve, 300));
          resume?.();
        }
        expect(await problemsOf(uri, (items) => items.length === 0)).toEqual([]);
      } finally {
        delayed.mockRestore();
        vscodeStub._test.closeDocument(document);
        vscodeStub.workspace.getWorkspaceFolder = folderOf;
        await rm(root, { recursive: true, force: true });
      }
    });

    it('puts an error in an included file on the line of the diagram that includes it, through another file too', async () => {
      // The stub's folder, /c, is on no disk: this one is, so that its includes are read.
      const root = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-diag-')));
      const folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = `${vscodeStub.Uri.file(root).toString()}/`;
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
      await mkdir(join(root, 'parts'));
      await writeFile(join(root, 'parts', 'faulty.puml'), 'Carol -> Dave\nthis is ~~ not valid\n');
      await writeFile(join(root, 'parts', 'through.puml'), 'Eve -> Frank\n!include ./faulty.puml\n');
      const text = [
        '```plantuml',
        '@startuml',
        'Alice -> Bob',
        '!include parts/faulty.puml',
        '@enduml',
        '```',
        '',
        '```plantuml',
        '@startuml',
        'Alice -> Bob',
        'Bob -> Carol',
        '!include parts/through.puml',
        '@enduml',
        '```',
      ].join('\n');
      const uri = vscodeStub.Uri.file(join(root, 'doc.md')).toString();
      const made = makeEditor(uri, text, 0).document;
      const document = { ...made, uri: { ...made.uri, fsPath: join(root, 'doc.md') } };
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length >= 2);
        expect(found.map((p) => [p.line, p.code, p.message])).toEqual([
          [3, 'PLLOCAL-SYN001', expect.stringContaining('(parts/faulty.puml, line 2)')],
          [11, 'PLLOCAL-SYN001', expect.stringContaining('(./faulty.puml, line 2)')],
        ]);
      } finally {
        vscodeStub._test.closeDocument(document);
        vscodeStub.workspace.getWorkspaceFolder = folderOf;
        await rm(root, { recursive: true, force: true });
      }
    });

    it('names the line of the included file an error is in as a related place of the problem, where the engine tells the file', async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-related-')));
      const folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = `${vscodeStub.Uri.file(root).toString()}/`;
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
      await mkdir(join(root, 'parts'));
      await writeFile(join(root, 'parts', 'faulty.puml'), "' shared\n\nCarol -> Dave\nthis is ~~ not valid\n");
      await writeFile(join(root, 'parts', 'through.puml'), 'Eve -> Frank\n!include ./faulty.puml\n');
      await writeFile(join(root, 'whole.puml'), '@startuml\nGina -> Hal\nthis is ~~ not valid\n@enduml\n');
      const block = (...lines: string[]): string[] => ['```plantuml', '@startuml', ...lines, '@enduml', '```', ''];
      const text = [
        ...block('Alice -> Bob', '!include parts/faulty.puml'),
        ...block('!include parts/through.puml'),
        // A whole diagram of a file, which the engine does not name by its file.
        ...block('!include whole.puml'),
        // In the diagram itself.
        ...block('this is ~~ not valid'),
      ].join('\n');
      const uri = vscodeStub.Uri.file(join(root, 'doc.md')).toString();
      const made = makeEditor(uri, text, 0).document;
      const document = { ...made, uri: { ...made.uri, fsPath: join(root, 'doc.md') } };
      vscodeStub._test.openDocument(document);
      try {
        const found = await problemsOf(uri, (items) => items.length >= 4);
        expect(found.map((p) => [p.line, p.code])).toEqual([
          // On the lines that include, on the start line, and on the wrong line itself.
          [3, 'PLLOCAL-SYN001'],
          [9, 'PLLOCAL-SYN001'],
          [14, 'PLLOCAL-SYN001'],
          [21, 'PLLOCAL-SYN001'],
        ]);
        const related = (vscodeStub._test.diagnostics.get(uri) ?? []).map((diagnostic) =>
          (diagnostic.relatedInformation ?? []).map(({ location, message }) => ({
            file: location.uri.toString(),
            range: [location.range.start.line, location.range.start.character, location.range.end.line, location.range.end.character],
            message,
          }))
        );
        // The fourth line of the file, with the words of the problem and not the place again.
        const words = 'Syntax error. Detected diagram type: Sequence diagram. Check the syntax for that type.';
        const inFile = {
          file: vscodeStub.Uri.file(join(root, 'parts', 'faulty.puml')).toString(),
          range: [3, 0, 3, 0],
          message: words,
        };
        expect(related).toEqual([[inFile], [inFile], [], []]);
        expect(found.slice(0, 2).map((p) => p.message)).toEqual([
          `${words} (parts/faulty.puml, line 4)`,
          `${words} (./faulty.puml, line 4)`,
        ]);
      } finally {
        vscodeStub._test.closeDocument(document);
        vscodeStub.workspace.getWorkspaceFolder = folderOf;
        await rm(root, { recursive: true, force: true });
      }
    });
  });

  describe('when no Markdown editor has focus', () => {
    // A focused preview leaves no active text editor at all; a focused file
    // of another language is the same situation for these commands.
    const TWO_BLOCKS = [NAMED_BLOCK, '', NAMED_BLOCK.replace('orders', 'billing')].join('\n');

    function reset(): void {
      vscodeStub._test.openDocuments.length = 0;
      vscodeStub._test.visibleEditors.length = 0;
      vscodeStub._test.quickPickReply = null;
    }

    it('export-all uses the only open Markdown document without asking', async () => {
      vscodeStub._test.setActiveEditor(
        makeEditor('file:///c/only/index.ts', 'const x = 1;', 0, { languageId: 'typescript' })
      );
      vscodeStub._test.openDocuments.push(makeEditor('file:///c/only/doc.md', NAMED_BLOCK, 0).document);
      const picksBefore = vscodeStub._test.quickPicksShown.length;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.writtenFiles.get('file:///c/only/images/orders.svg')).toContain('hi');
      expect(vscodeStub._test.quickPicksShown.length).toBe(picksBefore);
    });

    it('export-all leaves out Markdown documents it cannot export beside', async () => {
      // A notebook's Markdown cell and the git side of a diff are Markdown
      // documents too; neither is a file to write next to.
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.openDocuments.push(
        makeEditor('vscode-notebook-cell:/c/cells/notes.ipynb#W0', 'Notes', 0).document,
        makeEditor('git:/c/cells/doc.md?ref', NAMED_BLOCK, 0).document,
        makeEditor('file:///c/cells/doc.md', NAMED_BLOCK, 0).document
      );
      const picksBefore = vscodeStub._test.quickPicksShown.length;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.quickPicksShown.length).toBe(picksBefore);
      expect(vscodeStub._test.writtenFiles.get('file:///c/cells/images/orders.svg')).toContain('hi');
    });

    it('export-all asks which document when several are open, rather than taking a visible one', async () => {
      vscodeStub._test.setActiveEditor(undefined);
      const visible = makeEditor('file:///c/two/visible.md', NAMED_BLOCK, 0);
      const previewed = makeEditor('file:///c/two/previewed.md', NAMED_BLOCK.replace('orders', 'billing'), 0);
      vscodeStub._test.visibleEditors.push(visible);
      vscodeStub._test.openDocuments.push(previewed.document, visible.document);
      vscodeStub._test.quickPickReply = 'two/previewed.md';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        reset();
      }

      // Visible documents are listed first; the choice, not visibility, decides.
      expect(vscodeStub._test.quickPicksShown.at(-1)).toEqual({
        title: 'Select the Markdown file to export diagrams from',
        labels: ['two/visible.md', 'two/previewed.md'],
      });
      expect(vscodeStub._test.writtenFiles.has('file:///c/two/images/billing.svg')).toBe(true);
      expect(vscodeStub._test.writtenFiles.has('file:///c/two/images/orders.svg')).toBe(false);
    });

    it('export-all writes nothing when the choice is dismissed', async () => {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.openDocuments.push(
        makeEditor('file:///c/dismissed/a.md', NAMED_BLOCK, 0).document,
        makeEditor('file:///c/dismissed/b.md', NAMED_BLOCK, 0).document
      );
      const warningsBefore = vscodeStub._test.notifications.warn.length;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        reset();
      }

      expect([...vscodeStub._test.writtenFiles.keys()].some((k) => k.startsWith('file:///c/dismissed/'))).toBe(false);
      expect(vscodeStub._test.notifications.warn.length).toBe(warningsBefore);
    });

    it('export warns when no Markdown document is open at all', async () => {
      vscodeStub._test.setActiveEditor(undefined);
      const picksBefore = vscodeStub._test.quickPicksShown.length;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.notifications.warn.at(-1)).toBe('Open a Markdown file to export its diagrams.');
      expect(vscodeStub._test.quickPicksShown.length).toBe(picksBefore);
    });

    it('export takes the only block of a document that has no visible editor', async () => {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.openDocuments.push(makeEditor('file:///c/lone/doc.md', NAMED_BLOCK, 0).document);
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.writtenFiles.get('file:///c/lone/images/orders.svg')).toContain('hi');
    });

    it('export needs the cursor when such a document has several blocks', async () => {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.openDocuments.push(makeEditor('file:///c/several/doc.md', TWO_BLOCKS, 0).document);
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Place the cursor inside the PlantUML code block you want to export.'
      );
      expect([...vscodeStub._test.writtenFiles.keys()].some((k) => k.startsWith('file:///c/several/'))).toBe(false);
    });

    it("export uses the cursor of the chosen document's own editor", async () => {
      vscodeStub._test.setActiveEditor(undefined);
      // Cursor on line 7: inside the second block (lines 6-10).
      const editor = makeEditor('file:///c/cursor/doc.md', TWO_BLOCKS, 7);
      vscodeStub._test.visibleEditors.push(editor);
      vscodeStub._test.openDocuments.push(editor.document);
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        reset();
      }

      expect(vscodeStub._test.writtenFiles.has('file:///c/cursor/images/billing.svg')).toBe(true);
      expect(vscodeStub._test.writtenFiles.has('file:///c/cursor/images/orders.svg')).toBe(false);
    });
  });

  it('refuses to export in an untrusted workspace', async () => {
    vscodeStub._test.setActiveEditor(
      makeEditor('file:///c/docs/design.md', `intro\n\n${NAMED_BLOCK}`, 3)
    );
    const before = vscodeStub._test.writtenFiles.size;
    const panels = vscodeStub._test.webviewPanels.length;

    vscodeStub.workspace.isTrusted = false;
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.();
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderSvg')?.(vscodeStub.Uri.parse('file:///c/docs'));
    } finally {
      vscodeStub.workspace.isTrusted = true;
    }

    expect(vscodeStub._test.writtenFiles.size).toBe(before);
    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    expect(vscodeStub._test.notifications.warn.some((m) => m.includes('Restricted Mode'))).toBe(true);

    // The notification offers VS Code's own way of trusting the workspace.
    const calls = vscodeStub._test.commandCalls.length;
    vscodeStub.workspace.isTrusted = false;
    vscodeStub._test.notificationReply = 'Manage Workspace Trust';
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderSvg')?.(vscodeStub.Uri.parse('file:///c/docs'));
      const managed = (): boolean => vscodeStub._test.commandCalls.slice(calls).some((call) => call.id === 'workbench.trust.manage');
      expect(await waitFor(managed, 5000)).toBe(true);
    } finally {
      vscodeStub._test.notificationReply = null;
      vscodeStub.workspace.isTrusted = true;
    }
  });

  it('refuses an untitled document, which has no folder to write beside', async () => {
    vscodeStub._test.setActiveEditor(
      makeEditor('untitled:Untitled-1', NAMED_BLOCK, 1, { isUntitled: true })
    );
    const before = vscodeStub._test.writtenFiles.size;

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();

    expect(vscodeStub._test.writtenFiles.size).toBe(before);
    expect(vscodeStub._test.notifications.warn.some((m) => m.includes('Save'))).toBe(true);
  });

  it('never writes outside the document folder, whatever the block is named', async () => {
    // The name is document content, so on someone else's repository it is
    // attacker-controlled; Uri.joinPath would resolve the `..` segments.
    const traversal = ['```plantuml ../../../evil', '@startuml', 'A -> B', '@enduml', '```'].join(
      '\n'
    );
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/docs/evil.md', traversal, 1));
    const before = new Set(vscodeStub._test.writtenFiles.keys());
    vscodeStub._test.inputBoxPrompts.length = 0;

    // The prompt is dismissed (the stub's default), so nothing is written.
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();

    expect([...vscodeStub._test.writtenFiles.keys()].filter((k) => !before.has(k))).toEqual([]);
    // The unusable name is treated as no name: the user is asked for one.
    expect(vscodeStub._test.inputBoxPrompts).toHaveLength(1);
  });

  it('exports under the name given at the prompt when the block has none', async () => {
    const unnamed = ['```plantuml', '@startuml', 'A -> B : prompted', '@enduml', '```'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/asked/doc.md', unnamed, 1));
    vscodeStub._test.inputBoxReply = 'chosen-name';

    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    } finally {
      vscodeStub._test.inputBoxReply = null;
    }

    expect(vscodeStub._test.writtenFiles.get('file:///c/asked/images/chosen-name.svg')).toContain(
      'prompted'
    );
  });

  it('update-references inserts marked lines after each block and is idempotent', async () => {
    const text = [
      '# doc',
      '',
      '```plantuml refone',
      '@startuml',
      'A -> B : r1',
      '@enduml',
      '```',
      '',
      'body text',
      '',
      '```plantuml reftwo',
      '@startuml',
      'C -> D : r2',
      '@enduml',
      '```',
    ].join('\n');
    const editor = makeEditor('file:///c/refs/doc.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();

    const after = editor.document.getText();
    // The SVGs were written and each block gained its marked reference,
    // separated from the fence and the following prose by blank lines.
    expect(vscodeStub._test.writtenFiles.get('file:///c/refs/images/refone.svg')).toContain('r1');
    expect(vscodeStub._test.writtenFiles.get('file:///c/refs/images/reftwo.svg')).toContain('r2');
    expect(after).toContain('```\n\n![refone](images/refone.svg#plantuml-local)\n\nbody text');
    expect(after.endsWith('![reftwo](images/reftwo.svg#plantuml-local)')).toBe(true);

    // Running it again re-exports but must not touch the document.
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();
    expect(editor.document.getText()).toBe(after);
  });

  it('does not apply old link positions to a file closed during export', async () => {
    const text = '~~~plantuml closed\nA -> B : original\n~~~';
    const editor = makeEditor('file:///c/closed/doc.md', text, 1);
    const svg = 'file:///c/closed/images/closed.svg';
    Object.defineProperty(editor.document, 'isClosed', {
      get: () => vscodeStub._test.writtenFiles.has(svg),
    });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.notifications.warn.length;
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();
    expect(vscodeStub._test.writtenFiles.get(svg)).toContain('original');
    expect(editor.document.getText()).toBe(text);
    expect(vscodeStub._test.notifications.warn.slice(before).join('\n')).toContain('Image links were not updated');
  });

  it('update-references leaves the references alone when the document changed during the export', async () => {
    const text = ['```plantuml moving', '@startuml', 'A -> B : m', '@enduml', '```'].join('\n');
    const editor = makeEditor('file:///c/moving/doc.md', text, 0);
    // An edit while the export runs: the version moves once the SVG is written.
    const svg = 'file:///c/moving/images/moving.svg';
    Object.defineProperty(editor.document, 'version', {
      get: () => (vscodeStub._test.writtenFiles.has(svg) ? 2 : 1),
    });
    vscodeStub._test.setActiveEditor(editor);
    const warningsBefore = vscodeStub._test.notifications.warn.length;

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();

    expect(vscodeStub._test.writtenFiles.get(svg)).toContain('m');
    expect(editor.document.getText()).toBe(text);
    const warning = vscodeStub._test.notifications.warn.slice(warningsBefore).join('\n');
    expect(warning).toContain('Diagrams exported: 1');
    expect(warning).toContain('Image links were not updated because the Markdown file changed during export. Export again to update them.');
  });

  it('update-references keeps what is written on a marked link, and names the one it could not read', async () => {
    const text = [
      '```plantuml kept',
      '@startuml',
      'A -> B : k',
      '@enduml',
      '```',
      '',
      '![How a request is kept](old/kept.svg#plantuml-local "A request")',
      '',
      '```plantuml added',
      '@startuml',
      'A -> B : a',
      '@enduml',
      '```',
      '',
      '```plantuml unread',
      '@startuml',
      'C -> D : u',
      '@enduml',
      '```',
      '',
      '![unread](images/unread.svg#plantuml-local) and more',
    ].join('\n');
    const editor = makeEditor('file:///c/kept/doc.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);
    const warningsBefore = vscodeStub._test.notifications.warn.length;

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();

    // The first link is led to the file and keeps its words, the second
    // block gains its link, and the third keeps its line as it is, with no
    // second reference above it.
    const after = editor.document.getText();
    const lines = after.split('\n');
    expect(lines[6]).toBe('![How a request is kept](images/kept.svg#plantuml-local "A request")');
    expect(lines.filter((line) => line.includes('#plantuml-local'))).toEqual([
      lines[6],
      '![added](images/added.svg#plantuml-local)',
      '![unread](images/unread.svg#plantuml-local) and more',
    ]);
    const warning = vscodeStub._test.notifications.warn.slice(warningsBefore).join('\n');
    expect(warning).toContain('Image links added: 1');
    expect(warning).toContain('Image links updated: 1');
    // By the line it is on once the link above it is in.
    expect(lines[22]).toBe('![unread](images/unread.svg#plantuml-local) and more');
    expect(warning).toContain('Image links that could not be read were left as they are (line 23).');

    // Again: nothing to write, and the links are not said to be up to date.
    const again = vscodeStub._test.notifications.warn.length;
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();
    expect(editor.document.getText()).toBe(after);
    const second = vscodeStub._test.notifications.warn.slice(again).join('\n');
    expect(second).toContain('left as they are (line 23)');
    expect(second).not.toContain('Image links are up to date');
  });

  it('update-references links no block that the engine could not render', async () => {
    const text = [
      '```plantuml working',
      '@startuml',
      'A -> B : fine',
      '@enduml',
      '```',
      '',
      '```plantuml broken',
      '@startuml',
      'this is not valid ;;; [[[',
      '@enduml',
      '```',
    ].join('\n');
    const editor = makeEditor('file:///c/broken/doc.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);
    const warningsBefore = vscodeStub._test.notifications.warn.length;
    const logsBefore = vscodeStub._test.logs.length;

    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllAndUpdateRefs')?.();

    // The engine drew its error diagram for the broken block: it must be
    // neither written as the diagram nor linked from the document.
    expect(vscodeStub._test.writtenFiles.get('file:///c/broken/images/working.svg')).toContain('fine');
    expect(vscodeStub._test.writtenFiles.has('file:///c/broken/images/broken.svg')).toBe(false);
    const after = editor.document.getText();
    expect(after).toContain('![working](images/working.svg#plantuml-local)');
    expect(after).not.toContain('broken.svg');
    expect(vscodeStub._test.notifications.warn.slice(warningsBefore).some((m) => m.includes('Diagrams that could not be exported: 1'))).toBe(true);

    // The reference inserted above the broken block pushed it down: the
    // reason names the line it is on now, not the one the export read.
    const now = after.split('\n').indexOf('this is not valid ;;; [[[') + 1;
    expect(now).toBe(text.split('\n').indexOf('this is not valid ;;; [[[') + 1 + 2);
    const reason = vscodeStub._test.logs
      .slice(logsBefore)
      .find((line) => line.startsWith('warn: Could not export broken:'));
    expect(reason).toContain(`PlantUML error on line ${String(now)}: Syntax error.`);
  });

  it('export-all names the line of a failed block as the document has it', async () => {
    const text = [
      '# Title',
      '',
      '```plantuml broken',
      '@startuml',
      'this is not valid ;;; [[[',
      '@enduml',
      '```',
    ].join('\n');
    const editor = makeEditor('file:///c/plain/doc.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);
    const logsBefore = vscodeStub._test.logs.length;
    const calls = vscodeStub._test.commandCalls.length;

    // The failures are in the output channel, which the notification opens.
    vscodeStub._test.notificationReply = 'Show Output';
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
    } finally {
      vscodeStub._test.notificationReply = null;
    }

    // Nothing is inserted, so the line stays where the export read it.
    expect(editor.document.getText()).toBe(text);
    const reason = vscodeStub._test.logs
      .slice(logsBefore)
      .find((line) => line.startsWith('warn: Could not export broken:'));
    expect(reason).toContain('PlantUML error on line 5: Syntax error.');
    // VS Code's command for the channel, named after the extension's id.
    const manifest = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { publisher: string; name: string };
    expect(vscodeStub._test.commandCalls.slice(calls).map((call) => call.id)).toContain(
      `workbench.action.output.show.${manifest.publisher}.${manifest.name}.PlantUML Local.log`
    );
  });

  it('export-all offers to name a diagram when every block was left out for want of a name', async () => {
    const text = ['# Title', '', '```plantuml', '@startuml', 'A -> B', '@enduml', '```'].join('\n');
    const editor = makeEditor('file:///c/unnamed/doc.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);
    const calls = vscodeStub._test.commandCalls.length;

    vscodeStub._test.notificationReply = 'Name Diagram…';
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
    } finally {
      vscodeStub._test.notificationReply = null;
    }

    expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
      'Unnamed code blocks were not exported: 1. Add a name after ```plantuml, for example: "```plantuml my-diagram".'
    );
    // The light bulb's command, on the line the name goes on, with the document open there.
    expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
      id: 'plantumlLocal.assignDiagramName',
      args: ['file:///c/unnamed/doc.md', 2, editor.document.version],
    });
    expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: 'file:///c/unnamed/doc.md', line: 2 });
  });

  it('exportTheme=dark renders the exported SVG in the dark palette', async () => {
    vscodeStub._test.setConfiguration('exportTheme', 'dark');
    try {
      const editor = makeEditor('file:///c/dark/doc.md', NAMED_BLOCK, 1);
      vscodeStub._test.setActiveEditor(editor);

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    } finally {
      vscodeStub._test.setConfiguration('exportTheme', undefined);
    }

    const dark = vscodeStub._test.writtenFiles.get('file:///c/dark/images/orders.svg');
    const light = vscodeStub._test.writtenFiles.get('file:///c/docs/images/orders.svg');
    expect(dark).toBeDefined();
    // Same source as the earlier default-palette export; dark output draws
    // white text where light does not.
    expect(dark).not.toBe(light);
    expect(dark).toContain('#FFFFFF');
  });

  it('reads the export settings for the document, so a folder can have its own', async () => {
    vscodeStub._test.setConfiguration('exportDirectory', 'diagrams', 'file:///c/own');
    vscodeStub._test.setConfiguration('exportTheme', 'dark', 'file:///c/own');
    try {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/own/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/other/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    } finally {
      vscodeStub._test.setConfiguration('exportDirectory', undefined, 'file:///c/own');
      vscodeStub._test.setConfiguration('exportTheme', undefined, 'file:///c/own');
    }

    expect(vscodeStub._test.writtenFiles.get('file:///c/own/diagrams/orders.svg')).toBe(
      vscodeStub._test.writtenFiles.get('file:///c/dark/images/orders.svg')
    );
    expect(vscodeStub._test.writtenFiles.get('file:///c/other/images/orders.svg')).toBe(
      vscodeStub._test.writtenFiles.get('file:///c/docs/images/orders.svg')
    );
  });

  it('refuses an export directory that would leave the document folder', async () => {
    // A rooted path, a drive with or without a separator, a network share and
    // a parent segment, whichever separator reaches it.
    const outside = ['../images', 'a\\..\\..\\b', '/etc', '\\images', 'C:images', 'C:/temp', '\\\\server\\share'];
    const said: string[] = [];
    for (const value of outside) {
      const before = vscodeStub._test.notifications.error.length;
      vscodeStub._test.setConfiguration('exportDirectory', value, 'file:///c/outside');
      try {
        vscodeStub._test.setActiveEditor(makeEditor('file:///c/outside/doc.md', NAMED_BLOCK, 1));
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        vscodeStub._test.setConfiguration('exportDirectory', undefined, 'file:///c/outside');
      }
      said.push(vscodeStub._test.notifications.error.slice(before).join(' | '));
    }
    expect(said).toEqual(
      outside.map((value) => `The folder for exported images, ${value}, cannot be used. In Settings, enter a folder inside the file's folder, for example images.`)
    );
  });

  it('says why an empty export directory or a reserved name is refused', async () => {
    vscodeStub._test.setConfiguration('exportDirectory', '', 'file:///c/empty');
    try {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/empty/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    } finally {
      vscodeStub._test.setConfiguration('exportDirectory', undefined, 'file:///c/empty');
    }
    expect(vscodeStub._test.notifications.error.at(-1)).toBe(
      'No folder is set for exported images. Enter one in Settings, for example images.'
    );

    // Only whitespace is empty too. The button opens the setting.
    const errorsBefore = vscodeStub._test.notifications.error.length;
    const callsBefore = vscodeStub._test.commandCalls.length;
    vscodeStub._test.setConfiguration('exportDirectory', '   ', 'file:///c/blank');
    vscodeStub._test.notificationReply = 'Open Settings';
    try {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/blank/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      const opened = (): boolean =>
        vscodeStub._test.commandCalls
          .slice(callsBefore)
          .some((call) => call.id === 'workbench.action.openSettings' && call.args[0] === '@id:plantumlLocal.exportDirectory');
      expect(await waitFor(opened, 5000)).toBe(true);
    } finally {
      vscodeStub._test.notificationReply = null;
      vscodeStub._test.setConfiguration('exportDirectory', undefined, 'file:///c/blank');
    }
    expect(vscodeStub._test.notifications.error.slice(errorsBefore)).toEqual([
      'No folder is set for exported images. Enter one in Settings, for example images.',
    ]);

    const reserved = ['```plantuml CON', '@startuml', 'A -> B', '@enduml', '```'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/reserved/doc.md', reserved, 1));
    await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
    const failure =
      'Could not export CON: Use 1–128 letters (A–Z, a–z), digits, hyphens, or underscores. Reserved file names such as CON are not allowed.';
    expect(vscodeStub._test.logs.some((line) => line.includes(failure))).toBe(true);
  });

  describe('PlantUML files', () => {
    const FLOWS = [
      '@startuml(id=orders)',
      'Alice -> Bob : orders',
      '@enduml',
      '',
      '@startuml',
      'Carol -> Dave : unnamed',
      '@enduml',
      '',
      '@startuml(id=billing)',
      'Erin -> Frank : billing',
      '@enduml',
    ].join('\n');
    const pumlEditor = (path: string, text: string, line: number): TextEditorStub =>
      makeEditor(path, text, line, { languageId: 'plantuml' });

    it('tracks the context keys behind the editor menu', () => {
      const editor = pumlEditor('file:///c/puml/flows.puml', FLOWS, 1);
      vscodeStub._test.setActiveEditor(editor);

      expect(vscodeStub._test.contextKeys.get('plantumlLocal.hasDiagrams')).toBe(true);
      expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(true);

      // The blank line between two diagrams belongs to neither.
      editor.selection.active.line = 3;
      vscodeStub._test.fireSelection(editor);
      expect(vscodeStub._test.contextKeys.get('plantumlLocal.cursorInDiagram')).toBe(false);
    });

    it('export writes the diagram under the cursor, named by its id', async () => {
      vscodeStub._test.setActiveEditor(pumlEditor('file:///c/puml/flows.puml', FLOWS, 9));

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();

      expect(vscodeStub._test.writtenFiles.get('file:///c/puml/images/billing.svg')).toContain(
        'billing'
      );
      expect(vscodeStub._test.writtenFiles.has('file:///c/puml/images/orders.svg')).toBe(false);
    });

    it('points a refused export to the Problems panel, which lists PlantUML files too', async () => {
      vscodeStub._test.setActiveEditor(
        pumlEditor('file:///c/pumlbroken/broken.puml', '@startuml\nthis is not valid ;;; [[[\n@enduml\n', 1)
      );
      const calls = vscodeStub._test.commandCalls.length;

      vscodeStub._test.notificationReply = 'Show Problems';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        vscodeStub._test.notificationReply = null;
      }

      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(/^Could not export the diagram: PlantUML error on line 2: /);
      const called = vscodeStub._test.commandCalls.slice(calls).map((call) => call.id);
      expect(called).toContain('workbench.actions.view.problems');
      expect(called.some((id) => id.startsWith('workbench.action.output.show.'))).toBe(false);
      expect(vscodeStub._test.writtenFiles.has('file:///c/pumlbroken/images/broken.svg')).toBe(false);
    });

    it('export names the only diagram of a file after the file', async () => {
      vscodeStub._test.setActiveEditor(
        pumlEditor('file:///c/puml/sequence.puml', '@startuml\nAlice -> Bob : single\n@enduml\n', 5)
      );

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();

      expect(vscodeStub._test.writtenFiles.get('file:///c/puml/images/sequence.svg')).toContain(
        'single'
      );
    });

    it('export-all writes the named diagrams and says how to name the rest', async () => {
      vscodeStub._test.setActiveEditor(pumlEditor('file:///c/pumlall/flows.puml', FLOWS, 0));

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();

      expect(vscodeStub._test.writtenFiles.get('file:///c/pumlall/images/orders.svg')).toContain(
        'orders'
      );
      expect(vscodeStub._test.writtenFiles.get('file:///c/pumlall/images/billing.svg')).toContain(
        'billing'
      );
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Diagrams exported: 2 · Unnamed diagrams were not exported: 1. Add a name to the start line, for example: "@startuml(id=my-diagram)".'
      );
    });
  });

  describe('existing files', () => {
    const exportSvg = async (): Promise<void> => {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    };

    it('writes a temporary file beside the target and renames it over the target', async () => {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/staged/doc.md', NAMED_BLOCK, 1));
      const writesBefore = vscodeStub._test.fileWrites.length;

      await exportSvg();

      // Never the target itself: a write that stopped part way would leave
      // half an image under the name the document links to.
      expect(vscodeStub._test.fileWrites.slice(writesBefore)).toEqual([
        expect.stringMatching(/^file:\/\/\/c\/staged\/images\/\.orders\.svg\.[0-9a-f]{8}\.tmp$/),
      ]);
      expect(vscodeStub._test.writtenFiles.get('file:///c/staged/images/orders.svg')).toContain('hi');
      expect([...vscodeStub._test.writtenFiles.keys()].filter((key) => key.endsWith('.tmp'))).toEqual(
        []
      );
    });

    it('asks before replacing a file that holds something else, and keeps it unless told to', async () => {
      const target = 'file:///c/handmade/images/orders.svg';
      vscodeStub._test.writtenFiles.set(target, '<svg>drawn by hand</svg>');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/handmade/doc.md', NAMED_BLOCK, 1));
      const modalsBefore = vscodeStub._test.modals.length;

      // Dismissed, as the stub answers by default.
      await exportSvg();

      expect(vscodeStub._test.modals.slice(modalsBefore)).toEqual([
        {
          message: 'handmade/images/orders.svg already exists and has different contents. Overwrite it?',
          detail:
            "Once overwritten, the file is recorded as this diagram's export, and exporting the diagram again overwrites it without asking.",
          buttons: ['Overwrite'],
        },
      ]);
      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>drawn by hand</svg>');

      vscodeStub._test.messageReply = 'Overwrite';
      try {
        await exportSvg();
      } finally {
        vscodeStub._test.messageReply = null;
      }
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('hi');

      // Now the file holds the diagram: exporting again neither asks nor writes.
      const modalsAfter = vscodeStub._test.modals.length;
      const writesAfter = vscodeStub._test.fileWrites.length;
      await exportSvg();
      expect(vscodeStub._test.modals.length).toBe(modalsAfter);
      expect(vscodeStub._test.fileWrites.length).toBe(writesAfter);
      expect(vscodeStub._test.notifications.info.at(-1)).toBe(
        'handmade/images/orders.svg already holds this diagram, so it was left as it is.'
      );
    });

    it('replaces a file it exported as the diagram changes, until the file is edited or open with edits', async () => {
      const target = 'file:///c/owned/images/orders.svg';
      const exportLabel = async (label: string): Promise<void> => {
        vscodeStub._test.setActiveEditor(
          makeEditor('file:///c/owned/doc.md', NAMED_BLOCK.replace('hi', label), 1)
        );
        await exportSvg();
      };
      await exportLabel('first');
      const modalsBefore = vscodeStub._test.modals.length;

      await exportLabel('second');
      expect(vscodeStub._test.modals.length).toBe(modalsBefore);
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('second');

      // Edited by hand since: asked about, and kept as the stub declines.
      vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
      vscodeStub._test.writtenBytes.delete(target);
      await exportLabel('third');
      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>edited</svg>');

      // Replaced once told to, it is the export's again: open with unsaved
      // edits, it is not written at all, and once closed it is replaced
      // without a question.
      vscodeStub._test.messageReply = 'Overwrite';
      try {
        await exportLabel('fourth');
      } finally {
        vscodeStub._test.messageReply = null;
      }
      const open = Object.assign(makeEditor(target, '<svg>typing</svg>', 0, { languageId: 'xml' }).document, {
        isDirty: true,
      });
      vscodeStub._test.openDocuments.push(open);
      try {
        await exportLabel('fifth');
      } finally {
        vscodeStub._test.openDocuments.splice(vscodeStub._test.openDocuments.indexOf(open), 1);
      }
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('fourth');
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: The image file is open with unsaved changes, so it was not overwritten. Save or revert it, then export again.'
      );
      await exportLabel('sixth');
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('sixth');

      const asked = 'owned/images/orders.svg already exists and has different contents. Overwrite it?';
      expect(vscodeStub._test.modals.slice(modalsBefore).map((modal) => modal.message)).toEqual([
        asked,
        asked,
      ]);
    });

    it('export-all asks once for every file it would replace, and can keep them', async () => {
      const text = [
        '```plantuml kept-a',
        '@startuml',
        'A -> B : a',
        '@enduml',
        '```',
        '',
        '```plantuml kept-b',
        '@startuml',
        'A -> B : b',
        '@enduml',
        '```',
        '',
        '```plantuml fresh',
        '@startuml',
        'A -> B : new',
        '@enduml',
        '```',
      ].join('\n');
      vscodeStub._test.writtenFiles.set('file:///c/bulk/images/kept-a.svg', 'old a');
      vscodeStub._test.writtenFiles.set('file:///c/bulk/images/kept-b.svg', 'old b');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/bulk/doc.md', text, 0));
      const modalsBefore = vscodeStub._test.modals.length;

      vscodeStub._test.messageReply = 'Keep Existing Files';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        vscodeStub._test.messageReply = null;
      }

      expect(vscodeStub._test.modals.slice(modalsBefore)).toEqual([
        {
          message: '2 files already exist and have different contents. Overwrite them?',
          detail:
            "bulk/images/kept-a.svg\nbulk/images/kept-b.svg\n\nOnce overwritten, each file is recorded as its diagram's export, and exporting the diagrams again overwrites them without asking.",
          buttons: ['Overwrite', 'Keep Existing Files'],
        },
      ]);
      expect(vscodeStub._test.writtenFiles.get('file:///c/bulk/images/kept-a.svg')).toBe('old a');
      expect(vscodeStub._test.writtenFiles.get('file:///c/bulk/images/kept-b.svg')).toBe('old b');
      expect(vscodeStub._test.writtenFiles.get('file:///c/bulk/images/fresh.svg')).toContain('new');
      expect(vscodeStub._test.notifications.info.at(-1)).toBe(
        'Diagrams exported: 1 · Existing files kept: 2'
      );
    });

    it('keeps the image if the output becomes ambiguous during the overwrite prompt', async () => {
      const text = '~~~plantuml orders\nA -> B : drawn\n~~~';
      const editor = makeEditor('file:///c/conflicting/doc.md', text, 0);
      const target = 'file:///c/conflicting/images/orders.svg';
      const original = '<svg>original</svg>';
      vscodeStub._test.writtenFiles.set(target, original);
      const warn = vscodeStub.window.showWarningMessage;
      vscodeStub.window.showWarningMessage = async (...args) => {
        editor.document.setText(text + '\n\n~~~plantuml Orders\nA -> B : second\n~~~');
        return warn(...args);
      };
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.messageReply = 'Overwrite';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub.window.showWarningMessage = warn;
        vscodeStub._test.setActiveEditor(undefined);
      }
      expect(editor.document.getText()).toContain('second');
      expect(vscodeStub._test.writtenFiles.get(target)).toBe(original);
    });

    it('export-all writes no diagram whose text changed while it asked, and writes the rest', async () => {
      const text = ['```plantuml edited', 'A -> B : drawn', '```', '', '```plantuml left', 'A -> B : left', '```'].join('\n');
      const editor = makeEditor('file:///c/edited/doc.md', text, 0);
      for (const name of ['edited', 'left']) {
        vscodeStub._test.writtenFiles.set(`file:///c/edited/images/${name}.svg`, '<svg>drawn by hand</svg>');
      }
      // Typed in the first diagram while the question is open.
      const warn = vscodeStub.window.showWarningMessage;
      vscodeStub.window.showWarningMessage = async (...args) => {
        editor.document.setText(text.replace('A -> B : drawn', 'A -> B : typed'));
        return warn(...args);
      };
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.messageReply = 'Overwrite';
      const logsBefore = vscodeStub._test.logs.length;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub.window.showWarningMessage = warn;
        vscodeStub._test.setActiveEditor(undefined);
      }

      expect(vscodeStub._test.writtenFiles.get('file:///c/edited/images/edited.svg')).toBe('<svg>drawn by hand</svg>');
      expect(vscodeStub._test.writtenFiles.get('file:///c/edited/images/left.svg')).toContain('left');
      expect(vscodeStub._test.logs.slice(logsBefore).filter((line) => line.startsWith('warn: Could not export'))).toEqual([
        expect.stringMatching(
          /^warn: Could not export edited: What the diagram was drawn from changed during export, so it was not written: the diagram itself\. Export again\. /
        ),
      ]);
    });

    describe('exported by an earlier version', () => {
      const exported = '<svg>exported by an earlier version</svg>';
      // What earlier versions kept: the document each file was exported from.
      const recordEarlier = async (files: readonly string[], document: string): Promise<void> => {
        const sha256 = createHash('sha256').update(exported).digest('hex');
        await context.workspaceState.update('exportedFiles', {
          v: 1,
          value: Object.fromEntries(files.map((file) => [file, { document, sha256 }])),
        });
      };

      it('says why it asks about such a file, and asks about it once', async () => {
        const target = 'file:///c/earlier/images/orders.svg';
        vscodeStub._test.writtenFiles.set(target, exported);
        await recordEarlier([target], 'file:///c/earlier/doc.md');
        const modalsBefore = vscodeStub._test.modals.length;
        try {
          vscodeStub._test.setActiveEditor(makeEditor('file:///c/earlier/doc.md', NAMED_BLOCK, 1));
          vscodeStub._test.messageReply = 'Overwrite';
          try {
            await exportSvg();
          } finally {
            vscodeStub._test.messageReply = null;
          }
          // Recorded per diagram from then on: the diagram changed is written without a question.
          vscodeStub._test.setActiveEditor(
            makeEditor('file:///c/earlier/doc.md', NAMED_BLOCK.replace('hi', 'again'), 1)
          );
          await exportSvg();
        } finally {
          await context.workspaceState.update('exportedFiles', undefined);
        }

        expect(vscodeStub._test.modals.slice(modalsBefore)).toEqual([
          {
            message: 'earlier/images/orders.svg already exists and has different contents. Overwrite it?',
            detail:
              'An earlier version of PlantUML Local exported this file. Exports are now recorded per diagram, so it asks once before overwriting such a file.\n\n' +
              "Once overwritten, the file is recorded as this diagram's export, and exporting the diagram again overwrites it without asking.",
            buttons: ['Overwrite'],
          },
        ]);
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('again');
      });

      it('marks such files among those export-all would replace', async () => {
        const text = ['kept-a', 'kept-b']
          .map((name) => ['```plantuml ' + name, '@startuml', `A -> B : ${name}`, '@enduml', '```'].join('\n'))
          .join('\n\n');
        vscodeStub._test.writtenFiles.set('file:///c/earlier-all/images/kept-a.svg', exported);
        vscodeStub._test.writtenFiles.set('file:///c/earlier-all/images/kept-b.svg', 'drawn by hand');
        await recordEarlier(['file:///c/earlier-all/images/kept-a.svg'], 'file:///c/earlier-all/doc.md');
        vscodeStub._test.setActiveEditor(makeEditor('file:///c/earlier-all/doc.md', text, 0));
        const modalsBefore = vscodeStub._test.modals.length;

        vscodeStub._test.messageReply = 'Keep Existing Files';
        try {
          await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
        } finally {
          vscodeStub._test.messageReply = null;
          await context.workspaceState.update('exportedFiles', undefined);
        }

        expect(vscodeStub._test.modals.slice(modalsBefore)).toEqual([
          {
            message: '2 files already exist and have different contents. Overwrite them?',
            detail:
              'earlier-all/images/kept-a.svg (exported by an earlier version)\nearlier-all/images/kept-b.svg\n\n' +
              'Files exported by an earlier version of PlantUML Local are asked about once, as exports are now recorded per diagram.\n\n' +
              "Once overwritten, each file is recorded as its diagram's export, and exporting the diagrams again overwrites them without asking.",
            buttons: ['Overwrite', 'Keep Existing Files'],
          },
        ]);
        expect(vscodeStub._test.writtenFiles.get('file:///c/earlier-all/images/kept-a.svg')).toBe(exported);
      });
    });

    it('writes none of the diagrams headed for one file, in bulk or alone', async () => {
      const text = [
        ['orders', 'one'],
        ['Orders', 'two'],
        ['billing', 'three'],
      ]
        .map(([name, label]) => ['```plantuml ' + name, '@startuml', `A -> B : ${label}`, '@enduml', '```'].join('\n'))
        .join('\n\n');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/alike/doc.md', text, 1));

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Diagrams exported: 1 · Diagrams that could not be exported: 2. See the Output panel for the reasons.'
      );
      // Alone, the one under the cursor is refused all the same.
      await exportSvg();
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: Multiple diagrams would be saved to the same file. Give each diagram a unique name or use separate export folders.'
      );

      expect(
        [...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/alike/images/'))
      ).toEqual(['file:///c/alike/images/billing.svg']);
    });

    it('counts the files that already hold their diagrams, and writes none of them', async () => {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/current/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      const writes = vscodeStub._test.fileWrites.length;

      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();

      expect(vscodeStub._test.fileWrites.length).toBe(writes);
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('Image files already up to date: 1');
    });

    it('writes a file whose record the workspace state does not take, and asks about it the next time', async () => {
      const failing = vi
        .spyOn(context.workspaceState, 'update')
        .mockRejectedValue(new Error('The state could not be saved.'));
      try {
        vscodeStub._test.setActiveEditor(makeEditor('file:///c/unrecorded/doc.md', NAMED_BLOCK, 1));
        await exportSvg();
      } finally {
        failing.mockRestore();
      }
      expect(vscodeStub._test.writtenFiles.get('file:///c/unrecorded/images/orders.svg')).toContain('hi');
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        "Exported to unrecorded/images/orders.svg, but not recorded as this diagram's export, so exporting it again asks before overwriting the file. See the Output panel for why."
      );

      const modalsBefore = vscodeStub._test.modals.length;
      vscodeStub._test.setActiveEditor(
        makeEditor('file:///c/unrecorded/doc.md', NAMED_BLOCK.replace('hi', 'changed'), 1)
      );
      await exportSvg();
      expect(vscodeStub._test.modals.slice(modalsBefore).map((modal) => modal.message)).toEqual([
        'unrecorded/images/orders.svg already exists and has different contents. Overwrite it?',
      ]);
    });

    it('never writes over a folder of the same name', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/folder/images/orders.svg/inside.txt', 'kept');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/folder/doc.md', NAMED_BLOCK, 1));
      const calls = vscodeStub._test.commandCalls.length;

      // The notification shows the folder in the way.
      vscodeStub._test.notificationReply = 'Show in Explorer';
      try {
        await exportSvg();
      } finally {
        vscodeStub._test.notificationReply = null;
      }

      // Renaming over it would have deleted the folder and what it holds.
      expect(vscodeStub._test.writtenFiles.get('file:///c/folder/images/orders.svg/inside.txt')).toBe(
        'kept'
      );
      expect(vscodeStub._test.writtenFiles.has('file:///c/folder/images/orders.svg')).toBe(false);
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: Cannot save to folder/images/orders.svg because a folder with that name already exists.'
      );
      const revealed = vscodeStub._test.commandCalls.slice(calls).filter((call) => call.id === 'revealInExplorer');
      expect(revealed.map((call) => String(call.args[0]))).toEqual(['file:///c/folder/images/orders.svg']);
    });

    it('points to the Problems panel when the diagram itself is wrong', async () => {
      const broken = ['```plantuml broken-one', '@startuml', 'this is not valid ;;; [[[', '@enduml', '```'].join('\n');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/problems/doc.md', broken, 1));
      const calls = vscodeStub._test.commandCalls.length;

      vscodeStub._test.notificationReply = 'Show Problems';
      try {
        await exportSvg();
      } finally {
        vscodeStub._test.notificationReply = null;
      }

      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(/^Could not export the diagram: PlantUML error on line 3: /);
      expect(vscodeStub._test.commandCalls.slice(calls).map((call) => call.id)).toContain('workbench.actions.view.problems');
      expect(vscodeStub._test.writtenFiles.has('file:///c/problems/images/broken-one.svg')).toBe(false);
    });

    it('writes no part of a diagram whose drawing is cut short, and says what to write, as the Problems panel does', async () => {
      const uri = 'file:///c/cutshort/doc.md';
      const block = ['```plantuml cut-short', '@startuml', 'A -> B : one<U+00A0>two', 'B -> C : last', '@enduml', '```'].join('\n');
      const editor = makeEditor(uri, block, 1);
      const reason = 'The drawing is cut short at a no-break space (U+00A0). Write <U+0020> in its place.';
      vscodeStub._test.setActiveEditor(editor);

      await exportSvg();

      expect(vscodeStub._test.notifications.error.at(-1)).toBe(`Could not export the diagram: ${reason}`);
      expect(vscodeStub._test.writtenFiles.has('file:///c/cutshort/images/cut-short.svg')).toBe(false);

      vscodeStub._test.openDocument(editor.document);
      try {
        await waitFor(() => (vscodeStub._test.diagnostics.get(uri) ?? []).length > 0, 30_000);
        expect(vscodeStub._test.diagnostics.get(uri)).toMatchObject([
          { code: 'PLLOCAL-RUN002', message: reason, severity: vscodeStub.DiagnosticSeverity.Error, range: { start: { line: 1 } } },
        ]);
      } finally {
        vscodeStub._test.closeDocument(editor.document);
      }
    });

    it('writes the diagram and reports that the formula is plain text', async () => {
      const block = ['```plantuml formula', '@startuml', 'A -> B : <math>x</math>', '@enduml', '```'].join('\n');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/formula/doc.md', block, 1));

      await exportSvg();

      expect(vscodeStub._test.writtenFiles.has('file:///c/formula/images/formula.svg')).toBe(true);
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Exported to formula/images/formula.svg The bundled engine shows <math> formulas as plain text.'
      );
    });

    it('removes the temporary file when the rename fails', async () => {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/failing/doc.md', NAMED_BLOCK, 1));

      vscodeStub._test.failRename = true;
      try {
        await exportSvg();
      } finally {
        vscodeStub._test.failRename = false;
      }

      expect(
        [...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/failing/'))
      ).toEqual([]);
      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(/^Could not export the diagram: /);
    });

    describe('replacing a file on disk', () => {
      // The bundle looks Node's rename up on this object each time it calls it.
      const disk = require('node:fs/promises') as typeof import('node:fs/promises');
      const exportLabel = async (folder: string, label: string): Promise<void> => {
        vscodeStub._test.setActiveEditor(
          makeEditor(`file:///c/${folder}/doc.md`, NAMED_BLOCK.replace('hi', label), 1)
        );
        await exportSvg();
      };
      const temporaries = (folder: string): string[] =>
        [...vscodeStub._test.writtenFiles.keys()].filter(
          (key) => key.startsWith(`file:///c/${folder}/`) && key.endsWith('.tmp')
        );
      const failure = (code: string): Error => Object.assign(new Error(`${code}: rename failed`), { code });

      it("replaces its own file with the file system's rename, not VS Code's", async () => {
        const target = 'file:///c/inplace/images/orders.svg';
        const onDisk: string[][] = [];
        // Moves the stub's file as the file system's rename would: in one step.
        const renaming = vi.spyOn(disk, 'rename').mockImplementation(async (from, to) => {
          onDisk.push([String(from), String(to)]);
          const source = `file://${String(from)}`;
          const bytes = vscodeStub._test.writtenBytes.get(source);
          vscodeStub._test.writtenFiles.set(`file://${String(to)}`, vscodeStub._test.writtenFiles.get(source) ?? '');
          vscodeStub._test.writtenBytes.set(`file://${String(to)}`, bytes ?? new Uint8Array());
          vscodeStub._test.writtenFiles.delete(source);
          vscodeStub._test.writtenBytes.delete(source);
        });
        try {
          const renames = vscodeStub._test.fileRenames.length;
          await exportLabel('inplace', 'first');
          // A new file is made with VS Code's rename, which will not replace
          // a file put there since it was looked at.
          expect(onDisk).toEqual([]);
          expect(vscodeStub._test.fileRenames.slice(renames)).toEqual([
            { source: expect.stringMatching(/\.tmp$/), target, overwrite: false },
          ]);

          await exportLabel('inplace', 'second');

          // VS Code's rename deletes the file first, and VS Code closes the
          // editors showing a file it deletes.
          expect(onDisk).toEqual([
            [expect.stringMatching(/^\/c\/inplace\/images\/\.orders\.svg\.[0-9a-f]{8}\.tmp$/), '/c/inplace/images/orders.svg'],
          ]);
          expect(vscodeStub._test.fileRenames.slice(renames + 1)).toEqual([]);
        } finally {
          renaming.mockRestore();
        }
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('second');
        expect(temporaries('inplace')).toEqual([]);
      });

      it("leaves the file to VS Code's rename when the file system's rename cannot replace it", async () => {
        const target = 'file:///c/inplace-refused/images/orders.svg';
        await exportLabel('inplace-refused', 'first');
        const renames = vscodeStub._test.fileRenames.length;

        const renaming = vi.spyOn(disk, 'rename').mockRejectedValue(failure('EXDEV'));
        try {
          await exportLabel('inplace-refused', 'second');
          expect(renaming).toHaveBeenCalledTimes(1);
        } finally {
          renaming.mockRestore();
        }

        expect(vscodeStub._test.fileRenames.slice(renames)).toEqual([
          { source: expect.stringMatching(/\.tmp$/), target, overwrite: true },
        ]);
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('second');
        expect(temporaries('inplace-refused')).toEqual([]);
      });

      it("does not rename over a folder put in the file's place after it was looked at", async () => {
        const target = 'file:///c/inplace-folder/images/orders.svg';
        await exportLabel('inplace-folder', 'first');
        const renames = vscodeStub._test.fileRenames.length;

        const renaming = vi.spyOn(disk, 'rename').mockImplementation(async () => {
          vscodeStub._test.writtenFiles.delete(target);
          vscodeStub._test.writtenBytes.delete(target);
          vscodeStub._test.writtenFiles.set(`${target}/inside.txt`, 'kept');
          throw failure('EISDIR');
        });
        try {
          await exportLabel('inplace-folder', 'second');
        } finally {
          renaming.mockRestore();
        }

        // VS Code's rename would have deleted the folder and what it holds.
        expect(vscodeStub._test.fileRenames.slice(renames)).toEqual([]);
        expect(vscodeStub._test.writtenFiles.get(`${target}/inside.txt`)).toBe('kept');
        expect(vscodeStub._test.notifications.error.at(-1)).toBe(
          'Could not export the diagram: Cannot save to inplace-folder/images/orders.svg because a folder with that name already exists.'
        );
        expect(temporaries('inplace-folder')).toEqual([]);
      });
    });

    it('offers to reveal the file it wrote in the Explorer view', async () => {
      const revealed = (): string[] =>
        vscodeStub._test.commandCalls
          .filter((call) => call.id === 'revealInExplorer')
          .map((call) => String(call.args[0]));
      const before = revealed().length;
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/reveal/doc.md', NAMED_BLOCK, 1));

      // Dismissed, as the stub answers by default.
      await exportSvg();
      expect(revealed()).toHaveLength(before);

      vscodeStub._test.notificationReply = 'Show in Explorer';
      try {
        await exportSvg();
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportAllSvg')?.();
      } finally {
        vscodeStub._test.notificationReply = null;
      }
      expect(revealed().slice(before)).toEqual([
        'file:///c/reveal/images/orders.svg',
        'file:///c/reveal/images/orders.svg',
      ]);
    });
  });

  describe('a folder', () => {
    const exportFolder = async (folder?: string): Promise<void> => {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderSvg')?.(
        folder === undefined ? undefined : vscodeStub.Uri.parse(folder)
      );
    };
    const block = (name: string, label: string): string =>
      ['```plantuml ' + name, '@startuml', `A -> B : ${label}`, '@enduml', '```'].join('\n');

    it('offers to choose another folder when one has too many files to export at once', async () => {
      const files = Array.from({ length: 501 }, (_, index) => `file:///c/crowded/doc-${String(index).padStart(3, '0')}.md`);
      for (const file of files) {
        vscodeStub._test.writtenFiles.set(file, '# Doc');
      }
      const calls = vscodeStub._test.commandCalls.length;
      vscodeStub._test.notificationReply = 'Choose Folder…';
      try {
        await exportFolder('file:///c/crowded');
        // Without a folder, the command asks for one.
        const chosen = (): boolean =>
          vscodeStub._test.commandCalls
            .slice(calls)
            .some((call) => call.id === 'plantumlLocal.exportFolderSvg' && call.args.length === 0);
        expect(await waitFor(chosen, 5000)).toBe(true);
      } finally {
        vscodeStub._test.notificationReply = null;
        for (const file of files) {
          vscodeStub._test.writtenFiles.delete(file);
        }
      }
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'crowded has more than 500 Markdown and PlantUML files, too many to export at once. Choose a smaller folder.'
      );
    });

    it('refuses a folder of more than 1000 named diagrams before drawing any, and asks about one of 1000', async () => {
      const blocks = (from: number, count: number): string =>
        Array.from({ length: count }, (_, index) => block(`d${String(from + index)}`, 'x')).join('\n\n');
      const files = ['file:///c/many/a.md', 'file:///c/many/b.md', 'file:///c/many/c.md'];
      const modals = vscodeStub._test.modals.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      try {
        vscodeStub._test.writtenFiles.set(files[0]!, blocks(0, 500));
        vscodeStub._test.writtenFiles.set(files[1]!, blocks(500, 500));
        // Asked, and dismissed as the stub answers by default.
        await exportFolder('file:///c/many');
        vscodeStub._test.writtenFiles.set(files[2]!, blocks(1000, 1));
        await exportFolder('file:///c/many');
      } finally {
        for (const file of files) {
          vscodeStub._test.writtenFiles.delete(file);
        }
      }

      expect(vscodeStub._test.modals.slice(modals).map((modal) => modal.message)).toEqual(['Export 1000 named diagrams in many?']);
      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
        'many has more than 1000 named diagrams, too many to export at once. Choose a smaller folder.',
      ]);
      expect([...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/many/'))).toEqual([]);
    });

    it('exports the named diagrams of its documents once that is confirmed, beside each document', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/tree/a.md', block('one', 'first'));
      vscodeStub._test.writtenFiles.set('file:///c/tree/sub/b.puml', '@startuml(id=two)\nC -> D : second\n@enduml');
      vscodeStub._test.writtenFiles.set('file:///c/tree/lib.iuml', '!procedure $box()\n!endprocedure');
      vscodeStub._test.writtenFiles.set('file:///c/tree/node_modules/pkg/c.md', block('three', 'third'));
      const modals = vscodeStub._test.modals.length;

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/tree');
      } finally {
        vscodeStub._test.messageReply = null;
      }

      expect(vscodeStub._test.modals.slice(modals)).toEqual([
        {
          message: 'Export 2 named diagrams in tree?',
          detail: 'Source files: 2\ntree/a.md\ntree/sub/b.puml',
          buttons: ['Export'],
        },
      ]);
      expect(vscodeStub._test.writtenFiles.get('file:///c/tree/images/one.svg')).toContain('first');
      expect(vscodeStub._test.writtenFiles.get('file:///c/tree/sub/images/two.svg')).toContain('second');
      expect([...vscodeStub._test.writtenFiles.keys()].filter((key) => key.includes('three'))).toEqual([]);
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('Diagrams exported: 2');
      // Each recorded with what it was drawn from.
      for (const output of ['file:///c/tree/images/one.svg', 'file:///c/tree/sub/images/two.svg']) {
        const record = recordOf(output);
        expect(isInputManifest(record?.input, record!.key), output).toBe(true);
      }
    });

    describe('with documents that are not open', () => {
      /** Puts a file of `bytes` at `uri`, as another program would. */
      const put = (uri: string, bytes: Uint8Array): void => {
        vscodeStub._test.writtenFiles.set(uri, Buffer.from(bytes).toString('utf8'));
        vscodeStub._test.writtenBytes.set(uri, bytes);
      };
      /** A Markdown document of one diagram that says 注文 in Shift_JIS. */
      const shiftJis = (name: string): Buffer =>
        Buffer.concat([Buffer.from(`\`\`\`plantuml ${name}\n@startuml\nA -> B : `), Buffer.from([0x92, 0x8d, 0x95, 0xb6]), Buffer.from('\n@enduml\n```\n')]);
      const confirmed = async (folder: string): Promise<void> => {
        vscodeStub._test.messageReply = 'Export';
        try {
          await exportFolder(folder);
        } finally {
          vscodeStub._test.messageReply = null;
        }
      };

      it('draws their text as VS Code opens it: in the encoding set for a file, or the one its byte order mark says', async () => {
        put('file:///c/encoded/a.md', shiftJis('one'));
        vscodeStub._test.encodings.set('file:///c/encoded/a.md', 'shift_jis');
        const utf16 = Buffer.from('@startuml(id=two)\nA -> B : 注文\n@enduml\n', 'utf16le');
        put('file:///c/encoded/b.puml', Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]));

        await confirmed('file:///c/encoded');

        expect(vscodeStub._test.writtenFiles.get('file:///c/encoded/images/one.svg')).toContain('注文');
        expect(vscodeStub._test.writtenFiles.get('file:///c/encoded/images/two.svg')).toContain('注文');
        expect(vscodeStub._test.notifications.info.at(-1)).toBe('Diagrams exported: 2');
      });

      it('writes no image of one that is not text in its encoding, and draws a replacement character that is written in one', async () => {
        // Read as UTF-8, as no other encoding is set for it.
        put('file:///c/garbled/a.md', shiftJis('garbled'));
        put('file:///c/replacement/a.md', Buffer.from(block('replacement', 'is \ufffd')));

        await confirmed('file:///c/garbled');
        await confirmed('file:///c/replacement');

        expect([...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/garbled/'))).toEqual(['file:///c/garbled/a.md']);
        expect(vscodeStub._test.writtenFiles.get('file:///c/replacement/images/replacement.svg')).toContain('\ufffd');
      });
    });

    it('exports the rest of a folder when a file or a folder in it cannot be read, and says which', async () => {
      const { readFile, readDirectory } = vscodeStub.workspace.fs;
      const refused = (uri: { toString(): string }): boolean => /\/(b\.md|locked)$/.test(uri.toString());
      vscodeStub.workspace.fs.readFile = (uri) => (refused(uri) ? Promise.reject(new Error('EACCES: permission denied')) : readFile(uri));
      vscodeStub.workspace.fs.readDirectory = (uri) => (refused(uri) ? Promise.reject(new Error('EACCES: permission denied')) : readDirectory(uri));
      vscodeStub._test.writtenFiles.set('file:///c/partly/a.md', block('one', 'first'));
      vscodeStub._test.writtenFiles.set('file:///c/partly/b.md', block('two', 'second'));
      vscodeStub._test.writtenFiles.set('file:///c/partly/locked/c.md', block('three', 'third'));
      vscodeStub._test.writtenFiles.set('file:///c/unread/b.md', block('one', 'first'));
      const modals = vscodeStub._test.modals.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      const logs = vscodeStub._test.logs.length;

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/partly');
        // With nothing else to export, that is what is said.
        await exportFolder('file:///c/unread');
        // The folder asked for has to be read.
        await expect(exportFolder('file:///c/partly/locked')).rejects.toThrow('EACCES: permission denied');
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub.workspace.fs.readFile = readFile;
        vscodeStub.workspace.fs.readDirectory = readDirectory;
      }

      expect(vscodeStub._test.modals.slice(modals)).toEqual([
        {
          message: 'Export the named diagram in partly?',
          detail: 'Source files: 1\npartly/a.md\nUnreadable files: 1\nUnreadable folders: 1',
          buttons: ['Export'],
        },
      ]);
      expect(vscodeStub._test.writtenFiles.get('file:///c/partly/images/one.svg')).toContain('first');
      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
        'Diagrams exported: 1 · Unreadable files: 1 · Unreadable folders: 1',
        'Unreadable files: 1',
      ]);
      expect(
        vscodeStub._test.logs
          .slice(logs)
          .filter((line) => line.includes('could not be read'))
          .map((line) => line.replace(/ \{"application":.*\}$/, ''))
      ).toEqual([
        'warn: partly/locked could not be read: EACCES: permission denied',
        'warn: partly/b.md could not be read: EACCES: permission denied',
        'warn: unread/b.md could not be read: EACCES: permission denied',
      ]);
    });

    it('names the document of each diagram not written, and of each drawn in part', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/alike/a/doc.md', block('flow', 'held'));
      vscodeStub._test.writtenFiles.set('file:///c/alike/b/doc.md', block('flow', '<math>x^2</math>'));
      const svg = makeEditor('file:///c/alike/a/images/flow.svg', '<svg>typing</svg>', 0, { languageId: 'xml' }).document;
      Object.assign(svg, { isDirty: true });
      vscodeStub._test.openDocument(svg);
      const logs = vscodeStub._test.logs.length;

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/alike');
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub._test.closeDocument(svg);
      }

      expect(
        vscodeStub._test.logs
          .slice(logs)
          .filter((line) => line.startsWith('warn: ') && line.includes('flow'))
          .map((line) => line.replace(/ \{"application":.*\}$/, ''))
      ).toEqual([
        'warn: Exported alike/b/doc.md: flow: The bundled engine shows <math> formulas as plain text.',
        'warn: Could not export alike/a/doc.md: flow: The image file is open with unsaved changes, so it was not overwritten. Save or revert it, then export again.',
      ]);
    });

    it('draws a document open under another case of its path as it is edited, where that is the same file', async () => {
      const caseBlind = process.platform === 'win32' || process.platform === 'darwin';
      vscodeStub._test.writtenFiles.set('file:///c/spelt/Doc.md', block('one', 'saved'));
      const open = makeEditor('file:///c/spelt/doc.md', block('one', 'unsaved'), 1).document;
      Object.assign(open, { isDirty: true });
      vscodeStub._test.openDocument(open);

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/spelt');
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub._test.closeDocument(open);
      }

      const drawn = vscodeStub._test.writtenFiles.get('file:///c/spelt/images/one.svg');
      expect(drawn).toContain('saved');
      expect(drawn?.includes('unsaved')).toBe(caseBlind);
    });

    it('writes nothing when the export is not confirmed, or no folder is picked', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/declined/a.md', block('one', 'first'));
      const modals = vscodeStub._test.modals.length;

      // Dismissed, as the stub answers by default.
      await exportFolder('file:///c/declined');
      // No folder passed, and none picked.
      await exportFolder();

      expect(vscodeStub._test.modals.slice(modals).map((modal) => modal.message)).toEqual([
        'Export the named diagram in declined?',
      ]);
      expect(vscodeStub._test.writtenFiles.has('file:///c/declined/images/one.svg')).toBe(false);
    });

    it('refuses a folder outside the workspace', async () => {
      await exportFolder('file:///elsewhere/docs');

      expect(vscodeStub._test.notifications.warn.at(-1)).toBe('Select a folder within the current workspace.');
    });

    it('says how to name the unnamed diagrams of each kind of document', async () => {
      const unnamedBlock = ['```plantuml', '@startuml', 'E -> F', '@enduml', '```'].join('\n');
      const unnamedDiagrams = '@startuml\nA -> B\n@enduml\n@startuml\nC -> D\n@enduml';
      vscodeStub._test.writtenFiles.set('file:///c/mixed/a.md', `${block('one', 'first')}\n\n${unnamedBlock}`);
      vscodeStub._test.writtenFiles.set('file:///c/mixed/b.puml', unnamedDiagrams);
      vscodeStub._test.writtenFiles.set('file:///c/unnamed/c.puml', unnamedDiagrams);

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/mixed');
        // Nothing named, so nothing to export.
        await exportFolder('file:///c/unnamed');
      } finally {
        vscodeStub._test.messageReply = null;
      }

      expect(vscodeStub._test.notifications.warn.slice(-2)).toEqual([
        'Diagrams exported: 1' +
          ' · Unnamed code blocks were not exported: 1. Add a name after ```plantuml, for example: "```plantuml my-diagram".' +
          ' · Unnamed diagrams were not exported: 2. Add a name to the start line, for example: "@startuml(id=my-diagram)".',
        'Unnamed diagrams were not exported: 2. Add a name to the start line, for example: "@startuml(id=my-diagram)".',
      ]);
    });

    it('writes none of the diagrams that documents beside each other head for one file', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/beside/a.md', block('shared', 'from a'));
      vscodeStub._test.writtenFiles.set('file:///c/beside/b.md', block('Shared', 'from b'));
      vscodeStub._test.writtenFiles.set('file:///c/beside/c.md', block('own', 'from c'));

      vscodeStub._test.messageReply = 'Export';
      try {
        await exportFolder('file:///c/beside');
      } finally {
        vscodeStub._test.messageReply = null;
      }

      expect(
        [...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith('file:///c/beside/images/'))
      ).toEqual(['file:///c/beside/images/own.svg']);
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Diagrams exported: 1 · Diagrams that could not be exported: 2. See the Output panel for the reasons.'
      );
    });
  });

  describe('PNG', () => {
    /** The start of a PNG of `width`×`height` pixels: its signature and IHDR chunk. */
    const pngOf = (width: number, height: number): Uint8Array => {
      const png = new Uint8Array(33);
      const view = new DataView(png.buffer);
      png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      view.setUint32(8, 13);
      png.set(new TextEncoder().encode('IHDR'), 12);
      view.setUint32(16, width);
      view.setUint32(20, height);
      return png;
    };
    /** Starts the PNG export of the block, and waits for the panel it draws in. */
    const start = async (path: string): Promise<{ panel: WebviewPanelStub; done: Promise<unknown> }> => {
      vscodeStub._test.setActiveEditor(makeEditor(path, NAMED_BLOCK, 1));
      const before = vscodeStub._test.webviewPanels.length;
      const done = Promise.resolve(vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.());
      expect(await waitFor(() => vscodeStub._test.webviewPanels.length > before, 30_000)).toBe(true);
      return { panel: vscodeStub._test.webviewPanels[before]!, done };
    };
    const writtenUnder = (folder: string): string[] =>
      [...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith(folder));

    it('draws the diagram in a panel beside the editor and writes the PNG it sends back', async () => {
      const { panel, done } = await start('file:///c/png/doc.md');

      expect(panel).toMatchObject({ viewType: 'plantumlLocal.png', title: 'Exporting PNG…' });
      // Beside the editor, without taking the focus from it.
      expect(panel.column).toEqual({ viewColumn: vscodeStub.ViewColumn.Beside, preserveFocus: true });
      // Kept while hidden behind another tab, so the PNG still comes.
      expect(panel.options).toMatchObject({ enableScripts: true, enableForms: false, retainContextWhenHidden: true });
      expect(panel.options.localResourceRoots?.map(String)).toEqual([
        expect.stringMatching(/^file:\/\/\/.*\/media\/png$/),
      ]);
      const csp = (/Content-Security-Policy" content="([^"]*)"/.exec(panel.webview.html)?.[1] ?? '').replace(
        /&#039;/g,
        "'"
      );
      expect(csp).toMatch(/default-src 'none'/);
      expect(csp).toMatch(/script-src 'nonce-[^' ]+'(;|$)/);
      expect(csp).toMatch(/img-src [^;]*blob:/);
      expect(panel.webview.html).toContain('/media/png/png.js');
      expect(panel.webview.posted).toEqual([]);

      panel.receive({ type: 'ready' });
      const draw = panel.webview.posted[0] as { svg: string; width: number; height: number };
      // Twice the size the SVG gives itself: the default scale.
      const width = Number(/^<svg[^>]*\swidth="([\d.]+)"/.exec(draw.svg)?.[1]);
      const height = Number(/^<svg[^>]*\sheight="([\d.]+)"/.exec(draw.svg)?.[1]);
      expect(draw).toMatchObject({
        type: 'draw',
        width: Math.ceil(width * 2),
        height: Math.ceil(height * 2),
        background: '#FFFFFF',
      });
      expect(draw.svg).toContain('hi');

      // Only bytes are taken for the PNG.
      panel.receive({ type: 'png', data: [1, 2, 3] });
      expect(panel.disposed).toBe(false);
      const png = pngOf(draw.width, draw.height);
      panel.receive({ type: 'png', data: png });
      await done;

      expect(panel.disposed).toBe(true);
      expect(vscodeStub._test.writtenBytes.get('file:///c/png/images/orders.png')).toEqual(png);
      // Named as the Explorer names it, not by its URI.
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('Exported to png/images/orders.png');
    });

    it('records with each file what it was drawn from, and the renderer the extension ships', async () => {
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/inputs/doc.md', NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      const { panel, done } = await start('file:///c/inputs/doc.md');
      panel.receive({ type: 'ready' });
      const draw = panel.webview.posted[0] as { width: number; height: number };
      panel.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
      await done;

      const svg = recordOf('file:///c/inputs/images/orders.svg');
      const png = recordOf('file:///c/inputs/images/orders.png');
      const shipped = await shippedRenderer(
        join(__dirname, '../../dist'),
        join(__dirname, '../../media/png/png.js'),
        HELP_ENGINE
      );
      expect(shipped).not.toBeNull();
      const hashed = (text: string): string => createHash('sha256').update(text).digest('hex');
      const drawn = {
        schema: 'plantuml-local-input-v1',
        // The block as the document holds it between its fences, and as the engine was given it.
        input: { source: hashed('@startuml\nAlice -> Bob : hi\n@enduml\n'), render: hashed('@startuml\nAlice -> Bob : hi\n@enduml') },
        context: null,
        resources: { requests: [], files: [], libraries: [] },
        completeness: 'complete',
        replay: { class: 'stable-inputs', rules: 1, reasons: [] },
      };
      expect(svg?.input).toMatchObject({
        ...drawn,
        renderer: { engine: HELP_ENGINE, build: shipped?.build, raster: null, contract: 1 },
        options: { format: 'svg', palette: { asked: 'light', drawn: 'light' }, pngScale: null },
      });
      expect(png?.input).toMatchObject({
        ...drawn,
        renderer: { engine: HELP_ENGINE, build: shipped?.build, raster: shipped?.raster, contract: 1 },
        options: { format: 'png', palette: { asked: 'light', drawn: 'light' }, pngScale: 2 },
      });
      expect(isInputManifest(svg?.input, svg!.key)).toBe(true);
      expect(isInputManifest(png?.input, png!.key)).toBe(true);
    });

    it('writes nothing when the page cannot draw it, or sends back another size', async () => {
      const failed = await start('file:///c/pngfail/doc.md');
      failed.panel.receive({ type: 'ready' });
      failed.panel.receive({ type: 'error', error: 'no PNG came out of the canvas' });
      await failed.done;
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: PNG creation failed: no PNG came out of the canvas'
      );

      // The failure the page itself names is explained once, not wrapped again.
      const unencoded = await start('file:///c/pngfail/doc.md');
      unencoded.panel.receive({ type: 'ready' });
      unencoded.panel.receive({ type: 'error', error: 'PNG encoding failed' });
      await unencoded.done;
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: The PNG could not be created. Try exporting as SVG.'
      );

      const wrong = await start('file:///c/pngfail/doc.md');
      wrong.panel.receive({ type: 'ready' });
      wrong.panel.receive({ type: 'png', data: pngOf(1, 1) });
      await wrong.done;
      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: The PNG was not created correctly. Try exporting as SVG.'
      );

      expect([failed.panel.disposed, unencoded.panel.disposed, wrong.panel.disposed]).toEqual([true, true, true]);
      expect(writtenUnder('file:///c/pngfail/')).toEqual([]);
    });

    it('stops without writing when its panel is closed before the PNG is back', async () => {
      const { panel, done } = await start('file:///c/pngclosed/doc.md');
      panel.receive({ type: 'ready' });
      panel.dispose();
      await done;

      expect(vscodeStub._test.notifications.error.at(-1)).toBe(
        'Could not export the diagram: PNG export stopped because its panel was closed.'
      );
      expect(writtenUnder('file:///c/pngclosed/')).toEqual([]);
    });

    it('refuses a PNG past the size limits before drawing it, at the scale set for the document', async () => {
      const wide = ['```plantuml wide', '@startuml', `Alice -> Bob : ${'wide '.repeat(100)}`, '@enduml', '```'];
      vscodeStub._test.setConfiguration('exportPngScale', 4, 'file:///c/pngwide');
      const panels = vscodeStub._test.webviewPanels.length;
      const calls = vscodeStub._test.commandCalls.length;
      // The setting the message names is a button away.
      vscodeStub._test.notificationReply = 'Open Settings';
      try {
        vscodeStub._test.setActiveEditor(makeEditor('file:///c/pngwide/doc.md', wide.join('\n'), 1));
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.();
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub._test.setConfiguration('exportPngScale', undefined, 'file:///c/pngwide');
      }

      expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(
        /^Could not export the diagram: The PNG would be \d+ × \d+ pixels, over the size limit for PNG images\. Set the PNG scale to 2 in Settings, or export as SVG\.$/
      );
      expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
        id: 'workbench.action.openSettings',
        args: ['@id:plantumlLocal.exportPngScale'],
      });
      expect(writtenUnder('file:///c/pngwide/')).toEqual([]);

      // The other button exports the same diagram as an SVG, under its name.
      vscodeStub._test.setConfiguration('exportPngScale', 4, 'file:///c/pngwide');
      vscodeStub._test.notificationReply = 'Export as SVG';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.();
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub._test.setConfiguration('exportPngScale', undefined, 'file:///c/pngwide');
      }
      expect(writtenUnder('file:///c/pngwide/')).toEqual(['file:///c/pngwide/images/wide.svg']);
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('Exported to pngwide/images/wide.svg');
    });

    it('exports the diagram that a file and a line name, as the .puml preview asks', async () => {
      const flows = makeEditor('file:///c/pngview/flows.puml', '@startuml(id=orders)\nAlice -> Bob : named\n@enduml', 0, {
        languageId: 'plantuml',
      });
      vscodeStub._test.openDocument(flows.document);
      // Another document has the focus meanwhile.
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/pngview/other.md', NAMED_BLOCK, 1));
      const before = vscodeStub._test.webviewPanels.length;
      try {
        const done = Promise.resolve(
          vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.({
            uri: 'file:///c/pngview/flows.puml',
            line: 0,
          })
        );
        expect(await waitFor(() => vscodeStub._test.webviewPanels.length > before, 30_000)).toBe(true);
        const panel = vscodeStub._test.webviewPanels[before]!;
        panel.receive({ type: 'ready' });
        const draw = panel.webview.posted[0] as { svg: string; width: number; height: number };
        expect(draw.svg).toContain('named');
        panel.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
        await done;
      } finally {
        vscodeStub._test.closeDocument(flows.document);
      }

      expect(writtenUnder('file:///c/pngview/')).toEqual(['file:///c/pngview/images/orders.png']);
    });

    it('exports the named diagrams of a folder as PNG, drawn one after another in one panel', async () => {
      const block = (name: string, label: string): string =>
        ['```plantuml ' + name, '@startuml', `A -> B : ${label}`, '@enduml', '```'].join('\n');
      vscodeStub._test.writtenFiles.set('file:///c/pngtree/a.md', block('one', 'first'));
      vscodeStub._test.writtenFiles.set('file:///c/pngtree/sub/b.md', block('two', 'second'));
      const panels = vscodeStub._test.webviewPanels.length;

      vscodeStub._test.messageReply = 'Export';
      try {
        const done = Promise.resolve(
          vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderPng')?.(
            vscodeStub.Uri.parse('file:///c/pngtree')
          )
        );
        expect(await waitFor(() => vscodeStub._test.webviewPanels.length > panels, 30_000)).toBe(true);
        const panel = vscodeStub._test.webviewPanels[panels]!;
        expect(panel.webview.html).toContain('Creating PNG images…');
        panel.receive({ type: 'ready' });
        for (const index of [0, 1]) {
          expect(await waitFor(() => panel.webview.posted.length > index, 30_000)).toBe(true);
          const draw = panel.webview.posted[index] as { width: number; height: number };
          panel.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
        }
        await done;
        expect(panel.disposed).toBe(true);
      } finally {
        vscodeStub._test.messageReply = null;
      }

      // One panel for both, closed once they are drawn.
      expect(vscodeStub._test.webviewPanels).toHaveLength(panels + 1);
      expect(writtenUnder('file:///c/pngtree/').sort()).toEqual([
        'file:///c/pngtree/a.md',
        'file:///c/pngtree/images/one.png',
        'file:///c/pngtree/sub/b.md',
        'file:///c/pngtree/sub/images/two.png',
      ]);
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('Diagrams exported: 2');
    });

    it('draws the rest of a folder in another panel once one gave up on a drawing that took too long', async () => {
      const block = (name: string): string => ['```plantuml ' + name, '@startuml', `A -> B : ${name}`, '@enduml', '```'].join('\n');
      vscodeStub._test.writtenFiles.set('file:///c/pngslow/a.md', [block('one'), block('two')].join('\n\n'));
      const panels = vscodeStub._test.webviewPanels.length;
      const logs = vscodeStub._test.logs.length;
      const createWebviewPanel = vscodeStub.window.createWebviewPanel;
      vscodeStub.window.createWebviewPanel = (...args) => {
        vscodeStub.window.createWebviewPanel = createWebviewPanel;
        // The next clock set is the one of its first drawing: its time is up at once.
        const { setTimeout: set } = globalThis;
        vi.stubGlobal('setTimeout', (done: () => void) => {
          vi.unstubAllGlobals();
          return set(done, 0);
        });
        return createWebviewPanel(...args);
      };

      vscodeStub._test.messageReply = 'Export';
      try {
        const done = Promise.resolve(
          vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderPng')?.(vscodeStub.Uri.parse('file:///c/pngslow'))
        );
        expect(await waitFor(() => vscodeStub._test.webviewPanels.length > panels + 1, 15_000), 'a second panel').toBe(true);
        const [first, second] = vscodeStub._test.webviewPanels.slice(panels);
        expect(first?.disposed).toBe(true);
        second?.receive({ type: 'ready' });
        const draw = second?.webview.posted[0] as { svg: string; width: number; height: number };
        expect(draw.svg).toContain('two');
        second?.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
        await done;
        expect(second?.disposed).toBe(true);
      } finally {
        vscodeStub.window.createWebviewPanel = createWebviewPanel;
        vi.unstubAllGlobals();
        vscodeStub._test.messageReply = null;
      }

      expect(writtenUnder('file:///c/pngslow/').sort()).toEqual(['file:///c/pngslow/a.md', 'file:///c/pngslow/images/two.png']);
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Diagrams exported: 1 · Diagrams that could not be exported: 1. See the Output panel for the reasons.'
      );
      expect(vscodeStub._test.logs.slice(logs).filter((line) => line.startsWith('warn: Could not export'))).toEqual([
        expect.stringMatching(/^warn: Could not export pngslow\/a\.md: one: Creating the PNG took longer than 30 seconds, so it was stopped\. /),
      ]);
    });

    it.each([
      ['cancelled', []],
      ['closed', ['PNG export stopped because its panel was closed.']],
    ])('draws no more of a document and writes nothing of its folder once %s', async (how, said) => {
      const block = (name: string): string => ['```plantuml ' + name, '@startuml', `A -> B : ${name}`, '@enduml', '```'].join('\n');
      const folder = `file:///c/pngstop/${how}`;
      vscodeStub._test.writtenFiles.set(`${folder}/a.md`, ['one', 'two', 'three'].map(block).join('\n\n'));
      const panels = vscodeStub._test.webviewPanels.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      const withProgress = vscodeStub.window.withProgress;
      const listeners: (() => void)[] = [];
      vscodeStub.window.withProgress = async (_options, task) =>
        task(
          { report: () => undefined },
          {
            isCancellationRequested: false,
            onCancellationRequested: (listener?: () => void) => {
              if (listener !== undefined) {
                listeners.push(listener);
              }
              return { dispose: () => undefined };
            },
          }
        );

      let panel: WebviewPanelStub | undefined;
      vscodeStub._test.messageReply = 'Export';
      try {
        const done = Promise.resolve(vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderPng')?.(vscodeStub.Uri.parse(folder)));
        expect(await waitFor(() => vscodeStub._test.webviewPanels.length > panels, 30_000)).toBe(true);
        panel = vscodeStub._test.webviewPanels[panels];
        const posted = panel?.webview.posted ?? [];
        /** Answers the drawing asked for at `index`, once it is. */
        const answer = async (index: number): Promise<void> => {
          expect(await waitFor(() => posted.length > index, 30_000)).toBe(true);
          const draw = posted[index] as { width: number; height: number };
          panel?.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
        };
        panel?.receive({ type: 'ready' });
        await answer(0);
        expect(await waitFor(() => posted.length > 1, 30_000)).toBe(true);
        if (how === 'closed') {
          panel?.dispose();
        } else {
          for (const listener of listeners) {
            listener();
          }
          await answer(1);
        }
        await Promise.race([done, waitFor(() => posted.length > 2, 30_000)]);
        // The third is not asked for.
        expect(posted).toHaveLength(2);
        await done;
      } finally {
        panel?.dispose();
        vscodeStub.window.withProgress = withProgress;
        vscodeStub._test.messageReply = null;
      }

      expect(writtenUnder(folder)).toEqual([`${folder}/a.md`]);
      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(said);
    });

    describe('past what an export holds in memory', () => {
      /** A PNG of `width`×`height` pixels, 33 MiB long: two take the total past 64 MiB. */
      const large = (width: number, height: number, fill: number): Uint8Array => {
        const png = new Uint8Array(33 * 1024 * 1024).fill(fill);
        png.set(pngOf(width, height));
        return png;
      };
      const digest = (bytes: Uint8Array | undefined): string =>
        createHash('sha256')
          .update(bytes ?? new Uint8Array())
          .digest('hex');
      const block = (name: string): string => ['```plantuml ' + name, '@startuml', `A -> B : ${name}`, '@enduml', '```'].join('\n');
      /** Exports a folder as PNG, answering each drawing with a large PNG: those sent, in order. */
      const exportLarge = async (folder: string, count: number): Promise<Uint8Array[]> => {
        const panels = vscodeStub._test.webviewPanels.length;
        const sent: Uint8Array[] = [];
        vscodeStub._test.messageReply = 'Export';
        try {
          const done = Promise.resolve(
            vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderPng')?.(vscodeStub.Uri.parse(folder))
          );
          expect(await waitFor(() => vscodeStub._test.webviewPanels.length > panels, 30_000)).toBe(true);
          const panel = vscodeStub._test.webviewPanels[panels]!;
          panel.receive({ type: 'ready' });
          for (let index = 0; index < count; index += 1) {
            expect(await waitFor(() => panel.webview.posted.length > index, 30_000)).toBe(true);
            const draw = panel.webview.posted[index] as { width: number; height: number };
            sent.push(large(draw.width, draw.height, index + 1));
            panel.receive({ type: 'png', data: sent[index] });
          }
          await done;
        } finally {
          vscodeStub._test.messageReply = null;
        }
        return sent;
      };
      /**
       * Files written since `writes` under a temporary name, beside a target to
       * be renamed over it or held until written: without the random part of the name.
       */
      const temporaries = (writes: number): string[] =>
        vscodeStub._test.fileWrites
          .slice(writes)
          .filter((uri) => uri.endsWith('.tmp'))
          .map((uri) => uri.replace(/\.[0-9a-f]{8}\.tmp$/, ''));

      it('holds the PNG past 64 MiB in a temporary file beside its own, writes it from there, and deletes that file', async () => {
        vscodeStub._test.writtenFiles.set('file:///c/bigpng/a.md', `${block('one')}\n\n${block('two')}`);
        const writes = vscodeStub._test.fileWrites.length;

        const sent = await exportLarge('file:///c/bigpng', 2);

        // The second held in a file beside its own, then each written beside its file and renamed over it.
        expect(temporaries(writes)).toEqual([
          'file:///c/bigpng/images/.two.png',
          'file:///c/bigpng/images/.one.png',
          'file:///c/bigpng/images/.two.png',
        ]);
        expect(writtenUnder('file:///c/bigpng/').sort()).toEqual([
          'file:///c/bigpng/a.md',
          'file:///c/bigpng/images/one.png',
          'file:///c/bigpng/images/two.png',
        ]);
        expect(digest(vscodeStub._test.writtenBytes.get('file:///c/bigpng/images/one.png'))).toBe(digest(sent[0]));
        expect(digest(vscodeStub._test.writtenBytes.get('file:///c/bigpng/images/two.png'))).toBe(digest(sent[1]));
        expect(vscodeStub._test.notifications.info.at(-1)).toBe('Diagrams exported: 2');
      });

      it('deletes the PNG it held in a file when replacing a file is declined, and writes none', async () => {
        vscodeStub._test.writtenFiles.set('file:///c/bigkept/a.md', `${block('one')}\n\n${block('two')}`);
        vscodeStub._test.writtenFiles.set('file:///c/bigkept/images/one.png', 'by hand');
        const writes = vscodeStub._test.fileWrites.length;
        const modals = vscodeStub._test.modals.length;

        await exportLarge('file:///c/bigkept', 2);

        expect(vscodeStub._test.modals.slice(modals).map((modal) => modal.message)).toEqual([
          'Export 2 named diagrams in bigkept?',
          'bigkept/images/one.png already exists and has different contents. Overwrite it?',
        ]);
        expect(temporaries(writes)).toEqual(['file:///c/bigkept/images/.two.png']);
        expect(writtenUnder('file:///c/bigkept/').sort()).toEqual(['file:///c/bigkept/a.md', 'file:///c/bigkept/images/one.png']);
        expect(vscodeStub._test.writtenFiles.get('file:///c/bigkept/images/one.png')).toBe('by hand');
      });
    });

    it('finds a PNG out of date at another scale, and both images of a diagram in another palette, as its document exports now', async () => {
      const folder = 'file:///c/pngfresh';
      vscodeStub._test.setActiveEditor(makeEditor(`${folder}/doc.md`, NAMED_BLOCK, 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      const { panel, done } = await start(`${folder}/doc.md`);
      panel.receive({ type: 'ready' });
      const draw = panel.webview.posted[0] as { width: number; height: number };
      panel.receive({ type: 'png', data: pngOf(draw.width, draw.height) });
      await done;
      const checked = async (): Promise<string[]> => {
        const logs = vscodeStub._test.logs.length;
        await vscodeStub._test.registeredCommands.get('plantumlLocal.checkExportFreshness')?.();
        return vscodeStub._test.logs.slice(logs).map((line) => line.replace(/ \{"application":.*\}$/, ''));
      };

      const lighter = 'It was drawn in the light palette; exports are drawn in the dark palette now.';
      vscodeStub._test.setConfiguration('exportPngScale', 4, folder);
      try {
        expect(await checked()).toEqual([
          'info: Exported images of pngfresh/doc.md:',
          'info: orders as SVG, pngfresh/images/orders.svg: Recorded inputs and output match.',
          'info: orders as PNG, pngfresh/images/orders.png: Out of date. It was drawn at 2×; PNG images are drawn at 4× now.',
        ]);
        // Picked, the PNG is exported again as a PNG.
        const calls = vscodeStub._test.commandCalls.length;
        vscodeStub._test.quickPickReply = '$(sync) orders.png';
        try {
          await vscodeStub._test.registeredCommands.get('plantumlLocal.checkExportFreshness')?.();
        } finally {
          vscodeStub._test.quickPickReply = null;
        }
        expect(vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id.startsWith('plantumlLocal.export'))).toEqual([
          { id: 'plantumlLocal.exportPng', args: [{ uri: `${folder}/doc.md`, line: 0 }] },
        ]);
        vscodeStub._test.setConfiguration('exportTheme', 'dark', folder);
        expect(await checked()).toEqual([
          'info: Exported images of pngfresh/doc.md:',
          `info: orders as SVG, pngfresh/images/orders.svg: Out of date. ${lighter}`,
          `info: orders as PNG, pngfresh/images/orders.png: Out of date. ${lighter} It was drawn at 2×; PNG images are drawn at 4× now.`,
        ]);
      } finally {
        vscodeStub._test.setConfiguration('exportPngScale', undefined, folder);
        vscodeStub._test.setConfiguration('exportTheme', undefined, folder);
      }
    });
  });

  describe('checking exported images', () => {
    /**
     * Checks the images exported from the document of the active editor,
     * picking the item labelled `reply` from the list, if any: the lines it
     * wrote to the output channel, without the fields the logger adds to
     * each, and the lists it showed.
     */
    const check = async (reply: string | null = null): Promise<{ logged: string[]; shown: { title: string | undefined; labels: string[] }[] }> => {
      const logs = vscodeStub._test.logs.length;
      const picks = vscodeStub._test.quickPicksShown.length;
      vscodeStub._test.quickPickReply = reply;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.checkExportFreshness')?.();
      } finally {
        vscodeStub._test.quickPickReply = null;
      }
      return {
        logged: vscodeStub._test.logs.slice(logs).map((line) => line.replace(/ \{"application":.*\}$/, '')),
        shown: vscodeStub._test.quickPicksShown.slice(picks),
      };
    };
    /** Exports the diagram at the cursor of `editor` as SVG, with `editor` the active one. */
    const exportSvg = async (editor: TextEditorStub): Promise<void> => {
      vscodeStub._test.setActiveEditor(editor);
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
    };
    const history = (): string => JSON.stringify(context.workspaceState.get('exportHistory'));

    it('finds an image current as exported, drawing, writing and recording nothing, and lists it', async () => {
      await exportSvg(makeEditor('file:///c/fresh/doc.md', `# Design\n\n${NAMED_BLOCK}`, 3));
      const writes = vscodeStub._test.fileWrites.length;
      const recorded = history();
      const panels = vscodeStub._test.webviewPanels.length;

      const { logged, shown } = await check();

      expect(logged).toEqual([
        'info: Exported images of fresh/doc.md:',
        'info: orders as SVG, fresh/images/orders.svg: Recorded inputs and output match.',
      ]);
      expect(shown).toEqual([{ title: 'Exported images of fresh/doc.md', labels: ['Images', '$(check) orders.svg'] }]);
      expect(vscodeStub._test.fileWrites).toHaveLength(writes);
      expect(history()).toBe(recorded);
      expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    });

    it('finds an image out of date once its diagram changed, though the preview shows it as exported, and not for a heading above it', async () => {
      const uri = 'file:///c/stale/doc.md';
      const diagram = (label: string): string => `@startuml\nAlice -> Bob : ${label}\n@enduml\n`;
      const editor = makeEditor(uri, `\`\`\`plantuml orders\n${diagram('asExported')}\`\`\``, 1);
      await exportSvg(editor);
      const row = (state: string): string => `info: orders as SVG, stale/images/orders.svg: ${state}`;

      editor.document.setText(`# Heading\n\n\`\`\`plantuml orders\n${diagram('asExported')}\`\`\``);
      expect((await check()).logged.at(-1)).toBe(row('Recorded inputs and output match.'));

      // The preview, updated by hand, keeps the drawing of the diagram as exported.
      const md = makeMd();
      api.extendMarkdownIt(md);
      const fence = (content: string): string =>
        md.renderer.rules.fence!([{ type: 'fence', info: 'plantuml orders', content }], 0, {}, { currentDocument: { toString: () => uri } }, {
          renderToken: () => '',
        });
      vscodeStub._test.setConfiguration('preview.updateMode', 'manual', 'file:///c/stale');
      try {
        expect(await waitFor(() => fence(diagram('asExported')).includes('asExported'))).toBe(true);
        // Edited, and not saved.
        editor.document.setText(`# Heading\n\n\`\`\`plantuml orders\n${diagram('edited')}\`\`\``);
        Object.assign(editor.document, { isDirty: true });
        expect(fence(diagram('edited'))).toContain('asExported');

        const { logged, shown } = await check();
        expect(logged).toEqual([
          'info: Exported images of stale/doc.md, checked against its unsaved changes:',
          row('Out of date. The diagram changed.'),
        ]);
        expect(shown.at(-1)?.title).toBe('Exported images of stale/doc.md, checked against its unsaved changes');
      } finally {
        vscodeStub._test.setConfiguration('preview.updateMode', undefined, 'file:///c/stale');
      }
    });

    it('respects unsaved changes to the same output ignoring case', async () => {
      const editor = makeEditor('file:///c/dirty-case/doc.md', NAMED_BLOCK, 1);
      await exportSvg(editor);
      const target = 'file:///c/dirty-case/images/orders.svg';
      const dirty = makeEditor('file:///c/dirty-case/images/Orders.svg', 'unsaved', 0, { languageId: 'xml' });
      const doc = Object.assign(dirty.document, { isDirty: true });
      const original = vscodeStub._test.writtenFiles.get(target);
      vscodeStub._test.openDocument(doc);
      try {
        expect((await check()).logged.at(-1)).toContain('Conflict. The file is open with unsaved changes.');
        editor.document.setText(NAMED_BLOCK.replace('hi', 'edited'));
        await exportSvg(editor);
        expect(vscodeStub._test.writtenFiles.get(target)).toBe(original);
      } finally {
        vscodeStub._test.closeDocument(doc);
      }
    });

    it('finds an image deleted missing, and one edited since or open with unsaved changes a conflict, and makes none of them', async () => {
      await exportSvg(makeEditor('file:///c/gone/doc.md', NAMED_BLOCK, 1));
      const target = 'file:///c/gone/images/orders.svg';
      const writes = vscodeStub._test.fileWrites.length;
      const row = (state: string): string => `info: orders as SVG, gone/images/orders.svg: ${state}`;

      const open = Object.assign(makeEditor(target, vscodeStub._test.writtenFiles.get(target)!, 0, { languageId: 'xml' }).document, {
        isDirty: true,
      });
      vscodeStub._test.openDocuments.push(open);
      try {
        expect((await check()).logged.at(-1)).toBe(row('Conflict. The file is open with unsaved changes.'));
      } finally {
        vscodeStub._test.openDocuments.splice(vscodeStub._test.openDocuments.indexOf(open), 1);
      }
      vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
      vscodeStub._test.writtenBytes.delete(target);
      expect((await check()).logged.at(-1)).toBe(row('Conflict. The file changed after it was exported.'));
      vscodeStub._test.writtenFiles.delete(target);
      const { logged, shown } = await check();

      expect(logged.at(-1)).toBe(row('Missing. The file is not there.'));
      expect(shown.at(-1)?.labels).toEqual(['Images', '$(error) orders.svg']);
      expect(vscodeStub._test.fileWrites).toHaveLength(writes);
    });

    it('takes no image without a record of it as the export\'s: neither one put where its diagram is exported, nor one an earlier version exported', async () => {
      const target = 'file:///c/byhand/images/orders.svg';
      vscodeStub._test.writtenFiles.set(target, '<svg>by hand</svg>');
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/byhand/doc.md', NAMED_BLOCK, 1));

      const { logged, shown } = await check();

      expect(logged.at(-1)).toBe(
        'info: orders as SVG, byhand/images/orders.svg: Not managed by the export. ' +
          'There is no record of exporting it: it was made by hand or by another program, or its record is gone.'
      );
      expect(shown.at(-1)?.labels).toEqual(['Images', '$(circle-outline) orders.svg']);
      // What earlier versions kept: the document each file was exported from.
      await context.workspaceState.update('exportedFiles', {
        v: 1,
        value: { [target]: { document: 'file:///c/byhand/doc.md', sha256: createHash('sha256').update('<svg>by hand</svg>').digest('hex') } },
      });
      try {
        expect((await check()).logged.at(-1)).toBe(
          'info: orders as SVG, byhand/images/orders.svg: Cannot be determined. ' +
            'Only an earlier version of the extension recorded exporting it, without what it was drawn from.'
        );
      } finally {
        await context.workspaceState.update('exportedFiles', undefined);
      }
    });

    it('reads no image through a link, nor what is a folder or a file past 64 MiB where an image would be', async () => {
      await exportSvg(makeEditor('file:///c/unread/doc.md', NAMED_BLOCK, 1));
      const target = 'file:///c/unread/images/orders.svg';
      const { stat, readFile } = vscodeStub.workspace.fs;
      const read: string[] = [];
      /** What the check says of the image, with `found` at its path as VS Code's file system describes it. */
      const checkedWith = async (found: { type: number; size: number }): Promise<string | undefined> => {
        vscodeStub.workspace.fs.stat = async (uri) => (uri.toString() === target ? { ...found, ctime: 0, mtime: 0 } : stat(uri));
        try {
          return (await check()).logged.at(-1);
        } finally {
          vscodeStub.workspace.fs.stat = stat;
        }
      };
      vscodeStub.workspace.fs.readFile = (uri) => {
        read.push(uri.toString());
        return readFile(uri);
      };
      const { File, Directory, SymbolicLink, Unknown } = vscodeStub.FileType;
      const row = (state: string): string => `info: orders as SVG, unread/images/orders.svg: ${state}`;
      try {
        // A link to a file is both, and one that leads nowhere is a link alone.
        expect(await checkedWith({ type: File | SymbolicLink, size: 10 })).toBe(row('Cannot be checked. It is a link, which is not followed.'));
        expect(await checkedWith({ type: Unknown | SymbolicLink, size: 0 })).toBe(row('Cannot be checked. It is a link, which is not followed.'));
        expect(await checkedWith({ type: Directory, size: 0 })).toBe(
          row('Cannot be checked. Something other than a file is where the image would be.')
        );
        expect(await checkedWith({ type: File, size: 64 * 1024 * 1024 + 1 })).toBe(
          row('Cannot be determined. The file is larger than 64 MiB, the most that is read to check it.')
        );
      } finally {
        vscodeStub.workspace.fs.readFile = readFile;
      }
      expect(read.filter((uri) => uri === target)).toEqual([]);
    });

    it('cannot tell an image drawn from text that reads the time, and names what it uses', async () => {
      const lines = ['```plantuml dated', '@startuml', 'Alice -> Bob : %date()', '@enduml', '```'];
      await exportSvg(makeEditor('file:///c/dated/doc.md', lines.join('\n'), 1));

      const { logged, shown } = await check();

      expect(logged.at(-1)).toBe(
        'info: dated as SVG, dated/images/dated.svg: Cannot be determined. It uses %date(), which can draw it differently each time. ' +
          'What it was drawn from is what it would be drawn from now.'
      );
      expect(shown.at(-1)?.labels).toEqual(['Images', '$(question) dated.svg']);
    });

    it('exports an image again when it is picked, as its export command does for the diagram on its line', async () => {
      const editor = makeEditor('file:///c/again/doc.md', `# Doc\n\n${NAMED_BLOCK}`, 3);
      await exportSvg(editor);
      editor.document.setText(`# Doc\n\n${NAMED_BLOCK.replace(': hi', ': changed')}`);
      const calls = vscodeStub._test.commandCalls.length;

      await check('$(sync) orders.svg');

      const exported = vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id === 'plantumlLocal.exportSvg');
      expect(exported).toEqual([{ id: 'plantumlLocal.exportSvg', args: [{ uri: 'file:///c/again/doc.md', line: 2 }] }]);
      // What it runs exports the diagram as it is now, which is then current.
      vscodeStub._test.openDocument(editor.document);
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.(...exported[0]!.args);
      } finally {
        vscodeStub._test.closeDocument(editor.document);
      }
      expect(vscodeStub._test.writtenFiles.get('file:///c/again/images/orders.svg')).toContain('changed');
      expect((await check()).logged.at(-1)).toBe('info: orders as SVG, again/images/orders.svg: Recorded inputs and output match.');
    });

    it('checks the diagrams of a PlantUML file as its export names them, taking no line between them for an image link', async () => {
      const uri = 'file:///c/pumlfresh/flows.puml';
      // The engine reads nothing between diagrams: no marked link is read there.
      const lines = [
        '@startuml(id=orders)',
        'Alice -> Bob : orders',
        '@enduml',
        '![orders](images/old.svg#plantuml-local)',
        '@startuml',
        'Carol -> Dave : unnamed',
        '@enduml',
        '',
        '@startuml(id=billing)',
        'Erin -> Frank : billing',
        '@enduml',
      ];
      const editor = makeEditor(uri, lines.join('\n'), 1, { languageId: 'plantuml' });
      await exportSvg(editor);
      editor.selection.active.line = 9;
      await exportSvg(editor);
      editor.document.setText(lines.join('\n').replace(': billing', ': changed'));
      const calls = vscodeStub._test.commandCalls.length;

      const { logged, shown } = await check('$(sync) billing.svg');

      expect(logged).toEqual([
        'info: Exported images of pumlfresh/flows.puml:',
        'info: orders as SVG, pumlfresh/images/orders.svg: Recorded inputs and output match.',
        'info: billing as SVG, pumlfresh/images/billing.svg: Out of date. The diagram changed.',
        'info: Diagrams without a name are not checked: 1. They are exported under a name typed in, which is not recorded.',
      ]);
      expect(shown).toEqual([{ title: 'Exported images of pumlfresh/flows.puml', labels: ['Images', '$(check) orders.svg', '$(sync) billing.svg'] }]);
      // Picked, it is exported again from the line it starts on, as the .puml preview asks.
      expect(vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id.startsWith('plantumlLocal.export'))).toEqual([
        { id: 'plantumlLocal.exportSvg', args: [{ uri, line: 8 }] },
      ]);
    });

    it('lists apart a marked image link that leads elsewhere, going to its line when picked, and leaves the document as it is', async () => {
      const lines = [
        '# Doc',
        '',
        ...NAMED_BLOCK.split('\n'),
        '',
        '![orders](images/old.svg#plantuml-local)',
        '',
        '```plantuml billing',
        '@startuml',
        'A -> B',
        '@enduml',
        '```',
        '',
        '![my caption](images/elsewhere.svg)',
      ];
      const editor = makeEditor('file:///c/links/doc.md', lines.join('\n'), 3);
      await exportSvg(editor);
      const shownBefore = vscodeStub._test.shownDocuments.length;

      const { logged, shown } = await check('$(link) orders');

      expect(logged).toEqual([
        'info: Exported images of links/doc.md:',
        'info: orders as SVG, links/images/orders.svg: Recorded inputs and output match.',
        'info: Image link of orders on line 9: The link images/old.svg#plantuml-local does not lead to the file the diagram is exported to.',
      ]);
      expect(shown.at(-1)?.labels).toEqual(['Images', '$(check) orders.svg', 'Image links', '$(link) orders']);
      expect(vscodeStub._test.shownDocuments.slice(shownBefore)).toEqual([{ uri: 'file:///c/links/doc.md', line: 8 }]);
      expect(editor.document.getText()).toBe(lines.join('\n'));
    });

    it('lists apart the image of a diagram renamed since, showing it in the Explorer when picked, and leaves it as it is', async () => {
      const editor = makeEditor('file:///c/renamed/doc.md', NAMED_BLOCK, 1);
      await exportSvg(editor);
      editor.document.setText(NAMED_BLOCK.replace('plantuml orders', 'plantuml billing'));
      const calls = vscodeStub._test.commandCalls.length;

      const { logged, shown } = await check('$(file-media) renamed/images/orders.svg');

      expect(logged).toEqual([
        'info: Exported images of renamed/doc.md:',
        'info: Recorded image of orders as SVG, which no diagram of this file is exported to now: renamed/images/orders.svg. It is left as it is.',
      ]);
      expect(shown.at(-1)?.labels).toEqual(['Images no diagram is exported to now', '$(file-media) renamed/images/orders.svg']);
      const revealed = vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id === 'revealInExplorer');
      expect(revealed.map(({ args }) => String(args[0]))).toEqual(['file:///c/renamed/images/orders.svg']);
      expect(vscodeStub._test.writtenFiles.has('file:///c/renamed/images/orders.svg')).toBe(true);
    });

    it('checks nothing in Restricted Mode, for a file not saved or not on disk, or with no file open, and says why', async () => {
      const calls = vscodeStub._test.commandCalls.length;
      const picks = vscodeStub._test.quickPicksShown.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      vscodeStub._test.setActiveEditor(makeEditor('file:///c/fresh/doc.md', NAMED_BLOCK, 1));
      vscodeStub.workspace.isTrusted = false;
      vscodeStub._test.notificationReply = 'Manage Workspace Trust';
      try {
        await check();
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub.workspace.isTrusted = true;
      }
      vscodeStub._test.setActiveEditor(makeEditor('untitled:Untitled-1', NAMED_BLOCK, 1, { isUntitled: true }));
      await check();
      vscodeStub._test.setActiveEditor(makeEditor('vscode-vfs://github/owner/repo/doc.md', NAMED_BLOCK, 1));
      await check();
      // No editor, and no document open that another test left.
      vscodeStub._test.setActiveEditor(undefined);
      const open = vscodeStub._test.openDocuments.splice(0);
      const visible = vscodeStub._test.visibleEditors.splice(0);
      try {
        await check();
      } finally {
        vscodeStub._test.openDocuments.push(...open);
        vscodeStub._test.visibleEditors.push(...visible);
      }

      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
        'Checking exported images is unavailable in Restricted Mode. Trust this workspace to check them.',
        'Save the file before checking the images exported from it.',
        'The images exported from a file can be checked only for a file on disk.',
        'Open a Markdown or PlantUML file to check the images exported from it.',
      ]);
      expect(vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id === 'workbench.trust.manage')).toHaveLength(1);
      expect(vscodeStub._test.quickPicksShown).toHaveLength(picks);
    });

    it('drops a check result if the document was closed without a version change', async () => {
      const editor = makeEditor('file:///c/closed-check/doc.md', NAMED_BLOCK, 1);
      await exportSvg(editor);
      const withProgress = vscodeStub.window.withProgress;
      vscodeStub.window.withProgress = async (options, task) => {
        const result = await withProgress(options, task);
        Object.defineProperty(editor.document, 'isClosed', { value: true });
        return result;
      };
      try {
        expect((await check()).logged).toEqual([]);
        expect(vscodeStub._test.notifications.warn.at(-1)).toContain('changed while its exported images were checked');
      } finally {
        vscodeStub.window.withProgress = withProgress;
      }
    });

    it('does not export a stale selection after closing the checked file', async () => {
      const editor = makeEditor('file:///c/closed-pick/doc.md', NAMED_BLOCK, 1);
      await exportSvg(editor);
      const calls = vscodeStub._test.commandCalls.length;
      const create = vscodeStub.window.createQuickPick;
      vscodeStub.window.createQuickPick = () => {
        const pick = create();
        const show = pick.show;
        pick.show = () => {
          Object.defineProperty(editor.document, 'isClosed', { value: true });
          show();
        };
        return pick;
      };
      try {
        await check('$(check) orders.svg');
        expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).not.toContain('plantumlLocal.exportSvg');
        expect(vscodeStub._test.notifications.warn.at(-1)).toContain('changed after its exported images were checked');
      } finally {
        vscodeStub.window.createQuickPick = create;
      }
    });

    it('shows nothing once cancelled, or once the file changed as it was checked, and does nothing picked once it changed since', async () => {
      const editor = makeEditor('file:///c/moving/doc.md', NAMED_BLOCK, 1);
      await exportSvg(editor);
      const calls = vscodeStub._test.commandCalls.length;
      const picks = vscodeStub._test.quickPicksShown.length;
      const withProgress = vscodeStub.window.withProgress;

      // Cancelled as it starts.
      vscodeStub.window.withProgress = (options, task) =>
        withProgress(options, (progress, token) => task(progress, { ...token, isCancellationRequested: true }));
      try {
        expect((await check()).logged).toEqual([]);
      } finally {
        vscodeStub.window.withProgress = withProgress;
      }
      expect(vscodeStub._test.notifications.info.at(-1)).toBe('The check of exported images was cancelled.');

      // Edited as it was checked: what was found is of the text before.
      vscodeStub.window.withProgress = async (options, task) => {
        const found = await withProgress(options, task);
        editor.document.version += 1;
        return found;
      };
      vscodeStub._test.notificationReply = 'Check Again';
      try {
        expect((await check()).logged).toEqual([]);
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub.window.withProgress = withProgress;
      }
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'The file changed while its exported images were checked, so what was found is not shown. Check them again.'
      );
      expect(vscodeStub._test.quickPicksShown).toHaveLength(picks);
      expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).toContain('plantumlLocal.checkExportFreshness');

      // Edited while the list was shown: its lines may have moved.
      const createQuickPick = vscodeStub.window.createQuickPick;
      vscodeStub.window.createQuickPick = () => {
        const pick = createQuickPick();
        const show = pick.show;
        pick.show = () => {
          editor.document.version += 1;
          show();
        };
        return pick;
      };
      try {
        await check('$(check) orders.svg');
      } finally {
        vscodeStub.window.createQuickPick = createQuickPick;
      }
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe('The file changed after its exported images were checked. Check them again.');
      expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).not.toContain('plantumlLocal.exportSvg');
    });
  });

  describe('checking the exported images of a folder', () => {
    const folder = 'file:///c/image-check';
    const check = async (): Promise<string> => {
      const log = vscodeStub._test.logs.length;
      const command = vscodeStub._test.registeredCommands.get('plantumlLocal.checkFolderExportFreshness');
      expect(command).toBeDefined();
      await command?.(vscodeStub.Uri.parse(folder));
      return vscodeStub._test.logs.slice(log).join('\n');
    };

    it('reports old and unrecorded images of closed documents without drawing or writing', async () => {
      const doc = `${folder}/doc.md`;
      const path = `${folder}/sub/flow.puml`;
      const svg = `${folder}/sub/images/flow.svg`;
      const files = vscodeStub._test.writtenFiles;
      try {
        files.set(doc, NAMED_BLOCK);
        vscodeStub._test.setActiveEditor(makeEditor(doc, NAMED_BLOCK, 1));
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
        expect(files.get(`${folder}/images/orders.svg`)).toContain('hi');
        vscodeStub._test.setActiveEditor(makeEditor('file:///c/other.md', '# Other', 0));
        files.set(doc, NAMED_BLOCK.replace('hi', 'changed'));
        files.set(path, '@startuml\nA -> B\n@enduml');
        files.set(svg, 'by hand');
        const writes = vscodeStub._test.fileWrites.length;
        const render = vi.spyOn(Worker.prototype, 'postMessage');
        try {
          const logged = await check();
          expect(logged).toContain('Out of date');
          expect(logged).toContain('Not managed by the export');
          expect(logged).toContain('Images checked: 2');
          expect(render).not.toHaveBeenCalled();
          expect(vscodeStub._test.fileWrites).toHaveLength(writes);
          expect(files.get(svg)).toBe('by hand');
        } finally {
          render.mockRestore();
        }
      } finally {
        for (const file of [doc, path, svg, `${folder}/images/orders.svg`]) {
          files.delete(file);
          vscodeStub._test.writtenBytes.delete(file);
        }
      }
    });

    it('finds an image exported from an open document current once the document is closed, whatever line ends its file has', async () => {
      const doc = `${folder}/ends.md`;
      const svg = `${folder}/images/orders.svg`;
      const files = vscodeStub._test.writtenFiles;
      const crlf = NAMED_BLOCK.replaceAll('\n', '\r\n');
      try {
        // Those of the file, and those VS Code gives it as it opens it: all of the kind most of them are.
        for (const [kind, saved, opened] of [
          ['LF', NAMED_BLOCK, NAMED_BLOCK],
          ['CRLF', crlf, crlf],
          ['mostly LF', NAMED_BLOCK.replace('@startuml\n', '@startuml\r\n'), NAMED_BLOCK],
          ['mostly CRLF', crlf.replace('@startuml\r\n', '@startuml\n'), crlf],
        ] as const) {
          files.set(doc, saved);
          vscodeStub._test.setActiveEditor(makeEditor(doc, opened, 1));
          await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
          expect(files.get(svg), kind).toContain('<svg');
          vscodeStub._test.setActiveEditor(undefined);

          const logged = await check();

          expect(logged, kind).toContain('Recorded inputs and output match');
          expect(logged, kind).not.toContain('Out of date');
          files.delete(svg);
        }
      } finally {
        vscodeStub._test.setActiveEditor(undefined);
        files.delete(doc);
        files.delete(svg);
        vscodeStub._test.writtenBytes.delete(svg);
      }
    });

    it('checks unsaved edits, a missing export and an edited image without changing any of them', async () => {
      const doc = `${folder}/edits.md`;
      const svg = `${folder}/images/orders.svg`;
      const editor = makeEditor(doc, NAMED_BLOCK, 1);
      const files = vscodeStub._test.writtenFiles;
      files.set(doc, NAMED_BLOCK);
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.openDocument(editor.document);
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
        expect(await check()).toContain('Recorded inputs and output match');
        editor.document.setText(NAMED_BLOCK.replace(': hi', ': changed'));
        Object.assign(editor.document, { isDirty: true });
        const writes = vscodeStub._test.fileWrites.length;
        const log = await check();
        expect(log).toContain('checked against its unsaved changes');
        expect(log).toContain('Out of date');
        files.set(svg, 'manual edit');
        vscodeStub._test.writtenBytes.delete(svg);
        expect(await check()).toContain('The file changed after it was exported.');
        files.delete(svg);
        expect(await check()).toContain('Missing');
        expect(files.has(svg)).toBe(false);
        expect(files.get(doc)).toBe(NAMED_BLOCK);
        expect(vscodeStub._test.fileWrites).toHaveLength(writes);
      } finally {
        vscodeStub._test.closeDocument(editor.document);
        files.delete(doc);
        files.delete(svg);
        vscodeStub._test.writtenBytes.delete(svg);
      }
    });

    it('reviews the same unsaved source, its errors and its image without treating a manual image as an export', async () => {
      const doc = `${folder}/review.md`;
      const svg = `${folder}/images/reviewed.svg`;
      const text = NAMED_BLOCK.replace('orders', 'reviewed');
      const editor = makeEditor(doc, text.replace('hi', 'hi\nnewpage\nB -> A'), 1);
      Object.assign(editor.document, { isDirty: true });
      const hooks = vscodeStub._test;
      hooks.writtenFiles.set(doc, text);
      hooks.writtenFiles.set(svg, 'by hand');
      hooks.openDocument(editor.document);
      const writes = hooks.fileWrites.length;
      const calls = hooks.commandCalls.length;
      const create = vscodeStub.window.createQuickPick;
      const replies = ['$(circle-outline) reviewed.svg', 'Open Image File'];
      vscodeStub.window.createQuickPick = () => {
        hooks.quickPickReply = replies.shift() ?? null;
        return create();
      };
      try {
        hooks.notificationReply = 'Review Images…';
        await hooks.registeredCommands.get('plantumlLocal.reviewFolder')?.(vscodeStub.Uri.parse(folder));
        const summary = hooks.notifications.warn.at(-1);
        expect(summary).toContain('With errors: 1');
        expect(summary).toContain('Images checked: 1');
        expect(hooks.quickPicksShown.at(-1)?.labels).toEqual(['Go to Diagram', 'Open Image File']);
        expect(hooks.commandCalls.slice(calls).find((call) => call.id === 'vscode.open')?.args[0]?.toString()).toBe(svg);
        expect(hooks.fileWrites).toHaveLength(writes);
        expect(hooks.writtenFiles.get(svg)).toBe('by hand');
      } finally {
        hooks.notificationReply = null;
        hooks.quickPickReply = null;
        vscodeStub.window.createQuickPick = create;
        hooks.closeDocument(editor.document);
        hooks.writtenFiles.delete(doc);
        hooks.writtenFiles.delete(svg);
      }
    });

    it('offers a separate export action only after selecting an outdated image', async () => {
      const doc = `${folder}/update.md`;
      const svg = `${folder}/images/orders.svg`;
      const editor = makeEditor(doc, NAMED_BLOCK, 1);
      const hooks = vscodeStub._test;
      hooks.writtenFiles.set(doc, NAMED_BLOCK);
      hooks.setActiveEditor(editor);
      hooks.openDocument(editor.document);
      const create = vscodeStub.window.createQuickPick;
      try {
        await hooks.registeredCommands.get('plantumlLocal.exportSvg')?.();
        expect(hooks.writtenFiles.get(svg)).toContain('hi');
        editor.document.setText(NAMED_BLOCK.replace('hi', 'changed'));
        const writes = hooks.fileWrites.length;
        hooks.notificationReply = 'Review Images…';
        const replies = ['$(sync) orders.svg', null, '$(sync) orders.svg', 'Export Diagram as SVG…'];
        vscodeStub.window.createQuickPick = () => {
          hooks.quickPickReply = replies.shift() ?? null;
          return create();
        };
        const review = hooks.registeredCommands.get('plantumlLocal.reviewFolder');
        await review?.(vscodeStub.Uri.parse(folder));
        expect(hooks.quickPicksShown.at(-1)?.labels).toContain('Export Diagram as SVG…');
        expect(hooks.fileWrites).toHaveLength(writes);
        const before = hooks.commandCalls.length;
        await review?.(vscodeStub.Uri.parse(folder));
        expect(hooks.commandCalls.slice(before)).toContainEqual({ id: 'plantumlLocal.exportSvg', args: [{ uri: doc, line: 0 }] });
      } finally {
        hooks.notificationReply = null;
        hooks.quickPickReply = null;
        vscodeStub.window.createQuickPick = create;
        hooks.closeDocument(editor.document);
        hooks.writtenFiles.delete(doc);
        hooks.writtenFiles.delete(svg);
        hooks.writtenBytes.delete(svg);
      }
    });

    it('only navigates to an image source and refuses the old position after an edit', async () => {
      const doc = `${folder}/nested/review.md`;
      const svg = `${folder}/nested/images/orders.svg`;
      const editor = makeEditor(doc, `# Review\n\n${NAMED_BLOCK}`, 3);
      const files = vscodeStub._test.writtenFiles;
      files.set(doc, editor.document.getText());
      files.set(svg, 'by hand');
      vscodeStub._test.openDocument(editor.document);
      const createQuickPick = vscodeStub.window.createQuickPick;
      const writes = vscodeStub._test.fileWrites.length;
      try {
        vscodeStub._test.notificationReply = 'Review Images…';
        vscodeStub._test.quickPickReply = '$(circle-outline) orders.svg';
        await check();
        expect(vscodeStub._test.shownDocuments.at(-1)).toMatchObject({ uri: doc, line: 2 });
        const shown = vscodeStub._test.shownDocuments.length;
        vscodeStub.window.createQuickPick = () => {
          const pick = createQuickPick();
          const show = pick.show;
          pick.show = () => {
            editor.document.setText(NAMED_BLOCK);
            show();
          };
          return pick;
        };
        await check();
        expect(vscodeStub._test.shownDocuments).toHaveLength(shown);
        expect(vscodeStub._test.notifications.warn.at(-1)).toContain('The file changed after its exported images were checked.');
        expect(vscodeStub._test.fileWrites).toHaveLength(writes);
        expect(files.get(svg)).toBe('by hand');
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub._test.quickPickReply = null;
        vscodeStub.window.createQuickPick = createQuickPick;
        vscodeStub._test.closeDocument(editor.document);
        files.delete(doc);
        files.delete(svg);
      }
    });

    it('does not read the folder in Restricted Mode or report partial results over the document limit', async () => {
      const read = vi.spyOn(vscodeStub.workspace.fs, 'readDirectory');
      vscodeStub.workspace.isTrusted = false;
      try {
        expect(await check()).toBe('');
        expect(read).not.toHaveBeenCalled();
      } finally {
        vscodeStub.workspace.isTrusted = true;
        read.mockRestore();
      }
      const files = vscodeStub._test.writtenFiles;
      const docs = Array.from({ length: 501 }, (_, i) => `${folder}/${String(i)}.md`);
      try {
        for (const doc of docs) {
          files.set(doc, NAMED_BLOCK);
        }
        expect(await check()).toBe('');
        expect(vscodeStub._test.notifications.warn.at(-1)).toContain('more than 500 Markdown and PlantUML files');
      } finally {
        for (const doc of docs) {
          files.delete(doc);
        }
      }
    });

    it('does not report a shared destination as current', async () => {
      const files = vscodeStub._test.writtenFiles;
      const a = `${folder}/shared/a.md`;
      const b = `${folder}/shared/b.md`;
      const output = `${folder}/shared/images/orders.svg`;
      try {
        files.set(a, NAMED_BLOCK);
        files.set(b, NAMED_BLOCK);
        files.set(output, 'by hand');
        const log = await check();
        expect(log).toContain('Conflict');
        expect(log).toContain('Other diagrams are exported to the same file: image-check/shared/b.md.');
        expect(log).toContain('Other diagrams are exported to the same file: image-check/shared/a.md.');
      } finally {
        for (const path of [a, b, output]) {
          files.delete(path);
        }
      }
    });
  });

  describe('checking the diagrams of a folder', () => {
    /**
     * Checks the diagrams of `folder`, answering the message it ends with by
     * the button `button` and the list that opens by the item labelled
     * `reply`: the lines it wrote to the output channel, without the fields
     * the logger adds to each, and the lists it showed.
     */
    const check = async (
      folder?: string,
      button: string | null = null,
      reply: string | null = null
    ): Promise<{ logged: string[]; shown: { title: string | undefined; labels: string[] }[] }> => {
      const logs = vscodeStub._test.logs.length;
      const picks = vscodeStub._test.quickPicksShown.length;
      vscodeStub._test.notificationReply = button;
      vscodeStub._test.quickPickReply = reply;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.checkFolderDiagrams')?.(
          folder === undefined ? undefined : vscodeStub.Uri.parse(folder)
        );
      } finally {
        vscodeStub._test.notificationReply = null;
        vscodeStub._test.quickPickReply = null;
      }
      return {
        logged: vscodeStub._test.logs.slice(logs).map((line) => line.replace(/ \{"application":.*\}$/, '')),
        shown: vscodeStub._test.quickPicksShown.slice(picks),
      };
    };
    const fence = (name: string, ...lines: string[]): string => ['```plantuml' + (name === '' ? '' : ` ${name}`), ...lines, '```'].join('\n');
    const SYNTAX = 'Syntax error. Detected diagram type: Sequence diagram. Check the syntax for that type.';
    const SEVERAL = 'Each PlantUML code block can contain only one diagram. Move each diagram into a separate code block.';
    const NO_END = 'The closing @enduml line is missing. It has been added for rendering; the source is unchanged.';
    const SUMMARY = 'Diagrams checked in checked: 4 · With errors: 2 · With warnings: 1 · PlantUML files with no start line, not checked on their own: 1';
    /** A folder with a problem of each kind, in closed documents and in one open with unsaved changes. */
    const files = {
      'file:///c/checked/a.md': ['# A', '', fence('', '@startuml', 'A -> B : fine', '@enduml'), '', fence('broken', '@startuml', 'A -> B', 'this is not valid ;;; [[[', '@enduml')].join('\n'),
      'file:///c/checked/c.md': fence('saved', '@startuml', 'A -> B : as saved', '@enduml'),
      'file:///c/checked/lib.iuml': '!procedure $box()\n!endprocedure',
      'file:///c/checked/node_modules/pkg/d.md': fence('skipped', '@startuml', 'not a line either ;;; [[[', '@enduml'),
      'file:///c/checked/sub/b.puml': '@startuml(id=open)\nC -> D',
    };
    /** Runs with the folder on disk, c.md open with two diagrams in its block where the saved file has one, and a file on disk opening as VS Code opens one. */
    const withFiles = async (run: () => Promise<void>): Promise<void> => {
      for (const [uri, text] of Object.entries(files)) {
        vscodeStub._test.writtenFiles.set(uri, text);
      }
      const open = makeEditor('file:///c/checked/c.md', fence('saved', '@startuml', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml'), 0);
      vscodeStub._test.openDocument(open.document);
      const openTextDocument = vscodeStub.workspace.openTextDocument;
      vscodeStub.workspace.openTextDocument = async (uri) => {
        const saved = vscodeStub._test.writtenFiles.get(uri.toString());
        return saved === undefined ? openTextDocument(uri) : makeEditor(uri.toString(), saved, 0).document;
      };
      try {
        await run();
      } finally {
        vscodeStub.workspace.openTextDocument = openTextDocument;
        vscodeStub._test.closeDocument(open.document);
        for (const uri of Object.keys(files)) {
          vscodeStub._test.writtenFiles.delete(uri);
        }
      }
    };

    it('checks closed documents as saved and open ones as edited, named or not, and writes nothing', async () => {
      await withFiles(async () => {
        const writes = vscodeStub._test.fileWrites.length;
        const panels = vscodeStub._test.webviewPanels.length;
        const warnings = vscodeStub._test.notifications.warn.length;

        const { logged, shown } = await check('file:///c/checked');

        // Each problem with the path of its file and its line, as the Output panel makes a link of.
        expect(logged).toEqual([
          'info: Problems of the diagrams in checked:',
          `info: /c/checked/a.md(12): Error: ${SYNTAX} [PLLOCAL-SYN001]`,
          `info: /c/checked/c.md(5): Error: ${SEVERAL} [PLLOCAL-DOC003]`,
          `info: /c/checked/sub/b.puml(1): Warning: ${NO_END} [PLLOCAL-DOC002]`,
          'info: PlantUML files with no start line are not checked on their own, as lines for other files to include: checked/lib.iuml.',
          `info: ${SUMMARY}`,
        ]);
        expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([SUMMARY]);
        // The message was dismissed: no list.
        expect(shown).toEqual([]);
        expect(vscodeStub._test.fileWrites).toHaveLength(writes);
        expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
        // The Problems panel has what it had: nothing for a document that is not open.
        expect(vscodeStub._test.diagnostics.has('file:///c/checked/a.md')).toBe(false);
        expect(vscodeStub._test.diagnostics.has('file:///c/checked/sub/b.puml')).toBe(false);
      });
    });

    it('names the file being checked as it is named, with no link in it', async () => {
      const uri = 'file:///c/linked/[here](command:one).puml';
      vscodeStub._test.writtenFiles.set(uri, '@startuml\nA -> B\n@enduml');
      const before = vscodeStub._test.progressMessages.length;
      try {
        await check('file:///c/linked');
      } finally {
        vscodeStub._test.writtenFiles.delete(uri);
      }
      const [message, ...rest] = vscodeStub._test.progressMessages.slice(before);
      expect(rest).toEqual([]);
      expect(asSeen(message)).toBe('linked/[here](command:one).puml (1/1)');
      expect(message).not.toMatch(MESSAGE_LINK);
    });

    it('lists the problems from its message, and goes to the line of the one picked', async () => {
      await withFiles(async () => {
        const warnings = vscodeStub._test.notifications.warn.length;

        const { shown } = await check('file:///c/checked', 'Go to Problem…', '$(warning) checked/sub/b.puml:1');

        expect(shown).toEqual([
          {
            title: 'Problems of the diagrams in checked',
            labels: ['$(error) checked/a.md:12', '$(error) checked/c.md:5', '$(warning) checked/sub/b.puml:1'],
          },
        ]);
        expect(vscodeStub._test.shownDocuments.at(-1)).toMatchObject({ uri: 'file:///c/checked/sub/b.puml', line: 0 });
        expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([SUMMARY]);

        // A file whose diagrams moved since they were checked is gone to as well, with a word that the line may be another.
        const createQuickPick = vscodeStub.window.createQuickPick;
        vscodeStub.window.createQuickPick = () => {
          const pick = createQuickPick();
          const show = pick.show;
          pick.show = () => {
            vscodeStub._test.writtenFiles.set('file:///c/checked/a.md', `# Moved\n\n${files['file:///c/checked/a.md']}`);
            show();
          };
          return pick;
        };
        try {
          await check('file:///c/checked', 'Go to Problem…', '$(error) checked/a.md:12');
        } finally {
          vscodeStub.window.createQuickPick = createQuickPick;
        }
        expect(vscodeStub._test.shownDocuments.at(-1)).toMatchObject({ uri: 'file:///c/checked/a.md', line: 11 });
        expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
          'checked/a.md changed after its diagrams were checked, so the problem may be on another line now. Check the folder again.'
        );

        // So is one that is no longer there, which cannot be shown.
        const shownBefore = vscodeStub._test.shownDocuments.length;
        vscodeStub.window.createQuickPick = () => {
          const pick = createQuickPick();
          const show = pick.show;
          pick.show = () => {
            vscodeStub._test.writtenFiles.delete('file:///c/checked/sub/b.puml');
            show();
          };
          return pick;
        };
        try {
          await check('file:///c/checked', 'Go to Problem…', '$(warning) checked/sub/b.puml:1');
        } finally {
          vscodeStub.window.createQuickPick = createQuickPick;
        }
        expect(vscodeStub._test.shownDocuments).toHaveLength(shownBefore);
        expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
          'checked/sub/b.puml changed after its diagrams were checked, so the problem may be on another line now. Check the folder again.'
        );
      });
    });

    it('says where in an included file an error is, after the line that includes it', async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-folder-check-')));
      const folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = `${vscodeStub.Uri.file(root).toString()}/`;
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString() === under.slice(0, -1) || uri.toString().startsWith(under) ? folder : folderOf(uri));
      // The included file is on disk, where the engine's includes are read; the document, where VS Code's files are.
      await mkdir(join(root, 'parts'));
      await writeFile(join(root, 'parts', 'faulty.puml'), "' shared\n\nCarol -> Dave\nthis is ~~ not valid\n");
      const uri = `${under}doc.md`;
      vscodeStub._test.writtenFiles.set(uri, fence('', '@startuml', 'Alice -> Bob', '!include parts/faulty.puml', '@enduml'));
      try {
        const { logged } = await check(under.slice(0, -1));

        expect(logged).toHaveLength(3);
        expect(logged[1]).toBe(
          `info: ${vscodeStub.Uri.parse(uri).fsPath}(4): Error: ${SYNTAX} (parts/faulty.puml, line 4) [PLLOCAL-SYN001] ` +
            `${join(root, 'parts', 'faulty.puml')}(4): ${SYNTAX}`
        );
        expect(logged[2]).toMatch(/^info: Diagrams checked in .+: 1 · With errors: 1$/);

        // Only the file delivered to the two drawings is a dependency.
        await writeFile(join(root, 'parts', 'shared.iuml'), 'participant Alice\n');
        vscodeStub._test.writtenFiles.set(uri, [
          fence('first', '@startuml', '!include parts/shared.iuml', 'Alice -> Bob', '@enduml'),
          fence('other', '@startuml', '!if 0', '!include parts/shared.iuml', '!endif', 'A -> B', '@enduml'),
          fence('last', '@startuml', '!include parts/shared.iuml', '!include parts/missing.iuml', 'Alice -> Bob', '@enduml'),
        ].join('\n'));
        const { shown } = await check(under.slice(0, -1), 'Diagrams by Include…');
        expect(shown).toHaveLength(1);
        expect(shown[0]?.labels).toEqual([expect.stringContaining('shared.iuml'), expect.stringContaining('shared.iuml')]);
        const label = shown[0]?.labels[0];
        const editor = makeEditor(uri, vscodeStub._test.writtenFiles.get(uri)!, 1);
        vscodeStub._test.openDocument(editor.document);
        const createQuickPick = vscodeStub.window.createQuickPick;
        try {
          await check(under.slice(0, -1), 'Diagrams by Include…', label);
          expect(vscodeStub._test.shownDocuments.at(-1)).toMatchObject({ uri, line: 0 });
          const count = vscodeStub._test.shownDocuments.length;
          vscodeStub.window.createQuickPick = () => {
            const pick = createQuickPick();
            const show = pick.show;
            pick.show = () => {
              writeFileSync(join(root, 'parts', 'shared.iuml'), 'participant Carol\n');
              show();
            };
            return pick;
          };
          await check(under.slice(0, -1), 'Diagrams by Include…', label);
          expect(vscodeStub._test.shownDocuments).toHaveLength(count);
          expect(vscodeStub._test.notifications.warn.at(-1)).toContain('The diagram or its included files changed.');
        } finally {
          vscodeStub.window.createQuickPick = createQuickPick;
          vscodeStub._test.closeDocument(editor.document);
        }
      } finally {
        vscodeStub._test.writtenFiles.delete(uri);
        vscodeStub.workspace.getWorkspaceFolder = folderOf;
        await rm(root, { recursive: true, force: true });
      }
    });

    it('groups the same problem with a link to its first occurrence', async () => {
      const path = 'file:///c/repeated/diagrams.md';
      const page = fence('', '@startuml', 'A -> B', 'newpage', 'B -> A', '@enduml');
      vscodeStub._test.writtenFiles.set(path, [page, page].join('\n\n'));
      try {
        const { logged } = await check('file:///c/repeated');
        expect(logged.find((line) => line.includes('2 occurrences'))).toContain('diagrams.md(4)');
        expect(logged.filter((line) => line.includes('[PLLOCAL-CAP001]')).length).toBeGreaterThanOrEqual(2);
      } finally {
        vscodeStub._test.writtenFiles.delete(path);
      }
    });

    it('says so when it finds no problems, and when there is nothing to check', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/clean/a.md', fence('', '@startuml', 'A -> B', '@enduml'));
      vscodeStub._test.writtenFiles.set('file:///c/clean/b.puml', '@startuml\nC -> D\n@enduml');
      vscodeStub._test.writtenFiles.set('file:///c/prose/readme.md', '# Nothing to draw');
      try {
        const clean = await check('file:///c/clean');
        expect(clean.logged).toEqual(['info: Diagrams checked in clean: 2 · No problems found']);
        expect(vscodeStub._test.notifications.info.at(-1)).toBe('Diagrams checked in clean: 2 · No problems found');
        expect(clean.shown).toEqual([]);

        const prose = await check('file:///c/prose');
        expect(prose.logged).toEqual([]);
        expect(vscodeStub._test.notifications.info.at(-1)).toBe('No diagrams to check in prose.');
      } finally {
        for (const uri of ['file:///c/clean/a.md', 'file:///c/clean/b.puml', 'file:///c/prose/readme.md']) {
          vscodeStub._test.writtenFiles.delete(uri);
        }
      }
    });

    it('checks the rest of a folder when a file or a folder in it cannot be read, and says which', async () => {
      const { readFile, readDirectory } = vscodeStub.workspace.fs;
      const refused = (uri: { toString(): string }): boolean => /\/(b\.md|locked)$/.test(uri.toString());
      vscodeStub.workspace.fs.readFile = (uri) => (refused(uri) ? Promise.reject(new Error('EACCES: permission denied')) : readFile(uri));
      vscodeStub.workspace.fs.readDirectory = (uri) => (refused(uri) ? Promise.reject(new Error('EACCES: permission denied')) : readDirectory(uri));
      const uris = ['file:///c/checkpart/a.md', 'file:///c/checkpart/b.md', 'file:///c/checkpart/locked/c.md', 'file:///c/checkunread/b.md'];
      for (const uri of uris) {
        vscodeStub._test.writtenFiles.set(uri, fence('', '@startuml', 'A -> B', '@enduml'));
      }
      const warnings = vscodeStub._test.notifications.warn.length;
      try {
        const { logged } = await check('file:///c/checkpart');
        const partly = 'Diagrams checked in checkpart: 1 · No problems found · Unreadable files: 1 · Unreadable folders: 1';
        expect(logged).toEqual([
          'warn: checkpart/locked could not be read: EACCES: permission denied',
          'warn: checkpart/b.md could not be read: EACCES: permission denied',
          `info: ${partly}`,
        ]);
        // With nothing else to check, that is what is said.
        await check('file:///c/checkunread');
        expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([partly, 'Diagrams checked in checkunread: 0 · Unreadable files: 1']);

        // The images of the rest are checked too.
        const logs = vscodeStub._test.logs.length;
        await vscodeStub._test.registeredCommands.get('plantumlLocal.checkFolderExportFreshness')?.(vscodeStub.Uri.parse('file:///c/checkpart'));
        const said = vscodeStub._test.logs.slice(logs).map((line) => line.replace(/ \{"application":.*\}$/, ''));
        expect(said).toContain('info: Could not read checkpart/b.md. Its images were not checked.');
        expect(said).toContain('warn: checkpart/locked could not be read: EACCES: permission denied');
        expect(vscodeStub._test.notifications.warn.at(-1)).toMatch(/^checkpart · .* · Unreadable files: 1 · Unreadable folders: 1$/);
      } finally {
        vscodeStub.workspace.fs.readFile = readFile;
        vscodeStub.workspace.fs.readDirectory = readDirectory;
        for (const uri of uris) {
          vscodeStub._test.writtenFiles.delete(uri);
        }
      }
    });

    it('asks for no further diagram once cancelled, and says how many were not checked', async () => {
      const uri = 'file:///c/long/a.md';
      vscodeStub._test.writtenFiles.set(
        uri,
        [1, 2, 3, 4].map((index) => fence('', '@startuml', `A -> B : ${String(index)}`, ...(index === 2 ? ['this is not valid ;;; [[['] : []), '@enduml')).join('\n\n')
      );
      const withProgress = vscodeStub.window.withProgress;
      // Cancelled when the check says it is at its second diagram: that one is drawn, the two after it are not.
      vscodeStub.window.withProgress = async (options, task) => {
        if ((options as { title?: string }).title !== 'Checking diagrams…') {
          return withProgress(options, task);
        }
        const listeners: (() => void)[] = [];
        let reports = 0;
        const token = {
          isCancellationRequested: false,
          onCancellationRequested: (listener?: () => void) => {
            if (listener !== undefined) {
              listeners.push(listener);
            }
            return { dispose: () => undefined };
          },
        };
        return await task(
          {
            report: () => {
              if (++reports === 2) {
                token.isCancellationRequested = true;
                for (const listener of listeners) {
                  listener();
                }
              }
            },
          },
          token
        );
      };
      try {
        const { logged } = await check('file:///c/long');

        expect(logged).toEqual([
          'info: Problems of the diagrams in long:',
          `info: /c/long/a.md(10): Error: ${SYNTAX} [PLLOCAL-SYN001]`,
          'info: Diagrams checked in long: 2 · With errors: 1 · Not checked because the check was stopped: 2',
        ]);
        expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
          'Diagrams checked in long: 2 · With errors: 1 · Not checked because the check was stopped: 2'
        );
      } finally {
        vscodeStub.window.withProgress = withProgress;
        vscodeStub._test.writtenFiles.delete(uri);
      }
    });

    it('checks no part of a folder as if it were the whole, and offers to choose another', async () => {
      const crowded = Array.from({ length: 501 }, (_, index) => `file:///c/crowd/doc-${String(index).padStart(3, '0')}.md`);
      const blocks = (count: number): string => Array.from({ length: count }, () => fence('', '@startuml', 'A -> B', '@enduml')).join('\n\n');
      const many = ['file:///c/lots/a.md', 'file:///c/lots/b.md'];
      const calls = vscodeStub._test.commandCalls.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      try {
        for (const file of crowded) {
          vscodeStub._test.writtenFiles.set(file, '# Doc');
        }
        vscodeStub._test.writtenFiles.set(many[0]!, blocks(1000));
        vscodeStub._test.writtenFiles.set(many[1]!, blocks(1));

        const { logged } = await check('file:///c/crowd', 'Choose Folder…');
        // Without a folder, the command asks for one.
        const chosen = (): boolean =>
          vscodeStub._test.commandCalls.slice(calls).some((call) => call.id === 'plantumlLocal.checkFolderDiagrams' && call.args.length === 0);
        expect(await waitFor(chosen, 5000)).toBe(true);
        expect(logged).toEqual([]);
        // Diagrams without a name count: 1001 of them are too many.
        expect((await check('file:///c/lots')).logged).toEqual([]);
      } finally {
        for (const file of [...crowded, ...many]) {
          vscodeStub._test.writtenFiles.delete(file);
        }
      }
      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
        'crowd has more than 500 Markdown and PlantUML files, too many to check at once. Choose a smaller folder.',
        'lots has more than 1000 diagrams, too many to check at once. Choose a smaller folder.',
      ]);
    });

    it('checks nothing in Restricted Mode, outside the workspace, or with no folder picked', async () => {
      vscodeStub._test.writtenFiles.set('file:///c/guarded/a.md', fence('', '@startuml', 'this is not valid ;;; [[[', '@enduml'));
      const calls = vscodeStub._test.commandCalls.length;
      const warnings = vscodeStub._test.notifications.warn.length;
      vscodeStub.workspace.isTrusted = false;
      try {
        expect((await check('file:///c/guarded', 'Manage Workspace Trust')).logged).toEqual([]);
      } finally {
        vscodeStub.workspace.isTrusted = true;
        vscodeStub._test.writtenFiles.delete('file:///c/guarded/a.md');
      }
      expect((await check('file:///elsewhere/docs')).logged).toEqual([]);
      // No folder passed, and none picked.
      expect((await check()).logged).toEqual([]);

      expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
        'Checking the diagrams of a folder is unavailable in Restricted Mode. Trust this workspace to check them.',
        'Select a folder within the current workspace.',
      ]);
      expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).toContain('workbench.trust.manage');
    });
  });
});
