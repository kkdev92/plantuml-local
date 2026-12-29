# PlantUML Local

<a name="features"></a><a name="why-plantuml-local"></a>

**Preview PlantUML in VS Code, right next to your Markdown.**

Diagrams render in the built-in Markdown preview. Open a `.puml` file for a dedicated
view with zoom, search and a minimap. Rendering works offline without Java or a PlantUML server.

[![VS Code Marketplace](https://badgen.net/vs-marketplace/v/kkdev92.plantuml-local)](https://marketplace.visualstudio.com/items?itemName=kkdev92.plantuml-local)
[![CI](https://github.com/kkdev92/plantuml-local/actions/workflows/ci.yml/badge.svg)](https://github.com/kkdev92/plantuml-local/actions/workflows/ci.yml)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14052/badge)](https://www.bestpractices.dev/projects/14052)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

<a name="install-from-vs-code-marketplace-recommended"></a>

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kkdev92.plantuml-local) · [Try the sample](sample.md) · [Browse the guides](docs/README.md)

![A plantuml block in a Markdown file, and the same diagram drawn in VS Code's built-in preview beside it](images/demo.png)

<a name="installation"></a>

## Quick Start

Install the extension in VS Code 1.144 or later. Paste this entire block,
including both fences, into a Markdown file.

````markdown
```plantuml orders-api
@startuml
Client -> Orders: Place order
Orders --> Client: Order confirmed
@enduml
```
````

Click **Preview** above the block to open the built-in preview beside your
editor. If the action is hidden, run **Markdown: Open Preview to the Side**.
Change `Place order` in the source. The message in the preview updates as you type.

For a standalone `.puml` file, omit the Markdown fences. Open
[sample.puml](sample.puml), place the cursor in the `checkout` diagram and
run **PlantUML Local: Open Diagram Preview to the Side**.

## Usage

### Start with a template

On an empty line outside the first block, run **PlantUML Local: Insert
Diagram Template** and choose **C4 container diagram**. Press Tab to move
through the fields. Replace `Web app` with `Checkout` in the editor and
watch the diagram update. The C4 modules and Azure icons ship with the extension.

![Changing Web app to Checkout in a C4 template updates the Markdown preview](images/c4-container.gif)

### Find the line behind a message

In the `checkout` preview, focus the drawing and press `/`. Search for
`Charge card` and press Ctrl+Enter (Cmd+Enter on macOS) to open the matching
line. If the label overlaps another target, Ctrl+click the arrow (Cmd+click
on macOS). In the editor, press F12 on `Payments` to find its declaration.

![Finding Charge card in a diagram and jumping to the matching line in VS Code](images/find-source.gif)

### Share the diagram on GitHub

Return to the Markdown file and save it in a trusted workspace. Run
**PlantUML Local: Export All Diagrams as SVG and Update Image Links**.
This exports every named block in the file. With the default settings,
`orders-api` produces `images/orders-api.svg` and a link below the block.
Save the Markdown changes and include the generated images with your document.

The demo uses a block named `checkout-flow`, so its file name differs.

![Export All Diagrams as SVG and Update Image Links writes images/checkout-flow.svg and inserts a reference to it below the block](images/export-references.gif)

<a name="platform-requirements"></a>

## Known Limitations

- Use one diagram and one page per Markdown block. A `.puml` file can contain several diagrams.
- Local includes require a trusted workspace and must stay in the document’s workspace folder.
- Remote includes and themes are blocked. The bundled libraries cover Azure and a subset of C4.
- The bundled renderer can lay out text differently from a Java installation.
- In a remote workspace, the remote host renders SVGs and writes exports.
  VS Code displays the preview and creates PNGs on your computer.

See [compatibility and rendering limits](docs/compatibility.md) for the full list.

## Configuration

For a large diagram, try updating the preview on save. The second setting makes
exports use the preview palette. By default exports use a light palette.

```json
{
  "plantumlLocal.preview.updateMode": "onSave",
  "plantumlLocal.exportTheme": "preview"
}
```

<a name="troubleshooting"></a>

[All settings](docs/settings.md) · [Problems and diagnostics](docs/problems.md) · [Troubleshooting](docs/rendering.md#troubleshooting)

<a name="security-and-privacy"></a>
<a name="how-it-works"></a>
<a name="table-of-contents"></a>

## Documentation

| I want to… | Read |
| --- | --- |
| Zoom in or find a diagram | [Previewing](docs/previewing.md) |
| Use snippets and completion | [Writing](docs/writing.md) |
| Find references or rename a participant | [Navigation](docs/navigating.md) |
| Reuse definitions or library icons | [Includes](docs/includes.md) |
| Publish SVG or PNG files | [Exporting](docs/exporting.md) |
| Understand where the source goes | [Rendering and privacy](docs/rendering.md#security-and-privacy) |

<a name="contributing"></a>
<a name="support--maintenance-policy"></a><a name="build-from-source-for-contributors"></a>

## Help and contributions

Read the [project guide](PROJECT_GUIDE.md) before opening an issue or working on a change.
It covers [bug reports](PROJECT_GUIDE.md#reporting-a-problem), [development](PROJECT_GUIDE.md#development-instructions) and [verification](PROJECT_GUIDE.md#verifying-a-change).
Report vulnerabilities [privately](SECURITY.md).

[Changes](CHANGELOG.md) · [Contributing](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md) · [Best-effort support](https://github.com/kkdev92/.github/blob/main/SUPPORT.md)

<a name="acknowledgments"></a>

## License

The extension is [MIT licensed](LICENSE). It uses the MIT build of [@plantuml/core](https://www.npmjs.com/package/@plantuml/core), Viz.js, happy-dom and [VS Code Ext Kit](https://github.com/kkdev92/vscode-ext-kit).
See [third-party notices](THIRD_PARTY_NOTICES.md). This is an independent extension with no endorsement from the PlantUML project.
