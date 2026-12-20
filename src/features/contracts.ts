/**
 * What the extension declares to VS Code, in types: its settings and its
 * commands. package.json states the same, and a test holds the two together
 * (test/integration/manifest.test.ts), reading these off what the bundle
 * exports.
 */

import { defineCommandContract, defineSettings, setting } from '@kkdev92/vscode-ext-kit';

import { COMMANDS, CONFIG, DEFAULT_MAX_SVG_SIZE, DEFAULT_EXPORT_DIRECTORY, EXTENSION_ID } from '../core/constants';

/**
 * Typed mirror of `contributes.configuration`. Every read is validated against
 * the declaration, so a hand-edited or stale `settings.json` falls back to the
 * documented default instead of reaching the renderer as garbage.
 */
export const Settings = defineSettings({
  section: EXTENSION_ID,
  values: {
    [CONFIG.THEME]: setting.enum({ values: ['auto', 'light', 'dark'], default: 'auto' }),
    [CONFIG.LOG_LEVEL]: setting.enum({
      values: ['trace', 'debug', 'info', 'warn', 'error'],
      default: 'info',
    }),
    [CONFIG.MAX_SVG_SIZE]: setting.integer({ default: DEFAULT_MAX_SVG_SIZE, minimum: 1 }),
    // Resource-scoped, so a folder can set its own: read for the document.
    [CONFIG.EXPORT_DIRECTORY]: setting.string({
      default: DEFAULT_EXPORT_DIRECTORY,
      scope: 'resource',
    }),
    [CONFIG.EXPORT_THEME]: setting.enum({
      values: ['light', 'dark', 'preview'],
      default: 'light',
      scope: 'resource',
    }),
    // 1, 2 or 4 in the manifest; anything else read is taken as 2.
    [CONFIG.EXPORT_PNG_SCALE]: setting.integer({ default: 2, minimum: 1, maximum: 4, scope: 'resource' }),
    [CONFIG.HIDE_EXPORTED_IMAGES]: setting.boolean({ default: true }),
    [CONFIG.PREVIEW_UPDATE_MODE]: setting.enum({
      values: ['onChange', 'onSave', 'manual'],
      default: 'onChange',
      scope: 'resource',
    }),
    // Resource-scoped, so a folder can have the errors drawn instead: read for the file previewed.
    [CONFIG.PREVIEW_KEEP_DIAGRAM_ON_ERROR]: setting.boolean({ default: true, scope: 'resource' }),
    // Resource-scoped, so a folder can turn the checks off: read per document.
    [CONFIG.DIAGNOSTICS_ENABLED]: setting.boolean({ default: true, scope: 'resource' }),
    // Read as written for the document (includePathsOf), so that a value of
    // the wrong type is reported rather than taken as no folders.
    [CONFIG.INCLUDE_PATHS]: setting.stringArray({ default: [], scope: 'resource' }),
    // Resource-scoped, so a folder can do without the lenses: read per document.
    [CONFIG.CODE_LENS_ENABLED]: setting.boolean({ default: true, scope: 'resource' }),
    // Resource-scoped, so a folder can do without the help on style items: read per document.
    [CONFIG.STYLE_HELP_ENABLED]: setting.boolean({ default: true, scope: 'resource' }),
    // Resource-scoped, so a folder can be left out of Go to Symbol in Workspace: read per folder.
    [CONFIG.WORKSPACE_SYMBOLS_ENABLED]: setting.boolean({ default: true, scope: 'resource' }),
    // Read as written for each folder (workspaceSymbolsExcludeOf), so that a
    // value the search cannot read stops the search of the folder rather than
    // widening it.
    [CONFIG.WORKSPACE_SYMBOLS_EXCLUDE]: setting.stringArray({ default: [], scope: 'resource' }),
    // Resource-scoped, so a folder can leave F2 to the Markdown rename: read per document.
    [CONFIG.RENAME_ENABLED]: setting.boolean({ default: true, scope: 'resource' }),
    // Machine-scoped: set on each computer, never synced, and not taken from
    // a workspace's settings. On its own it lets nothing be written: each
    // diagram is allowed by hand as well (src/export/permits.ts).
    [CONFIG.AUTO_EXPORT_ENABLED]: setting.boolean({ default: false, scope: 'machine' }),
  },
});

/** Clears the render cache so every diagram on the page is drawn again. */
export const ClearCache = defineCommandContract<readonly [], void>({
  id: COMMANDS.CLEAR_CACHE,
});

/** Writes the diagram under the cursor to an SVG file. */
export const ExportSvg = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.EXPORT_SVG,
});

/** Writes the diagram under the cursor to a PNG file, at plantumlLocal.exportPngScale. */
export const ExportPng = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.EXPORT_PNG,
});

/**
 * Puts the SVG of the diagram under the cursor on the clipboard as text, as
 * Export Diagram as SVG would write it, without writing a file. The `.puml`
 * preview names its file and the line of the diagram it shows.
 */
export const CopySvgText = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.COPY_SVG_TEXT,
});

/**
 * Shows the diagram under the cursor, drawn as Export Diagram as PNG draws
 * it, in a panel whose button puts it on the clipboard as a PNG, without
 * writing a file.
 */
export const CopyPng = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.copyPng`,
});

/** Writes every named diagram in the active document to SVG files. */
export const ExportAllSvg = defineCommandContract<readonly [], void>({
  id: COMMANDS.EXPORT_ALL_SVG,
});

/**
 * Writes every named diagram of the Markdown and PlantUML files in a folder
 * to SVG files: the folder the Explorer passes, or one picked.
 */
export const ExportFolderSvg = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.EXPORT_FOLDER_SVG,
});

/** Writes the named diagrams of the documents under a folder to PNG files. */
export const ExportFolderPng = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.EXPORT_FOLDER_PNG,
});

/**
 * Lists the images the diagrams of a document are exported as, whether
 * each is still the image of its diagram, and the marked image links after
 * its blocks that are not (src/export/freshness.ts). Writes nothing: an
 * image picked from the list is exported again by its export command.
 */
export const CheckExportFreshness = defineCommandContract<readonly [], void>({
  id: COMMANDS.CHECK_EXPORT_FRESHNESS,
});

/**
 * Checks every diagram of the documents under a folder, open or not, as
 * the Problems panel checks those of an open document, and says what it
 * finds. Writes no file, and leaves the Problems panel as it is.
 */
export const CheckFolderDiagrams = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.checkFolderDiagrams`,
});

/** Compares exported images in a folder with the inputs on record, without drawing or writing. */
export const CheckFolderExportFreshness = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.checkFolderExportFreshness`,
});

/** Check diagrams and exported images against one reading of the folder. */
export const ReviewFolder = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.reviewFolder`,
});

/**
 * Allows the SVG file of the diagram under the cursor to be exported again
 * when the diagram's files are saved, once it is shown to be one that can
 * be and that is confirmed: a permission for that diagram alone
 * (src/export/permits.ts). Writes no image.
 */
export const EnableSvgAutoExport = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.ENABLE_SVG_AUTO_EXPORT,
});

/**
 * Takes back the permission of the diagram under the cursor, or of those
 * picked from all the workspace's, to have its SVG file exported again when
 * its files are saved. The files are left as they are.
 */
export const DisableSvgAutoExport = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.DISABLE_SVG_AUTO_EXPORT,
});

/**
 * Writes a name for the diagram starting on a line of a document, asked for:
 * the code action's command, given the document's URI, the line and the
 * version the action was offered on.
 */
export const AssignDiagramName = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.ASSIGN_DIAGRAM_NAME,
});

/**
 * Adds the end line a diagram lacks, after its last line: the quick fix's
 * command, given the document's URI, the diagram's start line and the
 * version the fix was offered on.
 */
export const AddMissingEnd = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.ADD_MISSING_END,
});

/**
 * Runs a lens's action on its diagram: shows it, or writes it as SVG or PNG.
 * Given the target the lens was made with (src/language/code-lens.ts), which
 * names a diagram of an open document, and acts on nothing else.
 */
export const RunDiagramAction = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.DIAGRAM_ACTION,
});

/**
 * Lists the diagram blocks of the Markdown document in the active editor
 * and moves to the one picked (src/language/diagram-list.ts).
 */
export const GoToDiagram = defineCommandContract<readonly [], void>({
  id: COMMANDS.GO_TO_DIAGRAM,
});

/**
 * Shows the Diagram Dependencies view, at the diagram under the cursor
 * (src/includes/dependency-view.ts).
 */
export const ShowDependencies = defineCommandContract<readonly [], void>({
  id: COMMANDS.SHOW_DEPENDENCIES,
});

/** Opens what an item of the Diagram Dependencies view stands for. It is given the item. */
export const OpenDependency = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.OPEN_DEPENDENCY,
});

/** Goes to the line that asked for a file listed in the Diagram Dependencies view. It is given the item. */
export const GoToIncludeLine = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.GO_TO_INCLUDE_LINE,
});

/** Inserts a diagram template where a diagram can start (src/language/templates.ts). */
export const InsertTemplate = defineCommandContract<readonly [], void>({
  id: COMMANDS.INSERT_TEMPLATE,
});

/** Wrap a selection of sequence messages in one group. */
export const WrapMessages = defineCommandContract<readonly [], void>({
  id: `${EXTENSION_ID}.wrapMessages`,
});

/**
 * Exports every named diagram, then inserts or updates the marked image
 * reference after each block. The only command that edits the document.
 */
export const ExportAllAndUpdateRefs = defineCommandContract<readonly [], void>({
  id: COMMANDS.EXPORT_ALL_UPDATE_REFS,
});

/** Shows the diagram under the cursor of a PlantUML file in a viewer, in the editor's group. */
export const OpenPreview = defineCommandContract<readonly [], void>({
  id: COMMANDS.OPEN_PREVIEW,
});

/** The same, in the group beside the editor. */
export const OpenPreviewToSide = defineCommandContract<readonly [], void>({
  id: COMMANDS.OPEN_PREVIEW_TO_SIDE,
});

/*
 * The viewer's context menu: take the next drag as marking an area to zoom
 * to, zoom the diagram to the width of the panel, or move the view to an
 * edge of the diagram or to its centre. Each is given what the page set
 * where the menu was opened (VIEWER_URI_CONTEXT), which names the viewer,
 * and acts on nothing else.
 */
export const ZoomToArea = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.ZOOM_TO_AREA,
});

// The id is written here, not among COMMANDS: constants.ts is bundled into
// the worker as well, an export is checked against the worker's bytes, and a
// name added there would have every exported image read as stale.
export const FitToWidth = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.fitToWidth`,
});

/*
 * Shows the file of a viewer in an editor, at the line the diagram it has
 * chosen starts on. From the viewer's context menu it is given what the
 * others are; from the Command Palette, nothing, and is for the active
 * viewer. Its id is written here for the reason FitToWidth's is.
 */
export const GoToDiagramSource = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.goToDiagramSource`,
});

/*
 * Shows the file of a viewer in an editor, at the line that what its
 * context menu was opened on is written on: an element of the drawing, a
 * link, a title. It is in that menu only there, and is given the place by
 * the page. Its id is written here for the reason FitToWidth's is.
 */
export const GoToElementSource = defineCommandContract<readonly unknown[], void>({
  id: `${EXTENSION_ID}.goToElementSource`,
});

/**
 * What the page of a viewer puts in the context of its menu where the menu
 * is opened on something that leads to a line: which place of which drawing
 * (src/viewer/viewer.ts).
 */
export const VIEWER_ELEMENT_CONTEXT = `${EXTENSION_ID}.viewerElement`;

export const ScrollToTop = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.SCROLL_TO_TOP,
});

export const ScrollToBottom = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.SCROLL_TO_BOTTOM,
});

export const ScrollToLeftEdge = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.SCROLL_TO_LEFT_EDGE,
});

export const ScrollToRightEdge = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.SCROLL_TO_RIGHT_EDGE,
});

export const ScrollToCentre = defineCommandContract<readonly unknown[], void>({
  id: COMMANDS.SCROLL_TO_CENTRE,
});
