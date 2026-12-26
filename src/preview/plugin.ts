import type MarkdownIt from 'markdown-it';

import {
  EMOJI_UNAVAILABLE,
  EXPORT_FRAGMENT,
  MAX_CACHE_BYTES,
  MAX_CACHE_ENTRIES,
  MAX_DOCUMENTS_IN_VIEW,
  hasRemoteReference,
  isDiagramFence,
} from '../core/constants';
import { hasLocalInclude } from '../core/local-files';
import { notationLabel, unsupportedKinds } from '../core/notation';
import { diagramShape } from '../core/shape';
import type { DiagramRender, IncludedStyle, RenderLog } from '../core/types';
import { sameBlocks, type BlockText } from '../document/same-blocks';
import { failedDependencies } from '../includes/drawings';
import { changeTo } from '../includes/tracking';
import { drawReadable } from '../render/palette';
import { recognizeEngineError, recognizeEngineWarnings } from '../render/engine-error';
import type { Refresh } from './refresh';

/**
 * The markdown-it side of the extension.
 *
 * markdown-it's `fence` rule must return HTML synchronously, while
 * rendering is asynchronous. The two meet through a cache-and-refresh
 * cycle:
 *
 * 1. `fence` is called; if the SVG for this source is cached, return it.
 * 2. Otherwise start rendering in the background, and return the diagram
 *    this block showed last (or a placeholder the first time), so editing a
 *    block does not make the preview flicker.
 * 3. When the render settles, store the result and ask VS Code to
 *    refresh the preview (`requestRefresh`).
 * 4. The refreshed preview calls `fence` again; the cache hits and the
 *    diagram appears. Cache hits never request a refresh, so the cycle
 *    always terminates.
 *
 * With the update mode `onSave` or `manual`, a block that already shows a
 * diagram goes on being drawn from the text it had then, until its document
 * is saved or everything is drawn again; the diagram is marked as not
 * updated while the text is another.
 *
 * This module deliberately has no dependency on the `vscode` module —
 * everything host-specific arrives through {@link PluginDeps} — so the
 * whole cycle is unit-testable.
 */

/** User-visible strings, localised by the caller (vscode.l10n). */
export interface PluginLabels {
  errorMessage(message: string): string;
  rendered(bytes: number): string;
  renderFailed(message: string): string;
  /** Placeholder shown while a diagram renders for the first time. */
  loading: string;
  /** Heading of the error box. */
  failedTitle: string;
  /** Error for an empty ```plantuml block. */
  emptySource: string;
  /** Error for `!include https://…` and friends. */
  remoteReference: string;
  /** Error for a diagram that uses an emoji, which cannot be drawn here. */
  emojiUnavailable: string;
  /** Error for a block holding more than one diagram. */
  severalDiagrams: string;
  /** Error for a diagram split into pages with `newpage`. */
  pages: string;
  /** Note above a diagram drawn with `end`, the end line its block lacks. */
  missingEnd(end: string): string;
  /** Note above a diagram drawn without the lines of its block above `start`. */
  beforeStart(start: string): string;
  /** Note above a diagram with a formula in `tag` (`<math>` or `<latex>`) shown as text. */
  formula(tag: string): string;
  /** Note above a diagram drawn without the diagram embedded in it with `{{ … }}`. */
  embeddedDiagram: string;
  /** Note above a diagram drawn with placeholder text for an image the engine does not draw. */
  image: string;
  /** Note above a diagram not drawn again since its block changed. */
  notUpdated(mode: Exclude<UpdateMode, 'onChange'>): string;
  /** Note above a diagram whose local include of `path` failed, and why. */
  includeFailed(path: string, reason: string): string;
}

/**
 * When a changed block is drawn again: as it changes, once the document is
 * saved, or only when everything is drawn again on request.
 */
export type UpdateMode = 'onChange' | 'onSave' | 'manual';

export interface PluginDeps {
  /** Whether diagrams should currently render in dark colours. */
  isDark(): boolean;
  /**
   * Renders PlantUML source to sanitised SVG (the worker round-trip); its
   * local includes are looked for next to `document`, a URI.
   */
  render(source: string, dark: boolean, document: string | undefined): Promise<DiagramRender>;
  /**
   * The palette to draw `source` in when `dark` is asked for: the other one
   * for a diagram whose `!theme` cannot be read in it (src/render/palette.ts),
   * `included` telling what the files it included set, once drawn.
   */
  resolvePalette(source: string, dark: boolean, included?: IncludedStyle): Promise<boolean>;
  /** Asks VS Code to refresh Markdown previews (debounced by the caller). */
  requestRefresh: Refresh;
  /** Escapes text for inclusion in HTML. */
  escapeHtml(text: string): string;
  /** Whether images marked {@link EXPORT_FRAGMENT} are hidden in the preview. */
  hideExportedImages(): boolean;
  /** When the changed blocks of `document`, a URI, are drawn again. */
  updateMode(document: string): UpdateMode;
  /** Whether `document`, a URI, has edits that are not saved. */
  hasUnsavedEdits(document: string): boolean;
  log: RenderLog;
  labels: PluginLabels;
}

export interface PlantUmlPlugin {
  /** Passed to VS Code through the extension's `extendMarkdownIt` export. */
  extendMarkdownIt(md: MarkdownIt): MarkdownIt;
  /** Drops all cached renders (theme switches, user command). */
  clearCache(): void;
  /**
   * Takes the blocks of `document` as they are now, `blocks`, for the ones
   * to draw, as when it is saved with `onSave`. The caller refreshes the
   * preview.
   */
  accept(document: string, blocks: readonly { readonly source: string; readonly name: string | null }[]): void;
  /**
   * Files changed (path key → saved or changed on disk): the diagrams whose
   * local includes depend on one of them are drawn again under their update
   * mode — at once with `onChange`, once saved with `onSave` — or else marked
   * as not updated. The rest are left alone.
   */
  filesChanged(changes: ReadonlyMap<string, boolean>): void;
}

interface BoundedStore<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  delete(key: string): void;
  clear(): void;
}

/**
 * A Map bounded by both entry count and total size, evicting oldest-first.
 *
 * An entry count alone is a poor proxy for memory once sprites are in
 * play: a plain sequence diagram is a few KB, while one carrying a dozen
 * rasterised icons is 100-150 KB, so 200 entries can mean anything from
 * half a megabyte to thirty. Size is counted in UTF-16 code units rather
 * than bytes on the wire — SVG is overwhelmingly ASCII, so the two are
 * close, and the point is to bound memory, not to be exact.
 */
function createBoundedStore<T extends { readonly length: number } = string>(
  maxEntries: number,
  maxSize: number,
  pinned: (key: string) => boolean = () => false
): BoundedStore<T> {
  /** Insertion order doubles as eviction order. */
  const entries = new Map<string, T>();
  let size = 0;

  function drop(key: string): void {
    const existing = entries.get(key);
    if (existing !== undefined) {
      size -= existing.length;
      entries.delete(key);
    }
  }

  /** The oldest entry that may go: not pinned, and not the one just set. */
  function oldestEvictable(newest: string): string | undefined {
    for (const key of entries.keys()) {
      if (key !== newest && !pinned(key)) {
        return key;
      }
    }
    return undefined;
  }

  return {
    get: (key): T | undefined => entries.get(key),
    delete: drop,
    clear: (): void => {
      entries.clear();
      size = 0;
    },
    set(key, value): void {
      // Re-insert so a refreshed entry counts as the newest.
      drop(key);
      entries.set(key, value);
      size += value.length;

      while (entries.size > maxEntries || (size > maxSize && entries.size > 1)) {
        const oldest = oldestEvictable(key);
        if (oldest === undefined) {
          break;
        }
        drop(oldest);
      }
    },
  };
}

/** What markdown-it says of a fence, as far as it is read here. */
interface Fence {
  readonly type: string;
  readonly info: string;
  readonly content: string;
}

/** A diagram block of a document, as its preview shows it. */
interface ShownBlock extends BlockText {
  text: string;
  name: string | null;
  /**
   * The text it is drawn from: with `onSave` or `manual`, the one it had
   * when it was first shown, or last saved.
   */
  taken: string;
  /** What was drawn of it last, with the notes above; undefined until something was. */
  drawn?: string;
}

/** The diagram blocks of a document, as its preview shows them. */
interface ShownDocument {
  /** What VS Code drew the preview with. */
  readonly env: unknown;
  readonly blocks: Map<Fence, ShownBlock>;
  /** The blocks of the preview before, less those found in this one. */
  before: ShownBlock[];
  /**
   * Blocks of earlier previews whose edits wait to be drawn. A fence being
   * written above a block holds it until the fence is closed, and a block
   * being moved is nowhere for a moment: they are known again by their text.
   */
  gone: ShownBlock[];
  readonly length: number;
}

/** How many blocks that are gone from a document are still known in case they come back. */
const MAX_GONE = 50;

export function createPlantUmlPlugin(deps: PluginDeps): PlantUmlPlugin {
  /**
   * Document → the keys of the diagrams its latest preview showed, for the
   * documents previewed last. Those are never evicted: with more diagrams
   * in view than the cache holds, the next refresh would render an evicted
   * one again, its render would evict another, and the preview would never
   * settle.
   */
  const inView = new Map<string, { env: unknown; keys: Set<string> }>();

  function isInView(key: string): boolean {
    for (const pass of inView.values()) {
      if (pass.keys.has(key)) {
        return true;
      }
    }
    return false;
  }

  /** Notes that `document`'s preview, being drawn with `env`, shows `key`. */
  function showing(document: string, env: unknown, key: string): void {
    let pass = inView.get(document);
    // VS Code draws a preview with a new env each time: a new pass.
    if (pass === undefined || pass.env !== env) {
      inView.delete(document);
      pass = { env, keys: new Set<string>() };
      inView.set(document, pass);
      if (inView.size > MAX_DOCUMENTS_IN_VIEW) {
        const oldest = inView.keys().next().value;
        if (oldest !== undefined) {
          inView.delete(oldest);
        }
      }
    }
    pass.keys.add(key);
  }

  /** key → sanitised SVG in the wrapper that names its palette. */
  const rendered = createBoundedStore(MAX_CACHE_ENTRIES, MAX_CACHE_BYTES, isInView);
  /** key → error message for renders that failed. */
  const failed = createBoundedStore(MAX_CACHE_ENTRIES, MAX_CACHE_BYTES, isInView);
  /**
   * Document → its blocks, with the diagram each showed last. A source that
   * changed by one character is a cache miss; showing what was there until
   * the new render lands keeps the preview from flickering while the author
   * types. The blocks of the documents in view are never forgotten: which
   * edits of theirs wait would be too.
   */
  const shown = createBoundedStore<ShownDocument>(MAX_CACHE_ENTRIES, MAX_CACHE_BYTES, (document) => inView.has(document));
  /**
   * Key → the document and the paths that a cached diagram with a local
   * include depends on: a change to one of them makes the drawing stale.
   */
  const dependents = new Map<string, { document: string | undefined; paths: readonly string[] }>();
  /** Keys shown although a file they include changed, as their update mode has them wait. */
  const stale = new Set<string>();
  /** Key → the files that changed while it was rendering, weighed once it lands. */
  const changedWhileRendering = new Map<string, Map<string, boolean>>();

  /**
   * Takes a change to the files `key` depends on: drawn again when the update
   * mode allows, otherwise marked as not updated. False when none is touched.
   */
  function react(
    key: string,
    entry: { document: string | undefined; paths: readonly string[] },
    changes: ReadonlyMap<string, boolean>
  ): boolean {
    const change = changeTo(entry.paths, changes);
    if (change === 'none') {
      return false;
    }
    const mode = entry.document === undefined ? 'onChange' : deps.updateMode(entry.document);
    if (mode === 'onChange' || (mode === 'onSave' && change === 'saved')) {
      rendered.delete(key);
      failed.delete(key);
      dependents.delete(key);
      stale.delete(key);
    } else {
      stale.add(key);
    }
    return true;
  }

  /**
   * A diagram with a local include draws the files next to its document,
   * so the same source in another document is another diagram.
   */
  function cacheKey(source: string, dark: boolean, document: string | undefined): string {
    const where = hasLocalInclude(source) ? `${document ?? ''}\n` : '';
    return `${dark ? 'dark' : 'light'}\n${where}${source}`;
  }

  function isPlantUmlFence(token: { type?: string; info: string } | undefined): boolean {
    return token !== undefined && isDiagramFence(token.info);
  }

  /**
   * The document VS Code is previewing, as a URI, or undefined when it is
   * not known (markdown-it rendering a plain string).
   */
  function documentOf(env: unknown): string | undefined {
    // A vscode.Uri, whose toString() is the URI.
    const document = (env as { currentDocument?: { toString(): string } | null } | undefined)
      ?.currentDocument;
    return document === undefined || document === null ? undefined : document.toString();
  }

  /**
   * The block of `document` that `token` is, one of the `tokens` its preview
   * is being drawn from with `env`: the same as in the preview before, as
   * long as it can be told.
   */
  function blockOf(document: string, env: unknown, tokens: readonly Fence[], token: Fence): ShownBlock {
    let preview = shown.get(document);
    if (preview === undefined || preview.env !== env) {
      // VS Code draws a preview with a new env each time.
      const before = [...(preview?.blocks.values() ?? [])];
      const waiting = (preview?.before ?? []).filter(({ text, taken }) => text !== taken);
      const gone = [...(preview?.gone ?? []), ...waiting].slice(-MAX_GONE);
      const length = [...before, ...gone].reduce((sum, { text, taken, drawn = '' }) => sum + text.length + taken.length + drawn.length, 0);
      preview = { env, blocks: new Map(), before, gone, length };
      shown.set(document, preview);
    }
    const known = preview.blocks.get(token);
    if (known !== undefined) {
      return known;
    }
    const { blocks, before, gone } = preview;
    const fences = tokens.filter((each) => each.type === 'fence' && isPlantUmlFence(each) && !blocks.has(each));
    const now = fences.map((each) => ({ text: each.content.trim(), name: each.info.trim().split(/\s+/)[1] ?? null }));
    const was = sameBlocks(before, now);
    now.forEach((written, i) => {
      const at = was[i] ?? null;
      const back = at === null ? gone.findIndex(({ text }) => text === written.text) : -1;
      const block = at !== null ? before[at] : gone.splice(back, back === -1 ? 0 : 1)[0];
      blocks.set(fences[i]!, Object.assign(block ?? { taken: written.text }, written));
    });
    preview.before = before.filter((_, index) => !was.includes(index));
    return blocks.get(token) ?? { text: token.content.trim(), name: null, taken: token.content.trim() };
  }

  function startRender(source: string, dark: boolean, key: string, document: string | undefined): void {
    if (changedWhileRendering.has(key)) {
      return;
    }
    // Clearing the cache retires the old drawing even if another one
    // starts for the same key before the old one finishes.
    const during = new Map<string, boolean>();
    changedWhileRendering.set(key, during);
    const current = (): boolean => changedWhileRendering.get(key) === during;
    const track = (paths: readonly string[]): void => {
      stale.delete(key);
      if (paths.length === 0) {
        dependents.delete(key);
      } else {
        const entry = { document, paths };
        dependents.set(key, entry);
        react(key, entry, during);
      }
    };

    drawReadable(
      source,
      dark,
      (themed, asked, included) => deps.resolvePalette(themed, asked, included),
      (palette) => deps.render(source, palette, document)
    ).then(
        ({ result, palette }) => {
          if (!current()) {
            return;
          }
          const failure = recognizeEngineError(result.svg);
          const messages = failure === null
            ? recognizeEngineWarnings(result.svg)
            : result.failedIncludes.size === 0 ? [failure.message] : [];
          const notices = messages.flatMap((message) => {
            const translated = deps.labels.errorMessage(message);
            return translated === message ? [] : [`<div class="plantuml-notice">${deps.escapeHtml(translated)}</div>`];
          }).join('');
          rendered.set(key, notices + includeNotes(result.failedIncludes) + diagramHtml(result.svg, palette));
          failed.delete(key);
          track(result.dependencies);
          deps.log.debug(deps.labels.rendered(Buffer.byteLength(result.svg, 'utf8')));
        },
        (error: unknown) => {
          if (!current()) {
            return;
          }
          const message = error instanceof Error ? error.message : String(error);
          failed.set(key, EMOJI_UNAVAILABLE.test(message) ? deps.labels.emojiUnavailable : deps.labels.errorMessage(message));
          track(failedDependencies(error));
          deps.log.warn(deps.labels.renderFailed(deps.labels.errorMessage(message)));
        }
      )
      .finally(() => {
        if (current()) {
          changedWhileRendering.delete(key);
          deps.requestRefresh();
        }
      });
  }

  /**
   * Tells the stylesheet which palette the diagram was rendered with. The
   * backdrop must follow the diagram, not the page theme: with
   * `plantumlLocal.theme` pinned to light or dark, or a theme drawn in the
   * other palette, a page-based backdrop would erase the text (dark
   * diagrams draw white text and no background of their own).
   */
  function diagramHtml(svg: string, dark: boolean): string {
    return `<div class="plantuml-diagram plantuml-diagram--${dark ? 'dark' : 'light'}">${svg}</div>`;
  }

  /** Why each failed include failed, above the engine's "cannot include" drawing. */
  function includeNotes(failedIncludes: ReadonlyMap<string, string>): string {
    return [...failedIncludes]
      .map(
        ([path, reason]) =>
          `<div class="plantuml-notice">${deps.escapeHtml(deps.labels.includeFailed(path, reason))}</div>`
      )
      .join('');
  }

  function errorBlock(message: string, source?: string): string {
    const detail =
      source !== undefined ? `<pre class="plantuml-source">${deps.escapeHtml(source)}</pre>` : '';
    return (
      `<div class="plantuml-error"><strong>${deps.escapeHtml(deps.labels.failedTitle)}</strong>` +
      `<pre>${deps.escapeHtml(message)}</pre>${detail}</div>`
    );
  }

  return {
    clearCache(): void {
      rendered.clear();
      failed.clear();
      shown.clear();
      changedWhileRendering.clear();
      dependents.clear();
      stale.clear();
      deps.requestRefresh();
    },

    accept(document: string, written: readonly { readonly source: string; readonly name: string | null }[]): void {
      const blocks = [...(shown.get(document)?.blocks.values() ?? [])];
      const was = sameBlocks(blocks, written.map(({ source, name }) => ({ text: source, name })));
      written.forEach(({ source, name }, i) => {
        const block = blocks[was[i] ?? -1];
        if (block !== undefined) {
          Object.assign(block, { text: source, name, taken: source });
        }
      });
      // Saved: what it includes is drawn as it is now, as its own text is.
      for (const key of [...stale]) {
        if (dependents.get(key)?.document === document) {
          rendered.delete(key);
          failed.delete(key);
          dependents.delete(key);
          stale.delete(key);
        }
      }
    },

    filesChanged(changes: ReadonlyMap<string, boolean>): void {
      for (const seen of changedWhileRendering.values()) {
        for (const [path, saved] of changes) {
          seen.set(path, seen.get(path) === true || saved);
        }
      }
      let touched = false;
      for (const [key, entry] of [...dependents]) {
        // Gone from the cache meanwhile: drawn afresh when it is next shown.
        if (rendered.get(key) === undefined && failed.get(key) === undefined) {
          dependents.delete(key);
          stale.delete(key);
          continue;
        }
        touched = react(key, entry, changes) || touched;
      }
      if (touched) {
        deps.requestRefresh();
      }
    },

    extendMarkdownIt(md: MarkdownIt): MarkdownIt {
      // The reference updater writes `![name](images/name.svg#plantuml-local)`
      // after each exported block so other hosts show the diagram. In this
      // preview the block itself already renders, so a marked image would be
      // the same diagram twice; drop it here rather than with CSS, which
      // would depend on the fragment surviving VS Code's resource-URI
      // rewrite. VS Code's own image rule wraps this one and preserves the
      // original target in `data-src` before delegating, so both attributes
      // are checked.
      const imageFallback = md.renderer.rules.image?.bind(md.renderer.rules);
      md.renderer.rules.image = (tokens, index, options, env, self): string => {
        const token = tokens[index];
        const source = token?.attrGet('data-src') ?? token?.attrGet('src') ?? '';
        if (deps.hideExportedImages() && source.endsWith(EXPORT_FRAGMENT)) {
          return '';
        }
        return imageFallback !== undefined
          ? imageFallback(tokens, index, options, env, self)
          : self.renderToken(tokens, index, options);
      };

      const fallback = md.renderer.rules.fence?.bind(md.renderer.rules);

      md.renderer.rules.fence = (tokens, index, options, env, self): string => {
        const token = tokens[index];
        if (token === undefined) {
          return '';
        }
        // Everything that is not ```plantuml or ```puml stays untouched.
        if (!isPlantUmlFence(token)) {
          return fallback !== undefined
            ? fallback(tokens, index, options, env, self)
            : self.renderToken(tokens, index, options);
        }

        const written = token.content.trim();
        const document = documentOf(env);
        const mode = document === undefined ? 'onChange' : deps.updateMode(document);
        const block = document === undefined ? undefined : blockOf(document, env, tokens, token);
        // Text that is not waiting for a save is what the file holds: it was
        // changed outside VS Code, or saved without this preview being told.
        const saved = (): boolean => mode === 'onSave' && document !== undefined && !deps.hasUnsavedEdits(document);
        if (block !== undefined && block.taken !== written && (mode === 'onChange' || block.drawn === undefined || saved())) {
          block.taken = written;
        }
        const source = block?.taken ?? written;
        const waiting = (): string =>
          mode === 'onChange' ? '' : `<div class="plantuml-notice">${deps.escapeHtml(deps.labels.notUpdated(mode))}</div>`;
        // A cached drawing of the text as it is now, even one from another
        // block, does not mean the author has accepted this edit.
        const mark = source === written ? '' : waiting();

        if (source === '') {
          return mark + errorBlock(deps.labels.emptySource);
        }

        if (hasRemoteReference(source)) {
          return mark + errorBlock(deps.labels.remoteReference);
        }

        // The engine would draw only the first diagram or page, so say so
        // instead of drawing part of it.
        const shape = diagramShape(source);
        if (shape.kind === 'several') {
          return mark + errorBlock(deps.labels.severalDiagrams);
        }
        if (shape.kind === 'pages') {
          return mark + errorBlock(deps.labels.pages);
        }
        const unsupported = unsupportedKinds(shape.source);
        const notice = [
          shape.before === null ? null : deps.labels.beforeStart(shape.before.start),
          shape.addedEnd === null ? null : deps.labels.missingEnd(shape.addedEnd),
          ...unsupported.map((kind) => notationLabel(kind, deps.labels)),
        ]
          .filter((text): text is string => text !== null)
          .map((text) => `<div class="plantuml-notice">${deps.escapeHtml(text)}</div>`)
          .join('');

        const dark = deps.isDark();
        const key = cacheKey(shape.source, dark, document);
        if (document !== undefined) {
          showing(document, env, key);
        }
        if (stale.has(key) && mode === 'onChange') {
          // The update mode has changed since: draw it again now.
          rendered.delete(key);
          failed.delete(key);
          dependents.delete(key);
          stale.delete(key);
        }
        const html = rendered.get(key);
        const message = failed.get(key);
        const settled = html ?? (message === undefined ? undefined : errorBlock(message, source));
        if (settled !== undefined) {
          if (block !== undefined) {
            block.drawn = notice + settled;
          }
          return (stale.has(key) ? waiting() : mark) + notice + settled;
        }

        startRender(shape.source, dark, key, document);
        if (block !== undefined && block.drawn === undefined) {
          deps.requestRefresh.loading();
        }
        return (
          mark +
          (block?.drawn ??
            `${notice}<div class="plantuml-diagram plantuml-loading">${deps.escapeHtml(deps.labels.loading)}</div>`)
        );
      };

      return md;
    },
  };
}
