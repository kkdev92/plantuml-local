/** The preview of a PlantUML file: its panels, the commands that open them and act on what they show, and when they draw again. */

import {
  Localization,
  Operations,
  Workspace,
  createWebviewHtml,
  escapeHtml,
  generateCSP,
  generateNonce,
  type ModuleBuilder,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG, EXTENSION_ID, VIEWER_DEBOUNCE_MS, VIEWER_TYPE, VIEWER_URI_CONTEXT } from '../core/constants';
import { preparePng, type ExportFormat } from '../export/exporter';
import { errorMessage, plainText } from '../core/messages';
import { openSession } from '../includes/host';
import { pathKey } from '../includes/tracking';
import { diagramCalls } from '../language/diagram-calls';
import { macroSources } from '../language/macro-sources';
import {
  DiagramViewer,
  parsePlace,
  parseRequest,
  viewerBody,
  type ElementPlace,
  type ViewerSnapshot,
  type ToolbarLabels,
  type ViewerDeps,
} from '../viewer/viewer';
import {
  FitToWidth,
  GoToDiagramSource,
  GoToElementSource,
  OpenPreview,
  OpenPreviewToSide,
  ScrollToBottom,
  ScrollToCentre,
  ScrollToLeftEdge,
  ScrollToRightEdge,
  ScrollToTop,
  Settings,
  VIEWER_ELEMENT_CONTEXT,
  ZoomToArea,
} from './contracts';
import { fileNameOf, withoutExtension, type ActiveDocument } from './documents';
import { copyBlock, exportBlock } from './export';
import { drawingDeps } from './exporting';
import { refuseUntrusted } from './notices';
import { Declarations, Exports, Palettes, Renderer, Renders, Viewers, type ViewerSet } from './services';
import { includePathsOf, isDark, keepsDiagramOnError, notUpdatedNote, updateModeOf } from './settings';
import { sourceLabels } from './words';

/** Declares the open previews of PlantUML files. */
export function registerViewers(module: ModuleBuilder): void {
  module.services.singleton(Viewers, {
    inject: { renders: Renders, palettes: Palettes, l10n: Localization, settings: Settings.token,
      operations: Operations, renderer: Renderer, exports: Exports, workspace: Workspace, libraries: Declarations },
    create: ({ renders, l10n, operations, libraries, ...services }): ViewerSet => {
      const { settings, palettes } = services;
      // On the page, and what a screen reader is told after the error.
      const kept = l10n.t('Showing the diagram as it was before the error.');
      const deps: Omit<ViewerDeps, 'exportPng' | 'copySvgText' | 'showLine'> = {
        render: renders,
        resolvePalette: (source, dark, included) => palettes.resolve(source, dark, included),
        isDark: () => isDark(settings.read().values[CONFIG.THEME]),
        keepsDiagram: (uri) => keepsDiagramOnError(settings, vscode.Uri.parse(uri)),
        // As the PNG button exports it, but with the previews' renders: the
        // diagram shown is often drawn in that palette already.
        copyPng: async (uri, diagram) => {
          const drawing = drawingDeps(l10n, (source, dark) => renders(source, dark, uri), palettes, settings, vscode.Uri.parse(uri));
          const source = await preparePng(drawing, diagram);
          return 'svg' in source ? source : { error: source.error ?? drawing.pngFailedMessage };
        },
        // The definitions are read as the completion reads them: local files
        // as the render reads them, and what the bundled libraries declare.
        calls: (source, uri, stale) =>
          diagramCalls(source, async () => {
            const { session } = await openSession(vscode.Uri.parse(uri), {
              includePaths: (document) => includePathsOf(settings, document),
            });
            return macroSources(session, libraries, stale);
          }),
        labels: {
          ...sourceLabels(l10n),
          diagram: (position) => l10n.t('Diagram {0}', String(position)),
          unnamed: (position, file) => l10n.t('Diagram {0} of {1}', String(position), file),
          entry: (name, line) => l10n.t('{0} (line {1})', name, String(line)),
          rendering: l10n.t('Rendering diagram…'),
          rendered: (name) => l10n.t('Rendered {0}.', name),
          unreadable: l10n.t('Could not render the diagram'),
          gone: l10n.t('The selected diagram could not be identified. Select it again from the list.'),
          choose: l10n.t('Select a diagram from the list.'),
          empty: l10n.t('No diagrams found in this file.'),
          pages: l10n.t(
            'Multi-page diagrams (newpage) are not supported. Split the pages into separate diagrams, each with its own start and end lines.'
          ),
          engineError: (message, line) =>
            line === null
              ? l10n.t('PlantUML error: {0}', errorMessage(message, l10n))
              : l10n.t('PlantUML error on line {0}: {1}', String(line), errorMessage(message, l10n)),
          otherPalette: (dark) =>
            dark
              ? l10n.t('Using a dark background to keep this diagram readable.')
              : l10n.t('Using a light background to keep this diagram readable.'),
          kept,
        },
      };
      const open = new Map<string, {
        viewer: DiagramViewer;
        document: vscode.TextDocument;
        version: number;
        reveal(): void;
        /** Whether its panel is the active one. */
        active(): boolean;
        /** Shows the file in an editor, at the line the diagram chosen starts on. */
        source(context: OperationContext): Promise<void>;
        /** Shows the file in an editor, at the line `place` of the drawing leads to. */
        element(context: OperationContext, place: ElementPlace): Promise<void>;
      }>();
      // Said in place of a line that is no longer told: the diagram is of an older text.
      const changed = l10n.t('The file has changed. Check the diagram again.');
      // Which files have a viewer changes what the diagnostics check.
      const shown = new vscode.EventEmitter<vscode.Uri>();
      const media = vscode.Uri.joinPath(vscode.Uri.file(__dirname), '..', 'media', 'viewer');
      const toolbar: ToolbarLabels = {
        selectDiagram: l10n.t('Select a diagram'),
        toolbar: l10n.t('Diagram zoom'),
        zoomOut: l10n.t('Zoom Out'),
        zoomIn: l10n.t('Zoom In'),
        fit: l10n.t('Fit to Window'),
        actualSize: l10n.t('Actual Size'),
        zoomToArea: l10n.t('Zoom to Area'),
        find: {
          button: l10n.t('Find'),
          label: l10n.t('Find labels in diagram'),
          previous: l10n.t('Previous label'),
          next: l10n.t('Next label'),
          source: l10n.t('Go to source of match'),
          close: l10n.t('Close search'),
          count: l10n.t('{0} of {1}', '{0}', '{1}'),
          none: l10n.t('No matches'),
          partial: l10n.t('Some labels skipped'),
          unavailable: l10n.t('No searchable labels'),
        },
        minimap: {
          label: l10n.t('Minimap'),
          help: l10n.t('Show the whole diagram and the current view. Click the image to move. Tab to the drawing area to pan with the arrow keys.'),
          fits: l10n.t('Shown when the diagram extends beyond the view.'),
          small: l10n.t('Hidden because the drawing area is too small.'),
        },
        // The page puts the percentage in place of {0}.
        zoomLevel: l10n.t('Zoom {0}', '{0}'),
        exportPng: l10n.t('Export Diagram as PNG'),
        copySvgText: l10n.t('Copy Diagram as SVG Text'),
        copySvgButton: l10n.t('Copy SVG'),
        copy: {
          text: l10n.t('Copy'),
          label: l10n.t('Copy Diagram as PNG'),
          copying: l10n.t('Copying the diagram…'),
          copied: l10n.t('Copied the diagram to the clipboard.'),
          // The page puts the reason in place of {0}.
          failed: l10n.t('Could not copy the diagram: {0}', '{0}'),
          unmade: l10n.t('The PNG was not created correctly. Try exporting as SVG.'),
          unwritten: l10n.t('The clipboard did not take the image. Try again, or save it with the PNG button.'),
        },
        kept,
      };

      /** Takes over `panel` for `document`: its options, its page and its messages. */
      const attach = (panel: vscode.WebviewPanel, document: vscode.TextDocument): DiagramViewer => {
        const key = document.uri.toString();
        const name = fileNameOf(document);
        // Set on a restored panel too: it comes back with the options of the
        // session that saved it, naming the folder that version was installed in.
        panel.webview.options = { enableScripts: true, enableForms: false, localResourceRoots: [media] };
        const nonce = generateNonce();
        panel.webview.html = createWebviewHtml({
          title: name,
          // Blob URLs are how the page shows the SVG, as an image.
          csp: generateCSP(panel.webview, { nonce, imgSrc: ['blob:'] }),
          styles: [panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'viewer.css')).toString()],
          scripts: ['zoom.js', 'find.js', 'viewer.js'].map((file) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString()),
          nonce,
          body: viewerBody(toolbar, escapeHtml),
        });
        function capture(snapshot: ViewerSnapshot): ActiveDocument {
          return { text: snapshot.text, path: key, line: snapshot.block.openLine, textDocument: entry.document, version: entry.version };
        }
        async function write(format: ExportFormat, context: OperationContext, doc: ActiveDocument, snapshot: ViewerSnapshot): Promise<void> {
          if (!vscode.workspace.isTrusted) {
            return refuseUntrusted(context);
          }
          if (doc.textDocument.isUntitled) {
            await context.notify.warn(l10n.t('Save the file before exporting.'));
            return;
          }
          await exportBlock(format, context, services, doc, snapshot.block, snapshot.blocks);
        }
        const viewer: DiagramViewer = new DiagramViewer(
          { post: (message): Promise<boolean> => Promise.resolve(panel.webview.postMessage(message)) },
          {
            ...deps,
            exportPng: async (snapshot): Promise<void> => {
              const doc = capture(snapshot);
              await operations.run('plantumlLocal.viewer.exportPng', context => write('png', context, doc, snapshot));
            },
            copySvgText: async (snapshot): Promise<void> => {
              const doc = capture(snapshot);
              await operations.run('plantumlLocal.viewer.copySvg', context => copyBlock(context, services, doc, snapshot.block, async () => {
                const live = await currentDocument();
                if (live && live === available() && open.get(key) === entry) {
                  synchronize(live);
                  const now = viewer.snapshot(snapshot.targetToken);
                  if (now) {
                    return write('svg', context, capture(now), now);
                  }
                }
                await context.notify.warn(plainText(changed));
              }));
            },
            // Chosen on the page, which this viewer has just read the file for.
            showLine: async (line): Promise<void> => {
              await operations.run('plantumlLocal.viewer.goToElement', async (context) => {
                const live = available();
                if (open.get(key) !== entry || live === undefined) {
                  return;
                }
                if (line === null) {
                  await context.notify.warn(plainText(changed));
                  return;
                }
                await showAt(live, line);
              });
            },
          },
          withoutExtension(name),
          key
        );
        const entry = {
          viewer,
          document,
          version: document.version,
          reveal: (): void => {
            panel.reveal();
          },
          active: (): boolean => panel.active,
          source: async (context: OperationContext): Promise<void> => {
            const live = await readNow(context);
            if (live !== undefined) {
              // A diagram that is not drawn has its line too.
              await showAt(live, viewer.sourceLine());
            }
          },
          element: async (context: OperationContext, place: ElementPlace): Promise<void> => {
            const live = await readNow(context);
            if (live === undefined) {
              return;
            }
            const line = viewer.elementLine(place);
            if (line === null) {
              await context.notify.warn(plainText(changed));
              return;
            }
            await showAt(live, line);
          },
        };
        /**
         * The file, read by the viewer as it is now, so that a line is where
         * it is in that text; undefined, said where there is something to
         * say, when the file or the viewer is gone.
         */
        async function readNow(context: OperationContext): Promise<vscode.TextDocument | undefined> {
          const live = await currentDocument();
          if (open.get(key) !== entry) {
            return undefined;
          }
          if (!live || live !== available()) {
            await context.notify.warn(plainText(l10n.t('{0} was not opened: it is no longer there.', name)));
            return undefined;
          }
          synchronize(live);
          return live;
        }
        /** Shows `live` in an editor, at `line`, or with null where its cursor is. */
        async function showAt(live: vscode.TextDocument, line: number | null): Promise<void> {
          // In the group that has the file in a tab; else in the group
          // before the panel's, where a preview opened to the side came
          // from; else beside it. Not over the panel, which stays in sight.
          const shownIn = vscode.window.tabGroups.all.find((group) =>
            group.tabs.some((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === key)
          )?.viewColumn;
          const beside = panel.viewColumn !== undefined && panel.viewColumn > vscode.ViewColumn.One ? panel.viewColumn - 1 : vscode.ViewColumn.Beside;
          await vscode.window.showTextDocument(live, {
            viewColumn: shownIn ?? beside,
            ...(line === null ? {} : { selection: new vscode.Range(line, 0, line, 0) }),
          });
        }
        open.set(key, entry);
        shown.fire(document.uri);
        function available(): vscode.TextDocument | undefined {
          return vscode.workspace.textDocuments.find(d => d.uri.toString() === key && !d.isClosed && d.languageId === 'plantuml');
        }
        async function currentDocument(): Promise<vscode.TextDocument | undefined> {
          const live = available();
          if (live) {
            return live;
          }
          try {
            await vscode.workspace.openTextDocument(document.uri);
            return available();
          } catch {
            return undefined;
          }
        }
        function synchronize(doc: vscode.TextDocument): string {
          const text = doc.getText();
          if (doc !== entry.document || doc.version !== entry.version) {
            viewer.reconcile(text);
          }
          entry.document = doc;
          entry.version = doc.version;
          return text;
        }
        let minimapEnabled = false;
        panel.webview.onDidReceiveMessage(async (message: unknown) => {
          if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'setMinimap') {
            if (!Array.isArray(message) && 'enabled' in message && typeof message.enabled === 'boolean') {
              minimapEnabled = message.enabled;
            }
            return;
          }
          const request = parseRequest(message);
          if (request?.type === 'ready') {
            void panel.webview.postMessage({ type: 'minimapState', enabled: minimapEnabled });
          }
          if (!request) {
            return;
          }
          const live = available() ?? await currentDocument();
          if (open.get(key) !== entry) {
            return;
          }
          if (!live || live !== available()) {
            await viewer.receive(request, '');
            return;
          }
          await viewer.receive(request, synchronize(live));
        });
        panel.onDidDispose(() => {
          viewer.dispose();
          open.delete(key);
          shown.fire(document.uri);
        });
        return viewer;
      };

      return {
        open: (document, line, column): void => {
          const existing = open.get(document.uri.toString());
          if (existing !== undefined) {
            existing.viewer.sync(document.getText(), undefined, document !== existing.document);
            existing.version = document.version;
            existing.document = document;
            existing.reveal();
            void existing.viewer.show(document.getText(), line);
            return;
          }
          const panel = vscode.window.createWebviewPanel(
            VIEWER_TYPE,
            l10n.t('Preview: {0}', fileNameOf(document)),
            column
          );
          // Drawn once the page asks, as it does each time it is created.
          attach(panel, document).select(document.getText(), line);
        },
        restore: async (panel, state): Promise<void> => {
          // What the page kept, which is no more trusted than the page.
          const kept = (typeof state === 'object' && state !== null && !Array.isArray(state) ? state : {}) as {
            uri?: unknown;
            name?: unknown;
          };
          let document: vscode.TextDocument | undefined;
          if (typeof kept.uri === 'string') {
            try {
              document = await vscode.workspace.openTextDocument(vscode.Uri.parse(kept.uri));
            } catch {
              document = undefined;
            }
          }
          // A file that is gone, or already has its panel, gets none back.
          if (document?.languageId !== 'plantuml' || open.has(document.uri.toString())) {
            panel.dispose();
            return;
          }
          attach(panel, document).restore(kept, document.getText());
        },
        update: (changed): void => {
          const key = changed.uri.toString();
          const entry = open.get(key);
          if (entry) {
            // Closed without saving, a file is put back as it was saved just
            // before: the edits given up must not stay in sight.
            const live = changed.isClosed ? vscode.workspace.textDocuments.find((each) => each.uri.toString() === key) : undefined;
            const document = live ?? changed;
            const text = document.getText();
            entry.viewer.sync(text, undefined, document !== entry.document || document.version !== entry.version);
            entry.document = document;
            entry.version = document.version;
            void entry.viewer.update(text);
          }
        },
        changed: (event, note): boolean => {
          const doc = event.document;
          const entry = open.get(doc.uri.toString());
          if (!entry) {
            return false;
          }
          const replaced =
            doc !== entry.document || doc.version < entry.version || (doc.version === entry.version && event.contentChanges.length > 0);
          entry.document = doc;
          entry.version = doc.version;
          return entry.viewer.changed(doc.getText(), event.contentChanges, replaced, note);
        },
        updateAll: (): void => {
          for (const entry of open.values()) {
            void entry.viewer.update(entry.document.getText());
          }
        },
        filesChanged: (changes): void => {
          for (const entry of open.values()) {
            entry.viewer.filesChanged(changes, (change) => {
              const mode = updateModeOf(settings, entry.document.uri);
              if (mode === 'onChange' || (mode === 'onSave' && change === 'saved')) {
                void entry.viewer.update(entry.document.getText());
              } else {
                void entry.viewer.stale(notUpdatedNote(l10n, mode));
              }
            });
          }
        },
        act: (context, action): void => {
          // What the page set, which is no more trusted than the page.
          const uri = typeof context === 'object' && context !== null ? (context as Record<string, unknown>)[VIEWER_URI_CONTEXT] : undefined;
          const entry = typeof uri === 'string' ? open.get(uri) : undefined;
          if (entry !== undefined) {
            void entry.viewer.act(action);
          }
        },
        source: async (operation, context): Promise<void> => {
          // What the page set, which is no more trusted than the page: it
          // names the viewer and nothing else. Run with none, as from the
          // Command Palette or on a panel that shows no diagram, the
          // command is for the active panel.
          const uri = typeof context === 'object' && context !== null ? (context as Record<string, unknown>)[VIEWER_URI_CONTEXT] : undefined;
          const entry = uri === undefined ? [...open.values()].find((each) => each.active()) : typeof uri === 'string' ? open.get(uri) : undefined;
          await entry?.source(operation);
        },
        element: async (operation, context): Promise<void> => {
          // What the page set, as for `source`: it names the viewer and a
          // place of its drawing by numbers, which the viewer reads.
          const set = typeof context === 'object' && context !== null ? (context as Record<string, unknown>) : {};
          const uri = set[VIEWER_URI_CONTEXT];
          const place = parsePlace(set[VIEWER_ELEMENT_CONTEXT]);
          const entry = typeof uri === 'string' ? open.get(uri) : undefined;
          if (entry !== undefined && place !== null) {
            await entry.element(operation, place);
          }
        },
        shows: (uri): boolean => open.has(uri.toString()),
        onDidChangeShown: shown.event,
        dispose: (): void => {
          shown.dispose();
        },
      };
    },
  });
}

/** Declares the commands that open a preview and move what it shows, and what draws the previews again. */
export function registerViewerCommands(module: ModuleBuilder): void {
  /** Opens the viewer for the PlantUML file in the editor, in `column`. */
  const openPreview =
    (column: number) =>
    async (context: OperationContext, _args: readonly [], { viewers }: { viewers: ViewerSet }): Promise<void> => {
      const editor = vscode.window.activeTextEditor;
      if (editor?.document.languageId !== 'plantuml') {
        await context.notify.warn(context.l10n.t('Open a PlantUML file to preview its diagrams.'));
        return;
      }
      viewers.open(editor.document, editor.selection.active.line, column);
    };
  module.commands.handle(OpenPreview, {
    inject: { viewers: Viewers },
    execute: openPreview(vscode.ViewColumn.Active),
  });
  module.commands.handle(OpenPreviewToSide, {
    inject: { viewers: Viewers },
    execute: openPreview(vscode.ViewColumn.Beside),
  });

  const viewActions = [
    [ZoomToArea, 'zoomToArea'],
    [FitToWidth, 'fitWidth'],
    [ScrollToTop, 'top'],
    [ScrollToBottom, 'bottom'],
    [ScrollToLeftEdge, 'left'],
    [ScrollToRightEdge, 'right'],
    [ScrollToCentre, 'centre'],
  ] as const;
  for (const [contract, action] of viewActions) {
    module.commands.handle(contract, {
      inject: { viewers: Viewers },
      execute: (_context: OperationContext, args, { viewers }): void => {
        viewers.act(args[0], action);
      },
    });
  }

  module.commands.handle(GoToDiagramSource, {
    inject: { viewers: Viewers },
    execute: (context: OperationContext, args, { viewers }): Promise<void> => viewers.source(context, args[0]),
  });

  module.commands.handle(GoToElementSource, {
    inject: { viewers: Viewers },
    execute: (context: OperationContext, args, { viewers }): Promise<void> => viewers.element(context, args[0]),
  });

  module.raw.register({
    id: 'plantuml.viewerUpdates',
    inject: { viewers: Viewers, settings: Settings.token, l10n: Localization },
    bind: ({ registrations }, { viewers, settings, l10n }): undefined => {
      // Draws a viewer again once its file has stopped changing, or with
      // onSave once it is saved, and every viewer when the palette may have
      // changed with the theme or setting, or what an error leaves in sight
      // has. With onSave or manual, a change only marks the diagram shown
      // as not updated.
      const timers = new Map<string, ReturnType<typeof setTimeout>>();
      /** Does `work` for the file `key` once nothing more is asked of it for a moment. */
      const later = (key: string, work: () => void): void => {
        clearTimeout(timers.get(key));
        timers.set(
          key,
          setTimeout(() => {
            timers.delete(key);
            work();
          }, VIEWER_DEBOUNCE_MS)
        );
      };
      /** Tells the viewer of a file of its text now, and whether to draw it again. */
      const changed = (event: Parameters<ViewerSet['changed']>[0]): boolean => {
        const { document } = event;
        const mode = updateModeOf(settings, document.uri);
        // Text that leaves nothing to save is what the file holds, as after a
        // save: the file was changed outside VS Code, or an edit was undone.
        const waits = mode === 'manual' || (mode === 'onSave' && document.isDirty);
        return viewers.changed(event, waits ? notUpdatedNote(l10n, mode) : null);
      };
      registrations.own(
        vscode.workspace.onDidChangeTextDocument((event) => {
          if (event.document.languageId !== 'plantuml') {
            return;
          }
          // VS Code (1.144) tells of the first edit of a document before it
          // takes the document for unsaved, then of that with no change of the
          // text; and of an undo of every edit in the same order. Only onSave
          // depends on it.
          if (event.contentChanges.length === 0 && updateModeOf(settings, event.document.uri) !== 'onSave') {
            return;
          }
          const key = event.document.uri.toString();
          clearTimeout(timers.get(key));
          if (changed(event)) {
            later(key, () => {
              viewers.update(event.document);
            });
          }
        })
      );
      // VS Code tells of the changes of a document only while it is open, and
      // the editor of a file shown may have been closed since. So the folder
      // of each is watched, as VS Code's own Markdown preview does.
      const watchers = new Map<string, vscode.Disposable>();
      const readAgain = async (uri: vscode.Uri): Promise<void> => {
        let document: vscode.TextDocument;
        try {
          document = await vscode.workspace.openTextDocument(uri);
        } catch {
          // Gone again: what was drawn of it stays in sight.
          return;
        }
        if (changed({ document, contentChanges: [] })) {
          viewers.update(document);
        }
      };
      registrations.own(
        viewers.onDidChangeShown((uri) => {
          const key = uri.toString();
          watchers.get(key)?.dispose();
          watchers.delete(key);
          if (!viewers.shows(uri) || uri.scheme !== 'file') {
            return;
          }
          const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), '*'));
          const written = (file: vscode.Uri): void => {
            const open = (): boolean => vscode.workspace.textDocuments.some((document) => document.uri.toString() === key);
            if (pathKey(file.fsPath) === pathKey(uri.fsPath) && !open()) {
              later(key, () => void readAgain(uri));
            }
          };
          watcher.onDidCreate(written);
          watcher.onDidChange(written);
          watchers.set(key, watcher);
        })
      );
      registrations.own(
        vscode.workspace.onDidSaveTextDocument((document) => {
          if (document.languageId === 'plantuml' && updateModeOf(settings, document.uri) === 'onSave') {
            // Told of just before too, as a document with nothing left to save.
            clearTimeout(timers.get(document.uri.toString()));
            viewers.update(document);
          }
        })
      );
      registrations.own(
        vscode.window.onDidChangeActiveColorTheme(() => {
          viewers.updateAll();
        })
      );
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.THEME}`) ||
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.PREVIEW_UPDATE_MODE}`) ||
            event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.PREVIEW_KEEP_DIAGRAM_ON_ERROR}`)
          ) {
            viewers.updateAll();
          }
        })
      );
      // Registered during activation, as VS Code requires, so the panels open
      // when the window closed come back with it.
      registrations.own(
        vscode.window.registerWebviewPanelSerializer(VIEWER_TYPE, {
          deserializeWebviewPanel: (panel, state: unknown) => viewers.restore(panel, state),
        })
      );
      registrations.defer(() => {
        for (const timer of timers.values()) {
          clearTimeout(timer);
        }
        for (const watcher of watchers.values()) {
          watcher.dispose();
        }
      });
      return undefined;
    },
  });
}
