# Problems

A guide to [PlantUML Local](../README.md#usage). The other guides: [Previewing](previewing.md) · [Writing](writing.md) · [Finding and renaming](navigating.md) · [Includes and libraries](includes.md) · [Exporting](exporting.md).

## Problems

The diagrams of open Markdown and PlantUML files are checked, whether or not a
preview is open, and what is wrong with them is listed in the Problems panel on
the line it is on:

- the engine's errors and warnings;
- an included file that is not read, and why (see
  [Including files](includes.md#including-files));
- what the bundled engine cannot do: a library other than `azure` and `C4`, or
  a file of C4 that is not bundled, a URL, emoji, an image other than a PNG
  written inline, a formula in `<math>` or `<latex>` tags, a diagram embedded
  with `{{ … }}`;
- content the bundled engine does not render: a second diagram in a block,
  the pages after `newpage`;
- a diagram with no `@enduml` line, which is drawn anyway — a quick fix on that
  warning adds the line — and lines above `@startuml`, which the drawing leaves
  out.

![Three diagrams with problems: the lines marked in the editor, the engine's messages in the preview, and the list in the Problems panel](../images/problems-panel.png)

The engine stops at the first error, so a diagram shows at most one, and it
names a line but no column, so the whole line is marked. Its warnings name no
line at all and are put on the diagram's `@startuml` line. A document is checked
again half a second after it last changed, and its problems disappear as soon as
it changes. A PlantUML file with no `@start…` line holds lines to include rather
than a diagram, so it is not checked — unless its preview is open, which draws
it as one diagram. `plantumlLocal.diagnostics.enabled` turns the checks off.

An error in a file the diagram includes is listed on the line of the diagram
that includes it, and its message ends with the file and the line as the
engine names them: `(parts/common.puml, line 4)`. The problem also carries
that line of the file as a related place: expand the problem in the Problems
panel and select the entry under it to open the file there. This works
through a file that includes another, for a section taken with `!includesub`,
and for a path that comes from a variable; the file opened is the one the
drawing read. For a whole diagram of a file (`!include file.puml` for a file
with `@startuml`, or `file.puml!1`) and for a theme, the engine does not say
how it came to the file, and a bundled library is not a file of the
workspace, so those problems have the message alone.
