# Previewing

A guide to [PlantUML Local](../README.md#usage). The other guides: [Writing](writing.md) · [Finding and renaming](navigating.md) · [Problems](problems.md) · [Includes and libraries](includes.md) · [Exporting](exporting.md).

## Previewing `.puml` files

*PlantUML Local: Open Diagram Preview to the Side* — the preview button in the
title bar of a `.puml` file's editor — opens a panel showing the diagram under
the cursor. The panel stays with that file while the focus moves elsewhere,
lists the file's diagrams when it holds several, and draws the diagram again as
the file changes, whether in VS Code or by another program. Running the command
again in the same file brings its panel back rather than opening another.
*Open Diagram Preview* does the same in the editor's own group (or hold Alt on
the button). A panel left open comes back when VS Code restarts. It restores a
unique diagram ID, or a lone diagram named after the file. Otherwise, choose
the diagram again from the list.

**Compare two local diagrams.** For a before-and-after review, use two
self-contained PlantUML files, each with one diagram.

1. Open the first file and run *PlantUML Local: Open Diagram Preview to the Side*.
2. Click the source editor on the left and open the second file there.
3. Run *PlantUML Local: Open Diagram Preview* in that group. Check the two
   file names in the tab titles. Use `/` in either drawing to find a changed label.

Both previews follow edits. They read local includes from the current
workspace. If the files depend on a shared definition, opening an older
copy of the source alone cannot show how the diagram looked at that time.

A line being typed is often not yet one PlantUML can read. While the source
of the diagram has such an error, the panel keeps showing the diagram as it
was last drawn, under a notice that it is the diagram from before the error,
so that what you type is read against the diagram it changes. The status
line above the diagram names the error and its line, as the Problems panel
does, and the diagram is drawn again once the source has no error. This is
for an error in the diagram's own source: a line PlantUML cannot read, or
JSON or EBNF data it cannot. An include that could not be read, an error in
an included file and a diagram type that is not drawn are shown as PlantUML
draws them, and so is the error of a diagram the panel has not yet drawn
without one. The PNG button and the copies take the source as it is, so
they say the error rather than give the diagram kept. With
`plantumlLocal.preview.keepDiagramOnError` off, per folder if wanted, the
panel shows the error PlantUML draws instead.

*Go to Diagram Source* goes the other way, from the panel to the file: it
shows the file at the line where the diagram shown starts, in the editor group
that has the file open, or else next to the panel rather than over it. It is
in the panel's context menu, and in the Command Palette while the panel is
active. It opens the file again when its editor was closed, and does not wait
for the diagram to be drawn, so it works on a diagram with an error too. When
the file holds no diagram, or the one that was shown can no longer be told
from another, it brings the file to the front and leaves its cursor where it
was.

What the diagram draws leads to its own line. Ctrl+click (Cmd+click on macOS)
on an element, a package, a link, a note or the title shows the file at the
line that writes it, in the editor group *Go to Diagram Source* would pick;
while the key is held, the pointer is a hand over what leads to a line. *Go to
Element Source* does the same for what the panel's context menu was opened on,
and is in the menu only there. This works where PlantUML says which line it
drew something from: for the participants and the messages of a sequence
diagram, and for the elements, the packages, the links and the notes of a
class, object, use case, component, deployment, state or entity-relationship
diagram. A note of several lines leads to the line that starts it. The title,
the header, the footer, the caption and the legend lead to their lines there
and in most other diagram types, whose elements — the actions of an activity
diagram, the nodes of a mind map, the tasks of a Gantt chart — lead nowhere,
and neither do the notes and the groups of a sequence diagram. An element that
a call of a bundled library declares, such as `Person(customer, "Customer")`
of C4 or an Azure icon, leads to the call, and so does one that a procedure
the diagram defines makes, where one call can be seen to make it. The link or
the message such a call draws leads to it as well: a `Rel` of C4 is found by
the two elements it names and by its label, and a call of a procedure of the
diagram by the line of the procedure that draws the link, which names both
ends once the texts of the call are in their place. Where that does not find
one call, the link leads nowhere: two calls that join the same two elements
with the same label, a label with markup in it, or one put together from a
variable when another call joins the same two elements. Nor does what an
included file draws lead anywhere, or what a procedure makes when another
procedure calls it. With local includes, a message or link must also match
the label on its line. If two match the same line, neither opens it.
Formatting and computed labels can prevent a match.
A diagram kept from before an error leads nowhere until it is drawn again.
When the file has changed since the diagram was drawn, the line is found where
it still reads as it did, and a notice says that the file has changed when it
does not.

![A .puml file beside its diagram preview, with the Outline view listing its diagrams](../images/puml-preview.png)

The diagram is first fitted to the panel, never past 100% — the size the
diagram gives itself, which PlantUML's `scale` sets. The buttons above it zoom
out and in, fit it, and show it at 100%; so do the keys `-`, `+`, `0` and `1`.
Ctrl+wheel (Cmd on macOS) or a pinch zooms at the pointer, the wheel scrolls,
dragging moves the diagram, and the arrow keys move it by 40 pixels (200 with
Shift). *Zoom to Area* (`Z`) has the next drag mark an area instead, and zooms
to fit that area in the panel; Esc leaves it without zooming. *Fit to Width*
(`W`) zooms the diagram to the width of the panel, never past 100%, so that a
long diagram is read down by scrolling: from its top while that is in view,
and otherwise around what is in the middle of the panel. The zoom it leaves
stays as the panel is resized, where the fit of the whole diagram follows the
panel. `Home` and `End` scroll to the top and the bottom of the diagram, with
Shift to its left and right edges, and `C` to its centre; the panel's context
menu has these, *Zoom to Area* and *Fit to Width* too.
These shortcuts leave the diagram list and the search field free for typing.
The panel keeps each diagram’s zoom and position as you edit or hide the
panel. Unnamed diagrams and duplicate IDs are followed by their opening line,
or, once that line has changed or the file is opened again, by their text and
the diagrams around them. If it cannot tell which diagram it was, choose it
again to start at Fit. Copy and export use the selected diagram’s current text,
including edits waiting for a preview refresh. The PNG button beside them exports
the diagram shown as *Export Diagram as PNG* does, at its own size and scale
rather than the zoom of the panel, and in the palette of exports: light,
whatever the editor theme, unless `plantumlLocal.exportTheme` says otherwise.

**Find a label.** Choose *Find* or press `/` in the drawing area of a
PlantUML file's preview. Type part of a label to highlight it. Press Enter
for the next match, Shift+Enter for the previous one, or use the arrows
beside the count. Both directions wrap. Esc closes the search and leaves
you at the match. The first match brings a zoomed-out diagram up to 100%.
The highlight stays in place as you zoom. If the minimap would cover
the match, it moves to the top right. A diagram drawn again as you edit
keeps its place and zoom, and the match its label.

When the centre of the highlighted label falls on a single source
target, choose **↗** or press Ctrl+Enter (Cmd+Enter on macOS) in the
search field to open its line. If targets overlap, use Ctrl+click
(Cmd+click on macOS) on the part of the drawing you want.

The count is per label, ignoring case. Search reads horizontal text in
the displayed diagram. It can join adjacent characters on the same line,
including Japanese. A space drawn separately between words can still
match a space in your search. Pictures, text drawn as shapes and rotated labels are
outside its scope. It checks up to 10,000 text elements in SVGs of up to
2,097,152 characters. For other text, search the source in the editor.
The search field is local to this preview. It closes when you switch
diagrams or the preview keeps an older drawing after an error. The search
and highlight do not change the source, clipboard image or exported files.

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
zoom the buttons, keys, wheel, *Zoom to Area* and *Fit to Width* leave and
what came of a copy, and VS Code reads out the notice of an export itself. Tab
goes from the list to the zoom buttons, which are one stop, then on through
PNG, Copy and Copy SVG to the drawing area, showing where the focus is; Enter
or Space presses a button. On the zoom buttons, the left and right arrow keys
move between them, round from either end, rather than moving the diagram.

The panel shows the SVG as an image, so nothing in it can run, and loads
nothing but its own script and stylesheet.

## Actions above each diagram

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

## Going to a diagram in a Markdown file

*PlantUML Local: Go to Diagram in Document…* lists the diagram blocks of the
Markdown file in the editor — named or not, drawn or not, in a block quote or
a list item — each with its line, the kind its start line declares, the
heading above it and its title or first line, and moves the cursor to the
block picked. The list filters on all of that: `mind` finds the mind map,
`Orders` the blocks under that heading. Edited while the list is open, the
file is read again, so a pick lands where the block is then. Nothing is drawn
for the list, and VS Code's own outline of the headings is as it was. From the
block, the *Preview* action above it opens the Markdown preview.
