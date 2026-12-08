/**
 * Shared constants for the PlantUML Local extension.
 */

import { splitLines } from './lines';

/** Extension identifier used for configuration keys and commands. */
export const EXTENSION_ID = 'plantumlLocal';

/** Display name shown in the Output panel and user-facing messages. */
export const EXTENSION_NAME = 'PlantUML Local';

/** The extension as VS Code identifies it: `publisher.name` in package.json. */
export const PACKAGE_ID = 'kkdev92.plantuml-local';

/** VS Code's own Markdown extension, whose previews draw the diagrams of Markdown. */
export const MARKDOWN_EXTENSION = 'vscode.markdown-language-features';

/** Command identifiers contributed in package.json. */
export const COMMANDS = {
  CLEAR_CACHE: `${EXTENSION_ID}.clearCache`,
  EXPORT_SVG: `${EXTENSION_ID}.exportSvg`,
  EXPORT_ALL_SVG: `${EXTENSION_ID}.exportAllSvg`,
  EXPORT_ALL_UPDATE_REFS: `${EXTENSION_ID}.exportAllAndUpdateRefs`,
  OPEN_PREVIEW: `${EXTENSION_ID}.openPreview`,
  OPEN_PREVIEW_TO_SIDE: `${EXTENSION_ID}.openPreviewToSide`,
  EXPORT_PNG: `${EXTENSION_ID}.exportPng`,
  EXPORT_FOLDER_SVG: `${EXTENSION_ID}.exportFolderSvg`,
  EXPORT_FOLDER_PNG: `${EXTENSION_ID}.exportFolderPng`,
  CHECK_EXPORT_FRESHNESS: `${EXTENSION_ID}.checkExportFreshness`,
  ENABLE_SVG_AUTO_EXPORT: `${EXTENSION_ID}.enableSvgAutoExport`,
  DISABLE_SVG_AUTO_EXPORT: `${EXTENSION_ID}.disableSvgAutoExport`,
  ASSIGN_DIAGRAM_NAME: `${EXTENSION_ID}.assignDiagramName`,
  ADD_MISSING_END: `${EXTENSION_ID}.addMissingEnd`,
  INSERT_TEMPLATE: `${EXTENSION_ID}.insertTemplate`,
  DIAGRAM_ACTION: `${EXTENSION_ID}.diagramAction`,
  COPY_SVG_TEXT: `${EXTENSION_ID}.copySvgText`,
  GO_TO_DIAGRAM: `${EXTENSION_ID}.goToDiagram`,
  SHOW_DEPENDENCIES: `${EXTENSION_ID}.showDependencies`,
  OPEN_DEPENDENCY: `${EXTENSION_ID}.openDependency`,
  GO_TO_INCLUDE_LINE: `${EXTENSION_ID}.goToIncludeLine`,
  ZOOM_TO_AREA: `${EXTENSION_ID}.zoomToArea`,
  SCROLL_TO_TOP: `${EXTENSION_ID}.scrollToTop`,
  SCROLL_TO_BOTTOM: `${EXTENSION_ID}.scrollToBottom`,
  SCROLL_TO_LEFT_EDGE: `${EXTENSION_ID}.scrollToLeftEdge`,
  SCROLL_TO_RIGHT_EDGE: `${EXTENSION_ID}.scrollToRightEdge`,
  SCROLL_TO_CENTRE: `${EXTENSION_ID}.scrollToCentre`,
} as const;

/** The view type of the diagram viewer's panels. */
export const VIEWER_TYPE = `${EXTENSION_ID}.viewer`;

/** The id of the Diagram Dependencies view, in the Explorer. */
export const DEPENDENCIES_VIEW = `${EXTENSION_ID}.dependencies`;

/**
 * What the diagram viewer's page sets on its drawing area for the panel's
 * context menu (`data-vscode-context`): the URI of the file it shows, once
 * a diagram is drawn. The menu's items show only then, and their commands
 * are given it to know which viewer to act on.
 */
export const VIEWER_URI_CONTEXT = `${EXTENSION_ID}.viewerUri`;

/** The view type of the panel a PNG is drawn in. */
export const PNG_PANEL_TYPE = `${EXTENSION_ID}.png`;

/** Default one-edge limit documented by @plantuml/core. */
export const DEFAULT_MAX_SVG_SIZE = 8192;

/**
 * Context keys behind the editor context-menu entries, set with the
 * `setContext` command. They gate the menu items so that an ordinary
 * Markdown file's right-click menu is not taxed with export commands
 * that would only report there is nothing to do.
 */
export const CONTEXT_KEYS = {
  /** The active document contains at least one ```plantuml block. */
  HAS_DIAGRAMS: `${EXTENSION_ID}.hasDiagrams`,
  /** The cursor is inside a ```plantuml block. */
  CURSOR_IN_DIAGRAM: `${EXTENSION_ID}.cursorInDiagram`,
} as const;

/** Configuration keys under the `plantumlLocal.` prefix. */
export const CONFIG = {
  THEME: 'theme',
  LOG_LEVEL: 'logLevel',
  EXPORT_DIRECTORY: 'exportDirectory',
  EXPORT_THEME: 'exportTheme',
  EXPORT_PNG_SCALE: 'exportPngScale',
  MAX_SVG_SIZE: 'maxSvgSize',
  HIDE_EXPORTED_IMAGES: 'hideExportedImages',
  PREVIEW_UPDATE_MODE: 'preview.updateMode',
  PREVIEW_KEEP_DIAGRAM_ON_ERROR: 'preview.keepDiagramOnError',
  DIAGNOSTICS_ENABLED: 'diagnostics.enabled',
  INCLUDE_PATHS: 'includePaths',
  CODE_LENS_ENABLED: 'codeLens.enabled',
  STYLE_HELP_ENABLED: 'styleHelp.enabled',
  WORKSPACE_SYMBOLS_ENABLED: 'workspaceSymbols.enabled',
  WORKSPACE_SYMBOLS_EXCLUDE: 'workspaceSymbols.exclude',
  RENAME_ENABLED: 'rename.enabled',
  AUTO_EXPORT_ENABLED: 'autoExport.enabled',
} as const;

/**
 * Fragment appended to the image references the extension writes
 * (`![name](images/name.svg#plantuml-local)`).
 *
 * It marks the reference as this extension's, which serves two purposes:
 * the preview hides marked images so a document does not show the block's
 * render and the exported file side by side, and the reference updater
 * only ever rewrites lines that carry it. GitHub passes a fragment on an
 * image source through untouched (verified against its Markdown API), so
 * the same line still renders the SVG there.
 */
export const EXPORT_FRAGMENT = '#plantuml-local';

/**
 * Where exported SVGs go, relative to the Markdown file rather than to
 * the workspace root — so moving a document keeps its diagrams beside it
 * and the links in it still resolve.
 */
export const DEFAULT_EXPORT_DIRECTORY = 'images';

/**
 * Maximum number of rendered diagrams kept in the preview cache.
 * Entries are evicted oldest-first.
 */
export const MAX_CACHE_ENTRIES = 200;

/**
 * Maximum total size of the cached SVGs, in bytes.
 *
 * An entry count alone is a poor proxy for memory once sprites are in
 * play: a plain sequence diagram is a few KB, while one carrying a dozen
 * rasterised icons is 100-150 KB, so 200 entries can mean anything from
 * half a megabyte to thirty. Whichever limit is reached first evicts.
 */
export const MAX_CACHE_BYTES = 16 * 1024 * 1024;

/**
 * How many documents' previews keep the diagrams they show in the cache
 * past both limits: those previewed last. Evicting a diagram a preview
 * shows would only have the next refresh render it again.
 */
export const MAX_DOCUMENTS_IN_VIEW = 8;

/**
 * What a diagram is drawn on, by palette: the backdrop media/plantuml.css
 * gives the preview, and the background baked into an exported SVG. The
 * dark one matches the background the engine paints for dark renders.
 */
export const DIAGRAM_BACKDROP = { light: '#FFFFFF', dark: '#1b1b1b' } as const;

/**
 * How long to coalesce preview refresh requests, in milliseconds.
 * A page with five diagrams finishes five renders in quick succession;
 * without batching it would refresh the preview five times.
 */
export const REFRESH_DEBOUNCE_MS = 80;

/**
 * A preview refresh that runs this soon after the one before it is
 * followed by one more, in milliseconds.
 *
 * VS Code can leave a preview on the content before a refresh when that
 * content is still loading as the refresh arrives: the last diagram of a
 * long page stayed on "Rendering…". How long a page takes to load is not
 * known here. A page of a hundred diagrams took half a second.
 */
export const REFRESH_AGAIN_WITHIN_MS = 2_000;

/**
 * How long after such a refresh the one more runs, in milliseconds: by
 * then the content of that refresh has loaded, so the one more is not
 * left behind the same way.
 */
export const REFRESH_AGAIN_AFTER_MS = 1_500;

/**
 * How long after a save to refresh the Markdown preview. A save also marks
 * the document changed, and VS Code's preview waits 300 ms before the
 * update that schedules, dropping a refresh asked for in the meantime.
 */
export const SAVE_REFRESH_DELAY_MS = 400;

/**
 * How long a document must stay unchanged before its diagrams are checked
 * for the Problems panel, in milliseconds: long enough not to render while
 * someone is typing.
 */
export const DIAGNOSTICS_DEBOUNCE_MS = 500;

/**
 * How long a PlantUML file must stay unchanged before its viewer draws it
 * again, in milliseconds: the delay VS Code's Markdown preview waits too.
 */
export const VIEWER_DEBOUNCE_MS = 300;

/**
 * How long after the last save of a diagram's files its SVG file is
 * exported again, when that is allowed, in milliseconds: saves in quick
 * succession — Save All, or Auto Save while typing — export it once.
 */
export const AUTO_EXPORT_DELAY_MS = 500;

/**
 * Hard ceiling for a single render, in milliseconds.
 *
 * Renders normally finish in well under a second (the first one, which
 * also initialises the WASM, in around half a second). Pathological input,
 * however, can spin the engine indefinitely, and because renders are
 * serialised a hung render wedges every render queued behind it. On
 * timeout the client rejects the request and restarts the worker, which
 * draws the renders that were queued behind it.
 *
 * The ceiling runs from when the worker gets to a render, not from when
 * it was asked for: a render waiting behind others is not hung.
 */
export const RENDER_TIMEOUT_MS = 30_000;

/**
 * What the local includes of one diagram may read: how deep includes may
 * nest, how many files they may deliver, and how many bytes in all. A file
 * asked for again counts again: the engine asks before it can tell the
 * file is one it already has. Within these, a loop of includes ends on its
 * own, as the engine skips a file it has already included; one that keeps
 * going stops here, and so does one that runs past
 * {@link RENDER_TIMEOUT_MS}.
 */
export const INCLUDE_LIMITS = { depth: 32, files: 2048, bytes: 16 * 1024 * 1024 } as const;

/**
 * What the completion and the parameter hints read in the background
 * (src/language/macros.ts), within {@link INCLUDE_LIMITS}: a file larger
 * than `fileBytes` or longer than `fileLines` lines is not read, and is said
 * not to be; the texts held at once stay within `totalBytes`; and an answer
 * with more than `results` items is cut there, and said to be partial. What
 * a render reads does not go by these.
 */
export const ANALYSIS_LIMITS = {
  fileBytes: 2 * 1024 * 1024,
  fileLines: 50_000,
  totalBytes: 32 * 1024 * 1024,
  results: 5_000,
} as const;

/**
 * How far Go to Symbol in Workspace reads (src/language/workspace-symbols.ts),
 * for all the workspace folders together: the files it reads, the folders it
 * lists, the entries it takes from them, how deep it goes and how long it
 * takes. A search that stops at one of these says so, and is not taken for
 * the whole. Each file is read within {@link ANALYSIS_LIMITS}, and the answer
 * cut at its `results`. A query, and the patterns of
 * `plantumlLocal.workspaceSymbols.exclude`, longer than these lengths, or
 * more patterns, are refused before anything is read.
 */
export const WORKSPACE_SYMBOL_LIMITS = {
  files: 500,
  directories: 10_000,
  entries: 100_000,
  depth: 64,
  milliseconds: 30_000,
  query: 256,
  patterns: 32,
  patternLength: 256,
} as const;

/**
 * How far the rename of a participant's alias goes
 * (src/language/alias-rename.ts): the places it changes at most, as one
 * more is refused rather than cut short; the length of an alias; and the
 * length of a line it reads, the most the engine reads a message from. A
 * document past {@link ANALYSIS_LIMITS} is not read.
 */
export const RENAME_LIMITS = {
  places: 1_000,
  nameLength: 128,
  lineLength: 2_000,
} as const;

/**
 * How long the render worker may sit idle before it is shut down.
 *
 * The worker holds the engine, the Graphviz WebAssembly and any sprite
 * libraries a diagram pulled in — a couple of hundred megabytes once
 * icon-heavy diagrams have been rendered, none of which is useful to
 * someone who has moved on to another file. It restarts lazily on the
 * next render, paying the one-off WASM initialisation again, so the
 * window is long enough that ordinary editing never trips it.
 */
export const WORKER_IDLE_TIMEOUT_MS = 5 * 60_000;

/**
 * Whether a fence with this info string is a diagram: its first word is
 * exactly `plantuml`, or `puml` as an alias. The preview, export and the
 * editor commands decide with this, and the Markdown injection grammars
 * match the same two words.
 */
export function isDiagramFence(info: string): boolean {
  const language = info.trim().split(/\s+/)[0];
  return language === 'plantuml' || language === 'puml';
}

/**
 * The preprocessor directives that read a URL: the include family and
 * `!import` take it as their argument, `!theme` after `from`. Like the
 * engine, only an argument that starts with the scheme counts.
 */
const URL_DIRECTIVE = /^\s*!(?:include(?:url|_once|_many|sub)?|import)\s*(https?:\/\/)/i;
const URL_THEME = /^\s*!theme\s+\S.*?\sfrom\s+(https?:\/\/)/i;

/**
 * Whether the source has a PlantUML preprocessor directive that references
 * a URL (`!include https://…`, `!theme x from https://…`).
 *
 * The engine never performs network I/O, so such diagrams would fail
 * mid-render; rejecting them up front gives the author an actionable
 * message instead. Only directives are looked at, so a URL in a label or a
 * title, or a directive in a comment, does not stop a diagram that would
 * render. Comments are skipped the way the engine skips them: a line
 * starting with `'`, and from a line starting with `/'` to one ending with
 * `'/`.
 */
export function hasRemoteReference(source: string): boolean {
  return remoteReferenceLine(source) !== null;
}

/** The line (counting from 0) of the first such directive, or null. */
export function remoteReferenceLine(source: string): number | null {
  let inBlockComment = false;
  const lines = splitLines(source);
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (inBlockComment || trimmed.startsWith("/'")) {
      inBlockComment = !trimmed.endsWith("'/");
      continue;
    }
    if (URL_DIRECTIVE.test(line) || URL_THEME.test(line)) {
      return index;
    }
  }
  return null;
}

/**
 * Where the URL such a directive line reads is: the columns from its scheme
 * to the end of the line, without the white space that ends it; null for
 * any other line.
 */
export function remoteReferenceIn(line: string): { start: number; end: number } | null {
  const found = URL_DIRECTIVE.exec(line) ?? URL_THEME.exec(line);
  if (found === null) {
    return null;
  }
  return { start: found[0].length - (found[1] ?? '').length, end: line.trimEnd().length };
}

/**
 * Matches the render error of a diagram that uses an emoji (`<:smile:>`).
 *
 * The emoji images are not bundled, so the engine asks for its emoji.js
 * and the worker refuses the load ("Failed to load emoji.js", see
 * stdlib.ts). The source is not checked up front the way
 * {@link hasRemoteReference} is: `<:name:>` can also be plain text, so the
 * error is recognised instead and replaced with a message that says what
 * is missing.
 */
export const EMOJI_UNAVAILABLE = /\bFailed to load emoji\.js\b/;
