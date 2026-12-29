# Preview and export settings

[PlantUML Local](../README.md) · [All guides](README.md)

Open VS Code Settings and search for `plantumlLocal`. Start with the update mode for slow diagrams and the export theme for differences in color.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `plantumlLocal.theme` | `auto` | Diagram palette. `auto` follows the VS Code theme. `light` and `dark` set the preferred palette |
| `plantumlLocal.logLevel` | `info` | Floor for the rendering entries in the *PlantUML Local* output channel: the render worker and the diagrams of the Markdown preview. Commands such as export log regardless. VS Code's own channel level applies first — see [Troubleshooting](rendering.md#troubleshooting) |
| `plantumlLocal.maxSvgSize` | `8192` | Maximum width or height of a rendered diagram, in pixels. Defaults to the PlantUML engine's limit; set a larger value to allow larger diagrams. A workspace's own value is not used until the workspace is trusted |
| `plantumlLocal.exportDirectory` | `images` | Where exported SVGs and PNGs are written, relative to the Markdown or PlantUML file. Use `.` for the same folder. Absolute paths and `..` are rejected. Can be set per folder |
| `plantumlLocal.exportTheme` | `light` | Palette for exported SVGs and PNGs, and for diagrams copied to the clipboard. `preview` follows the palette the preview currently uses. Can be set per folder |
| `plantumlLocal.exportPngScale` | `2` | Scale for exported and copied PNGs. Choose 1×, 2× or 4×. Images over 8192 pixels on either side or 16 million pixels in total are rejected |
| `plantumlLocal.hideExportedImages` | `true` | Hide images marked `#plantuml-local` in the preview, so an exported diagram is not shown next to its block's render |
| `plantumlLocal.autoExport.enabled` | `false` | Allow [SVG export on save](exporting.md#exporting-a-diagram-again-on-save) for individually approved diagrams. Set in User settings (Remote settings in a remote window). Settings Sync excludes this value |
| `plantumlLocal.preview.updateMode` | `onChange` | When a changed diagram is drawn again in the previews: `onChange`, `onSave`, or `manual` (with *Clear Render Cache and Re-render*). Can be set per folder |
| `plantumlLocal.preview.keepDiagramOnError` | `true` | In the `.puml` preview, keep showing a diagram as it was last drawn while its source has an error, under a notice that it is the diagram from before the error, rather than the error PlantUML draws. Can be set per folder |
| `plantumlLocal.diagnostics.enabled` | `true` | List the problems of the diagrams in open Markdown and PlantUML files in the Problems panel; can be set per folder |
| `plantumlLocal.codeLens.enabled` | `true` | Show *Preview*, *Export SVG* and *Export PNG* above each diagram in Markdown and PlantUML files; `editor.codeLens` must be on as well. Can be set per folder |
| `plantumlLocal.styleHelp.enabled` | `true` | Offer the properties of common `<style>` rules and a few `skinparam` names, with their values, and explain them on hover; the other suggestions and hovers stay. Can be set per folder |
| `plantumlLocal.includePaths` | `[]` | Up to 16 search paths relative to the workspace folder. In a trusted workspace, [include resolution](includes.md#including-files) checks these after the including file’s directory |
| `plantumlLocal.workspaceSymbols.enabled` | `true` | Search the Markdown and PlantUML files of the folder with *Go to Symbol in Workspace* (`Ctrl+T`). Can be set per folder; not used until the workspace is trusted |
| `plantumlLocal.workspaceSymbols.exclude` | `[]` | Paths *Go to Symbol in Workspace* leaves out, relative to the workspace folder: up to 32 patterns, separated into folders by `/`. `?` stands for one character of a name and `*` for any number; `**` on its own, for any number of folders. Case-sensitive. A pattern it cannot read keeps the folder out of the search until it is fixed. Can be set per folder; not used until the workspace is trusted |
| `plantumlLocal.rename.enabled` | `true` | Rename the alias of a sequence diagram's participant with *Rename Symbol* (`F2`) in Markdown files. When off, `F2` is left to VS Code's Markdown rename. Can be set per folder |

## When the palette changes

`plantumlLocal.theme` and `plantumlLocal.exportTheme` specify the preferred
preview and export palettes. The renderer can switch palettes to keep text
legible. The `.puml` preview reports when this happens.

- A `!theme` can specify text colors without a background. Light themes
  such as `plain` and `cerulean` can therefore switch a dark preview to light.
- C4 and Azure diagrams normally use a light background unless a dark
  theme is selected.
- Custom colors from `skinparam`, styles or individual elements can trigger
  a second render with the light palette if the text is hard to read.
- Themes and library calls from included files follow the same rules.

These checks apply to both the preview and exports.
