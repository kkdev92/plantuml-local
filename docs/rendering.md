# Diagnose a preview

[PlantUML Local](../README.md) · [All guides](README.md)

Start with a saved copy of the smallest diagram that reproduces the problem. Keep its theme and include paths the same. [Review available settings](settings.md).

## Preview updates

PlantUML Local renders most diagram types available in the bundled PlantUML
browser engine, including sequence, use-case, class, state, activity and
component diagrams. It also draws Chen entity-relationship diagrams
(`@startchen`) and timing diagrams with digital signals and time breaks.

The first render initializes WebAssembly. To measure a slow edit, let
that render finish, enable debug logging as described below and change
one message. In **Output → PlantUML Local**, compare time spent waiting
with time spent drawing. If drawing is slow, try the diagram in its own
file with the same includes and theme. A long wait may mean other diagrams
are ahead of it in the queue.

| `plantumlLocal.preview.updateMode` | When a changed diagram refreshes |
| --- | --- |
| `onChange` | As you edit, by default |
| `onSave` | On save, or when an external program changes the file on disk |
| `manual` | When you run **PlantUML Local: Clear Render Cache and Re-render** |

New diagrams render in every mode. While an update is pending, a notice
identifies the older drawing. Diagnostics continue to check edits, and
exports always use the current source.

For some syntax errors, the `.puml` preview can keep the last successful
drawing beneath an error message. [Check the preview behavior](previewing.md#previewing-puml-files)
before copying or exporting. For a missing `@enduml`, the renderer can
supply the closing line and show a notice. Text above `@startuml` in a
Markdown block is omitted from the drawing.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| The preview stays on “Rendering diagram…” | Check **Output → PlantUML Local** for worker errors, then run **PlantUML Local: Clear Render Cache and Re-render**. |
| One diagram reports a syntax error | Select its entry in **Problems**. Other diagrams can still render. |
| Graphviz reports a layout failure | Simplify deep nesting or try `!pragma layout smetana`. Resolve the error before exporting. |
| Preview colors differ from the editor theme | Check `plantumlLocal.theme` and [automatic palette changes](settings.md#when-the-palette-changes). |
| Exports or copies look different | Set `plantumlLocal.exportTheme` to `preview` to follow the preview palette. The default is `light`. |
| Text wraps differently from plantuml.com | Text measurements are approximate. Check the final export before sharing it. |

### Enable debug logging

Run **Developer: Set Log Level**, choose **PlantUML Local** and select
**Debug**. Also set `plantumlLocal.logLevel` to `debug`. Both filters must
allow debug entries. The VS Code level normally resets when the window
closes. Review the output for sensitive content before sharing it.

## How It Works

A worker thread on the extension host runs PlantUML and Graphviz WebAssembly.
This avoids loading WebAssembly inside the built-in Markdown preview.
The extension adds sanitized SVG to the rendered Markdown without adding
scripts to that preview.

Markdown rendering is synchronous. On the first pass, the extension returns
a placeholder and queues the diagram. Once rendering finishes, it requests
a refresh and serves the cached SVG. Rapid edits can trigger a follow-up
refresh to avoid showing an older result.

## Security and Privacy

PlantUML Local ships its engine, Graphviz WebAssembly and bundled libraries
with the extension. It collects no telemetry and does not send diagrams to a
rendering service. In a remote window, [the extension host and the preview
run on different machines](compatibility.md#platform-requirements).

- **Network access.** The extension rejects remote includes and themes.
  The worker blocks browser network APIs such as `fetch` and `WebSocket`.
  A worker isolates globals but does not provide an operating-system sandbox.
- **Files.** In Restricted Mode, workspace includes and exports are disabled.
  Trusted workspaces still enforce [path and file type checks](includes.md#including-files).
  [Automatic export](exporting.md#exporting-a-diagram-again-on-save) requires
  both a machine preference and permission for the individual diagram.
- **Output.** Sanitization removes scripts, event handlers, external links,
  resource-loading styles, embedded source and element metadata. Raster sprites
  must be inline PNGs. The standalone preview and PNG panel display the SVG
  as an image. **Visible labels remain part of the output.** Check them before
  sharing the image.
- **Recovery.** A 30-second timeout applies to rendering time, excluding
  time in the queue. After a timeout or Graphviz crash, a new worker handles
  queued diagrams.

CI unpacks the VSIX, checks for leaked key material and rendering-service
URLs, and renders a diagram using the packaged worker. See the
[project guide](../PROJECT_GUIDE.md#security-and-private-reports) for the
full threat model and private reporting instructions.
