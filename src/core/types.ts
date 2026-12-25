/**
 * Shared types for the PlantUML Local extension.
 */

/** Message sent from the extension host to the render worker. */
export interface RenderRequestMessage {
  id: number;
  source: string;
  dark: boolean;
  /** Maximum width or height accepted by the engine, in pixels. */
  maxSvgSize?: number;
  /** Whether the host answers the local includes of this render (src/includes/). */
  includes: boolean;
}

/** Message sent back from the render worker. Exactly one of svg / error is set. */
export interface RenderResponseMessage {
  id: number;
  svg?: string;
  error?: string;
  /** The files of the bundled libraries the engine read, in the order first read. */
  libraries?: LibraryRead[];
  /** Where the engine drew what it names a line for, when it names any (src/worker/elements.ts). */
  elements?: DrawnElements;
}

/**
 * Something the engine drew and names a line for: an element, a link, a
 * message, a title. It stays in the extension, next to the SVG and never in
 * it (src/worker/sanitize.ts).
 */
export interface DrawnElement {
  /**
   * The line the engine names, counted from 0: a line of the source it was
   * given, or of a file that source included, which it does not tell apart.
   */
  line: number;
  /** What the engine draws it as: `entity`, `cluster`, `link`, `message`, `title`… */
  kind: string;
  /**
   * The name of an element, as the engine writes it: after the names of
   * what holds it, each followed by `.`, and with every character but ASCII
   * letters, digits, `_`, `-` and the space written as `.`. Null for what
   * has none.
   */
  name: string | null;
  /** What a link names it by, or null. */
  uid: string | null;
  /** The two elements a link or a message joins, as it names them, or null. */
  ends: readonly [string, string] | null;
  /** The first texts drawn in it, each cut short. */
  texts: readonly string[];
  /**
   * Where it is drawn: rectangles, each as its left, its top, its width
   * and its height, one after another, in the units of {@link DrawnElements}.
   */
  boxes: readonly number[];
}

/** What a drawing shows that the engine names a line for. */
export interface DrawnElements {
  /** The width of the drawing, in the units the rectangles are in. */
  width: number;
  /** Its height. */
  height: number;
  elements: readonly DrawnElement[];
}

/**
 * A call that starts a line, of a procedure the diagram itself defines
 * (src/language/called-elements.ts). The engine names a line of the
 * procedure's body for what that line declares (src/viewer/element-lines.ts),
 * and the name is given where it is called.
 */
export interface ProcedureCall {
  /** The line the call is on, counted from 0 in the text read. */
  line: number;
  /** The first and the last line of the body it runs, counted the same way. */
  from: number;
  last: number;
  /**
   * The text each parameter stands for in the body, by its name, `$` and
   * all: what the call gives it, or else its default, when written as a
   * plain name or as one string, without the quotes; for an `!unquoted`
   * procedure, as written. A parameter given a text put together when the
   * text runs has none.
   */
  values: ReadonlyMap<string, string>;
}

/**
 * A call that starts a line and draws a link, of a bundled library
 * (src/language/called-elements.ts): `Rel(customer, shop, "orders")` of C4.
 * The engine names a line of the library for the link
 * (src/viewer/element-lines.ts).
 */
export interface LinkCall {
  /** The line the call is on, counted from 0 in the text read. */
  line: number;
  /** The two elements the link joins, as the call names them. */
  from: string;
  to: string;
  /**
   * The label the call gives the link, as written, without the quotes
   * around it. Null for none, and for one put together when the text runs.
   */
  label: string | null;
}

/**
 * What the local files a diagram includes may draw
 * (src/language/diagram-calls.ts). The engine names a line of a file as it
 * names one of the diagram, by its number alone.
 */
export interface IncludedText {
  /** The lines the includes read of each file, by their number in it, counted from 0; '' for one they do not read. */
  files: readonly (readonly string[])[];
  /**
   * The texts that calls and values give, in the files and in the diagram,
   * for what may draw one from a line that does not write it: the line of a
   * file's procedure that `$service(shop)` runs. Each has the line of the
   * diagram that gives it first, that of the first include for one in a
   * file. What a line of the diagram declares with a keyword is left out.
   */
  given: ReadonlyMap<string, number>;
  /** The names that lines above the first include declare with a keyword, each with its line: there before any file was read. */
  above: ReadonlyMap<string, number>;
}

/**
 * What the calls of a diagram tell of what is drawn, which the engine names
 * a line of a library or of a procedure for (src/language/diagram-calls.ts).
 */
export interface DiagramCalls {
  /** The elements calls of a bundled library declare: the alias, and the line of the call, counted from 0 in the text drawn. */
  declared: readonly { name: string; line: number }[];
  /** The links calls of a bundled library draw, in the order of their lines. */
  linked: readonly LinkCall[];
  /** The calls of the procedures the diagram defines, in their order. */
  procedures: readonly ProcedureCall[];
  /** What the local files it includes may draw, when it includes any. */
  included?: IncludedText;
}

/** A file of a bundled library the engine read, by the key it looked up. */
export interface LibraryRead {
  /** The library, as the extension bundles it: `c4`. */
  library: string;
  /** The file's key: its path in the library, in lower case, without the extension. */
  key: string;
  /** Whether the library has it. */
  found: boolean;
}

/** Sent by the worker when the engine asks for the file of a local include. */
export interface IncludeRequestMessage {
  type: 'include';
  /** The render the include belongs to. */
  render: number;
  /** Numbers the request, for the answer. */
  request: number;
  /** The file the directive names, as the engine hands it over. */
  path: string;
  /** The file the include is written in, as an id given earlier, or null for the diagram. */
  from: string | null;
  /** The operation the engine is performing, when its loader API supplies it. */
  kind?: IncludeKind;
}

export type IncludeKind = 'include' | 'includesub' | 'theme';

/** The host's answer to an {@link IncludeRequestMessage}. Exactly one of file / error is set. */
export interface IncludeResponseMessage {
  type: 'include';
  request: number;
  file?: IncludedFile;
  error?: string;
}

/** A file delivered for a local include. */
export interface IncludedFile {
  /** Its real path, which the engine compares to tell a repeated include. */
  id: string;
  text: string;
}

/** Answers the local includes of one render, rejecting a file it does not deliver. */
export type IncludeLoader = (path: string, from: string | null, kind?: IncludeKind) => Promise<IncludedFile>;

/** A diagram drawn for the document it is written in. */
export interface DiagramRender {
  svg: string;
  /** Where the engine drew what it names a line for, when it names any. */
  elements?: DrawnElements;
  /**
   * Each local include that failed, by the path it named, with why, in the
   * order the engine asked. The engine itself only says "cannot include".
   */
  failedIncludes: ReadonlyMap<string, string>;
  /**
   * The paths its local includes looked at — the files read, and the places
   * found empty first — as compared with file events (src/includes/tracking.ts):
   * a change to one of them can change the drawing.
   */
  dependencies: readonly string[];
  /**
   * What the files it included set for its palette (src/render/palette.ts),
   * when they set anything.
   */
  includedStyle?: IncludedStyle;
  /** What it asked for, when drawn for a document (src/includes/host.ts). */
  log?: DrawingLog;
  /**
   * What it was drawn from, when drawn for an export, which records it
   * (src/export/manifest.ts): the reads of the export, each file as it was
   * delivered (src/includes/snapshot.ts).
   */
  inputs?: DrawnInputs;
}

/**
 * Where a drawing's local includes were looked for: the workspace folder,
 * the folder of the document and the search folders, as real paths, in
 * order; or why none were read. Null for a diagram without a local include,
 * for which none of it is looked at.
 */
export type IncludeContext =
  | { root: string; folder: string; searchFolders: readonly string[] }
  | { unavailable: 'untrusted' | 'untitled' | 'not-on-disk' | 'outside-workspace' | 'setting' }
  | null;

/** How a request for a local file ended, in words that do not change with the language: `read`, `missing` or a refusal (`read:link`, `limit:bytes`…). */
export type RequestOutcome = string;

/** A request for a local file, as answered, by real paths. */
export interface InputRequest {
  /** The file the directive names, as the engine handed it over. */
  path: string;
  /** The file it was asked from, or null for the diagram. */
  from: string | null;
  kind: IncludeKind | null;
  outcome: RequestOutcome;
  /** The file delivered, or null when none was. */
  file: string | null;
  /** The places looked at first and found empty, and last the one refused, in the order looked at. */
  looked: readonly string[];
}

/** Where the text of a file delivered came from: the file on disk, or an editor that has it open. */
export type InputOrigin = 'disk' | 'editor';

/**
 * Something in a text that may draw the diagram differently another time
 * from the same text (`volatile`: the time, a random number, the
 * environment), or that this extension does not tell apart from that
 * (`unclassified`): src/export/replay.ts.
 */
export interface ReplayFinding {
  replay: 'volatile' | 'unclassified';
  /** What it is: a directive (`!procedure`), a function (`%date`), a theme. */
  what: string;
  /** The line, counting from 0. */
  line: number;
}

/** A file delivered for a local include: what was delivered, by its SHA-256, and what its text holds. */
export interface DeliveredFile {
  /** Its real path. */
  file: string;
  /** The SHA-256 of the text delivered, as UTF-8, in hex. */
  sha256: string;
  origin: InputOrigin;
  findings: readonly ReplayFinding[];
}

/** What a drawing for an export read: where, what it asked for, and the files delivered, each once. */
export interface DrawnInputs {
  context: IncludeContext;
  requests: readonly InputRequest[];
  files: readonly DeliveredFile[];
}

/**
 * What a drawing asked for: the requests for local files, in the order the
 * engine asked, and the files of the bundled libraries it read.
 */
export interface DrawingLog {
  requests: readonly DrawnRequest[];
  libraries: readonly LibraryRead[];
}

/** How a request for a local file ended. */
export type DrawnRequestState = 'read' | 'missing' | 'refused' | 'unavailable' | 'outside' | 'path' | 'limit';

/** A request for a local file, as answered. Paths are as the editor knows them. */
export interface DrawnRequest {
  /** The file the directive names, as the engine handed it over. */
  path: string;
  /** The id of the file it was asked from, or null for the diagram. */
  from: string | null;
  kind?: IncludeKind;
  state: DrawnRequestState;
  /** The id of the file read; `file` is its path. */
  id?: string;
  file?: string;
  /** The places looked at first and found empty, and the one refused. */
  looked: readonly string[];
  /** Why it failed, in the words the preview uses. */
  reason?: string;
}

/** What the files a diagram included set for its palette. */
export interface IncludedStyle {
  /** Their `!theme` lines, trimmed, in the order they were included. */
  themes: readonly string[];
  /** Whether one of them includes a bundled library made for a white page. */
  whitePageLibrary: boolean;
}

/**
 * Minimal logging surface used by modules that must stay importable
 * without the `vscode` module (workers, unit tests). The extension
 * entry point adapts @kkdev92/vscode-ext-kit's Logger to this shape.
 */
export interface RenderLog {
  debug(message: string): void;
  warn(message: string): void;
  error(message: string | Error): void;
}

/**
 * The subset of the `@plantuml/core` API this extension uses.
 *
 * The fourth argument is not documented in the package README but exists
 * in the implementation (the minified `CPe` helper reads
 * `options.dark === true`), which lets us produce dark-mode SVGs through
 * `renderToString` as well.
 */
export interface PlantUmlEngine {
  renderToString: (
    lines: string[],
    onSuccess: (svg: string) => void,
    onError: (message: string) => void,
    options?: { dark: boolean; maxSvgSize?: number }
  ) => void;
}
