# Exporting

A guide to [PlantUML Local](../README.md#usage). The other guides: [Previewing](previewing.md) · [Writing](writing.md) · [Finding and renaming](navigating.md) · [Problems](problems.md) · [Includes and libraries](includes.md).

## Exporting for GitHub and other hosts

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

![Export All Diagrams as SVG and Update Image Links writes images/checkout-flow.svg and inserts a reference to it below the block](../images/export-references.gif)

| Command | What it does |
| --- | --- |
| `PlantUML Local: Export Diagram as SVG` | Writes the block under the cursor, or the only block in the file |
| `PlantUML Local: Export All Diagrams in File as SVG` | Writes every **named** block in the file |
| `PlantUML Local: Export All Diagrams as SVG and Update Image Links` | The above, then inserts or updates the image line after each block |
| `PlantUML Local: Export Diagram as PNG` | Writes the block under the cursor, or the only block in the file, as a PNG (below) |
| `PlantUML Local: Copy Diagram as SVG Text` | Puts the SVG of the block under the cursor, or the only block in the file, on the clipboard as text — what the SVG export would write — without writing a file |
| `PlantUML Local: Copy Diagram as PNG` | Shows the block under the cursor, or the only block in the file, as the PNG export would draw it, in a panel whose button puts it on the clipboard as an image, without writing a file (below) |
| `PlantUML Local: Export All Diagrams in Folder as SVG` | Writes every **named** block of the Markdown and PlantUML files in a folder (below) |
| `PlantUML Local: Export All Diagrams in Folder as PNG` | The same, as PNGs |
| `PlantUML Local: Check Export Freshness` | Lists the images exported from the file, and whether each is still what an export would write, without writing anything (below) |
| `PlantUML Local: Check Export Freshness in Folder` | Checks images across a folder and its subfolders. Select a result to go to its source. |
| `PlantUML Local: Review Diagrams and Exports in Folder` | Checks the diagrams as well as the images and offers both results together. |
| `PlantUML Local: Enable SVG Auto Export for Diagram` | Allows the SVG file of the diagram under the cursor to be exported again each time its files are saved ([below](#exporting-a-diagram-again-on-save)) |
| `PlantUML Local: Disable SVG Auto Export for Diagram` | Takes that back, for the diagram under the cursor or for those picked from a list |

The first six are also in the editor's right-click menu: the single exports
and the copies appear with the cursor inside a block, the other two whenever the
file contains a diagram — so the menu of an ordinary Markdown file stays
untouched. A copy needs no name for the block, and no saved file or trusted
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
hand-written reference to the same file — is never touched. What you write on a
marked line stays yours: a description in place of the name between the square
brackets — say what the diagram shows, for a reader who cannot see it — and a
title after the path are kept as written, and only the path is rewritten. A
description that is still the name the export wrote follows the block when you
rename it. A marked reference that is not one image on a line of its own — it
runs over two lines, text follows it, or its path is in a reference definition
and leads to another file — is left as it is and named in the
summary, rather than given a second reference above it. The update command is
idempotent: running it twice changes nothing, and one Undo reverts whatever it
wrote. A block inside a block quote or a list item gets its reference inside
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

*Copy Diagram as PNG* puts that PNG on the clipboard instead of in a file, to
paste into a slide or a chat. An image reaches the clipboard only from a
button pressed in a page, so the command opens a panel beside the editor that
shows the picture, its size in pixels and anything the diagram was drawn
without, with the focus on its *Copy* button: Enter copies, and so does Ctrl+C
(Cmd+C on macOS) there. Once the image is on the clipboard the panel closes
and a message says so. If the clipboard does not take it, the panel says why
and stays for another try; no file is written in its place. The picture is
the diagram as it was when the command ran: after the diagram is edited the
button is disabled until the edit is undone or the command is run again, which
shows the new picture in the same panel. The `.puml` preview has the same copy
on its own *Copy* button.

*Export All Diagrams in Folder as SVG*, also on a folder's right-click menu in
the Explorer, does what *Export All Diagrams in File as SVG* does for every Markdown and
PlantUML file under a folder, each into its own export directory, with the
unsaved edits of open files; the others are read as VS Code would open them, in
the encoding `files.encoding` sets. It skips `.git`, `.hg`, `.svn`, `node_modules`,
`dist` and `build` folders, follows no symbolic link or junction, and leaves out
a PlantUML file without a start line, which only other files include. It asks
before drawing, naming the documents, and then once for all the files it would
replace. Diagrams headed for the same file — two documents beside each other
naming a block alike — are all reported before anything is drawn, and none of
them is written. A file or a subfolder that cannot be read is counted in the
message and named in the Output panel, and the rest is exported. A folder of
more than 500 documents or 1,000 named diagrams is refused rather than
exported in part. Cancelling while it draws stops before the next diagram and
writes nothing; cancelling while it writes stops before the next file. *Export
All Diagrams in Folder as PNG*, beside it in the menu, writes PNGs instead, as
*Export Diagram as PNG* does, drawing them one after another in a single panel
that closes once the last is drawn; closing it by hand stops the export as
cancelling does. One that takes longer than 30 seconds is given up and
reported, and the rest are drawn in a panel opened anew.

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
marked image links that lead to another file or to no image, and the recorded
images that no diagram of the file is exported to any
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

For a whole folder, right-click it in the Explorer and choose *Check Export
Freshness in Folder*. It uses the same checks, including unsaved edits, and
also reports conflicts when diagrams in different files target the same
image. The [folder limits](problems.md) apply. Cancelling discards the
results. Files and folders that could not be read are counted separately.

*Review Images…* lists images that need attention first. Filter by file,
diagram name or state and select a result to go to its source. This list
only navigates. Use the export command at the diagram to update an image.
The Output panel also lists records left behind and diagrams without a
usable name. An image with neither a file nor an export record does not
count as checked.

Two things to keep in mind. The SVG is a snapshot: after editing a block,
re-run the command, or let [saving do it](#exporting-a-diagram-again-on-save)
for the diagrams you allow (*Check Export Freshness* lists the images that
need it; commit the `images/` directory alongside the document, or the
references point at nothing). And this flow is for hosts that do
*not* render PlantUML — one that does, like GitLab, renders the block itself
and would show the referenced image as a second copy.

## Exporting a diagram again on save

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
a formula (shown as plain text) or anything else the engine leaves out, files it could not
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
unsaved changes, the diagram waits for them to be saved or undone, or for the
file to be closed without them, and says nothing.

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
exported under it. It ends as well once the document is renamed, moved or
deleted in VS Code, or a folder it is in is; a document that is not there
because another branch is checked out keeps its permissions for when it is
back. And it ends once the SVG file, the workspace folder, where its
included files are looked for, `plantumlLocal.includePaths`, the palette or
the renderer is otherwise when it would be exported — an update of the
extension that changes how diagrams are drawn, say. It ends too when a file
written cannot be recorded as the diagram's export. A notification says so;
*Enable SVG Auto Export for Diagram* gives it again.
