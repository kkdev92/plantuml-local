/**
 * What the features share: the services they ask for by token, the
 * workspace's stores, and the drawing of a diagram with its local includes.
 */

import {
  Commands,
  Localization,
  Log,
  debounce,
  defineStorage,
  filterLogger,
  serviceToken,
  type ModuleBuilder,
  type OperationContext,
  type ServiceToken,
} from '@kkdev92/vscode-ext-kit';
import { join } from 'node:path';
import * as vscode from 'vscode';

import {
  CONFIG,
  MARKDOWN_EXTENSION,
  REFRESH_AGAIN_AFTER_MS,
  REFRESH_AGAIN_WITHIN_MS,
  REFRESH_DEBOUNCE_MS,
} from '../core/constants';
import { ExportLedger } from '../export/history';
import type { ExportRecords } from '../export/ownership';
import { PermitStore } from '../export/permits';
import { configuredMaxSvgSize } from '../core/render-settings';
import { LibraryDeclarations } from '../language/macro-sources';
import { DrawingRecords } from '../includes/drawings';
import { drawInDocuments, type DrawDiagram, type Renderer as DiagramRenderer } from '../includes/host';
import type { ReadSnapshot } from '../includes/snapshot';
import { IncludeWatcher } from '../includes/watch';
import { refreshOnceMore, type Refresh } from '../preview/refresh';
import { RendererClient, defaultWorkerPath } from '../render/client';
import { shareRenders, type Hold, type SharedRender } from '../render/memo';
import { ThemePalettes } from '../render/palette';
import type { ViewAction } from '../viewer/viewer';
import { Settings } from './contracts';
import { includePathsOf, type L10n, type SettingsReader } from './settings';
import { includeLabels } from './words';

/**
 * What earlier versions recorded of the files the export commands wrote,
 * kept in the workspace's state on this machine (src/export/ownership.ts):
 * read, and no longer written.
 */
const ExportedFiles = defineStorage<ExportRecords>({
  key: 'exportedFiles',
  scope: 'workspace',
  defaultValue: {},
});

/**
 * What the export commands wrote, per diagram, kept in the workspace's state
 * on this machine (src/export/history.ts). Taken as stored and checked
 * record by record there, since a later version may have written it.
 */
const ExportHistory = defineStorage<unknown>({
  key: 'exportHistory',
  scope: 'workspace',
  defaultValue: null,
});

/**
 * The diagrams whose SVG file may be exported again when their files are
 * saved, each as allowed by hand, kept in the workspace's state on this
 * computer (src/export/permits.ts). Taken as stored and checked permission
 * by permission there, since a later version may have written it.
 */
const AutoExportPermits = defineStorage<unknown>({
  key: 'svgAutoExport',
  scope: 'workspace',
  defaultValue: null,
});

/** The worker client. An object with `dispose`, so the container shuts it down. */
export const Renderer: ServiceToken<RendererClient> = serviceToken<RendererClient>('plantuml.renderer');

/**
 * Which palette a themed diagram can be read in, measured once per set of
 * `!theme` lines and shared by the preview and the export commands.
 */
export const Palettes: ServiceToken<ThemePalettes> = serviceToken<ThemePalettes>('plantuml.palettes');

/** Renders shared by the preview and the diagnostics, so a diagram both need is drawn once. */
export const Renders: ServiceToken<SharedRender> = serviceToken<SharedRender>('plantuml.renders');

/** The records of the exports in this window, and the files they are writing. */
export const Exports: ServiceToken<ExportLedger> = serviceToken<ExportLedger>('plantuml.exports');

/** The diagrams whose SVG file may be exported again when their files are saved. */
export const Permits: ServiceToken<PermitStore> = serviceToken<PermitStore>('plantuml.permits');

/** The last drawing of each diagram the shared renders drew for a document, with what it asked for. */
export const Drawings: ServiceToken<DrawingRecords> = serviceToken<DrawingRecords>('plantuml.drawings');

/**
 * What the files of the bundled libraries declare, and the paths upstream
 * gives them, shared by the completion and the Diagram Dependencies view.
 */
export const Declarations: ServiceToken<LibraryDeclarations> = serviceToken<LibraryDeclarations>('plantuml.declarations');

/**
 * Watches the files that diagrams with local includes depend on. An object
 * with `dispose`, so the container stops the watchers.
 */
export const IncludeWatch: ServiceToken<IncludeWatcher> = serviceToken<IncludeWatcher>('plantuml.includeWatch');

/**
 * Coalesces a burst of finished renders into one preview refresh, and
 * refreshes once more after a loading frame or closely spaced refreshes.
 *
 * A function rather than an object, so the container cannot dispose it — the
 * preview's registration cancels it instead (src/features/preview.ts).
 */
export const RequestRefresh: ServiceToken<Refresh> = serviceToken<Refresh>('plantuml.requestRefresh');

/** The open diagram viewers, one per PlantUML file. */
export interface ViewerSet {
  /** Shows the diagram at `line` of `document`, reusing the file's viewer if it has one. */
  open(document: vscode.TextDocument, line: number | null, column: number): void;
  /** Takes over a panel VS Code brought back after a restart, with what its page kept. */
  restore(panel: vscode.WebviewPanel, state: unknown): Promise<void>;
  /** Draws again what a viewer of `document` shows, after the file changed. */
  update(document: vscode.TextDocument): void;
  /** Says with `note`, in a viewer of `document`, that the file changed since it was drawn. */
  changed(event: Pick<vscode.TextDocumentChangeEvent, 'document' | 'contentChanges'>, note: string | null): boolean;
  /** Draws every viewer again, after the palette changed. */
  updateAll(): void;
  /**
   * Files changed (path key → saved or changed on disk): a viewer whose diagram
   * includes one of them is drawn again under its file's update mode, or marked
   * as not updated.
   */
  filesChanged(changes: ReadonlyMap<string, boolean>): void;
  /**
   * Has the page of the viewer that `context` names do `action`: the
   * context its page set where its context menu was opened.
   */
  act(context: unknown, action: ViewAction): void;
  /**
   * Shows the file of a viewer in an editor, at the line the diagram it has
   * chosen starts on: the viewer that `context` names as for `act`, or the
   * active one when the command is run with none. The file and the line are
   * the viewer's own; nothing of them is taken from `context`.
   */
  source(operation: OperationContext, context: unknown): Promise<void>;
  /**
   * Shows the file of the viewer that `context` names in an editor, at the
   * line that what its context menu was opened on is written on. The page
   * names a place of its drawing; the file and the line are the viewer's own.
   */
  element(operation: OperationContext, context: unknown): Promise<void>;
  /** Whether a viewer of the document at `uri` is open. */
  shows(uri: vscode.Uri): boolean;
  /** Fires with the document's URI when a viewer of it opens or closes. */
  readonly onDidChangeShown: vscode.Event<vscode.Uri>;
  /** Releases the event. */
  dispose(): void;
}

export const Viewers: ServiceToken<ViewerSet> = serviceToken<ViewerSet>('plantuml.viewers');

/**
 * Draws diagrams with their local includes, the setting and the words for
 * failures read through `settings` and `l10n`; `watch`, when given, follows
 * the files they include, and with `snapshot`, the reads of an export, each
 * drawing says what it was drawn from.
 */
export function drawWith(
  renderer: DiagramRenderer,
  settings: SettingsReader,
  l10n: L10n,
  watch?: IncludeWatcher,
  snapshot?: ReadSnapshot
): DrawDiagram {
  return drawInDocuments(
    renderer,
    {
      includePaths: (document) => includePathsOf(settings, document),
      labels: includeLabels(l10n),
      remember:
        watch === undefined
          ? undefined
          : (key, paths): void => {
              watch.remember(key, paths);
            },
    },
    snapshot
  );
}

/** Declares the settings and what is kept in the workspace's state. */
export function registerStores(module: ModuleBuilder): void {
  module.settings.add(Settings);
  module.storage.add(ExportedFiles);
  module.storage.add(ExportHistory);
  module.storage.add(AutoExportPermits);
}

/** Declares the services more than one feature asks for. */
export function registerServices(module: ModuleBuilder): void {
  module.services.singleton(Renderer, {
    inject: { logger: Log, settings: Settings.token, l10n: Localization },
    create: ({ logger, settings, l10n }) =>
      new RendererClient(
        defaultWorkerPath(),
        // plantumlLocal.logLevel can only make the channel quieter: VS Code
        // owns the channel's level, and an extension cannot raise it. Read on
        // every entry, so a change applies without a reload.
        filterLogger(logger, () => settings.read().values[CONFIG.LOG_LEVEL]),
        {
          l10n,
          maxSvgSize: (): number => configuredMaxSvgSize(settings.read().values[CONFIG.MAX_SVG_SIZE]),
        }
      ),
  });

  module.services.singleton(Palettes, {
    inject: { renderer: Renderer },
    create: ({ renderer }) => new ThemePalettes((source, dark) => renderer.render(source, dark)),
  });

  module.services.singleton(Exports, {
    inject: { history: ExportHistory.token, earlier: ExportedFiles.token },
    create: ({ history, earlier }) => new ExportLedger(history, () => earlier.get()),
  });

  module.services.singleton(Permits, {
    inject: { permits: AutoExportPermits.token },
    create: ({ permits }) => new PermitStore(permits),
  });

  module.services.singleton(IncludeWatch, () => new IncludeWatcher());

  module.services.singleton(Drawings, () => new DrawingRecords());

  // Read from the package, each library when it is first asked for.
  module.services.singleton(Declarations, () => new LibraryDeclarations(join(__dirname, 'declarations')));

  module.services.singleton(Renders, {
    inject: { renderer: Renderer, settings: Settings.token, l10n: Localization, watch: IncludeWatch, drawings: Drawings },
    create: ({ renderer, settings, l10n, watch, drawings }) => {
      const shared = shareRenders(drawWith(renderer, settings, l10n, watch));
      // Cleared when what a drawing reads may have changed: the search
      // folders, the workspace folders or trust; or by the user.
      return Object.assign(drawings.around(shared), {
        filesChanged: () => shared.filesChanged(),
        clear(): void {
          shared.clear();
          drawings.outdateAll();
        },
        // Recorded as every drawing is: the list of a diagram's
        // dependencies shows the last one.
        hold(holder: string): Hold {
          const hold = shared.hold(holder);
          return {
            render: drawings.around(hold.render),
            finish: (): void => {
              hold.finish();
            },
          };
        },
        release(holder: string): void {
          shared.release(holder);
        },
      });
    },
  });

  module.services.singleton(RequestRefresh, {
    inject: { commands: Commands },
    create: ({ commands }) => {
      const refresh = refreshOnceMore(
        () => {
          // The Markdown previews are VS Code's Markdown extension's. Not
          // started, it shows none to refresh, and running its command would
          // start it; in another extension host it is not known here, and is
          // asked.
          if (vscode.extensions.getExtension(MARKDOWN_EXTENSION)?.isActive === false) {
            return;
          }
          // Disabled, it is not known here either, and its command is not
          // there: no preview is shown to refresh.
          void commands.execute('markdown.preview.refresh').catch(() => undefined);
        },
        { within: REFRESH_AGAIN_WITHIN_MS, after: REFRESH_AGAIN_AFTER_MS }
      );
      const asked = debounce(refresh, REFRESH_DEBOUNCE_MS);
      return Object.assign(
        (): void => {
          asked();
        },
        {
          loading: (): void => {
            refresh.loading();
          },
          cancel: (): void => {
            asked.cancel();
            refresh.cancel();
          },
        }
      );
    },
  });
}
