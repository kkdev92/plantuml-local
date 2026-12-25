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
  written inline, or a diagram embedded with `{{ … }}`. Formulas in
  `<math>` or `<latex>` tags and in `@startmath` and `@startlatex` blocks
  appear as plain text.
- a no-break space written as `<U+00A0>` or `&#160;`, or an empty line in a C4
  label, at which the drawing would be cut short: `<U+0020>` draws a space
  there. One typed as the character itself is drawn as a space;
- content the bundled engine does not render: a second diagram in a block,
  the pages after `newpage` or `@newpage`, including forms such as `newpage: Next`;
- a diagram with no `@enduml` line, which is drawn anyway — a quick fix on that
  warning adds the line — and lines above `@startuml`, which the drawing leaves
  out.

To keep a sequence diagram on one page, put `ignore newpage` first, just
after `@startuml` if present. Blank lines and comments may precede it.
The engine then draws the messages on both sides of each break together.
The check recognises a break written directly or supplied at the start
of a command by a simple macro or variable. For example, each of these
pairs of lines starts a new page.

```text
!define BREAK() newpage
BREAK()

!$cut ?= 'newpage'
$cut
```

It also recognises a string joined from known values, such as
`!$cut = $prefix + "page"` after `!$prefix = "new"`. The check follows
nested local fragments included by their literal paths. A definition
in the diagram can supply a break in a fragment and vice versa.
For simple conditions it skips inactive branches, including the
`!else` of `!if 1` and the `!elseif 0` of `!if 0`. It follows direct
procedure calls, so a page break in an unused procedure does not
prevent export.

The engine returns the first page without a page count. The check reads the
source and cannot follow every expansion. Selected sections, repeated or
computed paths, whole diagrams in included files, complex expressions
and deeply nested or repeated calls can still hide a break. Other
conditions can cause the check to flag
a line the engine skips. For a diagram you share, keep page breaks explicit
and check the last message in the image.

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

## Checking a folder

*Check All Diagrams in Folder*, in the Command Palette and on a folder's
right-click menu in the Explorer, checks every diagram of the Markdown and
PlantUML files under a folder in the same way, open or not and named or not:
after a change to a file that many diagrams include, say, or before a commit.
A file open in an editor is checked with its unsaved edits, the others as
saved. It writes no file, and it leaves the Problems panel as it is, listing
the open files.

A notification says which file the check is at and how far it is. The
diagrams are drawn one after another, so a folder of many takes a while;
*Cancel* there stops the check after the diagram being drawn, and what was
checked until then is reported, with how many diagrams were not.

When the check ends, a message gives the counts: the diagrams checked, those
with errors and those with warnings. The Output panel has a line for each
problem, with the path of its file and the line in brackets, as in
`c:\work\docs\design.md(12)`, which the panel shows as a link to that line;
an error in an included file has the place in that file after it, in the same
form. *Go to Problem…* on the message lists the problems, and selecting one
opens its file at the line. The lines are those of the files as they were
checked: for a file whose diagrams have changed since, the list still goes to
the line and says that the problem may have moved. A file or a subfolder that
could not be read is counted too, and the Output panel names it and says why.

When the same problem code and message recur, the Output panel first
lists each repeated problem with its count and first location, most
frequent first. The individual lines follow.

*Diagrams by Include…* on the message lists the local files the engine
reported reading in this check. Type a file name or diagram name to filter
the list. Pick a row to open the diagram that read the file. If its diagrams
or the answers to its include requests have changed, run the check again.
This list lasts for that notification only. A missing file, a branch the
engine skipped or a diagram whose drawing returned no reads contributes
no entry. A cancelled check covers only the diagrams checked so far.
To check previously exported images separately, use
[*Check Export Freshness in Folder*](exporting.md).

Before sharing a folder, choose **Review Diagrams and Exports in Folder**
in the Explorer. The two checks use the same source text, including
unsaved edits. The counts are separate. A diagram with an error can
also have an outdated image. Files the check could not read are listed
in Output. If you stop the diagram check, the image counts still cover
the completed image check.

Choose **Go to Problem…**, **Diagrams by Include…** or **Review Images…**
when there are results. From an image, go to its diagram or open the
file. For an outdated or missing image, you can explicitly choose to
export it again with the usual overwrite checks. The review itself writes
nothing. Run it again after edits, including changes to shared files.

As *Export All Diagrams in Folder as SVG* does ([Exporting](exporting.md)),
the check skips `.git`, `.hg`, `.svn`, `node_modules`, `dist` and `build`
folders, follows no symbolic link or junction, and refuses a folder of more
than 500 documents or 1,000 diagrams rather than checking part of it. A
PlantUML file with no `@start…` line is not checked on its own, as in the
Problems panel: the message counts such files, the Output panel names them,
and their lines are checked in the diagrams that include them. The command is
unavailable in Restricted Mode, and it checks whatever
`plantumlLocal.diagnostics.enabled` is set to.
