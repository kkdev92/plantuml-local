# PlantUML Local

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![CI](https://github.com/kkdev92/plantuml-local/actions/workflows/ci.yml/badge.svg)](https://github.com/kkdev92/plantuml-local/actions/workflows/ci.yml)
[![VS Code Marketplace](https://badgen.net/vs-marketplace/v/kkdev92.plantuml-local)](https://marketplace.visualstudio.com/items?itemName=kkdev92.plantuml-local)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue.svg)](https://www.typescriptlang.org/)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14052/badge)](https://www.bestpractices.dev/projects/14052)

Render ```` ```plantuml ```` code blocks in the built-in Markdown preview, and `.puml` files in a preview of their own — no Java, no server, no network connection.
Your diagram source is processed locally and is not sent to a rendering service.
*Built for design docs you can't send anywhere — write, preview, done.*

> **Status:** Active (best-effort maintenance)

![A plantuml block in a Markdown file, and the same diagram drawn in VS Code's built-in preview beside it](images/demo.png)

---

## Table of Contents

Before reporting a problem or working on this project, read the [project guide](https://github.com/kkdev92/plantuml-local/blob/HEAD/PROJECT_GUIDE.md).

- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Why PlantUML Local](#why-plantuml-local)
- [Usage](#usage)
- [Known Limitations](#known-limitations)
- [Configuration](#configuration)
- [How It Works](#how-it-works)
- [Security and Privacy](#security-and-privacy)
- [Platform Requirements](#platform-requirements)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Support & Maintenance Policy](#support--maintenance-policy)
- [License](#license)
- [Acknowledgments](#acknowledgments)

---

## Features

- **Built-in Preview**: Diagrams appear in the same Markdown preview you already use
- **`.puml` Files**: Fold sections, browse the outline and preview beside the editor. Find labels with `/` or Ctrl+click an element (Cmd+click on macOS) to open its source. Zoom, use the minimap, export PNG or copy the diagram
- **Local Includes**: `!include`, `!includesub` and `!theme … from` read shared definitions, sections and themes from the files of your workspace folder, in a trusted workspace
- **Syntax Highlighting**: ```` ```plantuml ```` blocks and `.puml` files are coloured in the editor, following the syntax the bundled engine accepts
- **Offline Rendering**: No Java, no PlantUML server, no network connection required — nothing to install besides the extension
- **C4 and Azure Libraries**: `!include <C4/C4_Container>` and the other C4 modules, and the Azure icons with `!include <azure/…>`, ship inside the extension and render offline; their paths complete after `!include <`
- **Fault-Tolerant**: A syntax error shows up inline at the broken diagram; the rest of the page stays intact
- **Problems Panel**: Errors, warnings and unsupported syntax in the diagrams of open Markdown and PlantUML files are listed with their line, preview or not; *Check All Diagrams in Folder* checks those of a whole folder, closed files included
- **Writing Help**: Completion for start lines, directives, themes, icons and the names a diagram and the files it includes define, with parameter hints, snippets, nineteen diagram templates and quick fixes
- **Go to Definition**: `F12`, Ctrl+Click and Peek lead from a call, a variable, a participant or an element of a C4 or Azure diagram to where the diagram, a file it includes or a bundled library defines or declares it
- **Find All References**: `Shift+Alt+F12`, `Shift+F12` and Peek list each use of a procedure, function, variable, participant or element of a C4 or Azure diagram, in the diagram and the files it includes
- **Go to Symbol in Workspace**: `Ctrl+T` finds the named diagrams, the declared elements — by their alias or by the name the diagram shows — and the procedures, functions and macros of the Markdown and PlantUML files in the workspace folders, in a trusted workspace
- **Rename Symbol**: `F2` on the alias of a sequence diagram's participant, in a Markdown block, renames it where it is declared and on each line that names it
- **Hovers**: Directives, diagram kinds, bundled themes, OpenIconic icons, the style properties and `skinparam` names the completion offers, calls, variables, the names of declared elements and the paths of includes show what they are, in English or Japanese, with nothing fetched
- **Actions Above Each Diagram**: *Preview*, *Export SVG* and *Export PNG* sit above the first line of each diagram, in `.puml` files and Markdown alike, and act on that diagram
- **Go to Diagram**: *Go to Diagram in Document…* lists the diagram blocks of a Markdown file and moves the cursor to the one picked
- **Diagram Dependencies**: *Show Diagram Dependencies* lists in the Explorer what each diagram of the editor asked for when last drawn: the files read, not found or refused
- **Colours**: A swatch beside each colour a diagram sets opens VS Code's colour picker, which writes the pick back as `#RRGGBB`
- **Export**: Diagrams can be written to SVG or PNG files and referenced from the Markdown, for hosts such as GitHub that do not draw PlantUML; *Copy Diagram as PNG* puts one on the clipboard as an image instead, to paste into a slide or a chat; *Check Export Freshness* lists which images are still what an export would write, and exporting on save, once turned on, writes the SVG of a diagram you allow again when its files are saved
- **Multi-Diagram Pages**: Any number of diagrams per page; renders are serialised so results never mix
- **Dark-Mode Aware**: Diagrams re-render to match your colour theme, or pin the palette via settings
- **Full-Width Text Support**: Japanese and other full-width characters are measured and laid out correctly
- **Non-Intrusive**: All other fenced code blocks (` ```js `, ` ```mermaid `, …) are left untouched
- **Local by Design**: Rendering is isolated in a worker thread; only sanitised SVG reaches the preview

---

## Installation

### Install from VS Code Marketplace (recommended)

- Open the Extensions view (`Ctrl+Shift+X`)
- Search for **PlantUML Local**
- Click **Install**

You can also open the Marketplace page directly:

- <https://marketplace.visualstudio.com/items?itemName=kkdev92.plantuml-local>

### Build from Source (for contributors)

> If you just want to use PlantUML Local, installing from the Marketplace is the easiest option.

```bash
git clone https://github.com/kkdev92/plantuml-local.git
cd plantuml-local
npm install
npm run install-local
```

---

## Quick Start

**Draw in a design document.** In a Markdown file, run **PlantUML Local: Insert Diagram Template** from the Command Palette and choose a sequence diagram. Use Tab to move between fields. You can also paste this example and change Alice to your name.

````markdown
```plantuml
@startuml
Alice -> Bob : Hello
@enduml
```
````

Open **Markdown: Open Preview** (`Ctrl+Shift+V` by default). The diagram follows your edits.

**View an existing diagram.** In a `.puml` file, run **PlantUML Local: Open Diagram Preview to the Side**. For the example above, keep just the lines from `@startuml` to `@enduml`. To check a whole project in a trusted workspace, right-click its folder and choose **Check All Diagrams in Folder**. The Output panel groups repeated problems and links to their lines.

**Share the image.** Put the cursor in the diagram, run **PlantUML Local: Copy Diagram as PNG** and use the button in the panel. Paste it into a slide or message. The image uses a light palette by default. Set `plantumlLocal.exportTheme` to `preview` to keep the preview colours.

See [sample.md](sample.md) for a tour of diagram types, including error handling, and [sample.puml](sample.puml) for a PlantUML file of its own.

---

## Why PlantUML Local

Previewing PlantUML in VS Code usually means one of two things: installing a Java
runtime to run `plantuml.jar` locally, or handing your diagram source to a
PlantUML server. The server route is often the public one at `plantuml.com`,
which means the source of every diagram is encoded into a URL and sent out on
each preview — not always acceptable for confidential or internal design
documents.

PlantUML Local takes a third route: it renders ```` ```plantuml ```` blocks on
your own machine and inserts the resulting SVG into VS Code's built-in Markdown
preview.

- No Java runtime
- No PlantUML server
- No separate preview panel for Markdown
- No network connection required to render

The extension bundles the official
[`@plantuml/core`](https://www.npmjs.com/package/@plantuml/core) JavaScript
build of PlantUML; Graphviz layout is provided locally by Viz.js compiled to
WebAssembly.

---

## Usage

PlantUML Local renders most diagram types available in the bundled PlantUML
browser engine, including sequence, use-case, class, state, activity and
component diagrams. It also draws Chen entity-relationship diagrams
(`@startchen`) and timing diagrams with digital signals and time breaks.

The first render after startup is the slow one — around half a second on a
typical development machine while the WebAssembly engine initialises. Later
renders are considerably faster, though timings depend on the machine and on
how complex the diagram is. With the log at Debug (see
[Troubleshooting](#troubleshooting)), the *PlantUML Local* output channel has
a line for each render answered: how long it took in all, how much of that it
waited behind renders asked for before it, and how much its own turn took.

To check a slow edit, let the first preview finish, then change one
message. In **Output → PlantUML Local**, compare the time spent waiting
with the time spent drawing. If several diagrams are queued, a long
wait on the last one can come from earlier drawings. If its own turn
is slow, try the same diagram on its own. Keep its includes and theme
the same for the comparison.

If a diagram looks stale, run `PlantUML Local: Clear Render Cache and Re-render`
from the Command Palette.

A changed diagram is drawn again as you type. For a large one,
`plantumlLocal.preview.updateMode` can wait instead: `onSave` draws it again
when the file is saved, and `manual` only with *Clear Render Cache and
Re-render*. Until then the Markdown preview and the `.puml` preview keep the
diagram they show, with a note that it is not updated. A file another program
changes has nothing to save, so `onSave` draws it again at once. A diagram
shown for the first time is drawn whatever the mode; the Problems checks still
follow every change, and export always uses the current text.

While the source of a diagram has an error, as a line being typed often has,
the `.puml` preview keeps showing the diagram as it was last drawn, under a
notice that it is the diagram from before the error; see
[Previewing](docs/previewing.md#previewing-puml-files).

A diagram whose `@enduml` line is missing is drawn as if the block ended with
one, with a note above it saying so; the export writes it the same way. Lines
above `@startuml` in a block are left out of the drawing, as the engine reads
it, and a note above the diagram says so too.

The guides say how each part works, with examples:

- **[Previewing](docs/previewing.md)**: the preview of a `.puml` file, with its zoom, its minimap, its PNG and its copy buttons, and the way from an element of the diagram to its line; the actions above each diagram; and *Go to Diagram in Document…* in a Markdown file.

  ![A .puml file beside its diagram preview, with the Outline view listing its diagrams](images/puml-preview.png)

- **[Writing](docs/writing.md)**: syntax highlighting; completion, with the snippets and the diagram templates; the definitions a diagram can call, with their parameter hints; hovers; and the colour picker.

  ![Typing puml and Ctrl+Space in a Markdown file inserts a sequence diagram template; Tab moves through its names while the preview draws it](images/insert-template.gif)

- **[Finding and renaming](docs/navigating.md)**: Go to Definition, Find All References, Go to Symbol in Workspace, and Rename Symbol on the alias of a participant.
- **[Problems](docs/problems.md)**: what the Problems panel lists for the diagrams of open Markdown and PlantUML files, and checking every diagram of a folder at once.

  ![Three diagrams with problems: the lines marked in the editor, the engine's messages in the preview, and the list in the Problems panel](images/problems-panel.png)

- **[Includes and libraries](docs/includes.md)**: `!include`, `!includesub` and `!theme … from` with the files of your workspace folder; the *Diagram Dependencies* view; icons and sprites; and C4 diagrams.
- **[Exporting](docs/exporting.md)**: writing diagrams as SVG and PNG files for GitHub and other hosts, with the image links in the Markdown; copying a diagram as a PNG; *Check Export Freshness*; and exporting a diagram again on save.

  ![Export All Diagrams as SVG and Update Image Links writes images/checkout-flow.svg and inserts a reference to it below the block](images/export-references.gif)

---

## Known Limitations

- Only the `azure` and `C4` standard-library entries are bundled — of C4, the
  six diagram modules and the definitions they share, not its themes; other
  `!include <…>` libraries are unavailable
- `!include` of a URL is not supported: URL-based directives are rejected with
  an inline message. Files are included only from the document's workspace
  folder, in a trusted workspace (see [Including files](docs/includes.md#including-files))
- Remote themes and other network resources are not supported
- Images (`<img:…>`, and C4's `$sprite="img:…"`) are not loaded, local or
  remote: the engine draws an `[img TBD…]` placeholder in their place, and the
  Problems panel, the previews and the export say so. Only a PNG written into
  the diagram (`data:image/png;base64,…`) is drawn
- Emoji (`<:smile:>`) are not supported: their images are not bundled, and a
  diagram using one shows an inline message instead
- A block draws one diagram on one page. A second `@startuml` … `@enduml`
  or a page break (`newpage`, `@newpage` or either with a title) shows a
  message because the engine would draw only the first diagram or page.
  To draw a sequence diagram as one long page, put `ignore newpage` before
  its first command. The [page check](docs/problems.md#problems) recognises
  simple variables, macros and nested local includes. If a more complex
  expression or a selected section hides a break, the image can still
  lose later pages. Check the last message before sharing the image.
  In a multi-line note or legend these lines
  are text, unless an `@enduml` line is followed by a `@startuml` line,
  which starts the next diagram
- Functions that read the machine return nothing: `%getenv()`, `%filename()`
  and `%dirpath()` are empty and `%file_exists()` is `0`
- `!dump_memory` writes nothing with the bundled engine, and the text `!log`
  writes shows as an error under *Window* in the Output panel, not in the
  *PlantUML Local* output
- Hyperlinks (`[[https://…]]`) are drawn as text, not as links
- A no-break space (U+00A0) is drawn as a space. One written as `<U+00A0>`
  or `&#160;`, or an empty line in a C4 label, shows a message instead of a
  drawing cut short at it: write `<U+0020>` in its place
- A diagram wider or taller than `plantumlLocal.maxSvgSize` pixels is not
  drawn; the setting defaults to PlantUML's 8192-pixel limit
- Only the first error in a diagram is reported
- Start and end lines must begin with a lowercase `@start` or `@end`:
  `@StartUml`, `@EndUml` and `\startuml` fail, while the name after it may
  take capitals, as in `@startUML`
- Four `!theme` themes are not bundled: `mars`, `sunlust`, `toy` and `vibrant`
- The bundled engine leaves out embedded diagrams (`{{ … }}` inside a
  note, a legend or a class body). It shows formulas (`<math>`, `<latex>`,
  `@startmath` and `@startlatex`) as plain text. The Problems panel, the
  previews and export say when a diagram uses these features
- Text is measured with approximate metrics (Node has no Canvas), so element
  widths, line wrapping and placement can differ slightly from plantuml.com
- A render that exceeds 30 seconds is terminated. The time a diagram waits
  behind the others of a long document is not counted
- With the bundled PlantUML 1.2026.10, a diagram that includes more than 20
  files, nested includes counted, shows an error instead: the engine draws
  the diagram once more for each included file it has not loaded yet and
  stops after 20 rounds
  ([plantuml/plantuml#2943](https://github.com/plantuml/plantuml/issues/2943))
- Find All References searches a diagram and the files it includes: from a
  file that other files include, the diagrams that include it are not
  searched, nor are the files of the bundled libraries
- Go to Symbol in Workspace reads each file as written, running nothing: a
  name declared by a procedure call or in an included file is not listed
  under the diagram, and a name under `!if` is listed — marked
  *conditional* — whether or not the condition holds. A change on disk in a
  folder that `files.watcherExclude` leaves out may not be seen until the
  search starts again
- Rename Symbol renames only the alias of a sequence diagram's participant,
  in a Markdown block, and only in a diagram whose every line is of a form
  listed under [Renaming a participant](docs/navigating.md#renaming-a-participant): not in a
  `.puml` file, not in a diagram that includes a file or uses the
  preprocessor, and not an element of another kind of diagram
- Exporting on save writes SVG only, for diagrams allowed one at a time on the
  computer VS Code runs on — on another computer, they are allowed again — and
  only when VS Code saves a file: a change made on disk outside it exports
  nothing
- Highlighting cannot tell which diagram type a `@startuml` block will turn
  into, so it colours the syntax of all of them: a line the engine rejects in
  one diagram type can still be coloured. Nor can it tell which names
  `!procedure` and `!function` define: a call written without `$` stays plain
- Other PlantUML extensions register the same language for the same file
  extensions. With one of them installed too, which grammar colours a `.puml`
  file depends on the order VS Code loads the extensions; disable one of them
  to choose

---

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `plantumlLocal.theme` | `auto` | Diagram palette. `auto` follows the VS Code theme; `light` / `dark` pin it |
| `plantumlLocal.logLevel` | `info` | Floor for the rendering entries in the *PlantUML Local* output channel: the render worker and the diagrams of the Markdown preview. Commands such as export log regardless. VS Code's own channel level applies first — see [Troubleshooting](#troubleshooting) |
| `plantumlLocal.maxSvgSize` | `8192` | Maximum width or height of a rendered diagram, in pixels. Defaults to the PlantUML engine's limit; set a larger value to allow larger diagrams. A workspace's own value is not used until the workspace is trusted |
| `plantumlLocal.exportDirectory` | `images` | Where exported SVGs and PNGs are written, relative to the Markdown file. `.` for the same folder; absolute paths and `..` are rejected. Can be set per folder |
| `plantumlLocal.exportTheme` | `light` | Palette for exported SVGs and PNGs, and for diagrams copied to the clipboard. `preview` follows the palette the preview currently uses. Can be set per folder |
| `plantumlLocal.exportPngScale` | `2` | Scale of an exported PNG, and of a diagram copied as a PNG: 1, 2 or 4 times the diagram's own size. Can be set per folder |
| `plantumlLocal.hideExportedImages` | `true` | Hide images marked `#plantuml-local` in the preview, so an exported diagram is not shown next to its block's render |
| `plantumlLocal.autoExport.enabled` | `false` | Export the SVG file of each diagram allowed with *Enable SVG Auto Export for Diagram* again when its files are saved; see [Exporting a diagram again on save](docs/exporting.md#exporting-a-diagram-again-on-save). Read from User settings only (Remote settings in a remote window), not from a workspace's or folder's, and not synced |
| `plantumlLocal.preview.updateMode` | `onChange` | When a changed diagram is drawn again in the previews: `onChange`, `onSave`, or `manual` (with *Clear Render Cache and Re-render*). Can be set per folder |
| `plantumlLocal.preview.keepDiagramOnError` | `true` | In the `.puml` preview, keep showing a diagram as it was last drawn while its source has an error, under a notice that it is the diagram from before the error, rather than the error PlantUML draws. Can be set per folder |
| `plantumlLocal.diagnostics.enabled` | `true` | List the problems of the diagrams in open Markdown and PlantUML files in the Problems panel; can be set per folder |
| `plantumlLocal.codeLens.enabled` | `true` | Show *Preview*, *Export SVG* and *Export PNG* above each diagram in Markdown and PlantUML files; `editor.codeLens` must be on as well. Can be set per folder |
| `plantumlLocal.styleHelp.enabled` | `true` | Offer the properties of common `<style>` rules and a few `skinparam` names, with their values, and explain them on hover; the other suggestions and hovers stay. Can be set per folder |
| `plantumlLocal.includePaths` | `[]` | Folders a bare `!include` name is also looked for in, after the folder of the including file: relative to the workspace folder, up to 16. Can be set per folder; not used until the workspace is trusted |
| `plantumlLocal.workspaceSymbols.enabled` | `true` | Search the Markdown and PlantUML files of the folder with *Go to Symbol in Workspace* (`Ctrl+T`). Can be set per folder; not used until the workspace is trusted |
| `plantumlLocal.workspaceSymbols.exclude` | `[]` | Paths *Go to Symbol in Workspace* leaves out, relative to the workspace folder: up to 32 patterns, separated into folders by `/`. `?` stands for one character of a name and `*` for any number; `**` on its own, for any number of folders. Case-sensitive. A pattern it cannot read keeps the folder out of the search until it is fixed. Can be set per folder; not used until the workspace is trusted |
| `plantumlLocal.rename.enabled` | `true` | Rename the alias of a sequence diagram's participant with *Rename Symbol* (`F2`) in Markdown files. When off, `F2` is left to VS Code's Markdown rename. Can be set per folder |

A diagram that picks a `!theme` is drawn in that theme's colours, and most
themes paint no background of their own, leaving the diagram on the backdrop
of the palette. When the theme's text would be hard to read on that backdrop,
the diagram is drawn in the other palette instead — a theme made for a white
page, such as `plain` or `cerulean`, gets the light palette in a dark editor.
So does a diagram with the Azure icons or the C4 library, whose colours are
made for a white page whatever the palette — Azure's boxes are white, C4
writes the names of boundaries and relations in grey — unless it picks a
theme made for a dark page; and so does one whose
own colours — set with `skinparam`, a style, or on an element as in
`class Foo #pink` — leave its text hard to read in the dark palette: a diagram
drawn in the dark palette is looked at once drawn, and drawn in the light one
when that reads better. This applies to the preview and to exports alike, and
counts a theme, the Azure icons or the C4 library that a diagram gets from a
file it includes: such a diagram is drawn once more in the other palette when
that file turns the choice. The `.puml` preview says when
it shows a diagram in the other palette. In the dark palette, links (`[[…]]`)
are drawn in a light blue, as the engine's own blue is hard to read there.

---

## How It Works

Rendering inside the preview webview — the way Mermaid extensions work — is not
an option for PlantUML: use-case, class and state layouts come from Graphviz,
which ships as WebAssembly, and the preview's Content-Security-Policy does not
grant `wasm-unsafe-eval`.

So the engine runs in a **worker thread on the extension host** (no CSP there),
and only the finished, sanitised SVG is injected into the preview. PlantUML
Local contributes no scripts to the Markdown preview — the sanitised SVG is the
only thing it adds to the rendered document.

markdown-it's `fence` rule is synchronous while rendering is not; they meet
through a cache: the first pass shows a placeholder and starts rendering,
completion triggers one debounced preview refresh, and the second pass serves
the SVG from cache. A refresh that follows another within two seconds is
followed by one more: VS Code can leave a preview on the content before such
a refresh.

---

## Security and Privacy

PlantUML Local is designed to render diagrams without sending their source to an
external rendering service.

- **Local Rendering**: The engine, the Graphviz WebAssembly, the bundled icon library and all runtime assets ship inside the VSIX and load from disk
- **No Telemetry**: The extension collects no usage data and makes no intentional network requests
- **Network Guard**: `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` are replaced with throwing stubs inside the render worker — a network attempt fails the render instead of making a request
- **Remote References Rejected**: `!include https://…` / `!theme … from https://…` render an explanatory message instead of reaching the engine
- **Worker Isolation**: The engine's browser shims live in a worker thread, never on the extension host globals
- **Render Timeout**: A render exceeding 30 s is abandoned; the worker is terminated and restarted, and draws the renders that were waiting behind it. The 30 s run from when the worker gets to a render, so waiting in the queue does not count
- **Graphviz Crash Recovery**: A diagram that makes Graphviz crash shows the engine's crash report, and the worker is restarted, so the diagrams after it are laid out by a fresh Graphviz
- **Worker Restart**: If the render worker stops while it is drawing a diagram, that diagram fails, and a new worker draws the ones that were waiting behind it
- **SVG Sanitisation**: Scripts, event handlers, non-fragment links, style sheets, meta refreshes and CSS that could load a resource are stripped before SVG reaches the preview. The one exception is a rasterised sprite, which must reach the preview as an inline `data:image/png` — it is allowed on `<image>` only, must be base64 with no other characters, and must actually begin with the PNG signature
- **No Embedded Source**: The copy of the diagram source that PlantUML embeds in every SVG, and the element names it records in `data-*` attributes, are removed before an SVG reaches the preview or an exported file
- **Image-Only Panels**: The `.puml` preview, and the panel a PNG is drawn in, show the SVG as an image under a strict content security policy, so nothing in a diagram can run there
- **Included Files Checked**: The engine reads no file itself; the extension hands it the file of a local `!include` only from the document's workspace folder, through no symbolic link or junction, and only as UTF-8 text with one of the extensions listed under [Including files](docs/includes.md#including-files)
- **Untrusted Workspaces**: No file is read for an `!include` until the workspace is trusted, and no processes are spawned
- **Export on Save by Permission**: Saving writes a file only for a diagram you allowed by hand, one at a time, while `plantumlLocal.autoExport.enabled` — a setting no workspace can turn on — is on and the workspace is trusted, and only to the SVG file the export wrote for that diagram, unchanged since

These controls reduce the extension's attack surface, but they have limits worth
being explicit about: a worker thread is an isolation boundary for globals, not a
process- or OS-level security sandbox, and stubbing browser-style network APIs is
not the same as closing every network path available to Node.js.

CI verifies each package: `verify-vsix` unpacks the VSIX, checks for leaked key
material and rendering-service URLs, and renders a diagram from the packaged
worker.

For the full threat model and for vulnerability reporting, see the
[security section of the project guide](https://github.com/kkdev92/plantuml-local/blob/HEAD/PROJECT_GUIDE.md#security-and-private-reports).

---

## Platform Requirements

- **VS Code 1.144 or later**
- Windows, macOS or Linux, on x64 or ARM64

That's it — no Java runtime, no Graphviz install, no external tools.

> **Upgrading?** The minimum is now 1.144 — it was 1.138 from 0.10.0, 1.137 from
> 0.9.0, 1.136 from 0.8.0, 1.134 from 0.7.0, 1.125 from 0.4.0, 1.101 from 0.3.0,
> and 1.96 before that. Older installations keep the version they have and stop
> receiving updates.

CI runs the test suite on Windows, macOS and Linux (x64 on Windows and Linux,
ARM64 on macOS). The extension is plain JavaScript and WebAssembly, so other
combinations are expected to work; please open an issue if one does not.

In a remote window (WSL, a Dev Container, SSH), PlantUML Local is installed on
the remote machine and runs there, so that is where diagrams are rendered and
exported files are written. The previews, and the panel a PNG is drawn in,
stay on your own computer: SVGs travel to them, and PNGs back, over VS Code's
own connection to that machine, and a PNG's text is drawn with your computer's
fonts. A diagram copied from the `.puml` preview goes to your own computer's
clipboard. No rendering service is involved either way.

---

## Troubleshooting

- **Stuck on "Rendering diagram…"**: Check *Output → PlantUML Local* for worker errors, then run `PlantUML Local: Clear Render Cache and Re-render`
- **A red syntax-error box appears**: The message comes from the PlantUML engine — only that diagram is affected, and the rest of the page still renders
- **"An error has occurred!" with "For some reason, dot/GraphViz has crashed."**: Graphviz could not lay out that diagram (packages nested a hundred deep are one way to get there). Only that diagram is affected, and it is an error, as a syntax error is: the preview says what to do, and it is not exported. Simplify it, or add `!pragma layout smetana`, which lays out the diagram without Graphviz
- **Colours look wrong after switching themes**: Backgrounds follow the palette the diagram was *rendered* with. If you pinned `plantumlLocal.theme`, that palette wins by design
- **Exported images have different colours from the preview**: Exports, the PNG, Copy and Copy SVG buttons of the `.puml` preview included, use the light palette by default, whatever the editor theme (`plantumlLocal.exportTheme`). Set it to `preview` to export in the palette the preview uses, or set `plantumlLocal.theme` to `light` to preview diagrams in the colours they are exported in
- **Layout differs from plantuml.com**: Text is measured with approximate metrics in the Node renderer, so box widths, line wrapping and element placement can differ slightly
- **Setting `logLevel: debug` shows nothing new**: The channel is a `LogOutputChannel` now, and VS Code decides what one of those shows — an extension cannot raise its own channel's level. Run **Developer: Set Log Level**, pick *PlantUML Local* and choose a level; the choice lasts until VS Code closes, and the *Set as Default Log Level* button beside a level keeps it. `plantumlLocal.logLevel` is a floor on top of it for the rendering entries: at its default, `info`, it holds back their Debug entries, so to see those, set the channel to Debug and `plantumlLocal.logLevel` to `debug`

---

## Contributing

Start with the [project guide](https://github.com/kkdev92/plantuml-local/blob/HEAD/PROJECT_GUIDE.md) for development and verification. To submit an issue or pull request, see the [shared contribution guidelines](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md).

---

## Support & Maintenance Policy

For a bug report, follow the [reporting instructions](https://github.com/kkdev92/plantuml-local/blob/HEAD/PROJECT_GUIDE.md#reporting-a-problem).

PlantUML Local is a personal hobby project maintained in spare time.
The project is active, but support is best-effort: I'll do my best to review issues and PRs, and releases may be a bit slow sometimes — thank you for your patience.

Security-related reports should follow [SECURITY.md](SECURITY.md).
Really appreciate you using PlantUML Local 💛

---

## License

PlantUML Local is licensed under the MIT License — see [LICENSE](LICENSE).

The bundled engine `@plantuml/core` is MIT-licensed from version 1.2026.6 onwards (earlier versions are GPL-3.0-or-later). This extension pins it to one exact version, never earlier than 1.2026.6 (see `package.json`), so it only ever ships an MIT-licensed release.

Copyright and licence notices for the third-party code shipped inside the VSIX are collected in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## Acknowledgments

- Diagram rendering powered by [PlantUML](https://plantuml.com/) and its [`@plantuml/core`](https://www.npmjs.com/package/@plantuml/core) TeaVM build — this extension is a third-party project, not affiliated with or endorsed by the PlantUML project
- Graphviz layout by [Viz.js](https://github.com/mdaines/viz-js), a WebAssembly build of Graphviz shipped inside `@plantuml/core`
- DOM for the engine by [happy-dom](https://github.com/capricorn86/happy-dom)
- Extension framework by [@kkdev92/vscode-ext-kit](https://github.com/kkdev92/vscode-ext-kit)
