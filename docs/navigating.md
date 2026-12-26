# Finding and renaming

A guide to [PlantUML Local](../README.md#usage). The other guides: [Previewing](previewing.md) · [Writing](writing.md) · [Problems](problems.md) · [Includes and libraries](includes.md) · [Exporting](exporting.md).

## Going to a definition

*Go to Definition* (`F12`), Ctrl+Click and *Peek Definition* (`Alt+F12`) on
a name in a diagram lead to where it is defined:

- a call of a procedure, a function or a macro, and a variable, to its
  definition, found as the completion finds it: in the diagram before the
  cursor, or in a file it includes — of the workspace, or of the bundled C4
  and Azure libraries. A call leads to the definition the engine would pick
  for it, by the number of arguments given by place and the names of those
  given as `$name = value`; a parameter, in the body of its procedure or
  function or as the name of such an argument, to the line that declares it
- a participant, a class, a component or another element a line declares
  with its keyword (`participant`, `actor`, `class`, `component`, `usecase`
  and the like), to each line that declares it — by its alias, or its name
  when it has none — in the diagram the cursor is in: never to the same name
  in another diagram of the file or the Markdown document
- an element a call of the bundled C4 or Azure library declares — `customer`
  in `Person(customer, "Customer")`, `fn` in
  `AzureFunction(fn, "Orders", "Node")` — to that call: from
  `Rel(customer, shop, "orders")` as from `customer --> shop`
- the path of an include of a bundled library, such as `<C4/C4_Context>`, to
  the start of that file

A definition is taken from its line to the end of its body, which holding
`Ctrl` over the name previews, and opens with its name selected. Where
several may hold — one in each branch of an `!if`, say — each of them is
listed. Nothing is found for a definition marked *unresolved* above, which
an include that is not read here may replace, for a name nothing declares,
or in a comment. A word of a label, after the `:` of a line, names no
element, nor does a word of a line that shows its words as they are — a
title, a header, a footer, a caption, a legend or a frame, and in a sequence
diagram the label of a group, a `return`, a divider or a delay; in quoted
text, a note or a title, and in the path of an include,
only a name that starts with `$` leads anywhere. Included files of the
workspace are read as for the completion, with their unsaved changes, and
the Language Status and the output say which includes were not read.

A call declares an element when it starts its line and stands for a
procedure of the library whose first parameter is the alias — `Person`,
`Container`, `System_Boundary` and the like in C4, each icon of the Azure
library — whichever of them it is: none is known by its name, and nothing is
run. The alias is the argument given for that parameter, by place or as
`$alias = name`, written as a plain name. A call the diagram or an included
file of the workspace defines again declares nothing here, as that text may
make anything of the name; nor does a call in the body of a procedure, one
after an include that is not read, or one whose alias is in quotes, a
variable or a name `!define` gives a value. A call under `!if` counts, as a
line with a keyword there does.

A file of a bundled library opens read-only, named as an include names it —
`C4/C4_Context.puml` — with the text the extension bundles: the lines the
engine reads, so a line there is the line the completion shows. The file
holds no `@startuml` line, so it is read whole, as a file of the workspace
without one: a name in it leads on to where the file, or a file it includes,
defines it.

## Finding references

*Find All References* (`Shift+Alt+F12`), *Go to References* (`Shift+F12`) and
*Peek References* on a name in a diagram list each place Go to Definition
would lead from to the same definition:

- for a procedure, a function or a macro, each call that picks that
  definition, and for a variable, each use that reads it — from a call, a use
  or the name its definition declares; for a parameter, each use in the body
  of its procedure or function and each argument given by its name
- for an element a line declares with its keyword, or by a call of a
  bundled library, each line of the diagram that names it before its label

The list starts with the definition, or each line that declares the element,
unless the command leaves them out. It covers the diagram the cursor is in
and the files of the workspace its includes read, with their unsaved changes
— each line of an included file read with what is defined where the diagram
includes it — but not another diagram of the file or the Markdown document,
the files of the bundled libraries, whose definitions are listed but not
searched, or the files that include the one searched. A file with no start
line is searched within itself and the files it includes.

A name in a comment, an element's name in a label or on a line that shows
its words as they are, a name not starting with
`$` in quoted text, a note, a title or the path of an include, and a use
marked *unresolved* above — one an include that is not read here may define
again — are not listed; the Language Status then says *(partial)* and the
output which includes were not read. At most 5,000 places are listed, and
when the list stops there, the Language Status and the output say so.

## Finding a symbol in the workspace

*Go to Symbol in Workspace* (`Ctrl+T`) lists, from the Markdown and PlantUML
files of the workspace folders:

- each diagram named with `id=` on its start line, as in
  `@startuml(id=orders)`, and each Markdown block named after its language,
  as in ```` ```plantuml orders ````
- each element a line declares with its keyword — a `participant`, a
  `class`, a `component` and the like — by its alias when it has one,
  followed by the name the diagram shows for it, as in `ORD — Order service`
- each procedure, function and macro defined with `!procedure`, `!function`,
  `!define` or `!definelong`

Beside each name, the list shows the diagram it is in, what declares it and
its line, as in `orders · participant · line 2`, then the path of its file. A
declaration under `!if`, `!while` or `!foreach` is marked *conditional*, as
running the diagram may leave it out, and one in a diagram, a block or a body
without its end line *unclosed*. A query matches the letters of a name in
their order, in any case: `OrdSvc` finds `OrderService`. An element declared
with an alias is found by the name the diagram shows as well, so `service`
finds `ORD — Order service` without the alias being known; that name is
searched as its line writes it, with any markup in it. Picking a name opens
its file at the name, as the file is then: a declaration that has moved is
found again by its name — an element by its alias, whatever the diagram shows
for it by then — its kind and its diagram, and when it is gone, or there are
now two, a warning asks you to search again.

The extension starts once VS Code has started up, so that the search is there
before a Markdown or PlantUML file is opened, but nothing is read until a
query is typed. The first one reads the Markdown files and the `.puml`,
`.plantuml`, `.pu`, `.iuml` and `.wsd` files of the workspace folders, and the
queries after it are answered from what was found, with the unsaved changes of
open documents; what is created, changed or deleted on disk, during a search
too, is searched again at the next query. As the export of a folder does, the
search skips `.git`, `.hg`, `.svn`, `node_modules`, `dist` and `build` folders
and follows no symbolic link or junction, and a workspace folder inside
another is searched once, as its own.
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

## Renaming a participant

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
