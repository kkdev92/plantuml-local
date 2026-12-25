import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeEditor, vscodeStub } from './helpers/extension-harness';
import type { WebviewPanelStub } from './helpers/vscode-stub';

describe('viewer (dist)', () => {
  const FLOWS = [
    '@startuml(id=orders)',
    'Alice -> Bob : orders',
    '@enduml',
    '',
    '@startuml',
    'Carol -> Dave : second',
    '@enduml',
  ].join('\n');
  const posted = (panel: WebviewPanelStub, type: string): { type: string; svg?: string; targetToken?: number; listRevision?: number }[] =>
    (panel.webview.posted as { type: string; svg?: string; targetToken?: number; listRevision?: number }[]).filter((message) => message.type === type);
  const waitFor = async (check: () => boolean): Promise<void> => {
    for (let waited = 0; waited < 30_000; waited += 50) {
      if (check()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('timed out');
  };
  const run = async (id: string): Promise<void> => {
    await vscodeStub._test.registeredCommands.get(id)?.();
  };

  it('opens a panel for the file, showing the diagram under the cursor once the page runs', async () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/view/flows.puml', FLOWS, 5, { languageId: 'plantuml' }));
    const before = vscodeStub._test.webviewPanels.length;

    await run('plantumlLocal.openPreviewToSide');

    const panel = vscodeStub._test.webviewPanels[before];
    expect(panel).toMatchObject({ viewType: 'plantumlLocal.viewer', title: 'Preview: flows.puml' });
    expect(panel?.column).toBe(vscodeStub.ViewColumn.Beside);
    expect(panel?.webview.options).toMatchObject({ enableScripts: true, enableForms: false });
    // The extension's own media/viewer, and nothing else.
    expect(panel?.webview.options.localResourceRoots?.map(String)).toEqual([
      expect.stringMatching(/^file:\/\/\/.*\/media\/viewer$/),
    ]);
    expect(String(panel?.webview.options.localResourceRoots?.[0])).not.toContain('/dist');
    // Scripts run only with the page's nonce, and the drawing comes in as a
    // Blob URL image.
    // The attribute is HTML-escaped, as an attribute value has to be.
    const csp = (/Content-Security-Policy" content="([^"]*)"/.exec(panel?.webview.html ?? '')?.[1] ?? '')
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, '&');
    expect(csp).toMatch(/default-src 'none'/);
    expect(csp).toMatch(/script-src 'nonce-[^' ]+'(;|$)/);
    expect(csp).toMatch(/img-src [^;]*blob:/);
    expect(panel?.webview.html).toContain('/media/viewer/viewer.js');
    // The page takes its zoom from zoom.js, which runs first.
    const html = panel?.webview.html ?? '';
    expect(html.indexOf('/media/viewer/zoom.js"')).toBeGreaterThan(-1);
    expect(html.indexOf('/media/viewer/zoom.js"')).toBeLessThan(html.indexOf('/media/viewer/viewer.js"'));
    expect(html.indexOf('/media/viewer/find.js"')).toBeGreaterThan(-1);
    expect(html.indexOf('/media/viewer/find.js"')).toBeLessThan(html.indexOf('/media/viewer/viewer.js"'));
    // The zoom toolbar, its buttons named in the display language.
    expect(panel?.webview.html).toContain('<div id="tools" role="toolbar" aria-label="Diagram zoom">');
    for (const label of ['Zoom Out', 'Zoom In', 'Fit to Window', 'Actual Size', 'Zoom to Area']) {
      expect(panel?.webview.html).toContain(`aria-label="${label}"`);
    }
    // Read out as they change: not the status line or the zoom, but the two
    // regions the page tells a screen reader through.
    expect(panel?.webview.html).toContain('<span id="status"></span>');
    expect(panel?.webview.html).toContain('<span id="zoom" data-spoken="Zoom {0}"></span>');
    expect(panel?.webview.html).toContain('<div id="announcer"><div role="status"></div><div role="status"></div></div>');
    // Nothing is sent before the page says it runs.
    expect(panel?.webview.posted).toEqual([]);

    panel?.receive({ type: 'ready' });
    await waitFor(() => (panel === undefined ? false : posted(panel, 'status').length > 1));
    expect(posted(panel!, 'diagrams')[0]).toMatchObject({
      type: 'diagrams',
      items: ['orders (line 1)', 'Diagram 2 (line 5)'],
      selected: 1,
      // The second diagram has no name: a restart could not tell which it was.
      keep: { uri: 'file:///c/view/flows.puml', name: null },
    });
    expect(posted(panel!, 'render')[0]?.svg).toContain('second');
    // What the page keeps the zoom of this diagram by, and what a screen
    // reader calls it, as it has neither a title nor a name.
    expect(posted(panel!, 'render')[0]).toMatchObject({ key: expect.any(String), label: 'Diagram 2 of flows' });
    // A screen reader is told it is drawn, not that it is being drawn.
    expect(posted(panel!, 'status')).toMatchObject([
      { type: 'status', text: 'Rendering diagram…', error: false, clear: false, spoken: null },
      { type: 'status', text: '', error: false, clear: false, spoken: 'Rendered Diagram 2 of flows.' },
    ]);
  });

  it('keeps the minimap setting within its panel without reading or rendering a diagram', async () => {
    const editor = makeEditor('file:///c/minimap/one.puml', FLOWS, 0, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    expect(posted(panel, 'minimapState')).toEqual([{ type: 'minimapState', enabled: false }]);
    const reads = vi.spyOn(editor.document, 'getText');
    panel.receive({ type: 'setMinimap', enabled: true });
    for (const value of ['false', 0, null]) {
      panel.receive({ type: 'setMinimap', enabled: value });
    }
    expect(reads).not.toHaveBeenCalled();
    expect(posted(panel, 'render')).toHaveLength(1);
    reads.mockRestore();
    panel.receive({ type: 'ready' });
    expect(posted(panel, 'minimapState').at(-1)).toEqual({ type: 'minimapState', enabled: true });
    panel.dispose();
  });

  it('names the diagram by the title the engine draws', async () => {
    const source = ['@startuml', 'title <u>Order</u> flow', 'Alice -> Bob', '@enduml'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/viewtitle/orders.puml', source, 1, { languageId: 'plantuml' }));
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreviewToSide');
    const panel = vscodeStub._test.webviewPanels[before]!;

    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'status').length > 1);

    // As drawn, without the markup of the source.
    expect(posted(panel, 'render')[0]).toMatchObject({ key: expect.any(String), label: 'Order flow' });
    expect(posted(panel, 'status').at(-1)).toMatchObject({ spoken: 'Rendered Order flow.' });
  });

  it('runs Export Diagram as PNG for the diagram shown when its PNG button is pressed', async () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/viewpng/flows.puml', FLOWS, 5, { languageId: 'plantuml' }));
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreviewToSide');
    const panel = vscodeStub._test.webviewPanels[before]!;
    expect(panel.webview.html).toContain(
      '<button id="export-png" type="button" aria-label="Export Diagram as PNG" title="Export Diagram as PNG">PNG</button>'
    );
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const prompts = vscodeStub._test.inputBoxPrompts.length;
    panel.receive({ type: 'exportPng', targetToken: posted(panel, 'render')[0]?.targetToken });
    await waitFor(() => vscodeStub._test.inputBoxPrompts.length > prompts);
    expect(vscodeStub._test.inputBoxPrompts.at(-1)).toBe('File name for the exported PNG (without .png)');
  });

  it('runs Copy Diagram as SVG Text for the diagram shown when its Copy SVG button is pressed', async () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/viewsvg/flows.puml', FLOWS, 5, { languageId: 'plantuml' }));
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreviewToSide');
    const panel = vscodeStub._test.webviewPanels[before]!;
    expect(panel.webview.html).toContain(
      '<button id="copy-svg" type="button" aria-label="Copy Diagram as SVG Text" title="Copy Diagram as SVG Text">Copy SVG</button>'
    );
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const writes = vscodeStub._test.clipboardWrites;
    const count = writes.length;
    panel.receive({ type: 'copySvg', targetToken: posted(panel, 'render')[0]?.targetToken });
    await waitFor(() => writes.length > count);
    expect(writes.at(-1)).toContain('second');
  });

  it('rechecks identity after reopening a closed document before accepting a copy', async () => {
    const other = FLOWS.replace('Alice -> Bob : orders', 'Alice -> Bob : reopened');
    for (const { name, line, text, copied } of [
      { name: 'named', line: 1, text: other, copied: 'reopened' },
      // Without an ID, known by its text.
      { name: 'unnamed', line: 5, text: other, copied: 'second' },
      { name: 'gone', line: 5, text: other.slice(0, other.indexOf('@startuml', 1)), copied: null },
    ]) {
      const uri = `file:///c/reopened/${name}.puml`;
      const editor = makeEditor(uri, FLOWS, line, { languageId: 'plantuml' });
      vscodeStub._test.setActiveEditor(editor);
      const before = vscodeStub._test.webviewPanels.length;
      await run('plantumlLocal.openPreview');
      const panel = vscodeStub._test.webviewPanels[before]!;
      panel.receive({ type: 'ready' });
      await waitFor(() => posted(panel, 'render').length === 1);
      const { targetToken } = posted(panel, 'render')[0]!;
      vscodeStub._test.setActiveEditor(undefined);
      const next = makeEditor(uri, text, 0, { languageId: 'plantuml' });
      let resume!: () => void;
      const reopen = vi.spyOn(vscodeStub.workspace, 'openTextDocument').mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { resume = resolve; });
        vscodeStub._test.openDocument(next.document);
        return next.document;
      });
      try {
        panel.receive({ type: 'copyPng', targetToken, id: 1 });
        expect(reopen).toHaveBeenCalledTimes(1);
        resume();
        const type = copied === null ? 'copyFailed' : 'copy';
        await waitFor(() => posted(panel, type).length === 1);
        if (copied !== null) {
          expect(posted(panel, type)[0]?.svg).toContain(copied);
        } else {
          expect(posted(panel, 'diagrams').at(-1)).toMatchObject({ selected: -1 });
        }
      } finally {
        reopen.mockRestore();
        panel.dispose();
        vscodeStub._test.closeDocument(next.document);
      }
    }
  });

  it('holds the accepted diagram for SVG copy and PNG export when an earlier diagram is deleted', async () => {
    const first = '@startuml\nA -> B : first\n@enduml\n';
    const middle = '@startuml(id=middle)\nA -> B : accepted-middle\n@enduml\n';
    const rest = '@startuml\nA -> B : wrong-last\n@enduml';
    const editor = makeEditor('file:///c/viewrace/diagrams.puml', first + middle + rest, 4, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const panels = vscodeStub._test.webviewPanels;
    const before = panels.length;
    await run('plantumlLocal.openPreview');
    const panel = panels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length === 1);
    const { targetToken } = posted(panel, 'render')[0]!;
    const writes = vscodeStub._test.clipboardWrites;
    const count = writes.length;
    panel.receive({ type: 'copySvg', targetToken });
    panel.receive({ type: 'exportPng', targetToken });
    editor.document.setText(middle.replace('accepted-middle', 'edited-middle') + rest);
    editor.document.version++;
    vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: 0, rangeLength: first.length, text: '' },
      { rangeOffset: middle.indexOf('accepted'), rangeLength: 8, text: 'edited' }]);
    await waitFor(() => writes.length > count && panels.length > before + 1);
    expect(writes.at(-1)).toContain('accepted-middle');
    const conversion = panels[before + 1]!;
    conversion.receive({ type: 'ready' });
    await waitFor(() => posted(conversion, 'draw').length > 0);
    expect(posted(conversion, 'draw')[0]?.svg).toContain('accepted-middle');
    conversion.dispose();
  });

  it('answers the Copy button with what the PNG button would export, or why there is none', async () => {
    const editor = makeEditor('file:///c/viewcopy/flows.puml', FLOWS, 5, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreviewToSide');
    const panel = vscodeStub._test.webviewPanels[before]!;
    expect(panel.webview.html).toContain('<button id="copy-png" type="button" aria-label="Copy Diagram as PNG" title="Copy Diagram as PNG"');
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    type Answer = { type: string; id?: number; svg?: string; width?: number; height?: number; background?: string; message?: string };
    const answers = (): Answer[] =>
      (panel.webview.posted as Answer[]).filter((message) => message.type === 'copy' || message.type === 'copyFailed');

    panel.receive({ type: 'copyPng', targetToken: posted(panel, 'render').at(-1)?.targetToken, id: 1 });
    await waitFor(() => answers().length > 0);
    const copy = answers()[0];
    // The diagram shown, in the light palette of exports with its
    // background, at the PNG scale: twice its size by default.
    expect(copy).toMatchObject({ type: 'copy', id: 1, background: '#FFFFFF' });
    expect(copy?.svg).toContain('second');
    expect(copy?.svg).toContain('fill="#FFFFFF"');
    const open = /^<svg[^>]*>/.exec(copy?.svg ?? '')?.[0] ?? '';
    const width = Number(/\swidth="([\d.]+)"/.exec(open)?.[1]);
    const height = Number(/\sheight="([\d.]+)"/.exec(open)?.[1]);
    expect(width).toBeGreaterThan(0);
    expect(copy).toMatchObject({ width: Math.ceil(width * 2), height: Math.ceil(height * 2) });

    // The palette and scale set for the file's folder.
    vscodeStub._test.setConfiguration('exportPngScale', 1, 'file:///c/viewcopy');
    vscodeStub._test.setConfiguration('exportTheme', 'dark', 'file:///c/viewcopy');
    try {
      panel.receive({ type: 'copyPng', targetToken: posted(panel, 'render').at(-1)?.targetToken, id: 2 });
      await waitFor(() => answers().length > 1);
      expect(answers()[1]).toMatchObject({ type: 'copy', id: 2, width: Math.ceil(width), background: '#1b1b1b' });
    } finally {
      vscodeStub._test.setConfiguration('exportPngScale', undefined, 'file:///c/viewcopy');
      vscodeStub._test.setConfiguration('exportTheme', undefined, 'file:///c/viewcopy');
    }

    // A diagram the engine draws as an error is not copied.
    editor.document.setText(FLOWS.replace('Carol -> Dave : second', 'this is not valid ;;; [[['));
    editor.document.version++;
    vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: FLOWS.indexOf('Carol'), rangeLength: 'Carol -> Dave : second'.length, text: 'this is not valid ;;; [[[' }]);
    panel.receive({ type: 'copyPng', targetToken: posted(panel, 'render').at(-1)?.targetToken, id: 3 });
    await waitFor(() => answers().length > 2);
    expect(answers()[2]).toMatchObject({ type: 'copyFailed', id: 3, message: expect.stringMatching(/^PlantUML error on line 6: /) as unknown });
  });

  it('keeps one panel per file and draws the diagram it is asked for', async () => {
    const editor = makeEditor('file:///c/view/flows.puml', FLOWS, 1, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const panels = vscodeStub._test.webviewPanels.length;
    const panel = vscodeStub._test.webviewPanels.find((candidate) => candidate.title === 'Preview: flows.puml');
    const revealed = panel?.revealed ?? 0;

    await run('plantumlLocal.openPreview');

    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    expect(panel?.revealed).toBe(revealed + 1);
    await waitFor(() => posted(panel!, 'render').some((message) => message.svg?.includes('orders') === true));

    panel?.receive({ type: 'select', listRevision: posted(panel, 'diagrams').at(-1)?.listRevision, index: 1 });
    const count = posted(panel!, 'render').length;
    await waitFor(() => posted(panel!, 'render').length > count);
    expect(posted(panel!, 'render').at(-1)?.svg).toContain('second');
  });

  it('has the viewer its context menu was opened on do what the menu chose, and no other', async () => {
    const before = vscodeStub._test.webviewPanels.length;
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/menu/one.puml', FLOWS, 1, { languageId: 'plantuml' }));
    await run('plantumlLocal.openPreviewToSide');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/menu/two.puml', FLOWS, 1, { languageId: 'plantuml' }));
    await run('plantumlLocal.openPreviewToSide');
    const [one, two] = vscodeStub._test.webviewPanels.slice(before);
    const command = (id: string): ((...args: unknown[]) => unknown) => vscodeStub._test.registeredCommands.get(id)!;
    // What VS Code passes: what the page set where the menu was opened, and the view type.
    const context = { 'plantumlLocal.viewerUri': 'file:///c/menu/two.puml', webview: 'plantumlLocal.viewer' };
    const items = [
      ['plantumlLocal.zoomToArea', 'zoomToArea'],
      ['plantumlLocal.fitToWidth', 'fitWidth'],
      ['plantumlLocal.scrollToTop', 'top'],
      ['plantumlLocal.scrollToBottom', 'bottom'],
      ['plantumlLocal.scrollToLeftEdge', 'left'],
      ['plantumlLocal.scrollToRightEdge', 'right'],
      ['plantumlLocal.scrollToCentre', 'centre'],
    ] as const;

    for (const [id] of items) {
      await command(id)(context);
    }

    expect(posted(two!, 'act')).toEqual(items.map(([, action]) => ({ type: 'act', action })));
    expect(posted(one!, 'act')).toEqual([]);

    // A context that names no open viewer, or none, does nothing.
    for (const arg of [
      undefined,
      null,
      'file:///c/menu/two.puml',
      {},
      { 'plantumlLocal.viewerUri': 'file:///c/menu/three.puml' },
      { 'plantumlLocal.viewerUri': 42 },
      { uri: 'file:///c/menu/two.puml' },
    ]) {
      await command('plantumlLocal.scrollToTop')(arg);
    }
    expect(posted(two!, 'act')).toHaveLength(items.length);
    expect(posted(one!, 'act')).toEqual([]);
  });

  describe('the source of the diagram shown', () => {
    const goToSource = (...args: unknown[]): unknown => vscodeStub._test.registeredCommands.get('plantumlLocal.goToDiagramSource')!(...args);
    const shownSince = (count: number): { uri: string; line: number | undefined; column?: number }[] => vscodeStub._test.shownDocuments.slice(count);
    const kept: unknown[] = [];
    /** Takes a document out of those kept open, as when its file is gone and its editor closed. */
    const close = (document: unknown): void => {
      const documents: unknown[] = vscodeStub._test.openDocuments;
      if (documents.includes(document)) {
        documents.splice(documents.indexOf(document), 1);
      }
    };
    afterEach(() => {
      kept.splice(0).forEach(close);
    });
    /**
     * Opens the viewer of a new file with the cursor in its second diagram, and
     * has its page run. The document stays open when another editor is shown.
     */
    const openSecond = async (path: string, isUntitled = false): Promise<{ panel: WebviewPanelStub; editor: ReturnType<typeof makeEditor> }> => {
      const before = vscodeStub._test.webviewPanels.length;
      const editor = makeEditor(path, FLOWS, 5, { languageId: 'plantuml', isUntitled });
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.openDocuments.push(editor.document);
      kept.push(editor.document);
      await run('plantumlLocal.openPreviewToSide');
      const panel = vscodeStub._test.webviewPanels[before]!;
      panel.receive({ type: 'ready' });
      await waitFor(() => posted(panel, 'render').length > 0);
      return { panel, editor };
    };
    const tabsOf = (column: number, ...uris: string[]): { viewColumn: number; tabs: { input: unknown }[] } => ({
      viewColumn: column,
      tabs: uris.map((uri) => ({ input: new vscodeStub.TabInputText(vscodeStub.Uri.parse(uri)) })),
    });

    it('goes to the line the diagram starts on, in the group that has the file open', async () => {
      const { panel } = await openSecond('file:///c/source/tabbed.puml');
      const shown = vscodeStub._test.shownDocuments.length;
      vscodeStub._test.tabGroups.splice(0, Infinity, tabsOf(1, 'file:///c/source/other.puml'), tabsOf(3, 'file:///c/source/tabbed.puml'));
      try {
        // As the panel's context menu runs it: with what the page set there.
        await goToSource({ 'plantumlLocal.viewerUri': 'file:///c/source/tabbed.puml', webview: 'plantumlLocal.viewer' });
        // The second diagram starts on the fifth line.
        expect(shownSince(shown)).toEqual([{ uri: 'file:///c/source/tabbed.puml', line: 4, column: 3 }]);

        // The page picks the first diagram: its line, without waiting for it to be drawn.
        panel.receive({ type: 'select', listRevision: posted(panel, 'diagrams').at(-1)?.listRevision, index: 0 });
        await goToSource({ 'plantumlLocal.viewerUri': 'file:///c/source/tabbed.puml' });
        expect(shownSince(shown).at(-1)).toEqual({ uri: 'file:///c/source/tabbed.puml', line: 0, column: 3 });
      } finally {
        vscodeStub._test.tabGroups.length = 0;
      }
    });

    it('opens the file in the group before the panel, or beside a panel in the first group, when no group has it', async () => {
      const { panel } = await openSecond('file:///c/source/closed.puml');
      const shown = vscodeStub._test.shownDocuments.length;

      // The panel is in the second group, as one opened to the side is.
      expect(panel.viewColumn).toBe(2);
      await goToSource({ 'plantumlLocal.viewerUri': 'file:///c/source/closed.puml' });
      panel.viewColumn = 1;
      await goToSource({ 'plantumlLocal.viewerUri': 'file:///c/source/closed.puml' });

      expect(shownSince(shown)).toEqual([
        { uri: 'file:///c/source/closed.puml', line: 4, column: 1 },
        { uri: 'file:///c/source/closed.puml', line: 4, column: vscodeStub.ViewColumn.Beside },
      ]);
    });

    it('acts on the active panel when it is run with no panel named, and on none for a name no panel has', async () => {
      const { panel: first } = await openSecond('file:///c/source/first.puml');
      const { panel: second } = await openSecond('file:///c/source/second.puml');
      const shown = vscodeStub._test.shownDocuments.length;
      expect([first.active, second.active]).toEqual([false, true]);

      // As the Command Palette runs it.
      await goToSource();
      expect(shownSince(shown)).toEqual([{ uri: 'file:///c/source/second.puml', line: 4, column: 1 }]);
      first.active = true;
      second.active = false;
      await goToSource();
      expect(shownSince(shown).at(-1)).toMatchObject({ uri: 'file:///c/source/first.puml', line: 4 });

      // What the page set is no more trusted than the page: a file with no panel, or a line, moves nothing.
      const moved = vscodeStub._test.shownDocuments.length;
      for (const arg of [
        { 'plantumlLocal.viewerUri': 'file:///c/source/none.puml' },
        { 'plantumlLocal.viewerUri': 42 },
        { 'plantumlLocal.viewerUri': 'file:///c/source/none.puml', line: 1, uri: 'file:///c/source/second.puml' },
      ]) {
        await goToSource(arg);
      }
      expect(vscodeStub._test.shownDocuments).toHaveLength(moved);
      // With no panel active, there is none to act on.
      first.active = false;
      await goToSource();
      expect(vscodeStub._test.shownDocuments).toHaveLength(moved);
    });

    it('follows the diagram as the file changes, and shows the file without a line once the diagram cannot be told', async () => {
      const { editor } = await openSecond('file:///c/source/edited.puml');
      const shown = vscodeStub._test.shownDocuments.length;
      const context = { 'plantumlLocal.viewerUri': 'file:///c/source/edited.puml' };

      // Two lines typed above: the diagram, which has no id, is followed to where it starts now.
      const above = "' one\n' two\n";
      editor.document.setText(above + FLOWS);
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: 0, rangeLength: 0, text: above }]);
      await goToSource(context);
      expect(shownSince(shown).at(-1)).toMatchObject({ line: 6 });

      // Changed with no event delivered, to a file that holds no diagram: read
      // again, it is shown where its cursor is.
      editor.document.setText('');
      editor.document.version++;
      await goToSource(context);
      expect(shownSince(shown).at(-1)).toEqual({ uri: 'file:///c/source/edited.puml', line: undefined, column: 1 });
    });

    it('goes to the line in a buffer that was never saved, as the buffer is now', async () => {
      const { editor } = await openSecond('untitled:Untitled-1', true);
      const shown = vscodeStub._test.shownDocuments.length;
      const above = "' typed and not saved\n";
      editor.document.setText(above + FLOWS);
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: 0, rangeLength: 0, text: above }]);

      await goToSource({ 'plantumlLocal.viewerUri': 'untitled:Untitled-1' });

      expect(shownSince(shown)).toEqual([{ uri: 'untitled:Untitled-1', line: 5, column: 1 }]);
    });

    it('says so when the file is no longer there', async () => {
      const { editor } = await openSecond('file:///c/source/gone.puml');
      const shown = vscodeStub._test.shownDocuments.length;
      vscodeStub._test.setActiveEditor(undefined);
      close(editor.document);

      await goToSource({ 'plantumlLocal.viewerUri': 'file:///c/source/gone.puml' });

      expect(vscodeStub._test.shownDocuments).toHaveLength(shown);
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe('gone.puml was not opened: it is no longer there.');
    });
  });

  describe('the line a place of the drawing is written on', () => {
    const CLASSES = ["' orders", '@startuml(id=orders)', 'class Order', 'class Line', 'Order --> Line', '@enduml'].join('\n');
    const CHANGED = 'The file has changed. Check the diagram again.';
    interface Drawn {
      targetToken: number;
      generation: number;
      areas?: { width: number; height: number; boxes: number[] };
    }
    const goToElement = (...args: unknown[]): unknown => vscodeStub._test.registeredCommands.get('plantumlLocal.goToElementSource')!(...args);
    const lastDrawn = (panel: WebviewPanelStub): Drawn => posted(panel, 'render').at(-1) as unknown as Drawn;
    const shownSince = (count: number): (number | undefined)[] => vscodeStub._test.shownDocuments.slice(count).map((shown) => shown.line);
    const warnedSince = (count: number): unknown[] => vscodeStub._test.notifications.warn.slice(count);
    const kept: unknown[] = [];
    afterEach(() => {
      const documents: unknown[] = vscodeStub._test.openDocuments;
      for (const document of kept.splice(0)) {
        if (documents.includes(document)) {
          documents.splice(documents.indexOf(document), 1);
        }
      }
    });
    /** Opens the viewer of a new file of two classes and a link, and has its page run. */
    const open = async (path: string): Promise<{ panel: WebviewPanelStub; editor: ReturnType<typeof makeEditor>; drawn: Drawn; count: number }> => {
      const before = vscodeStub._test.webviewPanels.length;
      const editor = makeEditor(path, CLASSES, 2, { languageId: 'plantuml' });
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.openDocuments.push(editor.document);
      kept.push(editor.document);
      await run('plantumlLocal.openPreviewToSide');
      const panel = vscodeStub._test.webviewPanels[before]!;
      panel.receive({ type: 'ready' });
      await waitFor(() => posted(panel, 'render').length > 0);
      const drawn = lastDrawn(panel);
      return { panel, editor, drawn, count: (drawn.areas?.boxes.length ?? 0) / 4 };
    };
    /** What the panel's context menu passes for the place `area` of the drawing `drawn`. */
    const menu = (path: string, drawn: Drawn, area: number | string): Record<string, unknown> => ({
      'plantumlLocal.viewerUri': path,
      'plantumlLocal.viewerElement': `${String(drawn.targetToken)}:${String(drawn.generation)}:${String(area)}`,
      webview: 'plantumlLocal.viewer',
    });

    it('is shown for the place the page names, clicked or chosen from the context menu', async () => {
      const path = 'file:///c/element/orders.puml';
      const { panel, drawn, count } = await open(path);
      // The page is told rectangles, and nothing of what is drawn in them.
      expect(Object.keys(drawn.areas ?? {}).sort()).toEqual(['boxes', 'height', 'width']);
      expect(count).toBeGreaterThanOrEqual(3);
      const shown = vscodeStub._test.shownDocuments.length;

      // A click with the key held, on each place in turn.
      for (let area = 0; area < count; area++) {
        panel.receive({ type: 'source', targetToken: drawn.targetToken, generation: drawn.generation, area });
        await waitFor(() => shownSince(shown).length === area + 1);
      }
      const clicked = shownSince(shown);
      // The two classes and the link, on the third, fourth and fifth lines of the file.
      expect([...new Set(clicked)].sort()).toEqual([2, 3, 4]);
      expect(vscodeStub._test.shownDocuments.slice(shown).every((document) => document.uri === path)).toBe(true);

      // The context menu, with what the page set where it was opened.
      for (let area = 0; area < count; area++) {
        await goToElement(menu(path, drawn, area));
      }
      expect(shownSince(shown).slice(count)).toEqual(clicked);
    });

    it('is found again in a file that has changed, and said to have changed where it is not', async () => {
      const path = 'file:///c/element/typed.puml';
      const { panel, editor, drawn, count } = await open(path);
      const shown = vscodeStub._test.shownDocuments.length;
      const warned = vscodeStub._test.notifications.warn.length;
      const renders = posted(panel, 'render').length;
      for (let area = 0; area < count; area++) {
        await goToElement(menu(path, drawn, area));
      }
      const before = shownSince(shown);
      const order = before.indexOf(2);
      expect(order).not.toBe(-1);

      // A line typed above the diagram: the same places, a line further down, before it is drawn again.
      const above = "' typed\n";
      editor.document.setText(above + CLASSES);
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: 0, rangeLength: 0, text: above }]);
      for (let area = 0; area < count; area++) {
        await goToElement(menu(path, drawn, area));
      }
      expect(shownSince(shown).slice(count)).toEqual(before.map((line) => (line ?? 0) + 1));
      expect(warnedSince(warned)).toEqual([]);

      // Drawn again: the places are those of the new drawing, and the old ones are of none.
      await waitFor(() => posted(panel, 'render').length > renders);
      const again = lastDrawn(panel);
      expect(again.generation).toBeGreaterThan(drawn.generation);
      const count2 = vscodeStub._test.shownDocuments.length;
      await goToElement(menu(path, drawn, order));
      expect(warnedSince(warned)).toEqual([CHANGED]);
      await goToElement(menu(path, again, order));
      expect(shownSince(count2)).toEqual([3]);

      // The line rewritten: it is not told where what was drawn from it is written now.
      const rewritten = (above + CLASSES).replace('class Order', 'class Purchase');
      editor.document.setText(rewritten);
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: rewritten.indexOf('Purchase'), rangeLength: 5, text: 'Purchase' }]);
      await goToElement(menu(path, again, order));
      expect(warnedSince(warned)).toEqual([CHANGED, CHANGED]);
      expect(shownSince(count2)).toEqual([3]);
    });

    it('does nothing for what is not a place of an open viewer', async () => {
      const path = 'file:///c/element/none.puml';
      const { drawn, count } = await open(path);
      const shown = vscodeStub._test.shownDocuments.length;
      const warned = vscodeStub._test.notifications.warn.length;
      const place = `${String(drawn.targetToken)}:${String(drawn.generation)}:0`;

      for (const context of [
        undefined,
        null,
        place,
        {},
        { 'plantumlLocal.viewerUri': path },
        { 'plantumlLocal.viewerElement': place },
        { 'plantumlLocal.viewerUri': 'file:///c/element/closed.puml', 'plantumlLocal.viewerElement': place },
        { 'plantumlLocal.viewerUri': 42, 'plantumlLocal.viewerElement': place },
        ...[7, '', '1:2', 'x:y:z', `${place}:0`, ` ${place}`, { area: 0 }].map((odd) => ({ 'plantumlLocal.viewerUri': path, 'plantumlLocal.viewerElement': odd })),
      ]) {
        await goToElement(context);
      }
      expect(shownSince(shown)).toEqual([]);
      expect(warnedSince(warned)).toEqual([]);

      // A place the drawing does not have is said, as one of an older drawing is.
      await goToElement(menu(path, drawn, count));
      expect(shownSince(shown)).toEqual([]);
      expect(warnedSince(warned)).toEqual([CHANGED]);
    });
  });

  it('draws the file again once it stops changing', async () => {
    const editor = makeEditor('file:///c/view/edit.puml', FLOWS, 5, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const count = posted(panel, 'render').length;
    editor.document.setText(FLOWS.replace('second', 'edited'));
    editor.document.version++;
    vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: FLOWS.indexOf('second'), rangeLength: 6, text: 'edited' }]);

    await waitFor(() => posted(panel, 'render').length > count);
    expect(posted(panel, 'render').at(-1)?.svg).toContain('edited');
  });

  it('draws the file as it was saved once it is closed without its edits', async () => {
    const editor = makeEditor('file:///c/viewgivenup/edit.puml', FLOWS, 5, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const replace = (from: string, to: string): void => {
      const text = editor.document.getText();
      editor.document.setText(text.replace(from, to));
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: text.indexOf(from), rangeLength: from.length, text: to }]);
    };
    replace('second', 'edited');
    await waitFor(() => posted(panel, 'render').at(-1)?.svg?.includes('edited') === true);

    // Don't Save: VS Code puts back what the file holds, then closes the document.
    replace('edited', 'second');
    vscodeStub._test.setActiveEditor(undefined);
    vscodeStub._test.closeDocument(editor.document);
    Object.defineProperty(editor.document, 'isClosed', { value: true });
    await waitFor(() => posted(panel, 'render').at(-1)?.svg?.includes('second') === true);
    expect(posted(panel, 'render').at(-1)?.svg).not.toContain('edited');
    panel.dispose();
  });

  describe('of a file whose editor was closed', () => {
    /** A viewer of `path` on its second diagram, once the document it was opened from is closed. */
    async function left(path: string): Promise<{ panel: (typeof vscodeStub._test.webviewPanels)[number]; svg: () => string }> {
      const editor = makeEditor(path, FLOWS, 5, { languageId: 'plantuml' });
      vscodeStub._test.openDocument(editor.document);
      vscodeStub._test.setActiveEditor(editor);
      const before = vscodeStub._test.webviewPanels.length;
      await run('plantumlLocal.openPreview');
      const panel = vscodeStub._test.webviewPanels[before]!;
      panel.receive({ type: 'ready' });
      await waitFor(() => posted(panel, 'render').length > 0);
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(editor.document);
      Object.defineProperty(editor.document, 'isClosed', { value: true });
      return { panel, svg: () => posted(panel, 'render').at(-1)?.svg ?? '' };
    }

    it('follows the diagram in the document it is opened in again', async () => {
      const path = 'file:///c/viewagain/edit.puml';
      const { panel, svg } = await left(path);
      expect(svg()).toContain('second');
      const again = makeEditor(path, FLOWS, 5, { languageId: 'plantuml' });
      vscodeStub._test.openDocument(again.document);
      again.document.setText(FLOWS.replace('second', 'edited'));
      again.document.version++;
      vscodeStub._test.changeDocument(again.document, [{ rangeOffset: FLOWS.indexOf('second'), rangeLength: 6, text: 'edited' }]);
      await waitFor(() => svg().includes('edited'));
      expect(posted(panel, 'status').some((message) => /could not be identified/.test(String((message as { text?: string }).text)))).toBe(false);
      vscodeStub._test.closeDocument(again.document);
      panel.dispose();
    });

    it.each(['onChange', 'onSave', 'manual'])('reads the file again once another program has written it, with %s', async (mode) => {
      const folder = `file:///c/viewdisk-${mode}`;
      const path = `${folder}/edit.puml`;
      vscodeStub._test.setConfiguration('preview.updateMode', mode, folder);
      const watched = vscodeStub._test.fileWatchers.length;
      const { panel, svg } = await left(path);
      expect(vscodeStub._test.fileWatchers.length).toBe(watched + 1);
      const watcher = vscodeStub._test.fileWatchers.at(-1)!;
      expect(String((watcher.pattern as unknown as { base: unknown }).base)).toBe(folder);
      const written = makeEditor(path, FLOWS.replace('second', 'rewritten'), 0, { languageId: 'plantuml' });
      const read = vi.spyOn(vscodeStub.workspace, 'openTextDocument').mockImplementation(() => {
        vscodeStub._test.openDocument(written.document);
        return Promise.resolve(written.document);
      });
      try {
        // Another file of the folder is not read.
        watcher.fire('change', makeEditor(`${folder}/other.puml`, '', 0).document.uri);
        watcher.fire('change', written.document.uri);
        if (mode === 'manual') {
          await waitFor(() => /out of date/.test(String((posted(panel, 'status').at(-1) as { text?: string }).text)));
          expect(svg()).toContain('second');
        } else {
          await waitFor(() => svg().includes('rewritten'));
        }
        expect(read).toHaveBeenCalledTimes(1);
      } finally {
        read.mockRestore();
        vscodeStub._test.setConfiguration('preview.updateMode', undefined, folder);
        vscodeStub._test.closeDocument(written.document);
      }
      panel.dispose();
      expect(vscodeStub._test.fileWatchers.length).toBe(watched);
    });
  });

  it('with onSave, draws a file again that another program changed while it is open, as there is nothing to save', async () => {
    const editor = makeEditor('file:///c/viewoutside/edit.puml', FLOWS, 5, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.setConfiguration('preview.updateMode', 'onSave', 'file:///c/viewoutside');
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    try {
      editor.document.setText(FLOWS.replace('second', 'outside'));
      editor.document.version++;
      vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: FLOWS.indexOf('second'), rangeLength: 6, text: 'outside' }], false);
      await waitFor(() => posted(panel, 'render').at(-1)?.svg?.includes('outside') === true);
    } finally {
      vscodeStub._test.setConfiguration('preview.updateMode', undefined, 'file:///c/viewoutside');
      panel.dispose();
    }
  });

  it('keeps the diagram as it was drawn while its source has an error, and shows the error the engine draws once the setting says to', async () => {
    const editor = makeEditor('file:///c/viewkept/edit.puml', FLOWS, 5, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    // The words that mark a diagram kept, in the page from the start, hidden.
    expect(panel.webview.html).toContain('<div id="kept" hidden>Showing the diagram as it was before the error.</div>');
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const renders = (): { svg?: string; kept?: boolean }[] => posted(panel, 'render');
    const statuses = (): { text?: string; error?: boolean; clear?: boolean; spoken?: string | null }[] =>
      posted(panel, 'status') as { text?: string; error?: boolean; clear?: boolean; spoken?: string | null }[];
    const drawn = renders().at(-1)?.svg;
    expect(drawn).toContain('second');
    expect(renders().at(-1)).toMatchObject({ kept: false });
    const count = renders().length;

    // A line the engine cannot read, typed under the message of the second diagram.
    const typed = '\nthis is not valid ;;; [[[';
    const at = FLOWS.indexOf('second') + 'second'.length;
    editor.document.setText(FLOWS.slice(0, at) + typed + FLOWS.slice(at));
    editor.document.version++;
    vscodeStub._test.changeDocument(editor.document, [{ rangeOffset: at, rangeLength: 0, text: typed }]);

    await waitFor(() => renders().length > count && statuses().at(-1)?.error === true);
    expect(renders().at(-1)).toMatchObject({ svg: drawn, kept: true });
    expect(statuses().at(-1)).toMatchObject({
      text: expect.stringMatching(/^PlantUML error on line 7: /),
      clear: false,
      spoken: expect.stringMatching(/^PlantUML error on line 7: .* Showing the diagram as it was before the error\.$/),
    });

    vscodeStub._test.setConfiguration('preview.keepDiagramOnError', false, 'file:///c/viewkept');
    try {
      // The setting changed: every viewer is drawn again, this one as the engine drew it.
      const again = renders().length;
      await waitFor(() => renders().length > again && statuses().at(-1)?.error === true);
      expect(renders().at(-1)).toMatchObject({ kept: false });
      expect(renders().at(-1)?.svg).toContain('Syntax Error?');
      expect(statuses().at(-1)?.spoken).not.toContain('before the error');
    } finally {
      vscodeStub._test.setConfiguration('preview.keepDiagramOnError', undefined, 'file:///c/viewkept');
    }
    panel.dispose();
  });

  it('says why a diagram whose drawing is cut short is not shown, and draws none', async () => {
    const text = ['@startuml', '!include <C4/C4_Container>', 'Person(u, "User")', 'System(s, "Shop")', 'Rel(u, s, "one\\n\\ntwo")', '@enduml'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/viewcut/c4.puml', text, 0, { languageId: 'plantuml' }));
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    try {
      panel.receive({ type: 'ready' });
      const statuses = (): { text?: string; error?: boolean; clear?: boolean }[] =>
        posted(panel, 'status') as { text?: string; error?: boolean; clear?: boolean }[];
      await waitFor(() => statuses().at(-1)?.error === true);
      expect(statuses().at(-1)).toMatchObject({
        text: expect.stringMatching(/^The drawing is cut short at a no-break space \(U\+00A0\), which C4 writes for an empty line in a label\./),
        clear: true,
      });
      expect(posted(panel, 'render')).toEqual([]);
    } finally {
      panel.dispose();
    }
  });

  it('with onSave, says a changed file is not updated, and draws it again once it is saved', async () => {
    const editor = makeEditor('file:///c/viewsave/flows.puml', FLOWS, 1, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreviewToSide');
    const panel = vscodeStub._test.webviewPanels[before]!;
    panel.receive({ type: 'ready' });
    await waitFor(() => posted(panel, 'render').length > 0);
    const statuses = (): { text?: string; error?: boolean; clear?: boolean }[] =>
      posted(panel, 'status') as { text?: string; error?: boolean; clear?: boolean }[];

    vscodeStub._test.setConfiguration('preview.updateMode', 'onSave', 'file:///c/viewsave');
    try {
      // The setting changed: every viewer is drawn again.
      await waitFor(() => posted(panel, 'render').length > 1);
      const count = posted(panel, 'render').length;

      editor.document.setText(FLOWS.replace('Alice -> Bob : orders', 'Alice -> Bob : changed'));
      vscodeStub._test.changeDocument(editor.document);
      await waitFor(() => statuses().at(-1)?.text === 'Preview is out of date. Save the file to refresh it.');
      expect(statuses().at(-1)).toMatchObject({ error: false, clear: false, spoken: 'Preview is out of date. Save the file to refresh it.' });
      // Past the delay a change waits for before drawing: nothing drawn.
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(posted(panel, 'render')).toHaveLength(count);

      // Every edit undone: what is shown is what the file holds.
      editor.document.setText(FLOWS);
      vscodeStub._test.changeDocument(editor.document, [{}], false);
      await waitFor(() => statuses().at(-1)?.text === '');

      editor.document.setText(FLOWS.replace('Alice -> Bob : orders', 'Alice -> Bob : changed'));
      vscodeStub._test.changeDocument(editor.document);
      await waitFor(() => statuses().at(-1)?.text === 'Preview is out of date. Save the file to refresh it.');

      vscodeStub._test.saveDocument(editor.document);
      await waitFor(() => posted(panel, 'render').length > count);
      expect(posted(panel, 'render').at(-1)?.svg).toContain('changed');
    } finally {
      vscodeStub._test.setConfiguration('preview.updateMode', undefined, 'file:///c/viewsave');
    }
  });

  it('asks for a PlantUML file when the editor holds none', async () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/view/doc.md', '# Title', 0));
    const panels = vscodeStub._test.webviewPanels.length;

    await run('plantumlLocal.openPreview');

    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    expect(vscodeStub._test.notifications.warn.at(-1)).toBe('Open a PlantUML file to preview its diagrams.');
  });

  describe('after a restart', () => {
    const restore = async (state: unknown, title = 'Preview: kept.puml'): Promise<WebviewPanelStub> => {
      const panel = vscodeStub._test.restoredPanel('plantumlLocal.viewer', title);
      await vscodeStub._test.webviewSerializers.get('plantumlLocal.viewer')?.deserializeWebviewPanel(panel, state);
      return panel;
    };
    const kept = makeEditor('file:///c/view/kept.puml', FLOWS, 0, { languageId: 'plantuml' }).document;

    it('brings a panel back on the diagram it showed, with options of this version', async () => {
      vscodeStub._test.openDocument(kept);
      let panel: WebviewPanelStub | undefined;
      try {
        panel = await restore({ uri: 'file:///c/view/kept.puml', name: 'orders' });

        // A restored panel keeps the options of the session that saved it.
        expect(panel.webview.options).toMatchObject({ enableScripts: true, enableForms: false });
        expect(panel.webview.options.localResourceRoots?.map(String)).toEqual([
          expect.stringMatching(/\/media\/viewer$/),
        ]);
        expect(panel.webview.html).toContain('/media/viewer/viewer.js');

        const shown = panel;
        shown.receive({ type: 'ready' });
        await waitFor(() => posted(shown, 'render').length > 0);
        expect(posted(shown, 'render')[0]?.svg).toContain('orders');
        // What the page is given to keep for the next restart.
        expect(posted(shown, 'diagrams')[0]).toMatchObject({
          keep: { uri: 'file:///c/view/kept.puml', name: 'orders' },
        });
      } finally {
        panel?.dispose();
        vscodeStub._test.closeDocument(kept);
      }
    });

    it('asks for a choice rather than guessing a diagram that had no name', async () => {
      vscodeStub._test.openDocument(kept);
      let panel: WebviewPanelStub | undefined;
      try {
        panel = await restore({ uri: 'file:///c/view/kept.puml', name: null });
        const shown = panel;
        shown.receive({ type: 'ready' });

        await waitFor(() => shown.webview.posted.length >= 2);
        expect(posted(shown, 'render')).toEqual([]);
        expect(shown.webview.posted.at(-1)).toMatchObject({
          type: 'status',
          text: 'Select a diagram from the list.',
          error: false,
          clear: true,
          spoken: 'Select a diagram from the list.',
        });
      } finally {
        panel?.dispose();
        vscodeStub._test.closeDocument(kept);
      }
    });

    it('closes a panel whose file is gone, or whose state cannot be read', async () => {
      for (const state of [{ uri: 'file:///c/view/missing.puml', name: 'x' }, { uri: 42 }, null, 'kept.puml']) {
        const panel = vscodeStub._test.restoredPanel('plantumlLocal.viewer', 'Preview: gone.puml');
        let disposed = false;
        panel.onDidDispose(() => {
          disposed = true;
        });

        await vscodeStub._test.webviewSerializers.get('plantumlLocal.viewer')?.deserializeWebviewPanel(panel, state);

        expect(disposed, JSON.stringify(state)).toBe(true);
        expect(panel.webview.html).toBe('');
      }
    });
  });
});
