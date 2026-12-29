# PlantUML Local guides

[Quick start](../README.md#quick-start) · [Project guide](../PROJECT_GUIDE.md)

Choose the task you are working on.

| Task | Guide |
| --- | --- |
| Preview a Markdown block or a `.puml` file | [Preview controls](previewing.md) |
| Insert a template or edit colors | [Writing](writing.md) |
| Find a definition or references | [Navigation](navigating.md) |
| Diagnose syntax errors across a folder | [Problems](problems.md) |
| Share includes and use C4 or Azure | [Includes](includes.md) |
| Share a diagram on GitHub or in slides | [Exporting](exporting.md) |
| Tune the preview | [Settings](settings.md) |
| Compare engines or check unsupported cases | [Compatibility](compatibility.md) |
| Investigate a slow, stale or missing preview | [Rendering](rendering.md) |

## Try it in the editor

On a blank Markdown line, type `puml-` and invoke completion with Ctrl+Space.
Choose the sequence diagram template and use Tab to move between fields.

![A template expands in the editor and appears in the preview](../images/insert-template.gif)

[Open the Markdown tour](../sample.md) or [try a standalone file](../sample.puml).

![A standalone file beside the preview and outline](../images/puml-preview.png)

## Find your way around a large diagram

In the `.puml` preview, turn on **Minimap** and zoom in with `+` until the
diagram extends beyond the panel. If the minimap stays hidden, make the
panel larger and zoom in again. Click the minimap to center the view at
that point. [Explore the preview controls](previewing.md#previewing-puml-files).

![A zoomed diagram with the minimap showing the visible area](../images/minimap.png)

## Inspect a broken diagram

Open the [sample error cases](../sample.md#what-the-preview-reports).
Select an entry in **Problems** to go to its source. To check closed files
too, right-click a folder in a trusted workspace and choose
**Check All Diagrams in Folder**. [Review diagnostics](problems.md).

![The Problems panel links diagram errors to their source lines](../images/problems-panel.png)
