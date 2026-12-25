/**
 * The diagram viewer: a panel showing one diagram of a PlantUML file, kept
 * to that file while the focus moves elsewhere.
 *
 * The page (media/viewer/viewer.js) shows the SVG through an `<img>`
 * holding a Blob URL. As an image, nothing in the SVG can run, whatever the
 * sanitiser might have missed. Each time the page is created — again
 * whenever the panel comes back into view — it says so, and gets the list
 * of diagrams and the drawing again. All it keeps is the file and diagram
 * it is told to, for a restart, and how each diagram was zoomed.
 *
 * While the source of the diagram has an error of its own, the panel can
 * go on showing the diagram as it was last drawn without it, marked as
 * that, in place of the error the engine draws: what is being typed is
 * then read against the diagram it changes. The error is said as ever, and
 * the PNG and the copies take the source as it is, not the diagram kept.
 *
 * A screen reader is told what a drawing comes to, not that one is under
 * way: the file is drawn again each time it stops changing, and being told
 * each time would get in the way of typing. The image and the panel are
 * named after the diagram, by the title it draws, else by its name, else by
 * its place in the file.
 *
 * What the drawing shows of an element, a link or a title leads to the line
 * of the file it is written on (element-lines.ts). The page is told where
 * such places are, as rectangles, and nothing of what they are; it says
 * which one was chosen and of which drawing, and the line is looked up
 * here, in the text as it is by then.
 *
 * Like the exporter, this has no dependency on the `vscode` module: the
 * panel and the renderer arrive as ports, and the caller hands over the
 * file's text.
 */

import { elementLines } from './element-lines';
import { ViewerSelection, type TextChange } from './selection';
import { DIAGRAM_BACKDROP, EMOJI_UNAVAILABLE, hasRemoteReference } from '../core/constants';
import { splitLines } from '../core/lines';
import { notationLabel, unsupportedKinds } from '../core/notation';
import { diagramShape } from '../core/shape';
import type { DiagramCalls, DiagramRender, IncludedStyle } from '../core/types';
import { blockAtLine, type PlantUmlBlock } from '../document/blocks';
import type { PngSource } from '../export/exporter';
import { withIncludeReason } from '../includes/describe';
import { DrawingFailure } from '../includes/drawings';
import { changeTo } from '../includes/tracking';
import { drawReadable } from '../render/palette';
import { blamesSource, recognizeEngineError, recognizeEngineWarnings } from '../render/engine-error';
import { forEngine } from '../render/no-break-spaces';
import { drawnTitle } from '../render/title';

/** What the viewer needs of its panel. */
export interface ViewerPanel {
  post(message: unknown): Promise<boolean>;
}

/** Text shown in the panel, localised by the caller. */
export interface ViewerLabels {
  errorMessage(message: string): string;
  /** The name of an unnamed diagram, from its position counting from 1. */
  diagram(position: number): string;
  /**
   * What a screen reader calls an unnamed diagram among several: its
   * position counting from 1, in the file named `file`.
   */
  unnamed(position: number, file: string): string;
  /** A diagram in the list: its name and the line it starts on. */
  entry(name: string, line: number): string;
  rendering: string;
  /** What a screen reader is told once the diagram called `name` is drawn. */
  rendered(name: string): string;
  /** The webview could not display the image. */
  unreadable: string;
  /** The diagram shown is no longer in the file. */
  gone: string;
  /** No diagram is chosen yet: one is to be picked from the list. */
  choose: string;
  /** The file holds no diagram. */
  empty: string;
  remoteReference: string;
  emojiUnavailable: string;
  pages: string;
  /** A formula in `tag` (`<math>` or `<latex>`), which the engine shows as text. */
  formula(tag: string): string;
  /** A diagram embedded with `{{ … }}`, which the engine leaves out. */
  embeddedDiagram: string;
  /** An image the engine does not draw, writing placeholder text in its place. */
  image: string;
  engineError(message: string, line: number | null): string;
  /** The diagram is drawn in the palette `dark` names, as its colours are hard to read in the one asked for. */
  otherPalette(dark: boolean): string;
  /** The diagram shown is the one from before the error: what a screen reader is told after the error. */
  kept: string;
}

export interface ViewerDeps {
  /** Renders a diagram of the file at `document`, a URI, next to which its local includes are looked for. */
  render(source: string, dark: boolean, document: string): Promise<DiagramRender>;
  resolvePalette(source: string, dark: boolean, included?: IncludedStyle): Promise<boolean>;
  isDark(): boolean;
  /**
   * Whether the diagram of the file at `document`, a URI, stays as it was
   * last drawn while its source has an error.
   */
  keepsDiagram(document: string): boolean;
  exportPng(snapshot: ViewerSnapshot): Promise<void>;
  copySvgText(snapshot: ViewerSnapshot): Promise<void>;
  /**
   * What copying `diagram` of the file at `uri` puts on the clipboard: the
   * PNG Export Diagram as PNG would write, for the page to draw, or why
   * there is none.
   */
  copyPng(uri: string, diagram: PlantUmlBlock): Promise<PngSource | { error: string }>;
  /**
   * Shows the file in an editor at `line`, a line of the file counted from
   * 0, which a place chosen in the drawing leads to; with null, says that
   * the file has changed since the diagram was drawn.
   */
  showLine(line: number | null): Promise<void>;
  /**
   * What the calls of `source`, a diagram of the file at `document`, a URI,
   * declare and make, by its lines counted from 0
   * (src/language/diagram-calls.ts); null for none to tell. It stops
   * reading once `stale` says the answer is no longer wanted.
   */
  calls(source: string, document: string, stale: () => boolean): Promise<DiagramCalls | null>;
  labels: ViewerLabels;
}

export interface ViewerSnapshot {
  text: string;
  block: PlantUmlBlock;
  blocks: PlantUmlBlock[];
  targetToken: number;
}

/**
 * A place of a drawing that leads to a line, as the page names it: which
 * diagram was shown, which drawing of it, and which of the rectangles the
 * page was sent with that drawing, counted from 0.
 */
export interface ElementPlace {
  targetToken: number;
  generation: number;
  area: number;
}

type ViewerRequest =
  | { type: 'ready' }
  | { type: 'select'; index: number; listRevision: number }
  | { type: 'exportPng' | 'copySvg'; targetToken: number }
  | { type: 'copyPng'; targetToken: number; id: number }
  | ({ type: 'source' } & ElementPlace);

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * The place the page put in the context of its menu, as
 * `targetToken:generation:area`: null for anything else, as what the page
 * says is no more trusted than the page.
 */
export function parsePlace(value: unknown): ElementPlace | null {
  const numbers = typeof value === 'string' && /^\d{1,15}:\d{1,15}:\d{1,15}$/.test(value) ? value.split(':').map(Number) : [];
  const [targetToken, generation, area] = numbers;
  return positive(targetToken) && positive(generation) && area !== undefined ? { targetToken, generation, area } : null;
}

export function parseRequest(message: unknown): ViewerRequest | null {
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    return null;
  }
  const { type, index, id, listRevision, targetToken, generation, area } = message as Record<string, unknown>;
  if (type === 'ready') {return { type };}
  if (type === 'select' && positive(listRevision) && typeof index === 'number' && Number.isSafeInteger(index) && index >= 0) {
    return { type, listRevision, index };
  }
  if (!positive(targetToken)) {
    return null;
  }
  if (type === 'exportPng' || type === 'copySvg') {return { type, targetToken };}
  if (type === 'copyPng' && positive(id)) {return { type, targetToken, id };}
  if (type === 'source' && positive(generation) && typeof area === 'number' && Number.isSafeInteger(area) && area >= 0) {
    return { type, targetToken, generation, area };
  }
  return null;
}

/**
 * What the panel's context menu has the page do: take the next drag as
 * marking an area to zoom to, zoom the diagram to the width of the panel, or
 * move the view to an edge of the diagram or to its centre.
 */
export type ViewAction = 'zoomToArea' | 'fitWidth' | 'top' | 'bottom' | 'left' | 'right' | 'centre';

/** The zoom toolbar's text, localised by the caller. */
export interface ToolbarLabels {
  selectDiagram: string;
  toolbar: string;
  zoomOut: string;
  zoomIn: string;
  fit: string;
  actualSize: string;
  /** The toggle that has a drag mark an area to zoom to. */
  zoomToArea: string;
  find: {
    button: string;
    label: string;
    previous: string;
    next: string;
    source: string;
    close: string;
    count: string;
    none: string;
    partial: string;
    unavailable: string;
  };
  minimap: { label: string; help: string; fits: string; small: string };
  /** What a screen reader is told of a zoom it changed, the percentage in place of `{0}`. */
  zoomLevel: string;
  /** The PNG button, which exports the diagram shown. */
  exportPng: string;
  /** The Copy SVG button, which copies the diagram shown as SVG text. */
  copySvgText: string;
  /** The words on the Copy SVG button. */
  copySvgButton: string;
  /**
   * The Copy button, which copies the diagram shown as the PNG button
   * exports it, and what the page says of a copy.
   */
  copy: {
    text: string;
    label: string;
    copying: string;
    copied: string;
    /** A copy that failed, with the reason in place of `{0}`. */
    failed: string;
    /** The reason for a PNG the page could not draw at its size. */
    unmade: string;
    /** The reason for an image the clipboard did not take. */
    unwritten: string;
  };
  /** What marks a diagram shown as it was before an error. */
  kept: string;
}

/**
 * The body of the page, which media/viewer/viewer.js fills. Each button's
 * tooltip names the key that does the same. The status line is not read out
 * as it changes: what a screen reader is told goes to the two regions of
 * `announcer`, which take turns so that the same words are said again, as
 * VS Code's own announcements do.
 */
export function viewerBody(labels: ToolbarLabels, escape: (text: string) => string): string {
  const { find } = labels;
  const button = (id: string, text: string, label: string, key: string, more = ''): string =>
    `<button id="${id}" type="button" aria-label="${escape(label)}" title="${escape(`${label} (${key})`)}"${more}>${escape(text)}</button>`;
  return [
    `<header><select id="diagrams" aria-label="${escape(labels.selectDiagram)}" hidden></select><span id="status"></span>`,
    // The zoom, then PNG and Copy, which a narrow panel wraps together.
    '<div id="bar">',
    `<div id="tools" role="toolbar" aria-label="${escape(labels.toolbar)}">`,
    button('zoom-out', '−', labels.zoomOut, '-'),
    `<span id="zoom" data-spoken="${escape(labels.zoomLevel)}"></span>`,
    button('zoom-in', '+', labels.zoomIn, '+'),
    button('fit', labels.fit, labels.fit, '0', ' aria-pressed="true"'),
    button('actual', '100%', labels.actualSize, '1'),
    button('area', labels.zoomToArea, labels.zoomToArea, 'Z', ' aria-pressed="false"'),
    `<button id="minimap-toggle" type="button" aria-pressed="false" aria-describedby="minimap-help" disabled>${escape(labels.minimap.label)}</button>`,
    `<span id="minimap-help" hidden data-help="${escape(labels.minimap.help)}" data-fits="${escape(labels.minimap.fits)}" data-small="${escape(labels.minimap.small)}">${escape(labels.minimap.help)}</span>`,
    '</div>',
    button('find', find.button, find.label, '/', ' aria-controls="find-bar" aria-expanded="false" disabled'),
    '<div id="actions">',
    `<button id="export-png" type="button" aria-label="${escape(labels.exportPng)}" title="${escape(labels.exportPng)}">PNG</button>`,
    `<button id="copy-png" type="button" aria-label="${escape(labels.copy.label)}" title="${escape(labels.copy.label)}"` +
      ` data-copying="${escape(labels.copy.copying)}" data-copied="${escape(labels.copy.copied)}"` +
      ` data-failed="${escape(labels.copy.failed)}" data-unmade="${escape(labels.copy.unmade)}" data-unwritten="${escape(labels.copy.unwritten)}">` +
      `${escape(labels.copy.text)}</button>`,
    `<button id="copy-svg" type="button" aria-label="${escape(labels.copySvgText)}" title="${escape(labels.copySvgText)}">` +
      `${escape(labels.copySvgButton)}</button>`,
    '</div>',
    '</div>',
    '</header>',
    `<div id="find-bar" role="search" aria-label="${escape(find.label)}" hidden>`,
    `<input id="find-input" type="text" maxlength="256" autocomplete="off" spellcheck="false" aria-label="${escape(find.label)}" placeholder="${escape(find.label)}">`,
    `<span id="find-count" data-count="${escape(find.count)}" data-none="${escape(find.none)}" ` +
      `data-partial="${escape(find.partial)}" data-unavailable="${escape(find.unavailable)}"></span>`,
    button('find-previous', '↑', find.previous, 'Shift+Enter'),
    button('find-next', '↓', find.next, 'Enter'),
    button('find-source', '↗', find.source, 'Ctrl+Enter / ⌘+Enter', ' hidden'),
    button('find-close', '×', find.close, 'Esc'),
    '</div>',
    // Shown over a diagram kept from before an error, which it then
    // describes with the status line.
    `<div id="kept" hidden>${escape(labels.kept)}</div>`,
    // Focused, the drawing area is described by the status line. The
    // marquee outlines an area being marked to zoom to.
    '<main id="stage" tabindex="0" aria-describedby="status"><div id="canvas">' +
      '<img id="diagram" alt="" hidden draggable="false"><div id="find-hit" hidden></div><div id="marquee" hidden></div></div></main>',
    '<div id="minimap" aria-hidden="true" hidden><div id="minimap-content"><img id="minimap-image" alt="" draggable="false"><div id="minimap-view"></div></div></div>',
    '<div id="announcer"><div role="status"></div><div role="status"></div></div>',
  ].join('');
}

/** What the status line says of a drawing, and what a screen reader is told of it. */
interface Outcome {
  text: string;
  error: boolean;
  /** Whether there is no drawing to show with it. */
  clear: boolean;
  spoken: string;
}

/** One PlantUML file's viewer. */
export class DiagramViewer {
  private readonly selection: ViewerSelection;
  private targetToken = 0;
  private lost = false;
  private resetViews = false;
  private renderedToken = -1;
  /** Counts draws, so an older render finishing late is dropped. */
  private generation = 0;
  /** Says the diagram is not drawn again since the file changed, or ''. */
  private note = '';
  /** The source the drawing shown is of, or the one under way; null for none. */
  private drawnFrom: string | null = null;
  /** Whether a file that drawing includes has changed since. */
  private includesChanged = false;
  /** What came of the drawing, given the line of the file its source starts on; null until it has landed. */
  private outcome: ((sourceLine: number) => Outcome) | null = null;
  /** What the local includes of the diagram drawn last looked at (path keys). */
  private dependencies: readonly string[] = [];
  private reading?: { changes: Map<string, boolean>; react?: (change: 'edited' | 'saved') => void };
  /**
   * A diagram as it was last drawn without an error, to show while its
   * source has one, with the key of the diagram it is of: null when none
   * is kept.
   */
  private kept: { key: string; svg: string; backdrop: string; label: string } | null = null;
  /**
   * Where the drawing the page was sent last leads to a line: which drawing
   * it is, the line of its source each rectangle sent with it is for, and
   * the lines of that source as it was drawn. Null for a drawing that leads
   * nowhere, and while none is shown.
   */
  private places: { targetToken: number; generation: number; lines: readonly number[]; text: readonly string[] } | null = null;
  /** Set once the panel is closed: there is no page to send to. */
  private closed = false;

  constructor(
    private readonly panel: ViewerPanel,
    private readonly deps: ViewerDeps,
    /** The file's name without its extension, which names a lone diagram. */
    private readonly fileName: string,
    /** The file's URI, which the page keeps so the panel can come back after a restart. */
    private readonly uri: string
  ) {
    this.selection = new ViewerSelection(fileName);
  }

  restore(state: Parameters<ViewerSelection['restore']>[0], text: string): void {
    this.selection.read(text);
    this.selection.restore(state);
    this.resetViews = true;
    this.invalidate();
  }

  private invalidate(): void {
    this.targetToken++;
    this.generation++;
    this.dependencies = [];
    this.reading = undefined;
    this.renderedToken = -1;
    this.places = null;
  }

  /** The panel is closed: what is under way is dropped, and nothing more is sent. */
  dispose(): void {
    this.closed = true;
    this.kept = null;
    this.invalidate();
  }

  /**
   * Sends the page a message, unless the panel is closed: VS Code throws at
   * whoever asks a closed panel for its webview, and what was under way when
   * it closed (a copy being drawn) has no page to answer.
   */
  private send(message: unknown): Promise<boolean> {
    return this.closed ? Promise.resolve(false) : this.panel.post(message);
  }

  select(text: string, line: number | null): void {
    this.selection.read(text);
    const at = line === null ? null : blockAtLine(this.selection.diagrams, line);
    this.selection.choose(at ? this.selection.diagrams.indexOf(at) : 0);
    this.selection.waiting = this.selection.diagrams.length === 0;
    this.lost = false;
    this.invalidate();
  }

  async show(text: string, line: number | null): Promise<void> {
    this.select(text, line);
    await this.update(text);
  }

  /**
   * Updates identity synchronously even when drawing is deferred until a
   * save. True once there is a diagram to show where there was none.
   */
  sync(text: string, changes?: readonly TextChange[], replaced = false): boolean {
    const before = this.selection.current;
    this.selection.read(text, changes, replaced);
    if (before !== this.selection.current) {
      this.lost = !this.selection.current;
      this.invalidate();
    }
    return before === undefined && this.selection.current !== undefined;
  }

  /** A reopened document, or a changed version for which no edit event was delivered. */
  reconcile(text: string): void {
    this.sync(text, undefined, true);
    void this.list();
    if (!this.selection.current) {
      void this.noSelection();
    }
  }

  /**
   * Takes a change of the file. True when it is to be drawn again, which is
   * left to the caller; with `note`, which says that it is not, it is not
   * drawn, and the note is shown if the diagram shown is another one now.
   */
  changed(text: string, changes: readonly TextChange[], replaced: boolean, note: string | null): boolean {
    if (this.sync(text, changes, replaced)) {
      void this.update(text);
      return false;
    }
    void this.list();
    if (!this.selection.current) {
      void this.noSelection();
      return false;
    }
    if (note === null) {
      return true;
    }
    if (this.includesChanged || this.shown()?.source !== this.drawnFrom) {
      void this.outOfDate(note);
    } else {
      // Another diagram of the file was edited, or the edit was undone.
      this.note = '';
      void this.tell();
    }
    return false;
  }

  /** The diagram chosen, as the text read last has it. */
  private shown(): PlantUmlBlock | undefined {
    const { current, diagrams } = this.selection;
    return current === undefined ? undefined : diagrams[current.index];
  }

  /**
   * The line the diagram the panel has chosen starts on, in the text read
   * last: the first line for a file that is one diagram with no start line.
   * It does not wait for the diagram to be drawn. Null while the panel has
   * no diagram chosen, as in a file with none, or once the one chosen can no
   * longer be told from another.
   */
  sourceLine(): number | null {
    const current = this.selection.current;
    return current === undefined ? null : (this.selection.diagrams[current.index]?.openLine ?? null);
  }

  /**
   * The line of the file that `place` of the drawing leads to, counted from
   * 0, in the text read last: the line it was drawn from where that still
   * reads the same, or else the one line of the diagram that does, as lines
   * may have come or gone above it since. Null when the place is not of the
   * drawing sent last, or the line is no longer told.
   */
  elementLine(place: ElementPlace): number | null {
    const places = this.places;
    const current = this.selection.current;
    const diagram = current === undefined ? undefined : this.selection.diagrams[current.index];
    if (
      places === null ||
      diagram === undefined ||
      place.targetToken !== this.targetToken ||
      place.targetToken !== places.targetToken ||
      place.generation !== places.generation
    ) {
      return null;
    }
    const line = places.lines[place.area];
    const drawn = line === undefined ? undefined : places.text[line];
    const shape = diagramShape(diagram.source);
    if (line === undefined || drawn === undefined || shape.kind !== 'drawable') {
      return null;
    }
    const now = splitLines(shape.source);
    if (now[line] === drawn) {
      return diagram.sourceLine + line;
    }
    const same = now.flatMap((written, index) => (written === drawn ? [index] : []));
    return same.length === 1 && same[0] !== undefined ? diagram.sourceLine + same[0] : null;
  }

  snapshot(token: number): ViewerSnapshot | null {
    const current = this.selection.current;
    if (token !== this.targetToken || token !== this.renderedToken || !current) {
      return null;
    }
    return { text: this.selection.text, block: this.selection.diagrams[current.index]!, blocks: this.selection.diagrams, targetToken: token };
  }

  async receive(message: unknown, text: string): Promise<void> {
    const request = parseRequest(message);
    if (!request) {
      return;
    }
    const before = this.selection.revision;
    this.sync(text);
    if (request.type === 'ready') {
      this.selection.revision++;
      this.invalidate();
      const drawing = this.update(text);
      this.resetViews = false;
      await drawing;
    } else if (request.type === 'select') {
      if (request.listRevision !== this.selection.revision) {
        await this.list();
        return;
      }
      if (request.index >= this.selection.diagrams.length) {
        return;
      }
      this.selection.choose(request.index);
      this.lost = false;
      this.invalidate();
      await this.update(text);
    } else {
      if (before !== this.selection.revision) {
        void this.list();
        if (!this.selection.current) {
          void this.noSelection();
        }
      }
      if (request.type === 'source') {
        await this.deps.showLine(this.elementLine(request));
        return;
      }
      const snapshot = this.snapshot(request.targetToken);
      if (request.type === 'copyPng') {
        await this.copy(snapshot?.block, request.id, request.targetToken);
      } else if (snapshot) {
        await (request.type === 'exportPng' ? this.deps.exportPng(snapshot) : this.deps.copySvgText(snapshot));
      }
    }
  }

  private list(): Promise<boolean> {
    const { labels } = this.deps;
    const resetViews = this.resetViews;
    return this.send({
      type: 'diagrams',
      resetViews,
      viewKey: this.selection.current?.key,
      listRevision: this.selection.revision,
      targetToken: this.targetToken,
      generation: this.generation,
      items: this.selection.diagrams.map((d, i) => labels.entry(d.name ?? labels.diagram(i + 1), d.openLine + 1)),
      selected: this.selection.current?.index ?? -1,
      keep: { uri: this.uri, stateVersion: 2, ...this.selection.saved() },
    });
  }

  private noSelection(): Promise<void> {
    const { labels } = this.deps;
    const reason = !this.selection.diagrams.length ? labels.empty : this.lost ? labels.gone : labels.choose;
    return this.status(reason, this.lost, true);
  }

  /**
   * Keeps the diagram shown, saying with `note` that a file it includes has
   * changed since it was drawn, for a file drawn again only on save or on
   * request.
   */
  async stale(note: string): Promise<void> {
    this.includesChanged = true;
    await this.outOfDate(note);
  }

  /** Says `note` of the diagram shown. A render still in progress keeps it once it lands. */
  private async outOfDate(note: string): Promise<void> {
    this.note = note;
    await this.status(note, false, false);
  }

  /** Says what came of the drawing, by where its diagram is in the file now; nothing while one is under way. */
  private async tell(): Promise<void> {
    const diagram = this.shown();
    if (this.outcome !== null && diagram !== undefined) {
      const { text, error, clear, spoken } = this.outcome(diagram.sourceLine);
      await this.status(text, error, clear, spoken);
    }
  }

  /** Says why there is no drawing of the diagram: `reason`. */
  private async fail(reason: string): Promise<void> {
    this.outcome = (): Outcome => {
      const text = this.withPendingEdit(reason);
      return { text, error: true, clear: true, spoken: text };
    };
    await this.tell();
  }

  /** Has the page do `action`, chosen in the panel's context menu. */
  async act(action: ViewAction): Promise<void> {
    await this.send({ type: 'act', action });
  }

  /**
   * How `changes` (path key → saved or changed on disk) touch the files the
   * diagram shown includes: 'none' when they do not.
   */
  dependsOn(changes: ReadonlyMap<string, boolean>): 'none' | 'edited' | 'saved' {
    return changeTo(this.dependencies, changes);
  }

  /** A file may change before the drawing tells us which files it read. */
  filesChanged(changes: ReadonlyMap<string, boolean>, react: (change: 'edited' | 'saved') => void): void {
    const change = this.dependsOn(changes);
    if (change !== 'none') {
      react(change);
    } else if (this.reading !== undefined) {
      this.reading.react = react;
      for (const [path, saved] of changes) {
        this.reading.changes.set(path, saved || this.reading.changes.get(path) === true);
      }
    }
  }

  private watch(paths: readonly string[]): void {
    this.dependencies = paths;
    const reading = this.reading;
    this.reading = undefined;
    if (reading?.react !== undefined) {
      this.filesChanged(reading.changes, reading.react);
    }
  }

  /** Lists the diagrams of `text` and draws the one shown, again. */
  async update(text: string): Promise<void> {
    this.sync(text);
    const generation = ++this.generation;
    this.reading = undefined;
    this.note = '';
    this.includesChanged = false;
    this.outcome = null;
    const { labels } = this.deps;
    const current = this.selection.current;
    const index = current?.index ?? -1;
    const diagram = this.selection.diagrams[index];
    this.drawnFrom = diagram?.source ?? null;
    await this.list();
    if (generation !== this.generation) {
      return;
    }
    if (!diagram || !current) {
      // Which diagram the one kept was of can no longer be told.
      this.kept = null;
      await this.noSelection();
      return;
    }

    if (hasRemoteReference(diagram.source)) {
      await this.fail(labels.remoteReference);
      return;
    }
    const shape = diagramShape(diagram.source);
    if (shape.kind !== 'drawable') {
      await this.fail(labels.pages);
      return;
    }

    await this.status(labels.rendering, false, false, null);
    if (generation !== this.generation) {
      return;
    }
    // What the calls of its lines declare and make is read while it is drawn
    // (element-lines.ts); a reading that fails leaves them untold.
    const calls = this.deps.calls(shape.source, this.uri, () => generation !== this.generation).catch(() => null);
    try {
      const asked = this.deps.isDark();
      this.reading = { changes: new Map() };
      const { result, palette: dark } = await drawReadable(
        shape.source,
        asked,
        (source, palette, included) => this.deps.resolvePalette(source, palette, included),
        (palette) => this.deps.render(shape.source, palette, this.uri)
      );
      const { svg, failedIncludes, dependencies, elements } = result;
      if (generation !== this.generation) {
        return;
      }
      this.watch(dependencies);
      if (generation !== this.generation) {
        return;
      }
      // The engine draws its errors.
      const failure = recognizeEngineError(svg);
      const drawn = {
        svg,
        backdrop: dark ? DIAGRAM_BACKDROP.dark : DIAGRAM_BACKDROP.light,
        label: drawnTitle(svg) ?? diagram.name ?? labels.unnamed(index + 1, this.fileName),
      };
      if (!this.deps.keepsDiagram(this.uri)) {
        this.kept = null;
      } else if (failure === null) {
        this.kept = { key: current.key, ...drawn };
      }
      // An error the engine blames on the source itself leaves the diagram
      // as it was last drawn without it, in the palette it was drawn in,
      // when this diagram was: a line being typed is often no diagram yet.
      // An include that failed, as anything else, is shown as drawn.
      const before =
        failure !== null && failedIncludes.size === 0 && blamesSource(failure) && this.kept?.key === current.key ? this.kept : null;
      const { label } = before ?? drawn;
      // A diagram kept from before an error was drawn from another text:
      // it leads nowhere.
      const read = before === null && elements !== undefined ? await calls : null;
      if (generation !== this.generation) {
        return;
      }
      this.renderedToken = this.targetToken;
      // By the lines as the engine had them, which are where the document has them.
      const places = before === null ? elementLines(elements, forEngine(shape.source), read) : null;
      this.places =
        places === null ? null : { targetToken: this.targetToken, generation, lines: places.lines, text: splitLines(shape.source) };
      await this.send({
        type: 'render',
        unreadable: labels.unreadable,
        targetToken: this.targetToken,
        generation,
        svg: (before ?? drawn).svg,
        backdrop: (before ?? drawn).backdrop,
        // Which diagram this is, so the page keeps each one's zoom apart.
        key: current.key,
        // What the image and the drawing area are called.
        label,
        // Whether it is the diagram from before an error, which the page marks.
        kept: before !== null,
        // Where it leads to a line: rectangles, and no word of what is there.
        ...(places === null ? {} : { areas: { width: places.width, height: places.height, boxes: places.boxes } }),
      });
      if (generation !== this.generation) {
        return;
      }
      // The drawing of an error stays unless a diagram is kept in its
      // place, and the reason is named with the line of the file it points
      // to. sourceLine counts from 0 and the engine's line from 1.
      if (failure === null) {
        const warnings = recognizeEngineWarnings(svg).flatMap((message) => {
          const translated = labels.errorMessage(message);
          return translated === message ? [] : [translated];
        });
        // And what the engine drew the diagram without.
        const leftOut = unsupportedKinds(shape.source).map((kind) => notationLabel(kind, labels));
        this.outcome = (): Outcome => {
          // Not drawn as asked: say why, unless the drawing is not up to date.
          const why = this.note === '' && dark !== asked ? labels.otherPalette(dark) : this.note;
          const text = [...warnings, ...leftOut, why].filter((part) => part !== '').join(' ');
          return { text, error: false, clear: false, spoken: [labels.rendered(label), text].filter((part) => part !== '').join(' ') };
        };
      } else {
        this.outcome = (sourceLine): Outcome => {
          const line = failure.line === null ? null : sourceLine + failure.line;
          const text = this.withPendingEdit(labels.engineError(withIncludeReason(failure.message, failedIncludes), line));
          return { text, error: true, clear: false, spoken: before === null ? text : `${text} ${labels.kept}` };
        };
      }
      await this.tell();
    } catch (error: unknown) {
      if (generation !== this.generation) {
        return;
      }
      if (this.reading !== undefined) {
        this.watch(error instanceof DrawingFailure ? error.dependencies : []);
        if (generation !== this.generation) {
          return;
        }
      }
      const message = error instanceof Error ? error.message : String(error);
      await this.fail(EMOJI_UNAVAILABLE.test(message) ? labels.emojiUnavailable : labels.errorMessage(message));
    }
  }

  private withPendingEdit(reason: string): string {
    return this.note === '' ? reason : `${reason} ${this.note}`;
  }

  /**
   * Answers the page's copy `id` of `diagram`: what to draw onto the
   * clipboard, or why nothing will be. The page waits for an answer either
   * way, so an error is answered too.
   */
  private async copy(diagram: PlantUmlBlock | undefined, id: number, targetToken: number): Promise<void> {
    let drawn: PngSource | { error: string };
    try {
      drawn = diagram === undefined ? { error: this.deps.labels.gone } : await this.deps.copyPng(this.uri, diagram);
    } catch (error: unknown) {
      drawn = { error: this.deps.labels.errorMessage(error instanceof Error ? error.message : String(error)) };
    }
    await this.send(
      'error' in drawn
        ? { type: 'copyFailed', id, targetToken, message: drawn.error }
        : { type: 'copy', id, targetToken, svg: drawn.svg, width: drawn.width, height: drawn.height, background: drawn.background }
    );
  }

  /**
   * Shows `text` in the status line, and has the page tell a screen reader
   * `spoken` once drawing settles, unless it told it the same last. Null
   * while a drawing is under way, which a screen reader is not told of.
   */
  private async status(text: string, error: boolean, clear: boolean, spoken: string | null = text): Promise<void> {
    if (clear) {
      this.renderedToken = -1;
      this.places = null;
    }
    await this.send({ type: 'status', targetToken: this.targetToken, generation: this.generation, text, error, clear, spoken });
  }
}
