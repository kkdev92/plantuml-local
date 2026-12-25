/** The diagrams of VS Code's Markdown preview: the markdown-it plugin, and what clears its drawings and refreshes the preview. */

import {
  Localization,
  Log,
  escapeHtml,
  filterLogger,
  serviceToken,
  type ModuleBuilder,
  type OperationContext,
  type ServiceToken,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG, EXTENSION_ID, SAVE_REFRESH_DELAY_MS } from '../core/constants';
import { findPlantUmlBlocks } from '../document/blocks';
import { createPlantUmlPlugin, type PlantUmlPlugin } from '../preview/plugin';
import { ClearCache, Settings } from './contracts';
import { IncludeWatch, Palettes, Renders, RequestRefresh, Viewers } from './services';
import { isDark, notUpdatedNote, updateModeOf } from './settings';
import { blockLabels, sourceLabels } from './words';

/**
 * The markdown-it plugin.
 *
 * A service rather than a local because three things need the same instance:
 * the clear-cache command, the theme watcher, and the `extendMarkdownIt` value
 * VS Code reads off `activate`.
 */
export const Plugin: ServiceToken<PlantUmlPlugin> = serviceToken<PlantUmlPlugin>('plantuml.plugin');

/** Declares the markdown-it plugin. */
export function registerPreviewPlugin(module: ModuleBuilder): void {
  module.services.singleton(Plugin, {
    inject: {
      renders: Renders,
      palettes: Palettes,
      requestRefresh: RequestRefresh,
      logger: Log,
      l10n: Localization,
      settings: Settings.token,
    },
    create: ({ renders, palettes, requestRefresh, logger, l10n, settings }) =>
      createPlantUmlPlugin({
        isDark: () => isDark(settings.read().values[CONFIG.THEME]),
        render: renders,
        resolvePalette: (source, dark, included) => palettes.resolve(source, dark, included),
        requestRefresh,
        escapeHtml,
        hideExportedImages: () => settings.read().values[CONFIG.HIDE_EXPORTED_IMAGES],
        updateMode: (document) => updateModeOf(settings, vscode.Uri.parse(document)),
        hasUnsavedEdits: (document) => vscode.workspace.textDocuments.some((each) => each.isDirty && each.uri.toString() === document),
        log: filterLogger(logger, () => settings.read().values[CONFIG.LOG_LEVEL]),
        labels: {
          ...sourceLabels(l10n),
          ...blockLabels(l10n),
          rendered: (bytes) => l10n.t('Diagram rendered (SVG size: {0} bytes).', String(bytes)),
          renderFailed: (message) => l10n.t('Could not render the diagram: {0}', message),
          loading: l10n.t('Rendering diagram…'),
          failedTitle: l10n.t('Could not render the diagram'),
          emptySource: l10n.t('There is no PlantUML code to render.'),
          notUpdated: (mode) => notUpdatedNote(l10n, mode),
          includeFailed: (path, reason) => l10n.t('Could not include {0}: {1}', path, reason),
        },
      }),
  });
}

/** Declares the command that clears every drawing, and what does so once the files a diagram may include change. */
export function registerRedraws(module: ModuleBuilder): void {
  module.commands.handle(ClearCache, {
    inject: { plugin: Plugin, renders: Renders, viewers: Viewers },
    execute: async (context: OperationContext, _args, { plugin, renders, viewers }): Promise<void> => {
      // The shared renders first, or the preview would get them back.
      renders.clear();
      plugin.clearCache();
      viewers.updateAll();
      context.logger.info(context.l10n.t('PlantUML render cache cleared.'));
      await context.notify.info(context.l10n.t('PlantUML render cache cleared.'));
    },
  });

  module.raw.register({
    id: 'plantuml.includeAccess',
    inject: { plugin: Plugin, renders: Renders, viewers: Viewers, watch: IncludeWatch },
    bind: ({ registrations }, { plugin, renders, viewers, watch }): undefined => {
      // A diagram with a local include reads other files, or some at last,
      // once the search folders or the workspace folders change, or the
      // workspace is trusted.
      const redraw = (): void => {
        renders.clear();
        plugin.clearCache();
        viewers.updateAll();
      };
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.INCLUDE_PATHS}`)) {
            redraw();
          }
        })
      );
      registrations.own(vscode.workspace.onDidGrantWorkspaceTrust(redraw));
      registrations.own(vscode.workspace.onDidChangeWorkspaceFolders(redraw));
      // And it is drawn again when a file it includes changes.
      registrations.own(
        watch.onDidChange((changes) => {
          renders.filesChanged();
          plugin.filesChanged(changes);
          viewers.filesChanged(changes);
        })
      );
      return undefined;
    },
  });
}

/** Declares what refreshes the Markdown preview: after a change of theme or setting, and as renders finish. */
export function registerPreviewRefresh(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.preview',
    inject: {
      plugin: Plugin,
      renders: Renders,
      viewers: Viewers,
      requestRefresh: RequestRefresh,
      settings: Settings.token,
      l10n: Localization,
    },
    bind: ({ registrations, logger }, { plugin, renders, viewers, requestRefresh, settings, l10n }): undefined => {
      // A colour-theme flip and a `theme` change both invalidate every cached
      // SVG: the palette is baked into the rendered output rather than applied
      // by CSS afterwards.
      registrations.own(
        vscode.window.onDidChangeActiveColorTheme(() => {
          logger.debug(l10n.t('VS Code colour theme changed. Refreshing diagram previews.'));
          plugin.clearCache();
        })
      );
      registrations.own(
        settings.watch(CONFIG.THEME, undefined, () => {
          plugin.clearCache();
        })
      );
      // VS Code's preview does not render again on a save, so with onSave the
      // saved blocks are taken for the ones to draw and the preview refreshed,
      // once the update the save itself scheduled there has passed.
      let afterSave: ReturnType<typeof setTimeout> | undefined;
      registrations.own(
        vscode.workspace.onDidSaveTextDocument((document) => {
          if (document.languageId === 'markdown' && updateModeOf(settings, document.uri) === 'onSave') {
            plugin.accept(document.uri.toString(), findPlantUmlBlocks(document.getText()));
            clearTimeout(afterSave);
            afterSave = setTimeout(() => {
              requestRefresh();
            }, SAVE_REFRESH_DELAY_MS);
          }
        })
      );
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.PREVIEW_UPDATE_MODE}`)) {
            requestRefresh();
          }
          if (event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.MAX_SVG_SIZE}`)) {
            renders.clear();
            plugin.clearCache();
            viewers.updateAll();
            requestRefresh();
          }
        })
      );

      registrations.defer(() => {
        clearTimeout(afterSave);
        // A pending refresh would fire into a preview that is going away.
        requestRefresh.cancel();
      });
      return undefined;
    },
  });
}
