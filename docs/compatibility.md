# What the local renderer supports

[PlantUML Local](../README.md) · [All guides](README.md)

Check the [sample diagrams](../sample.md) first. When a file works elsewhere, check includes, external resources and the diagram syntax below.

## Known Limitations

### Includes and external resources

- The extension bundles the Azure entries and
  [six C4 modules](includes.md#c4-diagrams) with their shared definitions.
  It does not bundle C4 themes or other standard libraries.
- [Local includes](includes.md#including-files) require a trusted workspace
  and must stay inside the document’s workspace folder. URL includes,
  remote themes and other network resources are unavailable.
- Images (`<img:…>`, and C4's `$sprite="img:…"`) are not loaded, local or
  remote: the engine draws an `[img TBD…]` placeholder in their place, and the
  Problems panel, the previews and the export say so. Only a PNG written into
  the diagram (`data:image/png;base64,…`) is drawn
- Emoji (`<:smile:>`) are not supported: their images are not bundled, and a
  diagram using one shows an inline message instead

### Diagrams and pages

- Each Markdown block draws one diagram on one page. A second `@startuml` … `@enduml`
  or a page break (`newpage`, `@newpage` or either with a title) shows a
  message because the engine would draw only the first diagram or page.
  To draw a sequence diagram as one long page, put `ignore newpage` before
  its first command. The [page check](problems.md#problems) recognises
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

### Editing and navigation

- **Find All References** searches the current diagram and the workspace
  files it includes. It skips bundled libraries and other diagrams that
  include the current file.
- Go to Symbol in Workspace reads each file as written, running nothing: a
  name declared by a procedure call or in an included file is not listed
  under the diagram, and a name under `!if` is listed — marked
  *conditional* — whether or not the condition holds. A change on disk in a
  folder that `files.watcherExclude` leaves out may not be seen until the
  search starts again
- **Rename Symbol** works on a sequence participant’s alias in a supported
  Markdown block. Standalone `.puml` files, includes and preprocessor
  expressions are outside its [supported syntax](navigating.md#renaming-a-participant).
- [Export on save](exporting.md#exporting-a-diagram-again-on-save) writes
  SVGs for individually approved diagrams. Approve them again on each
  machine. Changes made on disk outside VS Code do not trigger an export.
- Highlighting cannot tell which diagram type a `@startuml` block will turn
  into, so it colours the syntax of all of them: a line the engine rejects in
  one diagram type can still be coloured. Nor can it tell which names
  `!procedure` and `!function` define: a call written without `$` stays plain
- Other PlantUML extensions register the same language for the same file
  extensions. With one of them installed too, which grammar colours a `.puml`
  file depends on the order VS Code loads the extensions; disable one of them
  to choose

## Platform Requirements

- **VS Code 1.144 or later**
- Windows, macOS or Linux, on x64 or ARM64

The extension includes the rendering engine and Graphviz. No separate
Java runtime or Graphviz installation is required. CI runs tests on x64.
For older VS Code versions, see the [change log](../CHANGELOG.md).

### Remote windows

In WSL, Dev Containers and SSH workspaces, the remote extension host
renders the diagram and writes exported files. VS Code sends SVGs to
the preview on your computer over the existing connection. PNG creation
uses your computer’s fonts and returns the PNG to the remote host for
saving. Copying an image from the `.puml` preview uses your local clipboard.
