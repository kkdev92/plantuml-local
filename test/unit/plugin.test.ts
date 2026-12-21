import type MarkdownIt from 'markdown-it';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { MAX_CACHE_ENTRIES, MAX_DOCUMENTS_IN_VIEW } from '../../src/core/constants';
import type { DiagramRender } from '../../src/core/types';
import { DrawingFailure } from '../../src/includes/drawings';
import { createPlantUmlPlugin, type PluginDeps, type UpdateMode } from '../../src/preview/plugin';

/**
 * The plugin is exercised through a minimal stand-in for markdown-it:
 * just the renderer.rules bag the plugin patches, plus the fence token
 * shape it reads.
 */

const LABELS = {
  errorMessage: (message: string): string => message,
  rendered: (bytes: number): string => `rendered ${String(bytes)} bytes`,
  renderFailed: (message: string): string => `render failed: ${message}`,
  loading: 'loading…',
  failedTitle: 'failed',
  emptySource: 'source is empty',
  remoteReference: 'remote references are not supported',
  emojiUnavailable: 'emoji are not available',
  severalDiagrams: 'one diagram per block',
  pages: 'no pages',
  missingEnd: (end: string): string => `no ${end}`,
  beforeStart: (start: string): string => `above ${start}`,
  formula: (tag: string): string => `formula ${tag}`,
  embeddedDiagram: 'embedded',
  image: 'image',
  notUpdated: (mode: string): string => `not updated (${mode})`,
  includeFailed: (path: string, reason: string): string => `cannot include ${path} (${reason})`,
};

interface Harness {
  deps: PluginDeps & { render: ReturnType<typeof vi.fn>; updateMode: ReturnType<typeof vi.fn> };
  plugin: ReturnType<typeof createPlantUmlPlugin>;
  /**
   * Renders one fence. `env` is what VS Code passes (`currentDocument` in a
   * preview); `before` are the ```plantuml blocks above it in the document.
   */
  fence(info: string, content: string, env?: object, before?: string[]): string;
  refreshes(): number;
  /** Waits until all in-flight renders have settled. */
  settle(): Promise<void>;
  /** Waits until the renders just asked for have started (the palette is resolved first). */
  started(): Promise<void>;
}

function makeHarness(options?: {
  dark?: boolean;
  hideExportedImages?: boolean;
  /** The SVG, or the SVG with the includes that failed. */
  render?: (source: string, dark: boolean, document?: string) => Promise<string | DiagramRender>;
  resolvePalette?: (source: string, dark: boolean) => Promise<boolean>;
  updateMode?: UpdateMode;
}): Harness {
  let refreshCount = 0;
  let pending: Promise<unknown> = Promise.resolve();

  const render = vi.fn((source: string, dark: boolean, document?: string) => {
    const result = (options?.render ?? ((s: string) => Promise.resolve(`<svg>${s}</svg>`)))(
      source,
      dark,
      document
    ).then((value): DiagramRender => (typeof value === 'string' ? { svg: value, failedIncludes: new Map(), dependencies: [] } : value));
    pending = pending.then(
      () => result.catch(() => undefined),
      () => undefined
    );
    return result;
  });

  const deps: Harness['deps'] = {
    isDark: () => options?.dark ?? false,
    hideExportedImages: () => options?.hideExportedImages ?? true,
    render,
    resolvePalette: options?.resolvePalette ?? ((_source, dark) => Promise.resolve(dark)),
    requestRefresh: Object.assign(() => {
      refreshCount += 1;
    }, { loading: vi.fn(), cancel: vi.fn() }),
    escapeHtml: (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    updateMode: vi.fn((): UpdateMode => options?.updateMode ?? 'onChange'),
    log: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
    labels: LABELS,
  };

  const plugin = createPlantUmlPlugin(deps);

  const md = {
    renderer: {
      rules: {
        fence: () => '<pre data-fallback="original"></pre>',
      },
    },
  } as unknown as MarkdownIt;
  plugin.extendMarkdownIt(md);

  const self = {
    renderToken: () => '<pre data-fallback="renderToken"></pre>',
  };

  return {
    deps,
    plugin,
    fence(info, content, env = {}, before = []) {
      const rule = md.renderer.rules.fence;
      if (rule === undefined) {
        throw new Error('fence rule missing');
      }
      const above = before.map((c) => ({ type: 'fence', info: 'plantuml', content: c }));
      return rule(
        [...above, { type: 'fence', info, content }] as never,
        above.length,
        {},
        env,
        self as never
      );
    },
    refreshes: () => refreshCount,
    settle: async () => {
      // Two microtask hops: the render promise, then the .finally handler.
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    started: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

const SOURCE = '@startuml\nAlice -> Bob : Hello\n@enduml';

describe('createPlantUmlPlugin', () => {
  it('leaves non-plantuml fences to the previous rule', () => {
    const h = makeHarness();
    for (const language of ['js', 'ts', 'bash', 'json', 'mermaid', '', 'PlantUML', 'uml', 'plantuml-x']) {
      expect(h.fence(language, 'const a = 1')).toBe('<pre data-fallback="original"></pre>');
    }
    expect(h.deps.render).not.toHaveBeenCalled();
  });

  it.each([
    ['two diagrams', '@startuml\nA -> B\n@enduml\n@startuml\nC -> D\n@enduml', LABELS.severalDiagrams],
    ['pages', '@startuml\nA -> B\nnewpage\nC -> D\n@enduml', LABELS.pages],
  ])('says why it does not draw a block with %s, instead of drawing part of it', (_what, source, label) => {
    const h = makeHarness();
    const html = h.fence('plantuml', source);
    expect(html).toContain('plantuml-error');
    expect(html).toContain(label);
    expect(h.deps.render).not.toHaveBeenCalled();
  });

  it('draws a diagram missing its end line with the line added, and says so', async () => {
    const h = makeHarness();
    h.fence('plantuml', '@startuml\nA -> B');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledWith('@startuml\nA -> B\n@enduml', false, undefined);
    const html = h.fence('plantuml', '@startuml\nA -> B');
    expect(html).toContain('plantuml-notice');
    expect(html).toContain('no @enduml');
    expect(html).toContain('<svg>@startuml\nA -> B\n@enduml</svg>');
  });

  it('draws a diagram with lines above its start line, and says they are not drawn', async () => {
    const h = makeHarness();
    const source = 'title Before\n@startuml\nA -> B';
    h.fence('plantuml', source);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledWith(`${source}\n@enduml`, false, undefined);
    const html = h.fence('plantuml', source);
    expect(html).toContain('<div class="plantuml-notice">above @startuml</div><div class="plantuml-notice">no @enduml</div>');
    expect(html.indexOf('plantuml-notice')).toBeLessThan(html.indexOf('<svg>'));
  });

  it('says above the drawing what the engine leaves out: a formula, an embedded diagram, an image', async () => {
    const h = makeHarness();
    const source = ['@startuml', 'A -> B : <math>x</math>', 'note left', '{{', 'C -> D', '}}', 'end note', 'A -> B : <img:pic.png>', '@enduml'].join('\n');
    h.fence('plantuml', source);
    await h.settle();
    const html = h.fence('plantuml', source);
    expect(html).toContain(
      '<div class="plantuml-notice">formula &lt;math&gt;</div><div class="plantuml-notice">embedded</div><div class="plantuml-notice">image</div>'
    );
    expect(html.indexOf('plantuml-notice')).toBeLessThan(html.indexOf('<svg>'));
  });

  it('renders a puml fence as a diagram', async () => {
    const h = makeHarness();
    h.fence('puml name', SOURCE);
    await h.settle();
    expect(h.fence('puml name', SOURCE)).toContain(`<svg>${SOURCE}</svg>`);
  });

  it('reports the UTF-8 size of rendered SVG in the localised log message', async () => {
    const svg = '<svg><text>日本語の図</text></svg>';
    const h = makeHarness({ render: () => Promise.resolve(svg) });
    h.fence('plantuml', SOURCE);
    await h.settle();
    expect(h.deps.log.debug).toHaveBeenCalledWith(`rendered ${String(Buffer.byteLength(svg, 'utf8'))} bytes`);
    expect(Buffer.byteLength(svg, 'utf8')).toBeGreaterThan(svg.length);
  });

  it('falls back to renderToken when no previous fence rule exists', () => {
    const h = makeHarness();
    const md = {
      renderer: { rules: {} },
    } as unknown as MarkdownIt;
    h.plugin.extendMarkdownIt(md);

    const rule = md.renderer.rules.fence;
    expect(rule).toBeDefined();
    const html = rule?.(
      [{ info: 'js', content: 'x' } as never],
      0,
      {},
      {},
      { renderToken: () => '<pre data-fallback="renderToken"></pre>' } as never
    );
    expect(html).toBe('<pre data-fallback="renderToken"></pre>');
  });

  it('marks a loading frame for a document but not for cached content or a previous drawing', async () => {
    const h = makeHarness();
    const env = { currentDocument: 'file:///docs/first.md' };
    expect(h.fence('plantuml', SOURCE, env)).toContain('plantuml-loading');
    expect(h.deps.requestRefresh.loading).toHaveBeenCalledTimes(1);
    await h.settle();
    expect(h.fence('plantuml', SOURCE, env)).toContain('<svg');
    expect(h.fence('plantuml', SOURCE.replace('Alice', 'Other'), env)).toContain('<svg');
    await h.settle();
    expect(h.deps.requestRefresh.loading).toHaveBeenCalledTimes(1);
  });

  it('returns a placeholder first, then the cached SVG after a refresh', async () => {
    const h = makeHarness();

    const first = h.fence('plantuml', SOURCE);
    expect(first).toContain('plantuml-loading');
    expect(first).toContain(LABELS.loading);

    await h.settle();
    expect(h.refreshes()).toBe(1);

    const second = h.fence('plantuml', SOURCE);
    expect(second).toContain('<div class="plantuml-diagram plantuml-diagram--light">');
    expect(second).toContain(`<svg>${SOURCE}</svg>`);
  });

  it('does not request a refresh on cache hits', async () => {
    const h = makeHarness();
    h.fence('plantuml', SOURCE);
    await h.settle();

    const before = h.refreshes();
    h.fence('plantuml', SOURCE);
    h.fence('plantuml', SOURCE);
    await h.settle();

    expect(h.refreshes()).toBe(before);
    expect(h.deps.render).toHaveBeenCalledTimes(1);
  });

  it('does not start a second render while one is in flight', async () => {
    let release: (svg: string) => void = () => undefined;
    const h = makeHarness({
      render: () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    });

    h.fence('plantuml', SOURCE);
    h.fence('plantuml', SOURCE);
    await h.started();
    expect(h.deps.render).toHaveBeenCalledTimes(1);

    release('<svg/>');
    await h.settle();
    expect(h.fence('plantuml', SOURCE)).toContain('<svg/>');
  });

  it('shows the failure with the source when rendering rejects', async () => {
    const h = makeHarness({
      render: () => Promise.reject(new Error('Syntax Error line 2')),
    });

    h.fence('plantuml', SOURCE);
    await h.settle();

    const html = h.fence('plantuml', SOURCE);
    expect(html).toContain('plantuml-error');
    expect(html).toContain(LABELS.failedTitle);
    expect(html).toContain('Syntax Error line 2');
    expect(html).toContain('plantuml-source');
  });

  it('shows an escaped, localised warning above the engine drawing', async () => {
    const svg = readFileSync(join(__dirname, 'fixtures/engine-output/warning.svg'), 'utf8');
    const h = makeHarness({ render: () => Promise.resolve(svg) });
    h.deps.labels = { ...LABELS, errorMessage: () => '行末に <<#pink>> を追加してください。' };
    h.fence('plantuml', SOURCE);
    await h.settle();
    const html = h.fence('plantuml', SOURCE);
    expect(html).toContain('<div class="plantuml-notice">行末に &lt;&lt;#pink&gt;&gt; を追加してください。</div>');
    expect(html).toContain(svg);
  });

  it('explains a diagram that uses an emoji instead of showing the engine error', async () => {
    const h = makeHarness({
      render: () => Promise.reject(new Error('java.lang.RuntimeException: Failed to load emoji.js')),
    });

    h.fence('plantuml', SOURCE);
    await h.settle();

    const html = h.fence('plantuml', SOURCE);
    expect(html).toContain(LABELS.emojiUnavailable);
    expect(html).not.toContain('RuntimeException');
    expect(html).toContain('plantuml-source');
  });

  it('escapes HTML in error messages and source', async () => {
    const wicked = '@startuml\n<script>alert(1)</script>\n@enduml';
    const h = makeHarness({
      render: () => Promise.reject(new Error('<img onerror=x>')),
    });

    h.fence('plantuml', wicked);
    await h.settle();

    const html = h.fence('plantuml', wicked);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img onerror');
    expect(html).toContain('&lt;script&gt;');
  });

  it('rejects an empty source without calling the renderer', () => {
    const h = makeHarness();
    const html = h.fence('plantuml', '   \n  ');
    expect(html).toContain('plantuml-error');
    expect(html).toContain(LABELS.emptySource);
    expect(h.deps.render).not.toHaveBeenCalled();
  });

  it.each([
    '!include https://example.com/theme.puml',
    '  !include http://example.com/theme.puml',
    '!includeurl https://example.com/x.puml',
    '!include_once https://example.com/x.puml',
    '!include_many https://example.com/x.puml',
    '!includesub https://example.com/x.puml!PART',
    '!import https://example.com/x.zip',
    '!theme sunlust from https://example.com/themes',
    '!theme sunlust FROM https://example.com/themes',
    "/' a one-line comment '/\n!include https://example.com/x.puml",
  ])('rejects a URL-based external reference without calling the renderer: %s', (line) => {
    const h = makeHarness();
    const html = h.fence('plantuml', `@startuml\n${line}\nA -> B\n@enduml`);
    expect(html).toContain(LABELS.remoteReference);
    expect(h.deps.render).not.toHaveBeenCalled();
  });

  // The engine draws all of these: the URL is not a directive's argument.
  it.each([
    'title Hello!world https://example.com',
    'A -> B : Wow!great see https://example.com',
    '!$url = "https://example.com"',
    "' !include https://example.com/x.puml",
    "/'\n!include https://example.com/x.puml\n'/",
    '!include <C4/C4_Context>',
  ])('renders a diagram whose URL is not a directive argument: %s', async (line) => {
    const h = makeHarness();
    const html = h.fence('plantuml', `@startuml\n${line}\nA -> B\n@enduml`);
    await h.settle();
    expect(html).not.toContain(LABELS.remoteReference);
    expect(h.deps.render).toHaveBeenCalledTimes(1);
  });

  it('renders dark diagrams with the dark marker class and dark=true', async () => {
    const h = makeHarness({ dark: true });
    h.fence('plantuml', SOURCE);
    await h.settle();

    expect(h.deps.render).toHaveBeenCalledWith(SOURCE, true, undefined);
    expect(h.fence('plantuml', SOURCE)).toContain('plantuml-diagram--dark');
  });

  it('draws in the palette the theme can be read in, on the backdrop of that palette', async () => {
    // A theme made for a white page, asked for in a dark editor.
    const h = makeHarness({ dark: true, resolvePalette: () => Promise.resolve(false) });
    h.fence('plantuml', SOURCE);
    await h.settle();

    expect(h.deps.render).toHaveBeenCalledWith(SOURCE, false, undefined);
    const html = h.fence('plantuml', SOURCE);
    expect(html).toContain('plantuml-diagram--light');
    expect(html).not.toContain('plantuml-diagram--dark');
  });

  it('caches light and dark renders separately', async () => {
    let dark = false;
    const h = makeHarness();
    h.deps.isDark = () => dark;

    h.fence('plantuml', SOURCE);
    await h.settle();
    dark = true;
    h.fence('plantuml', SOURCE);
    await h.settle();

    expect(h.deps.render).toHaveBeenCalledTimes(2);
  });

  it.each(['success', 'failure'])('ignores a late %s after the cache was cleared', async (result) => {
    let finish = (): void => undefined;
    const render = vi.fn(() => Promise.resolve('<svg>current</svg>')).mockImplementationOnce(
      () => new Promise<string>((resolve, reject) => {
        finish = () => result === 'success' ? resolve('<svg>obsolete</svg>') : reject(new Error('obsolete'));
      })
    );
    const h = makeHarness({ render });
    h.fence('plantuml', SOURCE);
    await h.started();
    h.plugin.clearCache();
    h.fence('plantuml', SOURCE);
    await h.started();
    expect(h.fence('plantuml', SOURCE)).toContain('<svg>current</svg>');
    const before = h.refreshes();
    finish();
    await h.settle();
    expect(h.fence('plantuml', SOURCE)).toContain('<svg>current</svg>');
    expect(h.refreshes()).toBe(before);
  });

  it('clearCache drops results and requests one refresh', async () => {
    const h = makeHarness();
    h.fence('plantuml', SOURCE);
    await h.settle();

    h.plugin.clearCache();
    expect(h.fence('plantuml', SOURCE)).toContain('plantuml-loading');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
  });

  describe('while an edited block re-renders', () => {
    const DOC = { currentDocument: 'file:///docs/a.md' };
    const EDITED = '@startuml\nAlice -> Bob : Hello!\n@enduml';

    it('keeps showing the diagram that was there, then the new one', async () => {
      const h = makeHarness();
      h.fence('plantuml', SOURCE, DOC);
      await h.settle();
      expect(h.fence('plantuml', SOURCE, DOC)).toContain(`<svg>${SOURCE}</svg>`);

      const during = h.fence('plantuml', EDITED, DOC);
      expect(during).toContain(`<svg>${SOURCE}</svg>`);
      expect(during).not.toContain('plantuml-loading');

      await h.settle();
      expect(h.fence('plantuml', EDITED, DOC)).toContain(`<svg>${EDITED}</svg>`);
    });

    it('keeps each block in its own place', async () => {
      const h = makeHarness();
      const FIRST = '@startuml\nCarol -> Dave\n@enduml';
      h.fence('plantuml', FIRST, DOC);
      h.fence('plantuml', SOURCE, DOC, [FIRST]);
      await h.settle();
      h.fence('plantuml', FIRST, DOC);
      h.fence('plantuml', SOURCE, DOC, [FIRST]);

      const during = h.fence('plantuml', EDITED, DOC, [FIRST]);
      expect(during).toContain(`<svg>${SOURCE}</svg>`);
      expect(during).not.toContain(`<svg>${FIRST}</svg>`);
    });

    it('never carries a diagram over to another document', async () => {
      const h = makeHarness();
      h.fence('plantuml', SOURCE, DOC);
      await h.settle();
      h.fence('plantuml', SOURCE, DOC);

      expect(h.fence('plantuml', EDITED, { currentDocument: 'file:///docs/b.md' })).toContain('plantuml-loading');
    });

    it('shows the placeholder when the document is not known', async () => {
      const h = makeHarness();
      h.fence('plantuml', SOURCE);
      await h.settle();
      h.fence('plantuml', SOURCE);

      expect(h.fence('plantuml', EDITED)).toContain('plantuml-loading');
    });
  });

  describe('drawn again on a save or on request', () => {
    const DOC = { currentDocument: 'file:///docs/a.md' };
    const EDITED = '@startuml\nAlice -> Bob : Hello!\n@enduml';

    it('with onSave, keeps what an edited block showed, marked as not updated, until the document is saved', async () => {
      const h = makeHarness({ updateMode: 'onSave' });
      h.fence('plantuml', SOURCE, DOC);
      await h.settle();
      h.fence('plantuml', SOURCE, DOC);

      const edited = h.fence('plantuml', EDITED, DOC);
      expect(edited).toContain('not updated (onSave)');
      expect(edited).toContain(`<svg>${SOURCE}</svg>`);
      expect(h.deps.render).toHaveBeenCalledTimes(1);
      expect(h.deps.updateMode).toHaveBeenCalledWith('file:///docs/a.md');
      // Changed back to what it showed: up to date again.
      expect(h.fence('plantuml', SOURCE, DOC)).not.toContain('not updated');

      h.plugin.accept('file:///docs/a.md', [EDITED]);
      const saved = h.fence('plantuml', EDITED, DOC);
      expect(saved).not.toContain('not updated');
      expect(saved).toContain(`<svg>${SOURCE}</svg>`);
      await h.settle();
      expect(h.fence('plantuml', EDITED, DOC)).toContain(`<svg>${EDITED}</svg>`);
    });

    it.each(['onSave', 'manual'] as const)('keeps the shown diagram in %s even when another preview cached the edit', async (updateMode) => {
      const h = makeHarness({ updateMode });
      h.fence('plantuml', SOURCE, DOC);
      h.fence('plantuml', EDITED, { currentDocument: 'file:///docs/b.md' });
      await h.settle();
      expect(h.fence('plantuml', SOURCE, DOC)).toContain('<svg>');
      h.plugin.accept(DOC.currentDocument, updateMode === 'manual' ? [EDITED] : [SOURCE, EDITED]);
      const edited = h.fence('plantuml', EDITED, DOC);
      expect(edited).toContain('not updated');
      expect(edited).toContain('<svg>' + SOURCE + '</svg>');
      expect(h.fence('plantuml', SOURCE, DOC)).not.toContain('not updated');
    });

    it('with manual, draws an edited block again only once everything is', async () => {
      const h = makeHarness({ updateMode: 'manual' });
      h.fence('plantuml', SOURCE, DOC);
      await h.settle();
      h.fence('plantuml', SOURCE, DOC);

      expect(h.fence('plantuml', EDITED, DOC)).toContain('not updated (manual)');
      h.plugin.clearCache();
      expect(h.fence('plantuml', EDITED, DOC)).toContain('plantuml-loading');
      await h.settle();
      expect(h.fence('plantuml', EDITED, DOC)).toContain(`<svg>${EDITED}</svg>`);
    });

    it('draws a block shown for the first time, and one of an unknown document, whatever the mode', async () => {
      const h = makeHarness({ updateMode: 'manual' });
      expect(h.fence('plantuml', SOURCE, DOC)).toContain('plantuml-loading');
      expect(h.fence('plantuml', EDITED)).toContain('plantuml-loading');
      await h.settle();
      expect(h.deps.render).toHaveBeenCalledTimes(2);
    });
  });

  it('supports many diagrams on one page without mixing results', async () => {
    const h = makeHarness();
    const sources = [1, 2, 3, 4, 5].map((n) => `@startuml\nA${n} -> B${n}\n@enduml`);

    for (const source of sources) {
      expect(h.fence('plantuml', source)).toContain('plantuml-loading');
    }
    await h.settle();

    for (const source of sources) {
      expect(h.fence('plantuml', source)).toContain(`<svg>${source}</svg>`);
    }
  });

  it('evicts the oldest cache entries beyond the cap instead of growing forever', async () => {
    const h = makeHarness();

    // Render one diagram, then push it past the eviction horizon.
    h.fence('plantuml', 'first');
    await h.settle();

    for (let i = 0; i < 200; i++) {
      h.fence('plantuml', `filler ${String(i)}`);
    }
    await h.settle();

    // 'first' was evicted, so asking again triggers a fresh render.
    const before = h.deps.render.mock.calls.length;
    h.fence('plantuml', 'first');
    await h.started();
    expect(h.deps.render.mock.calls.length).toBe(before + 1);
  });

  it('evicts on total size too, so a few huge diagrams cannot hold megabytes', async () => {
    // A diagram carrying rasterised sprites is 100-150 KB against a few KB
    // for a plain one, so the entry cap alone is a poor memory bound.
    const huge = 'x'.repeat(2 * 1024 * 1024);
    const h = makeHarness({ render: (source) => Promise.resolve(`<svg>${source}${huge}</svg>`) });

    h.fence('plantuml', 'first');
    await h.settle();
    expect(h.fence('plantuml', 'first')).toContain('<svg>first');

    // Nine more at ~2 MB each pushes the total past the 16 MB budget
    // while staying far below the 200-entry cap.
    for (let i = 0; i < 9; i++) {
      h.fence('plantuml', `big ${String(i)}`);
    }
    await h.settle();

    const before = h.deps.render.mock.calls.length;
    h.fence('plantuml', 'first');
    await h.started();
    expect(h.deps.render.mock.calls.length).toBe(before + 1);
  });

  it('keeps the most recent entry even when it alone exceeds the budget', async () => {
    // Evicting down to empty would make the render that just finished
    // unreachable, and the fence would re-request it forever.
    const enormous = 'x'.repeat(20 * 1024 * 1024);
    const h = makeHarness({ render: () => Promise.resolve(`<svg>${enormous}</svg>`) });

    h.fence('plantuml', 'only');
    await h.settle();

    const before = h.deps.render.mock.calls.length;
    expect(h.fence('plantuml', 'only')).toContain('<svg>');
    expect(h.deps.render.mock.calls.length).toBe(before);
  });

  it('keeps every diagram a preview shows, however many there are', async () => {
    // Evicting one would have the next refresh render it again, and that
    // render would evict another: the preview would never settle.
    const h = makeHarness();
    const sources = Array.from({ length: MAX_CACHE_ENTRIES + 50 }, (_, i) => `diagram ${String(i)}`);
    // VS Code draws a preview with a new env each time.
    const pass = (): string[] => {
      const env = { currentDocument: 'file:///docs/big.md' };
      return sources.map((source) => h.fence('plantuml', source, env));
    };

    pass();
    await h.settle();
    const rendered = h.deps.render.mock.calls.length;

    const html = pass();
    await h.started();
    expect(h.deps.render.mock.calls.length).toBe(rendered);
    expect(html.every((block, i) => block.includes(`<svg>${String(sources[i])}</svg>`))).toBe(true);
  });

  it('lets the diagrams of documents no longer previewed go', async () => {
    const h = makeHarness();
    h.fence('plantuml', 'old', { currentDocument: 'file:///docs/old.md' });
    await h.settle();

    // Other documents are previewed since, then enough diagrams to fill the cache.
    for (let i = 0; i < MAX_DOCUMENTS_IN_VIEW; i++) {
      h.fence('plantuml', `doc ${String(i)}`, { currentDocument: `file:///docs/${String(i)}.md` });
    }
    for (let i = 0; i < MAX_CACHE_ENTRIES; i++) {
      h.fence('plantuml', `filler ${String(i)}`);
    }
    await h.settle();

    const before = h.deps.render.mock.calls.length;
    h.fence('plantuml', 'old');
    await h.started();
    expect(h.deps.render.mock.calls.length).toBe(before + 1);
  });
});

describe('exported-image hiding (image rule)', () => {
  type Token = { attrGet(name: string): string | null };
  type ImageRule = (
    tokens: Token[],
    index: number,
    options: unknown,
    env: unknown,
    self: { renderToken: () => string }
  ) => string;

  /** Extends a fresh md object and returns its patched image rule. */
  function imageRule(h: Harness, fallback?: string): ImageRule {
    const md = {
      renderer: {
        rules: fallback !== undefined ? { image: (): string => fallback } : {},
      },
    };
    h.plugin.extendMarkdownIt(md as unknown as Parameters<Harness['plugin']['extendMarkdownIt']>[0]);
    return (md as { renderer: { rules: { image: ImageRule } } }).renderer.rules.image;
  }

  const token = (attrs: Record<string, string>): Token => ({
    attrGet: (name) => attrs[name] ?? null,
  });
  const self = { renderToken: (): string => '<img data-fallback="renderToken">' };

  it('drops an image whose src carries the export marker', () => {
    const rule = imageRule(makeHarness(), '<img data-fallback="original">');
    const marked = token({ src: 'images/orders.svg#plantuml-local' });

    expect(rule([marked], 0, {}, {}, self)).toBe('');
  });

  it('drops it when only data-src carries the marker', () => {
    // VS Code's own image rule wraps this one: it rewrites src to a
    // webview resource URI but stores the original in data-src first.
    const rewritten = token({
      src: 'https://file+.vscode-resource.vscode-cdn.net/c/docs/images/orders.svg',
      'data-src': 'images/orders.svg#plantuml-local',
    });

    const rule = imageRule(makeHarness(), '<img data-fallback="original">');
    expect(rule([rewritten], 0, {}, {}, self)).toBe('');
  });

  it('delegates unmarked images to the previous rule', () => {
    const rule = imageRule(makeHarness(), '<img data-fallback="original">');
    const plain = token({ src: 'images/photo.png' });

    expect(rule([plain], 0, {}, {}, self)).toBe('<img data-fallback="original">');
  });

  it('falls back to renderToken when no previous rule exists', () => {
    const rule = imageRule(makeHarness());
    const plain = token({ src: 'images/photo.png' });

    expect(rule([plain], 0, {}, {}, self)).toBe('<img data-fallback="renderToken">');
  });

  it('shows marked images when hiding is turned off', () => {
    const rule = imageRule(
      makeHarness({ hideExportedImages: false }),
      '<img data-fallback="original">'
    );
    const marked = token({ src: 'images/orders.svg#plantuml-local' });

    expect(rule([marked], 0, {}, {}, self)).toBe('<img data-fallback="original">');
  });
});

describe('a diagram with a local include', () => {
  const SOURCE = '@startuml\n!include common.puml\nAlice -> Bob\n@enduml';
  const A = { currentDocument: 'file:///a/doc.md' };
  const B = { currentDocument: 'file:///b/doc.md' };

  it('is drawn for its document, and again for another document, whose includes are other files', async () => {
    const h = makeHarness();
    h.fence('plantuml', SOURCE, A);
    await h.settle();
    expect(h.deps.render).toHaveBeenLastCalledWith(SOURCE, false, 'file:///a/doc.md');
    expect(h.fence('plantuml', SOURCE, A)).toContain(`<svg>${SOURCE}</svg>`);

    expect(h.fence('plantuml', SOURCE, B)).toContain('plantuml-loading');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
    expect(h.deps.render).toHaveBeenLastCalledWith(SOURCE, false, 'file:///b/doc.md');
  });

  it('says above the drawing why each include failed', async () => {
    const h = makeHarness({
      render: () =>
        Promise.resolve({ svg: '<svg>cannot include</svg>', failedIncludes: new Map([['common.puml', 'not found']]), dependencies: [] }),
    });
    h.fence('plantuml', SOURCE, A);
    await h.settle();
    const html = h.fence('plantuml', SOURCE, A);
    expect(html).toContain('<div class="plantuml-notice">cannot include common.puml (not found)</div>');
    expect(html.indexOf('plantuml-notice')).toBeLessThan(html.indexOf('<svg>'));
  });

  it('leaves a diagram without one shared between documents, as before', async () => {
    const PLAIN = '@startuml\nAlice -> Bob\n@enduml';
    const h = makeHarness();
    h.fence('plantuml', PLAIN, A);
    await h.settle();
    expect(h.fence('plantuml', PLAIN, B)).toContain(`<svg>${PLAIN}</svg>`);
    expect(h.deps.render).toHaveBeenCalledTimes(1);
  });
});

describe('a diagram whose included files change', () => {
  const COMMON = '/ws/docs/common.puml';
  const SOURCE = '@startuml\n!include common.puml\nAlice -> Bob\n@enduml';
  const OTHER = '@startuml\n!include other.puml\nCarol -> Dave\n@enduml';
  const DOC = { currentDocument: 'file:///docs/a.md' };
  const drawn = (source: string): DiagramRender => ({
    svg: `<svg>${source}</svg>`,
    failedIncludes: new Map(),
    dependencies: source.includes('common') ? [COMMON] : ['/ws/docs/other.puml'],
  });
  const draw = (source: string): Promise<DiagramRender> => Promise.resolve(drawn(source));

  it.each(['onChange', 'onSave', 'manual'] as const)('recovers from a failing include in %s mode', async (updateMode) => {
    const failure = new DrawingFailure('page in fragment', { requests: [], libraries: [] }, [COMMON]);
    const render = vi.fn(draw).mockRejectedValueOnce(failure);
    const h = makeHarness({ render, updateMode });
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('page in fragment');
    h.plugin.filesChanged(new Map([['/ws/docs/unrelated.puml', true]]));
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('page in fragment');
    expect(render).toHaveBeenCalledTimes(1);
    h.plugin.filesChanged(new Map([[COMMON, false]]));
    if (updateMode !== 'onChange') {
      expect(h.fence('plantuml', SOURCE, DOC)).toContain('page in fragment');
      expect(h.fence('plantuml', SOURCE, DOC)).toContain('not updated');
      expect(render).toHaveBeenCalledTimes(1);
      h.plugin.filesChanged(new Map([[COMMON, true]]));
      if (updateMode === 'manual') {
        expect(h.fence('plantuml', SOURCE, DOC)).toContain('page in fragment');
        h.plugin.accept(DOC.currentDocument, [SOURCE]);
      }
    }
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(render).toHaveBeenCalledTimes(2);
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('<svg>');
  });

  it('retries a failed drawing when its dependency changed before the error arrived', async () => {
    let reject: (error: Error) => void = () => undefined;
    const render = vi.fn(draw).mockImplementationOnce(() => new Promise<DiagramRender>((_, fail) => { reject = fail; }));
    const h = makeHarness({ render });
    h.fence('plantuml', SOURCE, DOC);
    await h.started();
    h.plugin.filesChanged(new Map([[COMMON, true]]));
    reject(new DrawingFailure('page in fragment', { requests: [], libraries: [] }, [COMMON]));
    await h.settle();
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('<svg>');
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('is drawn again, and only the diagrams that include the changed file are', async () => {
    const h = makeHarness({ render: draw });
    h.fence('plantuml', SOURCE, DOC);
    h.fence('plantuml', OTHER, DOC, [SOURCE]);
    await h.settle();
    // The refresh that follows shows both.
    h.fence('plantuml', SOURCE, DOC);
    h.fence('plantuml', OTHER, DOC, [SOURCE]);
    expect(h.deps.render).toHaveBeenCalledTimes(2);

    const before = h.refreshes();
    h.plugin.filesChanged(new Map([[COMMON, false]]));
    expect(h.refreshes()).toBe(before + 1);
    // What was there stays while it is drawn again.
    expect(h.fence('plantuml', SOURCE, DOC)).toContain(`<svg>${SOURCE}</svg>`);
    h.fence('plantuml', OTHER, DOC, [SOURCE]);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(3);
    expect(h.deps.render).toHaveBeenLastCalledWith(SOURCE, false, 'file:///docs/a.md');
  });

  it('is left alone, without a refresh, by a change to a file it does not include', async () => {
    const h = makeHarness({ render: draw });
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    const before = h.refreshes();
    h.plugin.filesChanged(new Map([['/ws/docs/unrelated.puml', true]]));
    expect(h.refreshes()).toBe(before);
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(1);
  });

  it('with onSave, says it is not updated after an edit, and is drawn again once the file is saved', async () => {
    const h = makeHarness({ render: draw, updateMode: 'onSave' });
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();

    h.plugin.filesChanged(new Map([[COMMON, false]]));
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('not updated (onSave)');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(1);

    h.plugin.filesChanged(new Map([[COMMON, true]]));
    expect(h.fence('plantuml', SOURCE, DOC)).not.toContain('not updated');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
    expect(h.fence('plantuml', SOURCE, DOC)).not.toContain('not updated');
  });

  it('with onSave, is drawn again when its own document is saved', async () => {
    const h = makeHarness({ render: draw, updateMode: 'onSave' });
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    h.plugin.filesChanged(new Map([[COMMON, false]]));
    h.plugin.accept('file:///docs/a.md', [SOURCE]);
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
  });

  it('with manual, only says it is not updated, until everything is drawn again', async () => {
    const h = makeHarness({ render: draw, updateMode: 'manual' });
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    h.plugin.filesChanged(new Map([[COMMON, true]]));
    expect(h.fence('plantuml', SOURCE, DOC)).toContain('not updated (manual)');
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(1);

    h.plugin.clearCache();
    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
  });

  it('is drawn again when a file it read changed while it was drawing', async () => {
    let finish: (value: DiagramRender) => void = () => undefined;
    let calls = 0;
    const h = makeHarness({
      render: (source) => (calls++ === 0 ? new Promise<DiagramRender>((resolve) => (finish = resolve)) : draw(source)),
    });
    h.fence('plantuml', SOURCE, DOC);
    await h.started();
    h.plugin.filesChanged(new Map([[COMMON, false]]));
    finish(drawn(SOURCE));
    await h.settle();

    h.fence('plantuml', SOURCE, DOC);
    await h.settle();
    expect(h.deps.render).toHaveBeenCalledTimes(2);
  });
});
