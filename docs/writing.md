# Writing

A guide to [PlantUML Local](../README.md#usage). The other guides: [Previewing](previewing.md) · [Finding and renaming](navigating.md) · [Problems](problems.md) · [Includes and libraries](includes.md) · [Exporting](exporting.md).

## Syntax highlighting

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
comments, multi-line notes, legends, headers, footers, titles, captions,
descriptions and `ref over` blocks, `{ … }` bodies, preprocessor sections
(`!if`, `!procedure`, `!foreach`, …), sequence groups (`alt`, `loop`, …) and
activity blocks (`if`, `while`, `fork`). A file with none of these folds by
indentation; to fold every PlantUML file that way, set
`"editor.foldingStrategy": "indentation"` under `"[plantuml]"` in the
settings.

The Outline view, the breadcrumbs and *Go to Symbol in Editor* (Ctrl+Shift+O;
Cmd+Shift+O on macOS) list the diagrams of a `.puml` file, each by its id or
its start line, and what each declares with a keyword: `participant`, `actor`
and the other participants of a sequence diagram, `class`, `interface`,
`enum`, `annotation`, `component`, `node`, `package`, `namespace`, `state` and
`usecase`. A declaration is listed by its alias, with the name the diagram
shows beside it, and what a `{ … }` body declares sits under it. A name that
only appears in a relation, or that a procedure creates, is not listed, nor is
a member of a class or a line of a note or a description.

The procedures, the functions and the `!define` and `!definelong` macros a
file defines are listed too, each by its name with its parameters beside it
as written, under the diagram that defines it. A file of definitions with no
diagram — one that other files include — lists them at the top, so *Go to
Symbol in Editor* finds a procedure in a long library. Picking one goes to
its name. The list is what the text says, in its order, with nothing run:
every definition of a name is listed, one under `!if`, `!while` or
`!foreach` is marked *conditional*, and one whose body has no end line is
marked *unclosed*. A variable is not listed, nor is what an include brings
in, a definition in a comment or between two diagrams, or anything in a file
larger than 2 MiB or longer than 50,000 lines.

## Completion

In a diagram — a ` ```plantuml ` block or a `.puml` file — suggestions open on:

- `@` at the start of a line: where a diagram can start, the start line of
  each diagram type the bundled engine draws, or inside a diagram, its end
  line. A ` ```plantuml ` block holds one diagram, a `.puml` file any number
- `!` at the start of a line: the preprocessor directives
- `!theme `: the themes that ship with the extension
- `<&`: the names of the OpenIconic icons
- `!include ` and a `/` in its path: the folders and the files it can include
  (see [Including files](includes.md#including-files))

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
one Undo takes back. From within a paragraph, a heading or a table, it goes
below the whole of it. In a block that already holds a diagram, it asks to
add a new block below it. If an image follows the block, the new diagram
goes below the image, even when you start on the blank line between the
block and its image. This keeps each caption with its diagram on the
next export. In a diagram in a PlantUML file, a comment or a block of
another language, the command explains why it cannot insert a template.
If the document changes before the template goes in, as when a key is typed
while the picker closes, nothing is inserted and it asks you to try again.

Elsewhere in a diagram, the list offers what that diagram holds, and nothing
from other diagrams or from documents it does not include:

- the aliases it declares, each with the name it shows: `A` with `Order desk`
  for `participant "Order desk" as A`, `web` with `Web` for
  `component [Web] as web`, and `customer` with `Customer` for
  `Person(customer, "Customer")` in a C4 diagram (see
  [Going to a definition](navigating.md#going-to-a-definition) for the calls
  that declare one)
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

**Group messages you have already written.** Select whole message lines,
run *PlantUML Local: Wrap Sequence Messages* and choose `alt` or `loop`.
Type a condition in the selected placeholder. For example, select the
two messages below, choose `loop` and type `until paid`.

```plantuml
@startuml
participant Customer
Customer -> Shop : pay
Shop --> Customer : receipt
@enduml
```

The command indents the messages and inserts the matching `end` in
one edit. It accepts ordinary arrows between simple participant names
in a recognisable sequence diagram, such as one with a `participant`
line. Use a PlantUML file or a top-level Markdown block. Quoted and
list blocks, partial messages, notes and selections spanning several
diagrams are left alone.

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

![Typing puml and Ctrl+Space in a Markdown file inserts a sequence diagram template; Tab moves through its names while the preview draws it](../images/insert-template.gif)

## Definitions and parameter hints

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
`$name = value`. The definition the engine takes for a call written up to its
`)` comes first. In a C4 diagram, for instance, typing `Pers` offers `Person`
from `<C4/C4_Context>`; picking it writes `Person($alias, $label)` with the
two names to tab through, and in `Person(customer, ` the hints show
`Person($alias, $label, $descr = "", $sprite = "", $tags = "", $link = "",
$type = "")` with `$label` marked.

To check a long call without editing it, place the cursor inside a
value and run *Trigger Parameter Hints*. In the example below, put
the cursor on `returns` to highlight `$descr`. The comma inside the
quotes belongs to that value. Move to `external` and run the
command again to highlight `$tags`, even though the call skips `$sprite`.

```plantuml
@startuml
!include <C4/C4_Context>
Person(buyer, "Customer", "Orders, returns", $tags="external")
@enduml
```

As in the bundled engine, which reads a diagram from the top, a definition
counts from its line on, and one in an included file from the line of the
include; in a loop, one that comes later in it counts too, as an earlier round
may have run it. As there too, `$name` and `name` are one variable where an
expression reads it, as an argument or a condition does. A name is offered
once for each number of parameters, which the engine tells apart, and a later
definition stands for an earlier one. Nothing is run to find them, so a definition the diagram may leave out —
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
[Including files](includes.md#including-files)): in a trusted workspace, from the
document's workspace folder, with their unsaved changes. The Language Status
of the document — `{}` beside the language in the status bar — says what is
offered: *Definitions: diagram and includes*, marked *(partial)* when an
include was not read, in which case the *PlantUML Local* output says which
and why, once each time that changes. A document or an included file larger
than 2 MiB or longer than 50,000 lines is not read for definitions, and at
most 5,000 are offered.

## Hovers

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
parameter, in the body of its procedure or function or as the name of an
argument, the hover shows the definitions the name may stand for, found as
Go to Definition finds them:
each as declared, where — this diagram, a file of the workspace or a file of
a library such as `<C4/C4_Context>`, with its line — and the comment lines
above it as written, up to 20 lines and 2,000 characters. It shows ten at
most, and says how many more there are. Above them, a line says where they
are, what defines them and how sure that is, as the completion does:
*conditional*, *ambiguous* or *unresolved* (see
[Definitions and parameter hints](#definitions-and-parameter-hints)). Unlike
Go to Definition, the hover also shows a definition marked *unresolved*.

On any other name that a line of the same diagram declares with its keyword —
a participant, a class, a component, as Go to Definition finds them — the
hover says what the name stands for: the keyword, the name the diagram shows
when the name hovered is an alias (`participant "Order service" as ORD`), and
the declaring line as written, up to 200 characters, with its line. It is the
same from the declaration and from a relation that uses the name. The name
shown is the one the line writes, not what a drawing makes of it. An element
a call of the bundled C4 or Azure library declares is described the same
way: the procedure called in place of the keyword, and the label the call
gives, so `customer` reads *Person · Customer* for
`Person(customer, "Customer")`. A name that more than one line declares gets
no hover, as nothing says which one is meant; nor does the name of something
that only a procedure of the diagram or an included file creates. A word
that is only text gets none
either: in a label, a note or a comment, and on a line that shows its words
as they are — a title, a header, a footer, a caption, a legend or a frame,
and in a sequence diagram the label of a group, a `return`, a divider or a
delay.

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

## Colours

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
the engine reads as part of the value, and a `#` in a comment, a string, a
URL, a member of a class or the text of a label, a note or a description get
no swatch and are left as they are. VS Code's `editor.colorDecorators`, per
language if wanted, turns the swatches off.
