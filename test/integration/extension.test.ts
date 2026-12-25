import { describe, expect, it } from 'vitest';

import {
  api,
  callFence,
  context,
  makeEditor,
  makeMd,
  vscodeStub,
  waitFor,
  waitForRender,
} from './helpers/extension-harness';
import { REFRESH_AGAIN_AFTER_MS, REFRESH_AGAIN_WITHIN_MS } from '../../src/core/constants';

/** How many times the Markdown previews were asked to refresh. */
function previewRefreshes(): number {
  return vscodeStub._test.executedCommands.filter((command) => command === 'markdown.preview.refresh').length;
}

/**
 * Waits until the previews have gone without a refresh for so long that
 * none is still to come, and the next one follows no other closely: a
 * refresh soon after another is followed by one more.
 */
async function previewRefreshesOver(): Promise<void> {
  const quiet = Math.max(REFRESH_AGAIN_WITHIN_MS, REFRESH_AGAIN_AFTER_MS) + 300;
  let count = previewRefreshes();
  let since = Date.now();
  await waitFor(() => {
    if (previewRefreshes() !== count) {
      count = previewRefreshes();
      since = Date.now();
    }
    return Date.now() - since >= quiet;
  });
}

describe('extension (dist)', () => {
  it('activate returns extendMarkdownIt and registers disposables', () => {
    expect(typeof api.extendMarkdownIt).toBe('function');
    expect(context.subscriptions.length).toBeGreaterThan(0);
  });

  it('registers the clear-cache command', () => {
    expect(vscodeStub._test.registeredCommands.has('plantumlLocal.clearCache')).toBe(true);
  });

  it('leaves non-plantuml fences untouched', () => {
    const md = makeMd(() => '<pre data-fallback="original"></pre>');
    api.extendMarkdownIt(md);

    for (const language of ['js', 'ts', 'bash', 'json', 'mermaid', '']) {
      expect(callFence(md, language, 'const a = 1')).toBe('<pre data-fallback="original"></pre>');
    }
  });

  it('renders a plantuml fence through the real worker', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);

    const first = callFence(md, 'plantuml', '@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(first).toContain('plantuml-loading');

    const done = await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(done).toContain('plantuml-diagram--light');
    expect(done).toMatch(/<svg/);
    expect(done).toContain('Hello');
  });

  it('applies a changed maxSvgSize setting to the next render without a reload', async () => {
    const md = makeMd();
    api.extendMarkdownIt(md);
    const source = '@startuml\nAlice -> Bob : configurable size\n@enduml';

    try {
      vscodeStub._test.setConfiguration('maxSvgSize', 1);
      const limited = await waitForRender(md, 'plantuml', source);
      expect(limited).toContain('The diagram is');
      expect(limited).toContain('maximum width or height is 1 pixels');

      vscodeStub._test.setConfiguration('maxSvgSize', 8192);
      const rendered = await waitForRender(md, 'plantuml', source);
      expect(rendered).toContain('plantuml-diagram--light');
      expect(rendered).toContain('configurable size');
    } finally {
      vscodeStub._test.setConfiguration('maxSvgSize', undefined);
    }
  });

  it('requests a preview refresh after rendering', async () => {
    const fired = await waitFor(() =>
      vscodeStub._test.executedCommands.includes('markdown.preview.refresh')
    );
    expect(fired).toBe(true);
  });

  it('refreshes the previews once for a diagram drawn on its own', async () => {
    const md = makeMd();
    api.extendMarkdownIt(md);
    await previewRefreshesOver();
    const from = previewRefreshes();

    await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : on its own\n@enduml');
    expect(await waitFor(() => previewRefreshes() > from, 5_000)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, REFRESH_AGAIN_AFTER_MS + 500));
    expect(previewRefreshes()).toBe(from + 1);
  });

  it('retries once when the first refresh replacing a document placeholder is lost', async () => {
    const md = makeMd();
    api.extendMarkdownIt(md);
    const draw = (): string => md.renderer.rules.fence!(
      [{ type: 'fence', info: 'plantuml', content: '@startuml\nA -> B : First load\n@enduml' }],
      0, {}, { currentDocument: 'file:///docs/first.md' }, { renderToken: () => '' }
    );
    await previewRefreshesOver();
    const before = previewRefreshes();
    expect(draw()).toContain('plantuml-loading');
    expect(await waitFor(() => previewRefreshes() > before, 5_000)).toBe(true);

    // The first update is rendered but never becomes the visible frame.
    expect(draw()).toContain('First load');
    expect(await waitFor(() => previewRefreshes() === before + 2, 5_000)).toBe(true);
    expect(draw()).toContain('First load');
    await new Promise((resolve) => setTimeout(resolve, REFRESH_AGAIN_AFTER_MS + 500));
    expect(previewRefreshes()).toBe(before + 2);
  });

  it('refreshes the previews once more after diagrams drawn one after another', async () => {
    const md = makeMd();
    api.extendMarkdownIt(md);
    await previewRefreshesOver();
    const from = previewRefreshes();

    // VS Code can leave a preview on the content before a refresh that
    // follows another closely, so one more is asked for after the last.
    await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : one\n@enduml');
    expect(await waitFor(() => previewRefreshes() === from + 1, 5_000)).toBe(true);
    await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : after another\n@enduml');
    expect(await waitFor(() => previewRefreshes() === from + 2, 5_000)).toBe(true);
    const second = Date.now();

    expect(await waitFor(() => previewRefreshes() === from + 3, 5_000)).toBe(true);
    expect(Date.now() - second).toBeGreaterThanOrEqual(REFRESH_AGAIN_AFTER_MS - 200);

    // And no more after that one.
    await new Promise((resolve) => setTimeout(resolve, REFRESH_AGAIN_AFTER_MS + 500));
    expect(previewRefreshes()).toBe(from + 3);
  });

  it("asks no refresh of the Markdown previews while VS Code's Markdown extension has not started", async () => {
    const refreshes = (): number =>
      vscodeStub._test.executedCommands.filter((command) => command === 'markdown.preview.refresh').length;
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400));
    try {
      // Not started: it shows no preview, and its command would start it.
      vscodeStub._test.setMarkdownExtension('inactive');
      await settle();
      const before = refreshes();
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Dark);
      await settle();
      expect(refreshes()).toBe(before);

      // Started, or in another extension host, where it is not known here: asked.
      for (const [state, kind] of [
        ['active', vscodeStub.ColorThemeKind.Light],
        ['absent', vscodeStub.ColorThemeKind.Dark],
      ] as const) {
        vscodeStub._test.setMarkdownExtension(state);
        const from = refreshes();
        vscodeStub._test.setThemeKind(kind);
        expect(await waitFor(() => refreshes() > from, 5_000)).toBe(true);
      }
    } finally {
      vscodeStub._test.setMarkdownExtension('active');
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Light);
    }
  });

  it("leaves no rejection unhandled when VS Code's Markdown extension is disabled", async () => {
    const refreshes = (): number =>
      vscodeStub._test.executedCommands.filter((command) => command === 'markdown.preview.refresh').length;
    const unhandled: unknown[] = [];
    const note = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', note);
    try {
      // Not known here, as in another extension host, so it is asked: and its
      // command is not there.
      vscodeStub._test.setMarkdownExtension('disabled');
      const from = refreshes();
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Dark);
      expect(await waitFor(() => refreshes() > from, 5_000)).toBe(true);
      // Node tells of a rejection nothing handled once the turn it was made in ends.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', note);
      vscodeStub._test.setMarkdownExtension('active');
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Light);
    }
  });

  it('applies a new plantumlLocal.logLevel to the next entry, without a reload', async () => {
    const md = makeMd();
    api.extendMarkdownIt(md);
    const rendered = (from: number): string[] =>
      vscodeStub._test.logs.slice(from).filter((line) => line.startsWith('debug: Diagram rendered'));

    const loud = vscodeStub._test.logs.length;
    vscodeStub._test.setConfiguration('logLevel', 'debug');
    try {
      await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : loud\n@enduml');
      expect(rendered(loud)).toHaveLength(1);

      const quiet = vscodeStub._test.logs.length;
      vscodeStub._test.setConfiguration('logLevel', 'warn');
      await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : quiet\n@enduml');
      expect(rendered(quiet)).toEqual([]);
    } finally {
      vscodeStub._test.setConfiguration('logLevel', undefined);
    }
  });

  it('with onSave, draws an edited diagram again only once its document is saved', async () => {
    const uri = 'file:///c/onsave/doc.md';
    const md = makeMd();
    api.extendMarkdownIt(md);
    const fence = (content: string): string => {
      const rule = md.renderer.rules.fence;
      if (rule === undefined) {
        throw new Error('fence rule missing');
      }
      return rule([{ type: 'fence', info: 'plantuml', content }], 0, {}, { currentDocument: { toString: () => uri } }, {
        renderToken: () => '',
      });
    };
    const first = '@startuml\nAlice -> Bob : first\n@enduml';
    const edited = '@startuml\nAlice -> Bob : edited\n@enduml';
    const refreshes = (): number =>
      vscodeStub._test.executedCommands.filter((command) => command === 'markdown.preview.refresh').length;
    vscodeStub._test.setConfiguration('preview.updateMode', 'onSave', 'file:///c/onsave');
    const { document } = makeEditor(uri, ['```plantuml', first, '```'].join('\n'), 0);
    vscodeStub._test.openDocument(document);
    try {
      expect(await waitFor(() => fence(first).includes('first'))).toBe(true);

      document.setText(['```plantuml', edited, '```'].join('\n'));
      vscodeStub._test.changeDocument(document);
      const stale = fence(edited);
      expect(stale).toContain('Preview is out of date. Save the file to refresh it.');
      expect(stale).toContain('first');

      // Nothing renders now, so the next refresh is the one the save asks for.
      await previewRefreshesOver();
      const before = refreshes();
      vscodeStub._test.saveDocument(document);
      expect(await waitFor(() => refreshes() > before, 5_000)).toBe(true);

      expect(await waitFor(() => fence(edited).includes('edited'))).toBe(true);
      expect(fence(edited)).not.toContain('out of date');

      // Written by another program, it has nothing to save.
      const outside = '@startuml\nAlice -> Bob : outside\n@enduml';
      document.setText(['```plantuml', outside, '```'].join('\n'));
      vscodeStub._test.changeDocument(document, [{}], false);
      expect(await waitFor(() => fence(outside).includes('outside'))).toBe(true);
      expect(fence(outside)).not.toContain('out of date');
    } finally {
      vscodeStub._test.closeDocument(document);
      vscodeStub._test.setConfiguration('preview.updateMode', undefined, 'file:///c/onsave');
    }
  });

  it('serves repeat requests from cache without extra refreshes', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : Hello\n@enduml');

    // Let the refreshes still to come pass before counting.
    await previewRefreshesOver();
    const before = vscodeStub._test.executedCommands.length;

    const html = callFence(md, 'plantuml', '@startuml\nAlice -> Bob : Hello\n@enduml');
    expect(html).toMatch(/<svg/);

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(vscodeStub._test.executedCommands.length).toBe(before);
  });

  it('renders CJK (full-width) labels end to end', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);

    // CJK fixture text is required to exercise the full-width metrics path.
    const html = await waitForRender(md, 'plantuml', '@startuml\nactor "利用者" as U\nU -> B : 追加\n@enduml');
    expect(html).toContain('追加');
  });

  it('rejects empty sources inline', () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const html = callFence(md, 'plantuml', '   \n  ');
    expect(html).toContain('plantuml-error');
    expect(html).toContain('There is no PlantUML code to render.');
  });

  it('rejects URL-based external references inline', () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const html = callFence(md, 'plantuml', '@startuml\n!include https://example.com/x.puml\n@enduml');
    expect(html).toContain('plantuml-error');
    expect(html).toContain('not supported');
  });

  it('says why a diagram whose drawing is cut short is not shown, and what to write', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const html = await waitForRender(md, 'plantuml', '@startuml\nAlice -> Bob : one<U+00A0>two\nBob -> Carol : last\n@enduml');
    expect(html).toContain('plantuml-error');
    expect(html).toContain('The drawing is cut short at a no-break space (U+00A0). Write &lt;U+0020&gt; in its place.');
    expect(html).not.toContain('<svg');
  });

  it('re-renders in the dark palette after a theme change', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const source = '@startuml\nClient -> API : call\n@enduml';

    const light = await waitForRender(md, 'plantuml', source);
    expect(light).toContain('plantuml-diagram--light');

    vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Dark);
    try {
      const dark = await waitForRender(md, 'plantuml', source);
      expect(dark).toContain('plantuml-diagram--dark');
      // Dark renders draw white text; the stylesheet supplies the backdrop.
      expect(dark).toContain('#FFFFFF');
      expect(dark).not.toBe(light);
    } finally {
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Light);
    }
  });

  it.each([
    ['the Azure icons', ['!include <azure/AzureCommon>', '!include <azure/Compute/AzureFunction>', 'AzureFunction(fn, "Orders", "Functions")']],
    ['the C4 library', ['!include <C4/C4_Container>', 'Container(orders, "Orders", "TypeScript")']],
  ])('draws a diagram with %s in the light palette in a dark theme, unless it picks a theme', async (_what, body) => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const lines = [...body, '@enduml'];
    const source = ['@startuml', ...lines].join('\n');
    // A theme made for a dark page keeps the dark one.
    const themed = ['@startuml', '!theme cyborg', ...lines].join('\n');

    vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Dark);
    try {
      const html = await waitForRender(md, 'plantuml', source);
      expect(html).toContain('plantuml-diagram--light');
      expect(html).toContain('Orders');
      expect(await waitForRender(md, 'plantuml', themed)).toContain('plantuml-diagram--dark');
    } finally {
      vscodeStub._test.setThemeKind(vscodeStub.ColorThemeKind.Light);
    }
  });

  it('clear-cache command empties the cache and re-renders', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const source = '@startuml\nCache -> Test : again\n@enduml';

    await waitForRender(md, 'plantuml', source);

    const command = vscodeStub._test.registeredCommands.get('plantumlLocal.clearCache');
    expect(command).toBeDefined();
    await command?.();

    expect(callFence(md, 'plantuml', source)).toContain('plantuml-loading');
    const again = await waitForRender(md, 'plantuml', source);
    expect(again).toMatch(/<svg/);
  });

  it('handles five diagrams on one page', async () => {
    const md = makeMd(() => '<pre></pre>');
    api.extendMarkdownIt(md);
    const sources = [1, 2, 3, 4, 5].map(
      (n) => `@startuml\nP${String(n)} -> Q${String(n)} : msg${String(n)}\n@enduml`
    );

    for (const source of sources) {
      expect(callFence(md, 'plantuml', source)).toContain('plantuml-loading');
    }

    for (const [index, source] of sources.entries()) {
      const html = await waitForRender(md, 'plantuml', source);
      expect(html).toMatch(/<svg/);
      expect(html).toContain(`msg${String(index + 1)}`);
    }
  });
});
