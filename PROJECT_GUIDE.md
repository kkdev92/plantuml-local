# PlantUML Local project guide

Before taking action, read the section for your task. Return here if the task changes.

[Report a problem](#reporting-a-problem) · [Develop](#development-instructions) · [Verify a change](#verifying-a-change) · [Edit documentation](#editing-documentation) · [Report privately](#security-and-private-reports)

## Reporting a problem

Share the smallest diagram that shows the problem. For an include or export issue, show the relevant file layout. Include extension and VS Code versions, where the extension runs, and the relevant portion of the log. Use made-up diagram content when needed.

For feature suggestions, explain how the proposal would work with local rendering. For rendering issues, use the extension’s Output channel and share only the relevant redacted lines.

Include the OS and architecture and describe the expected and observed rendering. For debug output, run **Developer: Set Log Level**, select **PlantUML Local → Debug**, and set `plantumlLocal.logLevel` to `debug`. Feature proposals must work without Java, a server, or network access.

## Working on the project

The extension renders locally. Consult the security guidance below before changing resource loading or workspace access. Setup and verification details appear below.

## Verifying a change

Use the rows that apply to your change when preparing a merge candidate.

| Change | What to check |
| --- | --- |
| Rendering, includes or editor behavior | Run `npm run lint`, `npm run typecheck`, and `npm test`. Include the input diagram and a regression test. For preview changes, show the before-and-after rendering. |
| User-visible behavior | Update the README, the guides under `docs/` and the changelog when the documented behavior changes. |
| Language or platform behavior | Check English and Japanese localization for visible strings. For remote or Windows-specific behavior, give the host and test conditions. |
| Packaging or shipped resources | Run `npm run package` and `npm run verify:vsix` and verify that the affected asset works from the packaged extension. |

See the [shared contribution guidelines](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md) for the two pull request options.

## Editing documentation

Keep rendering constraints in [Compatibility](docs/compatibility.md). Update the [task guides](docs/README.md) for workflow changes. Verify the same diagram in Markdown and in a standalone file when both surfaces are affected.

Keep the first working example in the README easy to find. Put detailed settings, edge cases and diagnostics in the relevant guide. When a page moves, check links from package descriptions and other guides as well as the README.

## Development instructions

The following development and verification requirements apply when preparing product changes for merge. Reference implementations only need a short description of the idea.

## Getting Started

### Prerequisites

- Node.js ≥ 24.24 (matches `devEngines` in `package.json`; CI uses the newest 24.x)
- VS Code ≥ 1.144 (the floor this extension declares)
- No Java, no Graphviz, no Docker — the whole point of this project.

### Development Setup

```bash
git clone https://github.com/kkdev92/plantuml-local
cd plantuml-local
npm install
npm run bundle
```

Open the folder in VS Code and press `F5`. An Extension Development Host starts with `sample.md` open; open the preview with **Markdown: Open Preview** (`Ctrl+Shift+V` by default). `npm run bundle:watch` rebuilds on save.

## Project Structure

```text
src/
├── core/            constants, shared types, how the engine reads a line, and
│                    the source checks the previews, the Problems panel and
│                    the export share
├── diagnostics/     the problems of each diagram, for the Problems panel
├── document/        finds the diagram blocks of a Markdown or PlantUML file,
│                    knows them again once it has changed, and tells such
│                    files by their names
├── export/          writes the diagram blocks of a document as SVG or PNG
│                    files — one, a file's or a folder's — with the image
│                    links and the record of the files written and what each
│                    was drawn from, checks whether the images exported are
│                    still what an export would write, and exports the SVG
│                    files of the diagrams allowed again when their files are
│                    saved
├── features/        what the extension contributes to VS Code, a file for each
│                    feature: its commands and providers, written with vscode
│                    and @kkdev92/vscode-ext-kit over the folders here, and
│                    the settings and the commands the extension declares
├── grammar/         syntax highlighting for PlantUML files and ```plantuml
│                    fences: TextMate grammars written as TypeScript, built
│                    into dist/syntaxes/
├── includes/        local !include, !includesub and !theme … from: which file
│                    may be read, reading and watching it, the editor's path
│                    completion and Go to Definition, and the read-only view
│                    of a bundled library's file
├── language/        editing help: completion, templates, folding, symbols, the
│                    actions above each diagram, quick fixes, Go to Diagram,
│                    the hovers' built-in help and Markdown, the help on style
│                    properties and skinparams, Go to Symbol in Workspace,
│                    Rename Symbol on a participant's alias, and the
│                    preprocessor's definitions (what a text declares, what
│                    is defined where the cursor is, the call it is in) for
│                    the completion, the parameter hints, the hovers, Go to
│                    Definition, which opens the bundled libraries' files
│                    read-only, and Find All References
├── preview/         markdown-it plugin: fence dispatch + cache-and-refresh cycle
│                    (dependency-injected, no `vscode` import — unit-testable)
├── render/          extension-host side of the worker (request/response,
│                    restart), shared renders, engine errors, the palette
├── viewer/          the .puml preview panel, and the lines its drawing leads
│                    to; its page is in media/viewer/
├── worker/          render worker: DOM shims, engine loading, serial queue,
│                    SVG sanitiser, what is drawn where and from which line,
│                    approximate text metrics, include loader,
│                    network guard, bundled libraries
└── extension.ts     the entry point: the features, in the order they are
                     declared
media/               the pages of the .puml preview and of the PNG panel, and the
                     Markdown preview's stylesheet
types/               what VS Code gives those pages, for their type check
l10n/                Japanese strings of the extension; the manifest's are in
                     package.nls.ja.json
scripts/
├── build.mjs        esbuild bundling + engine copy + `!theme` table rebuild +
│                    stdlib and declarations copy + happy-dom stubs + licence
│                    check + grammar JSON + style names read from the engine +
│                    audit of the bundled libraries and themes
├── extract-grammar-checklist.mjs  lists what the bundled engine accepts, from
│                    the upstream PlantUML sources (run by hand; the output is
│                    committed)
├── generate-stdlib.mjs  regenerates assets/ from PlantUML's standard library
│                    (run by hand; the output is committed)
└── verify-vsix.mjs  VSIX content check + packaged-worker render smoke test
assets/
├── stdlib/          bundled standard-library data (the Azure icons and the C4
│                    library)
├── declarations/    what each of those files declares (procedures, functions,
│                    macros, variables, includes) and its path as upstream
│                    writes it, for the completion, the parameter hints and Go
│                    to Definition
└── stdlib-sources.json  where that data came from: the upstream commit and the
                     SHA-256 of each file read and written
docs/                the guides the README links to: how each part of the
                     extension is used, with examples
test/
├── unit/            vitest against src/ (no build needed); grammar/ holds the
│                    grammar cases and the checklist
├── integration/     vitest against dist/ (real engine, stubbed `vscode`)
└── eh/              the built extension in a real VS Code: it starts, draws,
                     previews and exports
```

Two architectural constraints worth knowing before you change things:

1. **Rendering cannot move into the preview webview.** Its CSP has no
   `wasm-unsafe-eval`, and Graphviz is WASM. That is why the worker exists.
2. **Renders must stay serialised.** The engine keeps shared internal state;
   parallel renders overwrite each other (documented upstream). Everything
   goes through `src/worker/queue.ts`.

The folders of `src/` read each other in one direction only. `READS` in
`eslint.config.mjs` lists what each may import, and `npm run lint` fails on an
import that goes the other way and on a folder the list leaves out. Only
`includes/`, `language/` and `features/` import `vscode`; the other folders are
tested as plain modules.

## Development Workflow

```bash
npm run lint          # eslint (type-checked rules)
npm run typecheck     # tsc --noEmit, for the source, the tests, the scripts and the pages
npm run test:unit     # fast, no build required
npm test              # bundle + unit + integration (renders real diagrams)
npm run test:coverage              # unit, with coverage of what they import from src/
npm run test:integration:coverage  # bundle + integration, with coverage of what only they reach
npm run test:eh       # bundle + the extension in a real VS Code, which it downloads
npm run package       # build the VSIX
npm run verify:vsix   # unpack the VSIX and render from the packaged worker
```

All of these must pass before a PR is merged. CI runs the tests on Linux, macOS and Windows, and lint, the type check, packaging and the VSIX check on Linux. It runs `test:eh` in the oldest VS Code the extension supports and in the current one on Linux, and in the current one on Windows.

`npm run test:eh` opens a VS Code window with a profile of its own for about a minute. `VSCODE_VERSION` picks the version: a version number, `stable` or `oldest`.

### Making Changes

- Keep `src/preview/plugin.ts` free of `vscode` imports — everything host-specific arrives through its `PluginDeps`. This is what keeps the render cycle unit-testable.
- User-facing strings go through `vscode.l10n` (`context.l10n.t`) with English defaults; add Japanese to `l10n/bundle.l10n.ja.json` and manifest strings to `package.nls*.json`.
- New behaviour needs a test. Pure logic → `test/unit/`; anything that depends on the real engine or the built bundles → `test/integration/`.

### Syntax Highlighting

The grammar should recognise what the bundled engine accepts, and mark what it
rejects. `test/unit/grammar/checklist.json` lists the former: the commands of
every diagram type in the engine's browser build, the gantt sentences, the
preprocessor and the creole markup, extracted from the upstream PlantUML sources
at the tag of the bundled `@plantuml/core`.

- Every checklist entry needs a grammar case in `test/unit/grammar/cases/`: a
  whole diagram, the scopes its parts must (or must not) get, and the entries it
  covers. The unit tests check the scopes and that no entry is left uncovered.
  The integration tests render every case with the bundled engine, so a case is
  also evidence that the engine accepts the syntax it shows: it must render
  without the engine's warning banner unless it declares one (`warns`, for
  deprecated forms), and the commands it covers must belong to the diagram type
  the engine chose for it — inside `@startuml` the engine keeps the first
  diagram type that reads every line.
- When `@plantuml/core` is upgraded, a unit test fails until the checklist
  matches the new version. Regenerate it from a checkout of the matching
  upstream tag, then cover the entries the diff of `checklist.json` adds:

  ```bash
  git clone --depth 1 --branch v<version> https://github.com/plantuml/plantuml.git ../plantuml
  node scripts/extract-grammar-checklist.mjs --source ../plantuml
  ```

### Remote Windows

In a WSL, Dev Container or SSH window, VS Code runs the extension on the remote
machine, and the Markdown preview, the `.puml` preview and the PNG panel on the
local one. CI does not run in a remote window. To check a change to rendering,
the previews or exporting there, in WSL and in a Dev Container:

1. Build the VSIX with `npm run package`.
2. Open a folder holding a Markdown file with a ```` ```plantuml ```` block and
   a `.puml` file: in WSL with **WSL: Connect to WSL** and **File > Open
   Folder...**, and in a container with **Dev Containers: Open Folder in
   Container...**, from the **Debian** template and, in another folder, the
   **Alpine** one (musl rather than glibc).
3. Run **Extensions: Install from VSIX...** in that window and pick the VSIX.
4. Open the Markdown file's preview: the block is drawn, and **Developer: Show
   Running Extensions** lists PlantUML Local with the remote's name beside it.
5. Check that **PlantUML Local: Open Diagram Preview to the Side** draws the
   `.puml` file, and that **PlantUML Local: Export Diagram as SVG** and
   **PlantUML Local: Export Diagram as PNG** write their files into the
   folder's `images` directory, and that the preview's Copy button puts the
   diagram on your own computer's clipboard.

The VSIX stays installed in that WSL distribution or container until it is
uninstalled there.

### Commit Messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`.

### Bundled dependencies

- If you add, remove or upgrade a dependency that ships inside the VSIX, update
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `third-party/` to match.
  The build stops while the table misses an npm package that ships, lists one
  at other versions than those that ship, or lists one that no longer does.
- If you upgrade `@plantuml/core` or regenerate `assets/stdlib/`, the build
  stops while the bundled C4 and Azure libraries or the `!theme` library are
  not as `src/export/audit.ts` lists them: the SHA-256 of each, and the `%`
  functions they call. Read what changed for the functions it names — one
  that reads the time, a random number or the environment draws a diagram
  differently each time — then update that file.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

## Versioning

From 1.0.0, PlantUML Local follows [Semantic Versioning](https://semver.org/).
A new major version is needed to remove or rename a setting or a command, to
change what one does, or to raise the minimum VS Code version. Updates of the
bundled diagram engine come in minor versions and can change how a diagram is
drawn; the CHANGELOG names each one.

## Security and private reports

Follow this project’s private reporting instructions below. If its reporting form is unavailable and no other project contact is listed, use the [shared private contact](https://github.com/kkdev92/.github/blob/main/SECURITY.md#private-contact).

## Supported Versions

| Version         | Supported          |
| --------------- | ------------------ |
| Latest release  | :white_check_mark: |
| Older releases  | :x:                |

Fixes ship in a new release rather than as patches to earlier versions.

## Reporting a Vulnerability

1. **Do NOT** create a public GitHub issue.
2. Open a private report:
   <https://github.com/kkdev92/plantuml-local/security/advisories/new>

   That is the **"Report a vulnerability"** button in this repository's Security
   tab; the link goes straight to it. Private reporting is enabled, so the
   advisory stays between us until there is a fix to describe.

Reports are looked at on a best-effort basis; please allow a reasonable disclosure window.

## Security Model

This extension is designed so that **diagram source is rendered locally and is not sent to an external service**. The measures below implement that design.

```mermaid
flowchart LR
    source["Diagram source:<br/>a plantuml fence or a PlantUML file"]
    subgraph host["Extension host"]
        request["Asks for a drawing"]
        includes["Decides which file<br/>a local include may read"]
    end
    subgraph worker["Render worker (worker_threads)"]
        engine["Engine and Graphviz, from the package;<br/>network APIs replaced with throwing stubs"]
        sanitiser["Sanitiser"]
        engine --> sanitiser
    end
    source --> request
    request --> engine
    engine -- "asks for a file" --> includes
    includes -- "a file that passes the checks" --> engine
    sanitiser -- "static SVG" --> preview["Markdown preview:<br/>runs none of this extension's code"]
    sanitiser -- "static SVG" --> viewer["The .puml preview panel"]
    sanitiser -- "static SVG" --> svg["Exported SVG files"]
    sanitiser -- "static SVG" --> png["The PNG panel:<br/>draws the PNG files exported"]
```

### Non-goals

State the limits up front, so the guarantees below are read for what they are:

- The render worker is an isolation boundary for JavaScript globals, **not a process- or OS-level security sandbox**. Code running in it has the same OS privileges as the extension host.
- Stubbing browser-style network APIs is not the same as closing every network path available to Node.js. It removes the paths the rendering engine actually uses; it is a hardening measure, not a kernel-level egress block.
- The extension is not a defence against a malicious VS Code extension, a compromised extension host, or a hostile machine.

### No network I/O

- The rendering engine (`@plantuml/core`), the Graphviz WebAssembly and all runtime assets ship inside the VSIX and are loaded from disk.
- **Network APIs are disabled inside the render worker**: `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` are replaced with throwing stubs before the engine loads (`src/worker/network-guard.ts`). The engine files contain two places that could load something: in `plantuml.js`, the `<script>` element it adds for a library it has not been given, which the worker answers before the element is made (see *The standard library is served from the package* below); and in `viz-global.cjs`, the `fetch` Emscripten emits for loading a WebAssembly binary that is in practice embedded in the file. With these measures in place, reaching either fails the render instead of making a request.
- Neither bundle contains a rendering-service URL; `scripts/verify-vsix.mjs` checks every package for `plantuml.com/plantuml` / `kroki.io` references and CI runs it on each build.
- There is no telemetry of any kind.

### Rendering is isolated in a worker thread

The engine requires `window` / `document` globals. They are created inside a `worker_threads` worker, never on the extension host's `globalThis`, so no other extension's environment detection is affected, and a crashing render cannot take the extension host down. As noted under non-goals, this isolates globals and contains hung renders — it is not a security sandbox.

### The preview receives only sanitised, static SVG

The Markdown preview webview runs none of this extension's code — no `previewScripts` are contributed. Before an SVG leaves the worker it is parsed as `image/svg+xml` and stripped of:

- script-bearing elements (`<script>`, `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`)
- event handler attributes (`on*`) — on every element including the root `<svg>`
- `href` / `xlink:href` / `src` values that are not in-document fragment references (`#…`) — this covers `javascript:` and `data:` URIs, and the `<a href>` / `<image href>` output of PlantUML's `[[url]]` hyperlink and `<img:url>` creole syntax
- processing instructions and comments. The engine appends a `plantuml-src` processing instruction to every SVG, holding the diagram source compressed but not encrypted: comments, preprocessor variables and the names of elements hidden with `hide` all decode back out of it. PlantUML's command line leaves it out with `-nometadata`; the browser engine this extension bundles has no such option
- `data-*` attributes, in which the engine records element names — aliases and elements hidden with `hide` among them — and the source line each element came from. Nothing draws them. Before they are stripped, the worker reads from them which line each thing drawn came from, with where it is drawn (`src/worker/elements.ts`), and gives that to the extension host beside the SVG, for the `.puml` preview panel (below): it is in no SVG, and goes to no page and no file
- the `<a>` element of a `[[url]]` link that leads out of the diagram, whose `title` repeats the target, which `[[url label]]` does not draw. What the link draws stays
- markup that loads or navigates with no link attribute: `<style>`, `<meta>` (a refresh), `<link>` and `<base>`, and the value of `style` or of a presentation attribute that takes a URL (`fill`, `stroke`, `filter`, `clip-path`, `mask`, `marker-*`, `cursor`) when it calls any CSS function but `url(#…)`. Every way CSS has of loading something is a function, and a function needs a `(` as written, so this holds however the value is escaped. The engine writes none of these: it is here for an engine that one day passes markup through

Element and attribute names are judged by the part after their prefix, whatever the prefix and whatever it is bound to, because that is how a browser opening an exported file reads them: with `s` bound to the SVG namespace, `<s:script>` is a script, and with `x` bound to xlink, `x:href` is a link.

The export commands write this same sanitised SVG, which matters most there: an exported file is shared with people who never see the Markdown. What the diagram itself draws — labels, names, notes — is of course still in the file; this removes what the engine adds on top of the drawing, and is not a way to anonymise a diagram.

Error messages and user source shown in error boxes are HTML-escaped.

#### The one exception: rasterised sprites

PlantUML draws `sprite` definitions — the mechanism behind icon sets such as Azure-PlantUML — by rasterising them and emitting the result as an inline PNG on an `<image>`. Stripping that link leaves an image element with no image, so the icon renders as blank space. The sanitiser therefore keeps a link value that meets **all** of the following:

- the element is `<image>`, and the attribute is `href` or `xlink:href` — never `<a href>`, so no navigation path is opened, and never `src`
- the value matches `data:image/png;base64,` followed only by base64 characters, so it cannot carry a second URI or break out of the attribute
- the payload begins with the PNG signature, so a `data:` URI merely *labelled* `image/png` does not qualify

`data:text/html`, `data:image/svg+xml`, `javascript:` and remote URLs remain blocked. The reasoning for allowing this much: a PNG cannot carry script the way an SVG can; the bytes are inline rather than fetched, so the network-egress concern behind the general rule does not apply; and the Markdown preview's default Content-Security-Policy already permits `img-src … data:` while confining scripts to a nonce.

#### The `.puml` preview panel

The preview of a `.puml` file is a webview of this extension's own. It runs `media/viewer/viewer.js` with `zoom.js` and `find.js` from the same directory.

- It receives the same sanitised SVG and shows it through an `<img>` holding a Blob URL, so the SVG is treated as an image: nothing in it can run, even something the sanitiser missed.
- The minimap shares the displayed image’s Blob URL.
- On a search, the page reads label text and positions from a separate XML document parsed from the sanitised SVG. It never inserts those nodes into the page. The search term stays in the webview and is excluded from its saved state.
- The PNG its Copy button puts on the clipboard is drawn the same way: the page reads the SVG as an image from a Blob URL, draws it onto a canvas and writes the PNG to the clipboard.
- The panel's Content-Security-Policy is `default-src 'none'` with scripts allowed by nonce only and images from the panel's own source, `data:` and `blob:`; it may load files from `media/viewer` only, and has forms disabled.
- The page acts only on messages carrying its own origin, which is how VS Code's frame around it delivers the extension's messages.
- With a drawing, the page is told where it leads to a line of the file, as rectangles in the units of the drawing: nothing of the names, the texts or the lines, which stay in the extension host. Of what the worker read, the extension keeps only what a line of the diagram's own source is seen to write (`src/viewer/element-lines.ts`), since the engine's line numbers do not say which file they count.
- The messages it sends back are untrusted input: only a ready notice, a choice among the file's diagrams, a boolean that toggles the panel's minimap, the number of a rectangle of the drawing shown, and the requests of its PNG, Copy and Copy SVG buttons are acted on; a request names no file and no path, and acts on the diagram the panel shows.
- A rectangle is named with the numbers of the drawing it is of, in a message for a click and in the context the page gives the panel's menu for *Go to Element Source*. The extension reads three whole numbers and nothing else, takes the line from what it kept for the drawing shown — none for another drawing —, and shows the file the panel is of, at that line if the line still reads as it did when it was drawn.
- A list revision guards diagram selection.
- Copy and export requests carry the displayed image’s target token. The extension resolves the token against the current document and captures the selected source before rendering.
- So is the state it keeps for a restart — the file's URI, the diagram's name and the origin of that name, which the extension reads, and each diagram's zoom, which only the page does: a panel whose state does not hold a URI that opens is closed rather than restored, and a restored panel's options are set again rather than taken from the saved session.

#### The PNG panel

*Export Diagram as PNG* draws the PNG in a webview of this extension's own, since the extension host has no canvas. The page runs one script, `media/png/png.js`.

- It receives the same sanitised SVG and reads it as an image from a Blob URL, so nothing in it can run; it draws that image onto a canvas and sends the PNG back as bytes.
- The panel's Content-Security-Policy is `default-src 'none'` with scripts allowed by nonce only and images from the panel's own source, `data:` and `blob:`; it may load files from `media/png` only, and has forms disabled.
- It keeps its page while hidden behind another tab, so the PNG still comes back, and it is closed once it does, or after 30 seconds without it.
- *Export All Diagrams in Folder as PNG* draws its PNGs one after another in one such panel, which it closes after the last, or after 30 seconds without one: the rest are then drawn in another. Closed by hand, it stops the export, and nothing is written.
- The page acts only on messages carrying its own origin.
- What it sends back is untrusted input: only a ready notice, the PNG's bytes and an error are acted on, and the bytes are written only when they begin with the PNG signature and a header of the size that was asked for, and come to no more than 64 MiB.

### Hovers, completion details and parameter hints show the text of documents as written

A hover in a diagram can show text from the document and the files it includes: the declaration of a procedure, a function or a variable, the comment lines above it, and the path of an include. The details of a suggested procedure, function or variable show the same: its declaration, where it is and the comment above it; the parameter hints of a call show where each definition of the name is and its comment.

- Each of them is a `MarkdownString` with `isTrusted` and `supportHtml` false (`src/features/completion.ts`), so VS Code runs no `command:` link in it and strips raw HTML.
- The text of the documents goes in escaped — each ASCII punctuation character behind a backslash — or as code, in a fenced code block or a code span marked by a run of backticks longer than any in it (`src/language/hover.ts`), so that nothing in it is read as a link, an image or HTML: a link or a remote image in a comment is shown as the text it is, and not followed or loaded.
- The built-in help of directives, kinds of diagram, themes, icons, the snippets of the completion, and style properties and skinparams ships with the extension, and nothing is fetched to show it; the names of the style properties are read from the bundled engine when the extension is built.
- To say which file an include reads, a hover asks for it as a render does, under the checks of *Included files are chosen by the extension* below.

### Messages show the text of documents as text

VS Code reads its notifications, progress messages and the prompts of its input boxes for links: `[text](target)` is drawn as one, and a `command:` target runs that VS Code command, with the arguments it carries, when the link is clicked. What an error, a file name or the name of a diagram says there comes from the documents: the message of an `!assert`, the path of an `!include`, the name of a `!theme`.

- Each message that is not a fixed text goes through `plainText` (`src/core/messages.ts`), which puts a character of no width between the two brackets that make a link. The text is shown as it is written, and nothing in it can be clicked.
- `npm run lint` refuses a message that does neither (`plainMessages` in `eslint.config.mjs`).

### Remote references are rejected up front

`!include https://…` and `!theme … from https://…` never reach the engine; the block renders an explanatory message instead.

### Included files are chosen by the extension

The engine reads no file itself. For each local `!include`, `!include_once`, `!include_many` and `!includesub` it runs, and each `!theme … from` a folder, it asks the host through `PLANTUML_FILE_LOADER`, and the worker passes the request to the extension host, which decides (`src/includes/`). A file is delivered only when all of these hold:

- the workspace is trusted, and the document is a saved file on disk in a workspace folder;
- the path, as the engine hands it over, is relative: an absolute path, a drive, a share, a URI or `~` is refused, as are a device name, a name ending in a dot or a space, a `:` in a name, a control character and a `.git`, `.hg` or `.svn` folder, by its short name on Windows (`GIT~1`) too, and nothing in the path is decoded or expanded;
- the path is looked for next to the including file, then in the folders of `plantumlLocal.includePaths`, and every place looked at lies inside the document's workspace folder, taken by its real path; one that leaves it stops the include rather than letting a file elsewhere stand in;
- no name between the workspace folder and the file is a symbolic link or a junction, checked with `lstat` name by name, and the file's real path lies inside the workspace folder too;
- it is a regular file ending in `.puml`, `.plantuml`, `.pu`, `.iuml`, `.wsd`, `.inc` or `.txt`, holding valid UTF-8 without a NUL;
- one diagram's includes stay within 32 levels, 2048 files and 16 MiB in all.

`plantumlLocal.includePaths` is declared a restricted setting, so a workspace's own value is not used in Restricted Mode. A document open in the editor is delivered with its unsaved changes.

Within one export — the diagrams of a document, or of every document of a folder — each file is read once, under these checks, and that first read answers every later request for it: its text, that it was missing, or why it was refused; so do the trust, the folder and the setting a document's includes were first looked for with. Each diagram is still held to the limits above by itself. Just before it writes an image, the export asks for the same files again as they are then — the trust, the folder and the setting looked up again, each request under the same checks and limits, an open document with its unsaved changes — and compares what it finds with what the image was drawn from; it keeps none of it.

The checks bound which files are read; they do not judge what is in them, and anything in a readable file of the workspace folder can end up in a diagram.

The *Diagram Dependencies* view lists what drawings asked for — the paths, the files read and the places looked at — as the drawings recorded it; for a diagram with no drawing, it draws one as the Problems panel does, under the checks above. Its commands act only on items the view made (`src/includes/dependency-view.ts`). Before it opens a file a drawing read, or the file that asked for another, it finds that file again as a drawing reaches one — in a trusted workspace, a regular file inside the document's workspace folder, through no symbolic link or junction — so it opens none in Restricted Mode; it goes to a line of a document only while the document is as it was when the item was listed.

### Go to Symbol in Workspace reads files only when a query is typed

Go to Symbol in Workspace (`Ctrl+T`) lists the diagrams and declarations of the Markdown and PlantUML files of the workspace folders (`src/language/workspace-symbol-provider.ts`).

- Nothing is read until a query is typed, and nothing at all in Restricted Mode or from a folder that is not on disk.
- The first query walks the workspace folders as exporting a folder does — skipping `.git`, `.hg`, `.svn`, `node_modules`, `dist`, `build` and what `plantumlLocal.workspaceSymbols.exclude` names, and following no symbolic link or junction — and reads each Markdown, `.puml`, `.plantuml`, `.pu`, `.iuml` and `.wsd` file with the checks of an include: no symbolic link or junction on the way, its real path inside the workspace folder, a regular file of valid UTF-8 without a NUL, and here no more than 2 MiB and 50,000 lines.
- It draws nothing and follows no `!include`.
- One walk reads at most 500 files, lists at most 10,000 folders and 100,000 entries, goes at most 64 folders deep and stops after 30 seconds, and says so when it stops short.
- Only what it found in each file is kept, in memory, with a SHA-256 of the file's text but not the text.
- Later queries are answered from it, with the unsaved text of open documents; a file changed on disk is read again at the next query, a file created or deleted makes it walk again, and picking a name reads its file again, the same way, to find the name.
- `plantumlLocal.workspaceSymbols.enabled` and `plantumlLocal.workspaceSymbols.exclude` are declared restricted settings, as `plantumlLocal.includePaths` is.

### The standard library is served from the package

`!include <azure/…>` and `!include <C4/…>` resolve against copies of those libraries baked into the VSIX. Left to itself the engine reacts to an unknown library by appending `<script src="azure.min.js">` to its document and waiting, which would mean either a network request or a render that hangs until the timeout. The worker pre-populates the globals the engine reads (`window.PLANTUML_STDLIB` and friends) so that path never runs, and makes any `<script>` the engine still creates report failure immediately — so `!include <aws/…>`, which is not bundled, produces a prompt error instead of a stalled render.

The `!theme` library and the OpenIconic icons are served the same way: the worker loads the copies in the VSIX and marks them loaded, so the engine never asks for `themes.js` or `openiconic.js`. Emoji are not bundled, and a diagram using one fails at once with a message.

### Untrusted and virtual workspaces

The extension declares limited support for untrusted and virtual workspaces: it spawns no processes and executes nothing from the workspace. In an untrusted workspace it reads no workspace files, and a local `!include` fails with a message saying so; in a virtual workspace it reads none either, as only files on disk are included or searched. The only input it processes then is the text of ` ```plantuml ` fences and PlantUML files, inside a worker, with the output sanitised as above.

#### What writes files

Exporting is the one path that writes files: the export commands write SVG and PNG files, and *Export All Diagrams as SVG and Update Image Links* also edits the Markdown buffer.

- Naming a diagram from the light bulb and *Insert Diagram Template* edit the document only when asked, as typing would, and work in any workspace; so does renaming a participant's alias with Rename Symbol, in a Markdown file on disk or an untitled one, which reads and changes that document alone.
- Exporting a folder also reads the Markdown and PlantUML files under it, following no symbolic link or junction.
- All of them refuse to run in an untrusted workspace, enforced by a runtime `workspace.isTrusted` check rather than by hiding the commands — a hidden command can still be invoked programmatically.
- Rendering and the preview are unaffected.
- The destination comes from `plantumlLocal.exportDirectory`, which must be a relative path without `..`, and file names come from the block's own name, restricted to letters, digits, hyphens and underscores; neither can be made to point outside the document's folder.

#### The record of the files an export wrote

To replace their own files without asking while still asking about any other, the export commands keep a record in the workspace's state on this machine (`src/export/history.ts`): for each file they wrote, its URI, the diagram it was written for — the document's URI, where the diagram's name comes from, the name and the format — and a SHA-256 of the bytes written.

- With it goes, when the drawing could tell, what the image was drawn from (`src/export/manifest.ts`):
  - a SHA-256 of the diagram's text and of what the engine was given;
  - the workspace folder, the document's folder and the search folders, or why no file could be read;
  - each file the diagram asked for — the path as written, the file that asked, the answer and the paths looked at — and each file delivered, by its path, a SHA-256 of its text and whether that text came from the disk or an editor;
  - the files of the bundled libraries read;
  - the engine's version and a SHA-256 of the files that draw;
  - the format, the palette and the PNG scale;
  - whether the image leaves out some of the diagram;
  - and whether the same text and files are known to draw the same image again, with the line and the name of each directive or `%` function that may not.
- No diagram source, no file's text and no image is recorded.
- A file is replaced without asking only when the record names the same diagram and the file's bytes still match.
- Each record, what the image was drawn from included, is checked field by field as it is read, and one that is not as the extension writes it, or one of two for the same file, grants nothing; the records are kept by file in a `Map`, so no name in them is taken as a property of an object.
- Records written by a later version are read as none and left as they are.
- At most 2,000 files and 16 MiB are recorded; past that, and when the state does not take a record, the file is written but not recorded, and the next export asks about it.
- The record that earlier versions kept — the document's URI and the SHA-256, per file — is read and no longer written: a file only it knows is replaced once that is confirmed.

#### How an export puts a file in place

- A file open with unsaved changes is not written.
- Within one window, a file is written by one export at a time, each looking at the file and its record again before writing; other windows and programs are not held off, and a change they make is caught by that second look unless it falls between the look and the rename that puts the new file in place.
- A file on disk is replaced by the file system's own rename, in one step; where that cannot be done — another program has the file open, say — VS Code's rename, which deletes the old file first, is used, as before, unless a folder has taken the file's place by then, which it would delete with all it holds.

#### Images held until they are written

- The images an export has drawn are held in memory until they are written, up to 64 MiB in all, and past that in temporary files, each in the folder its image goes to — a folder under the document's that the export writes to anyway, made if it is not there, as writing the image would make it.
- An image is written from such a file only when the file's size and SHA-256 still match what was put there.
- The file is deleted once the image is written or the export ends, whether it succeeds, fails or is cancelled, and so is a folder made for it that is empty then; nothing the export did not make is deleted.
- A file that cannot be deleted, as when another program has it open, is left and named in the Output panel.
- The export holds the SHA-256 of a file it compares against, not the file's bytes.

#### How much one export takes

The export commands refuse a document or a folder of more than 1,000 named diagrams, and a folder of more than 500 documents, rather than export part of it.

#### Check Export Freshness

*Check Export Freshness* (`src/export/freshness.ts`) writes nothing — no image, no document and no record — and draws nothing.

- It refuses to run in an untrusted workspace, by the same runtime check, and for a document not saved to disk.
- For the document in the editor, it reads
  - the records of that document's exports;
  - the files at the paths its diagrams are exported to, through `workspace.fs`, only a regular file of at most 64 MiB, its size looked at before it is read and again after, and no symbolic link, which is reported as one rather than followed — though a link put in a file's place between that look and the read is not caught;
  - and the files its diagrams include, asked for as an export asks for them just before it writes, under the same checks and limits, an open document with its unsaved changes.
- It compares SHA-256s and keeps none of the text or bytes it reads.
- The marked image links are read from the document's text and resolved against its folder; nothing they name is fetched or opened.
- Picking an image from its list runs the export command for that diagram, which asks what it always asks; picking a link moves the cursor to its line; picking a recorded image selects it in the Explorer — each only while the document is as it was when it was checked.

#### Exporting on save

Exporting on save (`src/export/auto-sync.ts`, the permissions in `src/export/permits.ts`) is the one export that writes without a command being run for it.

- It writes
  - only the SVG file of a diagram given a permission by hand, one diagram at a time, with *Enable SVG Auto Export for Diagram*, after a modal that names the file;
  - only while `plantumlLocal.autoExport.enabled` is on — a `machine` setting, which VS Code takes from User or Remote settings only, so that a workspace's or folder's own value is not used, and does not sync — and the workspace is trusted, both looked at when a file is saved and again just before writing;
  - and only on VS Code's save of the diagram's document, of a file its last export read or looked for, or of a file an export since looked for, never on a change on disk; an export left for unsaved changes in one of these runs once they are undone or the file is closed without them, on the files as saved.
- Each permission is kept in the workspace's state on the computer the window runs on, under `svgAutoExport`: the diagram as its export record names it, the SVG file's URI, the workspace folder's URI, where its includes are looked for, the include setting as written, the engine's version, a SHA-256 of the files that draw and the version of what the extension does after the engine, the palette, and 128 random bits made for each permission given, so that one given again is not taken for the one before.
- Each is checked field by field as it is read; one that is not as this version writes it, or one of two for the same diagram, grants nothing; at most 128 are kept; and permissions of a later version are read as none and left as they are.
- A permission is removed once any of what it holds is otherwise when the diagram would be exported, once a file written cannot be recorded as the diagram's export, and once the diagram is gone from its document or shares its name with another there — which each save of the document looks at, exporting on save on or not, so that a diagram given the name later is not exported under it. It is also removed once VS Code tells of the document, or a folder it is in, being renamed, moved or deleted; a document only found not to be there keeps it.
- The diagram is drawn from saved files only, its includes read under the checks above: when the document or a file it includes is open with unsaved changes, nothing is written.
- The file is replaced only when it is there — as `workspace.fs` reports it, a regular file, no symbolic link and no larger than 64 MiB — is not open with unsaved changes, and is still what the record says this diagram's export wrote; under the lock the export commands take, the file, its record, what the diagram was drawn from and the permission are looked at again just before the rename that puts the new file in place.
- A file that is gone is not made again, nothing else is written — no image link, no document — and nothing that stopped is tried again until the next save.
- Diagrams are exported one at a time, half a second after their files were last saved, with at most one running and one waiting per diagram, each after what the previews are waiting to draw.

### Supply chain notes

- `@plantuml/core` is pinned to one exact version, never earlier than 1.2026.6, the first MIT-licensed release (see `package.json`), and its engine files are copied into the package (no CDN at build or run time): `plantuml.js`, `viz-global.cjs` and the OpenIconic icons verbatim, and the `!theme` library rebuilt without the themes this extension does not ship.
- Copyright and licence notices for every third-party component shipped in the VSIX are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), with full licence texts under `third-party/`.
- happy-dom ships a self-signed TLS certificate (private key included) for HTTPS emulation in its fetch stack. This extension never uses that stack; the build replaces the certificate module with an empty stub, and `verify-vsix` fails the build if key material reappears in the bundle.
- The workflow that publishes a release (`.github/workflows/publish.yml`) stops when the release's tag is not the version in `package.json`. Once the Marketplace has taken the VSIX, it attaches that file to the release on GitHub and records a build provenance attestation for it: a signed statement that this workflow built the file from that tag of this repository. `gh attestation verify plantuml-local-<version>.vsix --repo kkdev92/plantuml-local` checks a file against it. The attestation's Sigstore bundle is attached as well, as `plantuml-local-<version>.vsix.sigstore.json`; with `--bundle plantuml-local-<version>.vsix.sigstore.json` added, the same command checks the file against that copy instead of the one GitHub keeps. Releases up to 1.0.1 carry none of these.

### Denial-of-service containment

Rendering pathological input is CPU-bound inside the worker, and renders are serialised, so a hung render would wedge the queue. Each render has a 30-second ceiling, counted from when the worker gets to it; on timeout the request fails, the worker is terminated and a fresh one serves the next request. The preview and the extension host stay responsive throughout.

A diagram wider or taller than 8192 pixels is refused unless `plantumlLocal.maxSvgSize` raises the limit. That setting is declared a restricted setting, as `plantumlLocal.includePaths` is, so a workspace's own value does not raise it in Restricted Mode.

Input can also make Graphviz crash, and the WebAssembly Graphviz then fails every later layout in the same worker. A diagram that crashes it gets the engine's crash report, and the worker is replaced the same way, so the diagrams after it — in any document — are laid out by a fresh Graphviz.

The worker can also end on its own while it draws. The diagram it was on fails, and a fresh worker draws the ones that were waiting behind it. If that worker ends as well before it has drawn any of them, they all fail, so that a worker that cannot run is not started once for every diagram.

## Known Limitations

- The engine itself is a large compiled artifact (TeaVM output); we treat it as trusted upstream code and pin its version.
- A hostile document can still waste CPU in 30-second increments (one worker thread at a time); it cannot block the editor.
- Text metrics in the worker are approximated, so rendered layout can differ slightly from a browser rendering of the same diagram. This is a fidelity limitation, not a security one, but it is worth knowing when comparing output against plantuml.com.
