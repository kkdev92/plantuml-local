# Includes and libraries

A guide to [PlantUML Local](../README.md#usage). The other guides: [Previewing](previewing.md) · [Writing](writing.md) · [Finding and renaming](navigating.md) · [Problems](problems.md) · [Exporting](exporting.md).

## Including files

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
`.hg` or `.svn` folder, by its short name on Windows (`GIT~1`) too, are
refused, and the preview, the Problems panel and the export say why. A
document open in the editor is read with its unsaved changes.

A diagram is drawn again when a file it includes changes — edited, saved, or
changed, created or deleted on disk — under `plantumlLocal.preview.updateMode`,
as when its own text changes: at once with `onChange`; once the file is saved
with `onSave`, until when it is marked as not updated; with `manual`, marked
until *Clear Render Cache and Re-render*. The Problems panel checks it again
at once. A folder on the way to the file that is renamed, moved or deleted
counts as such a change. One exception: a change made outside VS Code to a
file in a folder that `files.watcherExclude` leaves out with a pattern ending
in `/**` (such as `**/generated/**`) is not noticed, as VS Code reports no
change there; run *Clear Render Cache and Re-render* after one.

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

## Seeing what a diagram includes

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

## Icons and sprites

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

The path completes: after `!include <`, the list offers the bundled
libraries, `azure` and `C4`; after `<azure/`, the folders of the library and
the files beside them, such as `Compute` and `AzureCommon`; after
`<azure/Compute/`, the files of that folder. A library or a folder goes on
with its slash and the list again, and a file closes the path with its `>`.
The names are the ones the library gives its files, though the engine finds
a path in any case. So after `!include_once` and `!include_many`, in `.puml`
files and in the diagram blocks of Markdown, saved or not, in Restricted Mode
too; not after `!includesub`, which reads no library.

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
[Known Limitations](../README.md#known-limitations).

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

## C4 diagrams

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
page, so a C4 diagram is drawn in the light palette unless it picks a theme
made for a dark page (see [Configuration](../README.md#configuration)).

The words of the legend — "Legend", "person", "system" — are variables of the
library, which it reads as its file is included. Set before the include, they
put the legend in another language:

````markdown
```plantuml
@startuml
!$LEGEND_TITLE_TEXT = "凡例"
!$PERSON_LEGEND_TEXT = "人"
!$SYSTEM_LEGEND_TEXT = "システム"
!include <C4/C4_Context>

Person(customer, "Customer")
System(shop, "Online shop")
Rel(customer, shop, "Places orders")
SHOW_LEGEND()
@enduml
```
````

The library's language themes, such as `C4Language_japanese`, are files that
set all of these words. They are not bundled either, but a copy of one —
`puml-theme-C4Language_japanese.puml`, from the `themes` folder of C4-PlantUML
— can be included like any file of the workspace (see
[Including files](#including-files)), before the library as well:

````markdown
```plantuml
@startuml
!include themes/puml-theme-C4Language_japanese.puml
!include <C4/C4_Context>

Person(customer, "Customer")
System(shop, "Online shop")
Rel(customer, shop, "Places orders")
SHOW_LEGEND()
@enduml
```
````

Either way, the words go before the include of the library: once it is read,
it has taken its own for the elements. The file can be named as a theme as
well, with `!theme C4Language_japanese from themes` in place of its include.
