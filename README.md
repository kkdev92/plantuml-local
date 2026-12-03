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
- **`.puml` Files**: PlantUML files open as their own language, with folding, an outline and a preview beside the editor that zooms — to an area you mark, too, with *Zoom to Area* — shows the whole diagram and the current view in an optional *Minimap*, scrolls to the diagram's edges with `Home` and `End`, exports PNG and copies the diagram to the clipboard, as a PNG or as SVG text
- **Local Includes**: `!include`, `!includesub` and `!theme … from` read shared definitions, sections and themes from the files of your workspace folder, in a trusted workspace; their paths complete, and Ctrl+Click opens the file
- **Syntax Highlighting**: ```` ```plantuml ```` blocks and `.puml` files are coloured in the editor, following the syntax the bundled engine accepts
- **Offline Rendering**: No Java, no PlantUML server, no network connection required — nothing to install besides the extension
- **C4 and Azure Libraries**: `!include <C4/C4_Container>` and the other C4 modules, and the Azure icons with `!include <azure/…>`, ship inside the extension and render offline
- **Fault-Tolerant**: A syntax error shows up inline at the broken diagram; the rest of the page stays intact
- **Problems Panel**: Errors, warnings and unsupported syntax in the diagrams of open Markdown and PlantUML files are listed with their line, preview or not
- **Writing Help**: Completion for start lines, directives, themes and icons, the aliases and words of the diagram you are in, the procedures, functions and variables it and the files it includes define — with parameter hints for their calls — snippets of sequence and activity blocks, the properties of common `<style>` rules and a few `skinparam` names with their values, nineteen diagram templates, and quick fixes that name a diagram for export and add a missing end line
- **Go to Definition**: `F12`, Ctrl+Click and Peek on a call, a variable or a participant lead to where the diagram, a file it includes or a bundled library defines or declares it — never to another diagram — and a file of the C4 and Azure libraries opens read-only
- **Find All References**: `Shift+Alt+F12`, `Shift+F12` and Peek list each call and use of a procedure, function or variable, and each line naming a participant, that leads to the same definition — in the diagram and the files it includes, never in another diagram
- **Go to Symbol in Workspace**: `Ctrl+T` finds the named diagrams, the declared elements and the procedures, functions and macros of the Markdown and PlantUML files in the workspace folders, each with the diagram it is in, what declares it and its line — in a trusted workspace, without drawing anything
- **Rename Symbol**: `F2` on the alias of a sequence diagram's participant, in a Markdown block, renames it in one edit — where it is declared and each line that names it, but no label, note or comment; a diagram with a line the rename cannot read for sure is left as it is, and VS Code says which line
- **Hovers**: A directive, the kind of diagram after `@start`, a bundled theme, an OpenIconic icon, and the style properties and `skinparam` names the completion offers show what they do and how they are written, in English or Japanese, with nothing fetched; a call or a variable shows each definition it may stand for, with the comment above it as written; the path of an include shows the file it reads, or why it reads none
- **Actions Above Each Diagram**: *Preview*, *Export SVG* and *Export PNG* sit above the first line of each diagram, in `.puml` files and Markdown alike, and act on that diagram
- **Go to Diagram**: *Go to Diagram in Document…* lists the diagram blocks of a Markdown file — with the heading above each, its kind and its title or first line — and moves the cursor to the one picked
- **Diagram Dependencies**: *Show Diagram Dependencies* lists in the Explorer what each diagram of the editor asked for when last drawn — the files read, not found or refused, each under the file that asked — its include lines that no request matches, and the files of the bundled libraries read; with a file in the editor, the diagrams of open documents that read it
- **Colours**: A swatch beside each colour a diagram sets — a `skinparam` value, an element's colour, a `<style>` property — opens VS Code's colour picker, which writes the pick back as `#RRGGBB`
- **Export**: Diagrams can be written to SVG files — one, a whole document or a whole folder — or to PNG files, one or a whole folder, and referenced from the Markdown, for hosts such as GitHub that do not draw PlantUML; *Check Export Freshness* lists which images of a file are still what an export would write, and, with exporting on save turned on in your settings, a diagram you allow with *Enable SVG Auto Export for Diagram* is exported again as SVG each time its files are saved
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

1. Open any Markdown file
2. Add a fenced code block with the `plantuml` language (`puml` works too):

   ````markdown
   ```plantuml
   @startuml
   Alice -> Bob : Hello
   @enduml
   ```
   ````

3. Open the preview: the preview button at the top right of the editor, or **Markdown: Open Preview** (`Ctrl+Shift+V` by default)
4. The block renders as a diagram — edit it, and the diagram follows as you type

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
component diagrams.

The first render after startup is the slow one — around half a second on a
typical development machine while the WebAssembly engine initialises. Later
renders are considerably faster, though timings depend on the machine and on
how complex the diagram is.

If a diagram looks stale, run `PlantUML Local: Clear Render Cache and Re-render`
from the Command Palette.

A changed diagram is drawn again as you type. For a large one,
`plantumlLocal.preview.updateMode` can wait instead: `onSave` draws it again
when the file is saved, and `manual` only with *Clear Render Cache and
Re-render*. Until then the Markdown preview and the `.puml` preview keep the
diagram they show, with a note that it is not updated. A diagram shown for the
first time is drawn whatever the mode; the Problems checks still follow every
change, and export always uses the current text.

A diagram whose `@enduml` line is missing is drawn as if the block ended with
one, with a note above it saying so; the export writes it the same way. Lines
above `@startuml` in a block are left out of the drawing, as the engine reads
it, and a note above the diagram says so too.

### Syntax highlighting

` ```plantuml ` and ` ```puml ` blocks are also coloured in the editor, including
ones inside block quotes and list items. As with the preview, only these two
languages count, exactly — ` ```PlantUML ` and ` ```uml ` stay plain. The grammar follows the syntax supported by
the bundled PlantUML engine, and covers every diagram type that engine
renders:

- the JSON and YAML inside `@startjson` / `@startyaml` are coloured by VS
  Code's own JSON and YAML grammars
- diagram types the bundled engine does not render (`@startditaa`, …) are
  marked invalid
- some older forms the engine accepts only with a warning — a colour in front
  of an activity (`#pink:text`), `label on first column` in a Gantt chart — are
  marked deprecated

Tokens carry the usual TextMate scope names with a `.plantuml` suffix
(`keyword.other.plantuml`, `entity.name.type.plantuml`, …), so any colour
theme applies, and `editor.tokenColorCustomizations` can adjust them.

Files ending in `.puml`, `.plantuml`, `.pu`, `.iuml` or `.wsd` open as the
language PlantUML, with the same colouring. *Toggle Line Comment* uses `'` and
*Toggle Block Comment* uses `/' … '/`. A `.puml` file has a preview of its own
(below), and its diagrams can be exported to SVG or PNG.

In a `.puml` file, each diagram folds from its `@start…` line, and so do block
comments, multi-line notes, legends, headers, footers, titles and `ref over`
blocks, `{ … }` bodies, preprocessor sections (`!if`, `!procedure`, `!foreach`,
…), sequence groups (`alt`, `loop`, …) and activity blocks (`if`, `while`,
`fork`). A file with none of these folds by indentation; to fold every
PlantUML file that way, set `"editor.foldingStrategy": "indentation"` under
`"[plantuml]"` in the settings.

The Outline view, the breadcrumbs and *Go to Symbol in Editor* (Ctrl+Shift+O;
Cmd+Shift+O on macOS) list the diagrams of a `.puml` file, each by its id or
its start line, and what each declares with a keyword: `participant`, `actor`
and the other participants of a sequence diagram, `class`, `interface`,
`enum`, `annotation`, `component`, `node`, `package`, `namespace`, `state` and
`usecase`. A declaration is listed by its alias, with the name the diagram
shows beside it, and what a `{ … }` body declares sits under it. A name that
only appears in a relation, or that a procedure creates, is not listed.

### Previewing `.puml` files

*PlantUML Local: Open Diagram Preview to the Side* — the preview button in the
title bar of a `.puml` file's editor — opens a panel showing the diagram under
the cursor. The panel stays with that file while the focus moves elsewhere,
lists the file's diagrams when it holds several, and draws the diagram again as
the file changes. Running the command again in the same file brings its panel
back rather than opening another. *Open Diagram Preview* does the same in the
editor's own group (or hold Alt on the button). A panel left open comes back
when VS Code restarts. It restores a unique diagram ID, or a lone diagram
named after the file. Otherwise, choose the diagram again from the list.

![A .puml file beside its diagram preview, with the Outline view listing its diagrams](images/puml-preview.png)

The diagram is first fitted to the panel, never past 100% — the size the
diagram gives itself, which PlantUML's `scale` sets. The buttons above it zoom
out and in, fit it, and show it at 100%; so do the keys `-`, `+`, `0` and `1`.
Ctrl+wheel (Cmd on macOS) or a pinch zooms at the pointer, the wheel scrolls,
dragging moves the diagram, and the arrow keys move it by 40 pixels (200 with
Shift). *Zoom to Area* (`Z`) has the next drag mark an area instead, and zooms
to fit that area in the panel; Esc leaves it without zooming. `Home` and `End`
scroll to the top and the bottom of the diagram, with Shift to its left and
right edges, and `C` to its centre; the panel's context menu has these too.
None of these keys does anything while the list of diagrams has the focus.
The panel keeps each diagram’s zoom and position as you edit or hide the
panel. For unnamed diagrams or duplicate IDs, it follows the opening line.
If that line is replaced or the diagram becomes ambiguous, choose it again
to start at Fit. Copy and export use the selected diagram’s current text,
including edits waiting for a preview refresh. The PNG button beside them exports
the diagram shown as *Export Diagram as PNG* does, at its own size and scale
rather than the zoom of the panel, and in the palette of exports: light,
whatever the editor theme, unless `plantumlLocal.exportTheme` says otherwise.

Turn on *Minimap* to see the whole diagram and an outline of the current
view. Click the small image to centre the view there at the current zoom.
It appears when the diagram extends beyond the view and the panel has room.
The toggle starts off and lasts until the panel closes or VS Code restarts.

The Copy button puts that same PNG on the clipboard instead of in a file, to
paste into a chat, a slide or a document; so do Ctrl+C (Cmd+C on macOS) in the
panel and *Copy* in its context menu. The panel says when the image is on the
clipboard, or why it is not: a diagram the PNG button would not export, such
as one with an error or one past the size limit of a PNG, is not copied either.
*Copy SVG* puts the diagram's SVG on the clipboard as text instead — what
*Export Diagram as SVG* would write, to paste into a file or a tool that takes
SVG — and a notice says when it is there, or why it is not. The size limit of
a PNG does not apply to it; an SVG over 32 MiB is not copied, and the notice
then offers *Export as SVG*, as it does when the clipboard does not take the
text.

For a screen reader, the image and the drawing area carry the diagram's name:
the title it draws, else its name — the id on its start line, or the file's
name for a file's only diagram — else its place in the file, as *Diagram 2 of
flows*. As you type, the diagram is drawn again and again; the screen reader
is told only what that comes to — that it was rendered, or why not — once
drawing settles, and is not told it again until it changes. It also hears the
zoom the buttons, keys, wheel and *Zoom to Area* leave and what came of a
copy, and VS Code reads out the notice of an export itself. Tab goes from the
list to the zoom buttons, which are one stop, then on through PNG, Copy and
Copy SVG to the drawing area, showing where the focus is; Enter or Space
presses a button. On the zoom buttons, the left and right arrow keys move
between them, round from either end, rather than moving the diagram.

The panel shows the SVG as an image, so nothing in it can run, and loads
nothing but its own script and stylesheet.

### Actions above each diagram

*Preview*, *Export SVG* and *Export PNG* sit above the first line of each
diagram — the `@start…` line in a `.puml` file, the opening fence of a block
in Markdown — and act on that diagram, wherever the cursor is. In a `.puml`
file, *Preview* opens the file's preview beside the editor on that diagram. In
Markdown, it selects the block and opens VS Code's Markdown preview beside the
editor, which follows the editor's scrolling rather than the block. The two
exports write the diagram as *Export Diagram as SVG* and *Export Diagram as
PNG* do, under the same conditions: a saved file in a trusted workspace, and a
name for the diagram, asked for when it has none. A block holding several
diagrams, which cannot be exported as one, gets *Preview* only, and a `.puml`
file with no `@start…` line, whose lines are meant to be included, gets
nothing. `plantumlLocal.codeLens.enabled` turns the actions off, per folder if
wanted; so does VS Code's `editor.codeLens`, for every extension's.

### Going to a diagram in a Markdown file

*PlantUML Local: Go to Diagram in Document…* lists the diagram blocks of the
Markdown file in the editor — named or not, drawn or not, in a block quote or
a list item — each with its line, the kind its start line declares, the
heading above it and its title or first line, and moves the cursor to the
block picked. The list filters on all of that: `mind` finds the mind map,
`Orders` the blocks under that heading. Edited while the list is open, the
file is read again, so a pick lands where the block is then. Nothing is drawn
for the list, and VS Code's own outline of the headings is as it was. From the
block, the *Preview* action above it opens the Markdown preview.

### Completion

In a diagram — a ` ```plantuml ` block or a `.puml` file — suggestions open on:

- `@` at the start of a line: the start line of each diagram type the bundled
  engine draws, or inside a diagram, its end line
- `!` at the start of a line: the preprocessor directives
- `!theme `: the themes that ship with the extension
- `<&`: the names of the OpenIconic icons
- `!include ` and a `/` in its path: the folders and the files it can include
  (see [Including files](#including-files))

Where a diagram can start, `puml-` offers nineteen diagram templates. Choose from sequence, class, activity, state, component, use case, object,
entity relationship, deployment, timing, Gantt, mind map, WBS, Salt, JSON and
YAML. Three architecture examples use the bundled libraries: `puml-c4-context`,
`puml-c4-container` and `puml-azure-functions-storage`. Each template draws
with its defaults and has editable names to tab through. Completion inserts a whole ` ```plantuml ` block in the text of a Markdown file, the bare
diagram in an empty block or between the diagrams of a `.puml` file.
*PlantUML Local: Insert Diagram Template* does the same from the command
palette. Pick a template by name, completion prefix or purpose, such as
“external services” or “database”. The template goes on lines of its own at the
cursor, inside the block quote or list item the cursor is in, as one edit that
one Undo takes back. In a block that already holds a
diagram, it asks to add a new block after it; in a diagram, a comment or a block
of another language, it says why it does not.
If the document changes before the template goes in, as when a key is typed
while the picker closes, nothing is inserted and it asks you to try again.

Elsewhere in a diagram, the list offers what that diagram holds, and nothing
from other diagrams or from documents it does not include:

- the aliases it declares, each with the name it shows: `A` with `Order desk`
  for `participant "Order desk" as A`, `web` with `Web` for
  `component [Web] as web`
- in a sequence or an activity diagram, on a line of its own, snippets of its
  blocks with their parts to tab through: `alt`, `opt`, `loop`, `par`, `ref`
  and `note`, or `if`, `while`, `repeat` and `fork`, each saying in the
  details of the list what it draws. A `@startuml` diagram is taken for one
  or the other by lines that only that type reads, such as `participant` or
  `activate`, and `start` or `:action;`. Where its lines do not tell, no
  snippet is offered
- the procedures, functions, macros and variables defined before the cursor,
  in the diagram or in the files it includes (see
  [Definitions and parameter hints](#definitions-and-parameter-hints))
- its words, cut as VS Code cuts them, leaving out those of comments, quoted
  text and notes

The words take the place of VS Code's own word suggestions, which come from
every open document of the language, and follow their setting,
`editor.wordBasedSuggestions`: with `off` there are none. By default
(`offWithInlineSuggestions`) VS Code lists no words in a PlantUML file while
inline suggestions are on there, which an extension cannot tell; so in a
`.puml` file the diagram's words come only beside its aliases, snippets or
definitions, and where they would come alone, the list is left to VS Code.

In a `<style>` block, a few rules offer their properties, and each property
its values, with help on each name in the details of the list:

| Rule | Properties |
| --- | --- |
| `element { … }` | `FontName`, `FontSize`, `FontColor`, `BackGroundColor`, `LineColor`, `LineThickness` |
| `sequenceDiagram { participant { … } }` | the same |
| `sequenceDiagram { arrow { … } }` | the same but `BackGroundColor`, which the engine draws nothing for on an arrow |
| `classDiagram { class { … } }` | the same as `element` |

The names are the bundled engine's, read from it when the extension is built,
and are found in any case, as the engine finds them. The values are the
generic fonts `sans-serif`, `serif` and `monospace`, a few sizes and widths,
and the colours the engine knows: with `#`, or as a name alone after a letter
typed without it. A property is written `FontColor: #tomato;` or
`FontColor #tomato`, and only the name or the value at the cursor is
replaced: a colon, a semicolon or a brace around it stays. The block is read
up to the cursor as the engine reads it, and nothing is offered where that
leaves the rule in doubt: in a rule of several selectors, or with a `*`, a
stereotype or an `@media` rule, in a rule the table does not hold, after a
statement the engine refuses or a preprocessor line in the block, or in a
comment, quoted text, a variable, or a value that holds a variable or a
function. After `skinparam`, the list offers `defaultFontName`,
`defaultFontSize`, `defaultFontColor` and `backgroundColor`, and their
values; PlantUML still reads `skinparam`, and recommends a `<style>` block
instead. Neither list opens on a space: in a `.puml` file it opens as a
letter is typed, and with `Ctrl+Space` anywhere.
`plantumlLocal.styleHelp.enabled` turns both lists and their hovers off.

Markdown turns quick suggestions off, so in a Markdown file the list opens on
those characters, or with *Trigger Suggest* (`Ctrl+Space`) — type `puml` and
press it for the templates.

![Typing puml and Ctrl+Space in a Markdown file inserts a sequence diagram template; Tab moves through its names while the preview draws it](images/insert-template.gif)

### Definitions and parameter hints

The completion offers what a diagram defines before the cursor, and what the
files it includes define there — files of the workspace and the bundled C4
and Azure libraries alike:

- procedures, functions and macros: `!procedure`, `!function`, `!define` and
  `!definelong`
- variables, set with `!$name = …`, `?=`, `!global` or `!local` or by a
  `!foreach`, and the names a `!define NAME value` gives a value
- in the body of a procedure or a function, its parameters

Each shows its parameters, where it is defined — this diagram, a file of the
workspace, or a file of a library such as `<C4/C4_Context>` — and what defines
it; its details show how it is declared, its line and the comment lines above
it as written. Picking a procedure, function or macro writes the call with a
placeholder for each parameter up to the last that has no default, and opens
the parameter hints. Typing `$`, or a name that starts with it, lists only the
names that start with `$`, as does a place in the text of the diagram —
quoted text, a note, a title — or in the path of an `!include`.

The parameter hints open on `(` and `,` in a call of a name defined before
it, or with *Trigger Parameter Hints* (`Ctrl+Shift+Space`). They show each
definition of the name with its parameters as declared, their defaults as
written, and the parameter the cursor is in: counted by place, commas in
quoted text and in brackets aside, or matched by name for an argument written
`$name = value`. In a C4 diagram, for instance, typing `Pers` offers `Person`
from `<C4/C4_Context>`; picking it writes `Person($alias, $label)` with the
two names to tab through, and in `Person(customer, ` the hints show
`Person($alias, $label, $descr = "", $sprite = "", $tags = "", $link = "",
$type = "")` with `$label` marked.

As in the bundled engine, which reads a diagram from the top, a definition
counts from its line on, and one in an included file from the line of the
include. A name is offered once for each number of parameters, which the
engine tells apart, and a later definition stands for an earlier one.
Nothing is run to find them, so a definition the diagram may leave out —
under `!if`, `!ifdef`, `!ifndef`, `!while` or `!foreach`, or in a file
included under one — is marked *conditional*. Several that may hold are
marked *ambiguous*, and none of them is shown as the one that does. An
include that is not read here but may be when the diagram is drawn — one
whose path is put together then, one that picks a diagram by a pattern, or a
file past the size limits below — may define anything again, so what is
defined before it is marked *unresolved*. An include of a file that cannot be
read at all, such as a missing file or a file of the workspace in Restricted
Mode, defines nothing and marks nothing before it. Comments, quoted text and
the data of a sprite define nothing. A PlantUML file with no start line — one
that only other files include — is read whole, as one diagram, as its preview
draws it: what it and the files it includes define is offered there, and not
what a file that includes it defines.

Files of the workspace are read as for the preview (see
[Including files](#including-files)): in a trusted workspace, from the
document's workspace folder, with their unsaved changes. The Language Status
of the document — `{}` beside the language in the status bar — says what is
offered: *Definitions: diagram and includes*, marked *(partial)* when an
include was not read, in which case the *PlantUML Local* output says which
and why, once each time that changes. A document or an included file larger
than 2 MiB or longer than 50,000 lines is not read for definitions, and at
most 5,000 are offered.

### Going to a definition

*Go to Definition* (`F12`), Ctrl+Click and *Peek Definition* (`Alt+F12`) on
a name in a diagram lead to where it is defined:

- a call of a procedure, a function or a macro, and a variable, to its
  definition, found as the completion finds it: in the diagram before the
  cursor, or in a file it includes — of the workspace, or of the bundled C4
  and Azure libraries. A call leads to the definition the engine would pick
  for it, by the number of arguments given by place and the names of those
  given as `$name = value`; a parameter, in the body of its procedure or
  function, to the line that declares it
- a participant, a class, a component or another element a line declares
  with its keyword (`participant`, `actor`, `class`, `component`, `usecase`
  and the like), to each line that declares it — by its alias, or its name
  when it has none — in the diagram the cursor is in: never to the same name
  in another diagram of the file or the Markdown document
- the path of an include of a bundled library, such as `<C4/C4_Context>`, to
  the start of that file

A definition is taken from its line to the end of its body, which holding
`Ctrl` over the name previews, and opens with its name selected. Where
several may hold — one in each branch of an `!if`, say — each of them is
listed. Nothing is found for a definition marked *unresolved* above, which
an include that is not read here may replace, for a name nothing declares,
or in a comment. A word of a label, after the `:` of a line, names no
element; in quoted text, a note or a title, and in the path of an include,
only a name that starts with `$` leads anywhere. Included files of the
workspace are read as for the completion, with their unsaved changes, and
the Language Status and the output say which includes were not read.

A file of a bundled library opens read-only, named as an include names it —
`C4/C4_Context.puml` — with the text the extension bundles: the lines the
engine reads, so a line there is the line the completion shows. The file
holds no `@startuml` line, so it is read whole, as a file of the workspace
without one: a name in it leads on to where the file, or a file it includes,
defines it.

### Finding references

*Find All References* (`Shift+Alt+F12`), *Go to References* (`Shift+F12`) and
*Peek References* on a name in a diagram list each place Go to Definition
would lead from to the same definition:

- for a procedure, a function or a macro, each call that picks that
  definition, and for a variable, each use that reads it — from a call, a use
  or the name its definition declares; for a parameter, each use in the body
  of its procedure or function
- for an element a line declares with its keyword, each line of the diagram
  that names it before its label

The list starts with the definition, or each line that declares the element,
unless the command leaves them out. It covers the diagram the cursor is in
and the files of the workspace its includes read, with their unsaved changes
— each line of an included file read with what is defined where the diagram
includes it — but not another diagram of the file or the Markdown document,
the files of the bundled libraries, whose definitions are listed but not
searched, or the files that include the one searched. A file with no start
line is searched within itself and the files it includes.

A name in a comment, an element's name in a label, a name not starting with
`$` in quoted text, a note, a title or the path of an include, and a use
marked *unresolved* above — one an include that is not read here may define
again — are not listed; the Language Status then says *(partial)* and the
output which includes were not read. At most 5,000 places are listed, and
when the list stops there, the Language Status and the output say so.

### Finding a symbol in the workspace

*Go to Symbol in Workspace* (`Ctrl+T`) lists, from the Markdown and PlantUML
files of the workspace folders:

- each diagram named with `id=` on its start line, as in
  `@startuml(id=orders)`, and each Markdown block named after its language,
  as in ```` ```plantuml orders ````
- each element a line declares with its keyword — a `participant`, a
  `class`, a `component` and the like — by its alias when it has one
- each procedure, function and macro defined with `!procedure`, `!function`,
  `!define` or `!definelong`

Beside each name, the list shows the diagram it is in, what declares it and
its line, as in `orders · participant · line 2`, then the path of its file. A
declaration under `!if`, `!while` or `!foreach` is marked *conditional*, as
running the diagram may leave it out, and one in a diagram, a block or a body
without its end line *unclosed*. A query matches the letters of a name in
their order, in any case: `OrdSvc` finds `OrderService`. Picking a name opens
its file at the name, as the file is then: a declaration that has moved is
found again by its name, kind and diagram, and when it is gone, or there are
now two, a warning asks you to search again.

The extension starts once VS Code has started up, so that the search is there
before a Markdown or PlantUML file is opened, but nothing is read until a
query is typed. The first one reads the Markdown files and the `.puml`,
`.plantuml`, `.pu`, `.iuml` and `.wsd` files of the workspace folders, and the
queries after it are answered from what was found, with the unsaved changes of
open documents; what is created, changed or deleted on disk is searched again
at the next query. As the export of a folder does, the search skips `.git`,
`.hg`, `.svn`, `node_modules`, `dist` and `build` folders and follows no
symbolic link or junction, and a workspace folder inside another is searched
once, as its own.
`plantumlLocal.workspaceSymbols.exclude` leaves out more — `docs/**` a folder
and what it holds, `**/*.wsd` every `.wsd` file — and a pattern it cannot read
keeps the folder out of the search until it is fixed, with a warning;
`plantumlLocal.workspaceSymbols.enabled` turns the search off for a folder.
Nothing is drawn and no `!include` is followed, and in Restricted Mode nothing
is read at all.

A search reads at most 500 files, lists at most 10,000 folders and 100,000
entries, goes at most 64 folders deep and stops after 30 seconds, for all the
workspace folders together; a file larger than 2 MiB or longer than 50,000
lines, or not UTF-8 text, is not read, and at most 5,000 names are listed.
When a search stops at a limit, cannot read a file or a folder, or leaves out
a folder that is not on disk, the status bar says so, and the output says
what.

### Renaming a participant

*Rename Symbol* (`F2`) on the alias of a participant, in a sequence diagram
of a ```` ```plantuml ```` block in a Markdown file, gives it a new name in one
edit: where a declaration gives it with `as`, and each line of the diagram
that names it.

````markdown
```plantuml
@startuml
participant "Orders desk" as Orders
participant Stock
Orders -> Stock : reserve
activate Orders
note left of Orders : Orders waits for the stock
@enduml
```
````

Renaming `Orders` to `Desk` changes it on the four lines that name it, and
leaves as they are the name the diagram shows, `Orders desk`, the labels, the
text of notes and the comments. The diagram is drawn as before. One Undo takes
the edit back, and `Ctrl+Enter` in the box the new name is typed in shows the
edit in a preview first.

The rename reads the whole diagram first, and goes ahead only when each of its
lines is of a form it reads as the bundled engine does:

- a declaration with `participant`, `actor`, `boundary`, `control`, `entity`,
  `queue`, `database` or `collections` — `participant "Name" as A`,
  `participant A as "Name"` or `participant Name as A`, with an `order` or
  without
- a message between two names with `->`, `-->`, `<-`, `<--`, `->>`, `-->>`,
  `<<-` or `<<--`, with a label or without
- `activate`, `deactivate`, `create` and `destroy` of a name
- a note on one participant or over two, and a reference over participants,
  on one line or over several
- the groups `alt`, `opt`, `loop`, `par`, `break`, `critical` and `group`,
  with their `else` and `end`
- lines that name no participant: a title, a `skinparam`, a style, `return`,
  a divider, a delay, a space, `autonumber`, comments and blank lines

A diagram with a line of any other form, or a note, a reference, a style or a
group without its end, is not renamed in, and VS Code says which line. So is
a diagram with a line the preprocessor reads, as `!include` or `!define`,
since what such a line brings in cannot be seen here. Only an alias of ASCII
letters, digits and `_` that one declaration gives with `as` is renamed: a
name used without one is also the name the diagram shows. The new name is
refused, with the reason, when it is not of ASCII letters, digits and `_` or
starts with a digit, is a keyword of the diagram, such as `title` or `note`,
or is the name of another participant, declared or not.

Where the cursor is on no participant's name, `F2` renames what VS Code's
Markdown support renames — a heading, say — as before. The rename works in
Markdown files on disk and untitled ones, in Restricted Mode too, but not in
PlantUML files; `plantumlLocal.rename.enabled` turns it off for a folder. A
document larger than 2 MiB or longer than 50,000 lines is not read, and a name
used in more than 1,000 places is not renamed.

### Hovers

Hovering in a diagram — a ` ```plantuml ` block or a `.puml` file — shows
help that ships with the extension on what the engine reads alike in every
diagram:

- a preprocessor directive the completion offers after `!` — `!include`,
  `!if`, `!procedure` and the rest — with `unquoted` and `final` before
  `procedure` or `function`, and the `return` after the parameters of a
  function written on one line
- the kind of diagram after `@start`, as in `@startuml`, `@startgantt` or
  `@startmindmap`
- a theme bundled with the extension, after `!theme`
- an OpenIconic icon, as in `<&heart>`

Each says what it does and shows how it is written — for a kind of diagram,
as a small diagram of that kind — and most directives come with an example.
The bundled engine draws the small diagrams and the examples as they are.
The help is in English, or in Japanese when that is VS Code's display
language, and nothing is fetched to show it. As the engine reads them, a
directive counts in lower case only, and a theme or an icon by its own name,
in its own case: `!Include`, `!theme Plain` and `<&Heart>` get no help. Nor
does a theme or an icon whose name holds a word the diagram defines, as the
engine may put a value in its place; where that word is a variable, the
hover shows its definition instead.

A property of a `<style>` rule and a `skinparam` name that the completion
offers (see [Completion](#completion)) get help too, in any case: what it
sets — in that rule, for a property — what value it takes, both ways of
writing it, and an example the bundled engine draws as it is. The engine
reads a `FontSize` of `12.5` as `125`, for one, and the help says so. The
keywords of each kind of diagram and the other names of `skinparam` and
style items have no help.

On a call of a procedure, a function or a macro, on a variable, and on a
parameter in the body of its procedure or function, the hover shows the
definitions the name may stand for, found as Go to Definition finds them:
each as declared, where — this diagram, a file of the workspace or a file of
a library such as `<C4/C4_Context>`, with its line — and the comment lines
above it as written, up to 20 lines and 2,000 characters. It shows ten at
most, and says how many more there are. Above them, a line says where they
are, what defines them and how sure that is, as the completion does:
*conditional*, *ambiguous* or *unresolved* (see
[Definitions and parameter hints](#definitions-and-parameter-hints)). Unlike
Go to Definition, the hover also shows a definition marked *unresolved*. An
element's name, such as a participant's, has no hover.

On the path of an `!include`, `!include_once`, `!include_many` or
`!includesub`, and on the name and the folder of `!theme … from`, the hover
says which file the diagram reads there, found as the preview finds it, or
why it reads none — a missing file, a path outside the workspace folder,
Restricted Mode — in the words of the preview. On the path of a bundled
library, such as `<C4/C4_Context>`, it says whether the extension bundles
that file, and on a URL, that URLs are not supported. A path the engine works
out — from a variable, a function, or a name the diagram defines — and one
written in a procedure or a function, which is read when that runs, are not
looked up: the hover says so, and on a variable in the path shows its
definition.

Hovers are written as untrusted Markdown with HTML turned off, and the text
of the documents in them — declarations, comments, paths — is escaped or put
in code blocks, so that a link, an image or HTML in a comment is shown as
written rather than followed, loaded or run. Included files of the workspace
are read as for the completion, with their unsaved changes, and the Language
Status and the output say which includes were not read.

### Colours

A swatch sits beside each colour a diagram sets where the extension can edit
it: the value of a `skinparam`, on its own line or in a `skinparam … { }`
block; the colour at the end of an element's declaration, as in `class Order
#pink`; and the value of a colour property in a `<style>` block, written
`LineColor #E00` or `LineColor: #E00;`, with other properties on its line or
not. The swatch shows the colour as written — `#ABC`, `#AABBCC` or a name the
bundled engine knows, such as `#pink` or `#Business`, which in a `<style>`
block may go without `#`, as in `FontColor: green;` — not as the palette
draws it in a dark editor. Clicking it opens VS Code's colour picker, and a pick is written back
as `#RRGGBB` in place of the token, as one edit. A pick with an alpha is
offered nothing to write, as the token cannot carry it. A gradient
(`#red/blue`), a colour with a style modifier (`#red;line:blue`), a colour
with an alpha (`#80AABBCC`), a style value with a comment after it, which
the engine reads as part of the value, and a `#` in a comment, a string or a
URL get no swatch and are left as they are. VS Code's `editor.colorDecorators`, per
language if wanted, turns the swatches off.

### Problems

The diagrams of open Markdown and PlantUML files are checked, whether or not a
preview is open, and what is wrong with them is listed in the Problems panel on
the line it is on:

- the engine's errors and warnings;
- an included file that is not read, and why (see
  [Including files](#including-files));
- what the bundled engine cannot do: a library other than `azure` and `C4`, or
  a file of C4 that is not bundled, a URL, emoji, an image other than a PNG
  written inline, a formula in `<math>` or `<latex>` tags, a diagram embedded
  with `{{ … }}`;
- content the bundled engine does not render: a second diagram in a block,
  the pages after `newpage`;
- a diagram with no `@enduml` line, which is drawn anyway — a quick fix on that
  warning adds the line — and lines above `@startuml`, which the drawing leaves
  out.

![Three diagrams with problems: the lines marked in the editor, the engine's messages in the preview, and the list in the Problems panel](images/problems-panel.png)

The engine stops at the first error, so a diagram shows at most one, and it
names a line but no column, so the whole line is marked. Its warnings name no
line at all and are put on the diagram's `@startuml` line. A document is checked
again half a second after it last changed, and its problems disappear as soon as
it changes. A PlantUML file with no `@start…` line holds lines to include rather
than a diagram, so it is not checked — unless its preview is open, which draws
it as one diagram. `plantumlLocal.diagnostics.enabled` turns the checks off.

### Including files

For a two-file example that shares a sprite definition, see [Icons and sprites](#icons-and-sprites).

`!include`, `!include_once` and `!include_many` read files of the workspace,
as in PlantUML:

````markdown
```plantuml
@startuml
!include styles/common.puml
!include ../shared/actors.iuml
Alice -> Bob
@enduml
```
````

A path is looked for next to the file it is written in — for a Markdown block,
the Markdown file. One starting with `./` or `../` is looked for there only; a
bare name such as `common.puml` or `styles/common.puml` is then looked for in
the folders of `plantumlLocal.includePaths`, in order. Includes may nest and
take their path from a variable, and a file on a branch the diagram does not
take is never read. With the bundled engine, a repeated `!include` of a file
is skipped, `!include_many` includes it again and `!include_once` reports the
second one as an error. A file holding a whole `@startuml` … `@enduml` diagram
contributes the inside of it. With several diagrams in the included file,
`!include file.puml!1` chooses the second diagram and `!include file.puml!ID`
chooses an `@startuml(id=ID)` diagram. Without a selector the first diagram
is used; text outside the selected diagram is ignored. Different selectors
of the same file are included separately. `!includesub file.puml!PART`
includes a named `!startsub PART` / `!endsub` section. A selector or sub that
is not found reports an error.

`!theme name from themes` reads `themes/puml-theme-name.puml` under the same
file access rules. Includes inside a theme resolve relative to the file
that requests the theme.

Files are read only in a trusted workspace, and only from the workspace folder
of the document: text in UTF-8, ending in `.puml`, `.plantuml`, `.pu`, `.iuml`,
`.wsd`, `.inc` or `.txt`. An absolute path or a URL, a path that leaves the
workspace folder or passes through a symbolic link or a junction, a `.git`,
`.hg` or `.svn` folder are refused, and the preview, the Problems panel and
the export say why. A document open in the editor is read with its unsaved
changes.

A diagram is drawn again when a file it includes changes — edited, saved, or
changed, created or deleted on disk — under `plantumlLocal.preview.updateMode`,
as when its own text changes: at once with `onChange`; once the file is saved
with `onSave`, until when it is marked as not updated; with `manual`, marked
until *Clear Render Cache and Re-render*. The Problems panel checks it again
at once. One exception: a change made outside VS Code to a file in a folder
that `files.watcherExclude` leaves out with a pattern ending in `/**` (such as
`**/generated/**`) is not noticed, as VS Code reports no change there; run
*Clear Render Cache and Re-render* after one.

Ctrl+Click on the path of an `!include` or an `!includesub`, or *Go to
Definition* (`F12`), opens the file the diagram reads there: the one the
preview draws, next to the including file or in a search folder. On
`!theme name from themes`, the name and the folder both open the theme's file.
A path the engine works out — from a variable, a function, or a name the
diagram defines with `!define` or `!name =` — is not followed, nor one written
in a procedure, which is looked for next to the file that calls it: a drawing
tells which files it read, not which line asked for each. After `!include ` or
`!includesub ` the path completes with the folders it can go into and the
files of the kinds read, each from the first place that has it; a name from a
search folder shows the folder. After the `from ` of a `!theme`, the folders
complete. In Restricted Mode, and in a document outside the workspace folders,
neither is offered.

### Seeing what a diagram includes

*PlantUML Local: Show Diagram Dependencies* opens the *Diagram Dependencies*
view in the Explorer and puts the keyboard on the diagram at the cursor,
selected, or else on the first item. For each diagram of the Markdown or
PlantUML file in the editor, it lists what the last drawing of the diagram
asked the engine for, in the order asked, each under the file that asked for
it:

- a file read; its tooltip lists the places looked at before it, where there
  was none
- a file not found, refused, outside the workspace folder or not read in
  Restricted Mode; its tooltip says why
- under *Other include lines*, the include lines of the diagram that no
  request matches: a path worked out when the diagram is drawn, a line in a
  procedure or a function, and a line the drawing did not ask for, such as one
  on a branch not taken or after a file that could not be included
- under *Bundled libraries*, the files of the C4 and Azure libraries read

A file read was handed to the engine, which may skip it — as it does a file
included a second time — or use only part of it, as with a selector or
`!includesub`: the view does not say what the drawing used. A file asked for
again, or asked for by a file under it, is listed without what it asks for. An
item shows the line that asked for it when that is a line of the diagram
written as the request was made; a file that a theme's file asks for, or whose
path is worked out, shows none.

Clicking a file read opens it, once it is found again where a drawing reads
it; a file of a bundled library opens read-only. Clicking a file not read, or
the *Go to Include Line* button beside a file, goes to the line that asked for
it — in the diagram, or in the file that asked — picking among several, or
says that the line is not known. Clicking a diagram or an include line goes to
it, while the document is as it was when the view listed it; after an edit,
the view lists it again. A file not found that an earlier drawing read is
marked *read before*. A diagram whose drawing is out of date, as a file it
read or looked for, or a setting that decides where it looks, has changed, is
marked so; the view draws such a diagram, and one not drawn yet, while it is
shown, as the Problems panel would.

With a file of the workspace in the editor, the view lists under *Diagrams that
read this file* the diagrams of open documents whose last drawing read it.
Documents that are not open are not looked at. In Restricted Mode, no file is
read for a diagram, and no file of the workspace opens from the view.

### Icons and sprites

Sprites render, including the Azure icon set, which ships inside the extension:

````markdown
```plantuml
@startuml
!include <azure/AzureCommon>
!include <azure/Compute/AzureFunction>
!include <azure/Databases/AzureCosmosDb>

AzureFunction(fn, "Orders API", "Functions")
AzureCosmosDb(db, "Orders", "Cosmos DB")
fn --> db
@enduml
```
````

The library is [Azure-PlantUML](https://github.com/plantuml-stdlib/Azure-PlantUML)
and the include paths are its own, so existing diagrams work unchanged — and,
as everywhere else here, nothing is downloaded to render them. Sprites written
directly into the diagram with `sprite $name […] { … }` work too.

Azure is the only icon set bundled. The AWS and GCP libraries both place their
icons under CC-BY-ND 2.0 with only the macros under MIT, and this extension
ships nothing but MIT / BSD / EPL; Azure-PlantUML has no such split. Other
`!include <…>` libraries, apart from C4 (below), report that they are
unavailable rather than being fetched — but their sprite definitions can be
pasted into the diagram, which renders identically.

You can also keep sprite definitions that you prepare in a local UTF-8
`.iuml` file and include them from a diagram. If you use definitions from
another source, check their usage terms. Save these two files in the same
folder inside a workspace you trust:

`local-icons.iuml`:

```plantuml
sprite $local_tile [8x8/16] {
00000000
0FFFFFF0
0F0000F0
0F0FF0F0
0F0FF0F0
0F0000F0
0FFFFFF0
00000000
}
```

`diagram.puml`:

```plantuml
@startuml
!include ./local-icons.iuml
rectangle "<$local_tile>\nLocal component" as local_node
@enduml
```

This example uses a small geometric sprite defined here. It needs no icon
pack or download. Local includes follow the rules in
[Including files](#including-files): use saved files inside the same
workspace folder, and decide for yourself whether to trust that workspace.
The bundled engine's include limits are listed in
[Known Limitations](#known-limitations).

An include such as `!include <awslib/…>` looks for a bundled standard library;
creating a local folder with that name does not redirect it. Use a local
path such as `!include ./local-icons.iuml` for definitions you prepare.

An image is drawn only when it is a PNG written into the diagram
(`<img:data:image/png;base64,…>`). One from a file or a URL, or inline data of
another kind, is drawn as the text `[img TBD…]`, and the Problems panel, the
previews and the export say so.

PlantUML's own icons and themes ship as well: the OpenIconic icons creole draws
with `<&check>`, and the `!theme` library (`!theme cerulean`) — all of it but
four themes, `mars`, `toy` and `vibrant` (Apache License 2.0) and `sunlust`
(GPL 3+), for which the engine reports that it cannot load the theme. Emoji
(`<:smile:>`) do not ship: their images, from Twemoji, are under CC-BY 4.0, so
a diagram using one shows a message saying emoji are not supported.

### C4 diagrams

The C4 library of PlantUML's standard library —
[C4-PlantUML](https://github.com/plantuml-stdlib/C4-PlantUML) 2.14.0 — ships
inside the extension too, so C4 models render with their usual includes:

````markdown
```plantuml
@startuml
!include <C4/C4_Container>

Person(customer, "Customer")
System_Boundary(shop, "Online shop") {
  Container(web, "Web app", "TypeScript", "Serves the shop")
  ContainerDb(db, "Database", "PostgreSQL", "Holds orders")
}
Rel(customer, web, "Places orders", "HTTPS")
Rel(web, db, "Reads and writes", "SQL")
SHOW_LEGEND()
@enduml
```
````

`C4_Context`, `C4_Container`, `C4_Component`, `C4_Dynamic`, `C4_Deployment`
and `C4_Sequence` are bundled, with the `C4` definitions they share. The
library's themes are not: `!theme … from <C4/themes>` reports that the theme
cannot be loaded, and an include of another file of the library shows an
error that lists the files bundled. A sprite given as an image
(`$sprite="img:…"`) is drawn only when it is a PNG written inline
(`img:data:image/png;base64,…`); any other is drawn as placeholder text, and
the Problems panel says so on its line. C4's colours are made for a white
page, so a C4 diagram that picks no theme is drawn in the light palette (see
[Configuration](#configuration)).

### Exporting for GitHub and other hosts

The preview is the only place a ` ```plantuml ` block becomes a diagram — GitHub
renders one as source, not as a picture. To be readable there too, export the
SVG and reference it. One command does both. Name the block:

````markdown
```plantuml orders-api
@startuml
Alice -> Bob : Hello
@enduml
```
````

*Export All Diagrams as SVG and Update Image Links* then writes
`images/orders-api.svg` and, directly below the block, a Markdown image
reference whose target is `images/orders-api.svg#plantuml-local`.

![Export All Diagrams as SVG and Update Image Links writes images/checkout-flow.svg and inserts a reference to it below the block](images/export-references.gif)

| Command | What it does |
| --- | --- |
| `PlantUML Local: Export Diagram as SVG` | Writes the block under the cursor, or the only block in the file |
| `PlantUML Local: Export All Diagrams in File as SVG` | Writes every **named** block in the file |
| `PlantUML Local: Export All Diagrams as SVG and Update Image Links` | The above, then inserts or updates the image line after each block |
| `PlantUML Local: Export Diagram as PNG` | Writes the block under the cursor, or the only block in the file, as a PNG (below) |
| `PlantUML Local: Copy Diagram as SVG Text` | Puts the SVG of the block under the cursor, or the only block in the file, on the clipboard as text — what the SVG export would write — without writing a file |
| `PlantUML Local: Export All Diagrams in Folder as SVG` | Writes every **named** block of the Markdown and PlantUML files in a folder (below) |
| `PlantUML Local: Export All Diagrams in Folder as PNG` | The same, as PNGs |
| `PlantUML Local: Check Export Freshness` | Lists the images exported from the file, and whether each is still what an export would write, without writing anything (below) |
| `PlantUML Local: Enable SVG Auto Export for Diagram` | Allows the SVG file of the diagram under the cursor to be exported again each time its files are saved ([below](#exporting-a-diagram-again-on-save)) |
| `PlantUML Local: Disable SVG Auto Export for Diagram` | Takes that back, for the diagram under the cursor or for those picked from a list |

The first five are also in the editor's right-click menu: the single exports
and the copy appear with the cursor inside a block, the other two whenever the
file contains a diagram — so the menu of an ordinary Markdown file stays
untouched. The copy needs no name for the block, and no saved file or trusted
workspace either, as far as the diagram renders without them. Run from
the command palette while the preview has focus, they use the only open
Markdown document, or ask which one when several are open. The message each
export ends with offers *Show in Explorer*, which selects the file it
wrote, or the first of them, in the Explorer. One that reports a problem
offers a way on instead: *Show Problems* for a diagram with an error (*Show
Output* when the Problems panel does not list it), *Export as SVG* for a PNG
that cannot be made, *Open Settings* for a setting to change, *Show in
Explorer* for a file that could not be written, *Choose Folder…* for a folder
too large to export at once, *Manage Workspace Trust* in Restricted Mode,
*Show Output* for the reasons a bulk export lists there, and *Name Diagram…*
when blocks were left out for want of a name.

The word after the language — `orders-api` above — names the output file. It is
what ties a block to its SVG across edits, which a position could not: inserting
a diagram above would silently repoint everything below it. Naming is therefore
required for the bulk commands, and the single-diagram one asks when the block
has none — or when its name could not be a file name, since names are limited
to 128 ASCII letters, digits, hyphens and underscores, and cannot be a Windows
device name such as `CON`. The bulk commands report such a block as failed.
Blocks headed for one file — of one name, or of names that differ only in
case, which Windows and macOS take for one file — are all reported before
anything is drawn, and none of them is written; nor is one of them exported
alone. A document of more than 1,000 named diagrams is refused rather than
exported in part.

With the cursor on the opening line of a block that has no usable name, the
light bulb offers *Name this diagram for export…*: it asks for a name and
writes it on that line, as one edit that Undo takes back. In a `.puml` file it
does the same on the start line of any diagram, as `(id=…)` after
`@startuml`, `@startmindmap` and the rest. Nothing is written if the document
changed in the meantime.

All but the reference update also work in a `.puml` file, which writes each
of its diagrams to a file of its own. A diagram is named by an id on its start
line, `@startuml(id=orders-api)` or `@startmindmap(id=roadmap)`; a file
holding a single diagram may leave it out, and the diagram is named after the
file. References are inserted into Markdown only.

A file already at the target is replaced only when you say so, or when the
export put it there for the same diagram. If it holds the diagram already,
nothing is written, and the message counts it as up to date. If the export
wrote it for the same diagram — the same document, the same name taken from
the same place, the same format — and it has not changed since, it is replaced
without a question, so exporting an edited diagram again just updates its
file. Anything else — a file put there by hand, another diagram's export, a
file changed since — the command asks about first, once for all the files it
would replace, and the bulk commands can keep those files and write the rest;
a file replaced is then its diagram's own. A file open with unsaved edits is
not written at all. What the export wrote is kept in the workspace's state on
this machine, for up to 2,000 files: each file, the diagram it was written for,
a SHA-256 of the contents and what the image was drawn from — a SHA-256 of the
diagram's text and of each file it included, with their paths, the bundled
library files it read, the renderer and the options — but no diagram source.
Exporting a diagram again whose file holds its image already records what it
was drawn from this time. A file that cannot be
recorded — past that, or when the state does not take the record — is still
written, and the message says so; the next export asks about it, as it asks
each time about the file of a diagram exported under a name you type. On
another machine, the first export asks. A file an earlier version exported is
asked about once, saying why: those versions recorded the document, not the
diagram. A file that changes while the export runs — while its question is
open, say — is left as it is and reported, whatever the answer. A file a
diagram includes is read once per export, so every image of one export, or of
a folder, is drawn from the same text of it, even when it is saved while the
export runs. Just before it writes an image, the export looks again at what the
image was drawn from — the diagram's text, the files it included, where it
looked for them and the include settings — and writes no image whose diagram or
included files changed since it was drawn: the message names what changed, and
exporting again draws the diagram as it is. Of a diagram exported under a name
you type, only the files it included are looked at again. Each file is
written under a temporary name beside the target and then renamed over it, so
an export that fails part way never leaves half an image behind. The images an
export has drawn wait in memory until it writes them, up to 64 MiB in all; past
that, each waits in a temporary file beside its target, is written only if that
file still holds it, and the file is deleted once the image is written or the
export ends, whether it succeeds, fails or is cancelled. A temporary file that
cannot be deleted then — another program has it open, say — is named in the
Output panel as one you can delete.

The `#plantuml-local` fragment on the inserted reference does two jobs. GitHub
ignores it and renders the SVG, while this extension's preview hides marked
images — the block above them already renders, and without that the same
diagram would appear twice (`plantumlLocal.hideExportedImages` turns this off,
for checking how the exported file itself looks). It also marks the line as
machine-managed: renaming a block or changing the export directory rewrites the
line on the next run, while every line without the marker — including a
hand-written reference to the same file — is never touched. The update command
is idempotent: running it twice changes nothing, and one Undo reverts whatever
it wrote. A block inside a block quote or a list item gets its reference inside
the same quote or item. If the document changes while the export runs, the
references are left alone, and a diagram that changed is not written either; run
the command again.

Exports use the light palette regardless of your editor theme, since the files
face hosts whose background this extension does not control;
`plantumlLocal.exportTheme` pins `dark` or follows the preview instead. Each
exported SVG also carries an opaque background of its palette — the engine
leaves the canvas transparent, and a dark host page would otherwise show
through it.

Exported SVGs do not carry the diagram source. PlantUML embeds it in every SVG
it draws, so that an image can be decoded back into a diagram — comments,
preprocessor variables and hidden elements included, none of which the picture
shows — and the engine bundled here has no option to leave it out (PlantUML's
command line has `-nometadata`). The extension removes it, together with the
element names the engine records in `data-*` attributes. Keep the Markdown as
the source of a diagram: an exported file cannot be turned back into one.

A block that does not render is reported rather than exported. PlantUML
answers a syntax error, an include it cannot resolve or an empty diagram with
a drawing of the error in place of the diagram; instead of saving that as the
block's SVG, the export commands count the block as failed and show PlantUML's
message with the line of the document it points to. No file or reference is
written for it.

*Export Diagram as PNG* writes the diagram as a PNG instead, for where an SVG
does not go, such as a slide or a chat. It is drawn at
`plantumlLocal.exportPngScale` times the diagram's own size — 1, 2 or 4, 2 by
default — on the background of its palette, into the same directory. The
extension host has no canvas to draw it on, so a panel opens beside the editor
for the time the drawing takes and closes itself; closing it stops the export.
A PNG larger than 8192 pixels a side or 16 million in all is refused rather
than shrunk, and the message names the largest scale it would fit at. Its text
is drawn with the fonts of the machine that exports it, where an SVG's is drawn
with those of whoever views it. The PNG export covers one diagram at a time and
inserts no reference.

*Export All Diagrams in Folder as SVG*, also on a folder's right-click menu in
the Explorer, does what *Export All Diagrams in File as SVG* does for every Markdown and
PlantUML file under a folder, each into its own export directory, with the
unsaved edits of open files. It skips `.git`, `.hg`, `.svn`, `node_modules`,
`dist` and `build` folders, follows no symbolic link or junction, and leaves out
a PlantUML file without a start line, which only other files include. It asks
before drawing, naming the documents, and then once for all the files it would
replace. Diagrams headed for the same file — two documents beside each other
naming a block alike — are all reported before anything is drawn, and none of
them is written. A folder of more than 500 documents or 1,000 named diagrams is
refused rather than exported in part. Cancelling while it draws writes nothing;
cancelling while it writes stops before the next file. *Export All
Diagrams in Folder as PNG*, beside it in the menu, writes PNGs instead, as
*Export Diagram as PNG* does, drawing them one after another in a single panel
that closes once the last is drawn.

`plantumlLocal.exportDirectory` (default `images`) decides where files go,
relative to the Markdown file rather than to the workspace root, so moving a
document keeps its diagrams beside it. Exporting writes files, so it needs a
trusted workspace — the preview does not.

*Check Export Freshness* says whether the images exported from the file in the
editor are still what an export would write. It lists each named diagram, in
each format that has a file or a record, as *Recorded inputs and output match*
when the file holds what its record says was written and nothing the image was
drawn from has changed: the diagram's text, the files it included and where
they are found, the renderer, the palette and the PNG scale. That is all it
says — not that drawing the diagram again, here or on another machine, draws
the same image. Otherwise an image is *Out of date*; *Missing*; in *Conflict*
— edited since it was exported, open with unsaved changes, recorded as another
diagram's, or the file of two diagrams; *Cannot be determined* — exported by an
earlier version, drawn though a file it includes was not read, drawn from text
that reads the time, a random number or the environment or runs the
preprocessor beyond plain includes and themes, or larger than 64 MiB or
unreadable; *Not managed by the export*, without a record of it; or *Cannot be
checked*, a link or a folder where the file would be. Each comes with all its
reasons, in the list and in the Output panel. Apart from the images come the
marked image links that lead to another file, show another name or lead to no
image, and the recorded images that no diagram of the file is exported to any
more, which are left as they are. Picking an image exports it again, asking
what an export asks; a link goes to its line; a recorded image is shown in the
Explorer.

The check draws nothing and writes nothing — no image, no document and no
record. It reads the files the diagrams are exported to, not following a
symbolic link, the records, and the files the diagrams include, found as an
export would find them now, with the unsaved changes of open files, which it
then says. It needs a trusted workspace and a saved file on disk. A diagram
without a name is not checked, since an export under a name you type is not
recorded.

Two things to keep in mind. The SVG is a snapshot: after editing a block,
re-run the command, or let [saving do it](#exporting-a-diagram-again-on-save)
for the diagrams you allow (*Check Export Freshness* lists the images that
need it; commit the `images/` directory alongside the document, or the
references point at nothing). And this flow is for hosts that do
*not* render PlantUML — one that does, like GitLab, renders the block itself
and would show the referenced image as a second copy.

### Exporting a diagram again on save

A diagram you allow is exported again as SVG each time its document, or a file
it includes, is saved in VS Code — Auto Save included — so the file committed
beside the document keeps up with it. It takes two things, neither of which
writes anything on its own:

- *Enable SVG Auto Export for Diagram*, with the cursor in the diagram, allows
  that one diagram once you confirm. The question names the diagram, its
  document, the workspace folder, the SVG file and the palette, and says when
  the file is written, where the permission is kept and what ends it.
- `plantumlLocal.autoExport.enabled`, off by default, turns exporting on save
  on. It is read from your User settings only — from the Remote settings in a
  remote window — and is not synced: a value in the settings of a workspace or
  a folder is not used, so a repository cannot turn it on.

The next save after both are given is the first that exports the diagram.
Turned off, saving exports nothing and the permissions are kept; turned on
again, it waits for the next save too. *Disable SVG Auto Export for Diagram*
takes permissions back — the diagram's at the cursor, or those you pick from
a list, the document's first — and leaves the SVG files as they are; it works
in Restricted Mode too.

A permission is given only in a trusted workspace, for a diagram with a name
of its own in a Markdown or PlantUML file saved in a workspace folder,
exported in the light or dark palette rather than the preview's, and only when
the diagram, drawn from its saved files alone, draws without errors and the
same way each time: not while a file it includes has unsaved changes, nor with
a formula or anything else the bundled engine leaves out, files it could not
read, or `%date()` and the like. Its SVG file has to be there already as its
export, unchanged since; a file no record names that holds just what the
diagram draws — exported elsewhere and committed, say — is taken as its export
once you allow it, which the question says first. Each refusal says why, with
a button to the way out where there is one. A workspace keeps up to 128
permissions, and the permissions are kept with its state in VS Code on this
computer — in a remote window too, not on the remote machine — neither synced
nor written to the repository.

A diagram is exported half a second after its files were last saved, so a
burst of saves exports it once, and one saved again while it is exported is
exported once more afterwards. Diagrams are exported one at a time, after what
the previews are waiting to draw. Each is drawn from the saved files alone and
written as *Export Diagram as SVG* writes it, to its own SVG file only, and
only while that file is as it was last exported: just before it is replaced,
under the lock the export commands take, the file, its record, what the
diagram was drawn from and the permission are looked at again. A file that
holds the drawing already is left as it is, and an export by hand that wrote
the file meanwhile is not undone. Nothing else is written — no image link, no
other diagram's file. A file written says nothing beyond a line in the Output
panel.

Saving a file the diagram includes exports it too: a file its last export
read, or a place it looked for one, found or not — so that creating a file
the diagram did not find, and saving it, exports the diagram. So does a file
an export that wrote nothing looked for since. A change on disk alone — a
checkout, another editor — exports nothing; nor do starting VS Code or
changing the colour theme. While the document or a file it includes has
unsaved changes, the diagram waits for them to be saved and says nothing.

Otherwise the SVG file is left as it is, and a notification says why: that
the diagram does not draw (*Show Problems*, or *Show Output* when the Problems
panel does not list it); that its SVG file is gone, which saving does not make
again, or changed after it was exported (*Export as SVG*, which asks before
overwriting); that it is open with unsaved changes; or the reasons a
permission is refused. A diagram is told of once, not on every save, until it
is exported again or stops for another reason, and several diagrams stopped
at once are told of in one notification that names them, the reasons in the
Output panel. Nothing is tried again until the next save.

The permission ends once the diagram is no longer in its document, or another
diagram there takes its name — looked at on each save of the document,
automatic export on or not, so that a diagram given the name later is not
exported under it — and once the SVG file, the workspace folder, where its
included files are looked for, `plantumlLocal.includePaths`, the palette or
the renderer is otherwise when it would be exported — an update of the
extension that changes how diagrams are drawn, say. It ends too when a file
written cannot be recorded as the diagram's export. A notification says so;
*Enable SVG Auto Export for Diagram* gives it again.

---

## Known Limitations

- Only the `azure` and `C4` standard-library entries are bundled — of C4, the
  six diagram modules and the definitions they share, not its themes; other
  `!include <…>` libraries are unavailable
- `!include` of a URL is not supported: URL-based directives are rejected with
  an inline message. Files are included only from the document's workspace
  folder, in a trusted workspace (see [Including files](#including-files))
- Remote themes and other network resources are not supported
- Images (`<img:…>`, and C4's `$sprite="img:…"`) are not loaded, local or
  remote: the engine draws an `[img TBD…]` placeholder in their place, and the
  Problems panel, the previews and the export say so. Only a PNG written into
  the diagram (`data:image/png;base64,…`) is drawn
- Emoji (`<:smile:>`) are not supported: their images are not bundled, and a
  diagram using one shows an inline message instead
- A block draws one diagram, on one page: a block holding a second
  `@startuml` … `@enduml`, or a diagram using `newpage`, shows a message
  instead, since the engine would draw only the first diagram or page. Those
  lines in a multi-line note or legend are the note's text, as the engine
  reads them, unless an `@enduml` line in the note is followed by a
  `@startuml` line: that is read as a note left open, and the next diagram
- Functions that read the machine return nothing: `%getenv()`, `%filename()`
  and `%dirpath()` are empty and `%file_exists()` is `0`
- `!dump_memory` writes nothing with the bundled engine, and the text `!log`
  writes shows as an error under *Window* in the Output panel, not in the
  *PlantUML Local* output
- Hyperlinks (`[[https://…]]`) are drawn as text, not as links
- A diagram wider or taller than `plantumlLocal.maxSvgSize` pixels is not
  drawn; the setting defaults to PlantUML's 8192-pixel limit
- Only the first error in a diagram is reported
- Start and end lines must begin with a lowercase `@start` or `@end`:
  `@StartUml`, `@EndUml` and `\startuml` fail, while the name after it may
  take capitals, as in `@startUML`
- Four `!theme` themes are not bundled: `mars`, `sunlust`, `toy` and `vibrant`
- Features excluded from the bundled PlantUML browser build are unavailable.
  Among them: embedded diagrams (`{{ … }}` inside a note, a legend or a class
  body) and formulas (`<math>`, `<latex>`) are accepted but not drawn; the
  Problems panel, the previews and the export say when a diagram uses them
- Text is measured with approximate metrics (Node has no Canvas), so element
  widths, line wrapping and placement can differ slightly from plantuml.com
- A render that exceeds 30 seconds is terminated. The time a diagram waits
  behind the others of a long document is not counted
- With the bundled PlantUML 1.2026.9, a diagram that includes more than 20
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
  listed under [Renaming a participant](#renaming-a-participant): not in a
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
| `plantumlLocal.exportTheme` | `light` | Palette for exported SVGs and PNGs, and for diagrams copied from the `.puml` preview. `preview` follows the palette the preview currently uses. Can be set per folder |
| `plantumlLocal.exportPngScale` | `2` | Scale of an exported PNG, and of a diagram copied from the `.puml` preview: 1, 2 or 4 times the diagram's own size. Can be set per folder |
| `plantumlLocal.hideExportedImages` | `true` | Hide images marked `#plantuml-local` in the preview, so an exported diagram is not shown next to its block's render |
| `plantumlLocal.autoExport.enabled` | `false` | Export the SVG file of each diagram allowed with *Enable SVG Auto Export for Diagram* again when its files are saved; see [Exporting a diagram again on save](#exporting-a-diagram-again-on-save). Read from User settings only (Remote settings in a remote window), not from a workspace's or folder's, and not synced |
| `plantumlLocal.preview.updateMode` | `onChange` | When a changed diagram is drawn again in the previews: `onChange`, `onSave`, or `manual` (with *Clear Render Cache and Re-render*). Can be set per folder |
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
So does a diagram with the Azure icons or the C4 library and no theme, whose
colours are made for a white page whatever the palette — Azure's boxes are
white, C4 writes the names of boundaries and relations in grey — and one whose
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
- **Included Files Checked**: The engine reads no file itself; the extension hands it the file of a local `!include` only from the document's workspace folder, through no symbolic link or junction, and only as UTF-8 text with one of the extensions listed under [Including files](#including-files)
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
