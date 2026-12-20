import { defineExtension, defineModule } from '@kkdev92/vscode-ext-kit';
import type MarkdownIt from 'markdown-it';

import { EXTENSION_NAME } from './core/constants';
import { registerAutoExport } from './features/auto-export';
import { registerExportAll, registerFolderExport } from './features/bulk-export';
import { registerCompletion } from './features/completion';
import { registerDependencies } from './features/dependencies';
import { registerDiagnostics } from './features/diagnostics';
import { registerDiagramCommands, registerDiagramLenses, registerEditing } from './features/editing';
import { registerExportCommands, registerExportMenu } from './features/export';
import { registerFolderCheck } from './features/folder-check';
import { registerPngCopy } from './features/png-copy';
import { registerFreshness } from './features/freshness';
import { registerFolderFreshness } from './features/folder-freshness';
import { Plugin, registerPreviewPlugin, registerPreviewRefresh, registerRedraws } from './features/preview';
import { registerServices, registerStores } from './features/services';
import { registerViewerCommands, registerViewers } from './features/viewer';

/**
 * Extension entry point. Each feature declares what it contributes in a file
 * of src/features; this file puts the declarations in order and lets the
 * framework run them.
 */

// The settings and the commands, where a test reads them to hold package.json
// to them (test/integration/manifest.test.ts).
export * from './features/contracts';

/**
 * The extension, as one module. The order of the calls is the order of the
 * declarations, and the framework runs the registrations in it: those that
 * listen to the same event of VS Code hear it in this order.
 */
export const plantuml = defineModule('plantuml', (module): undefined => {
  registerStores(module);
  registerServices(module);
  registerPreviewPlugin(module);
  registerViewers(module);
  registerRedraws(module);
  registerViewerCommands(module);
  registerExportCommands(module);
  registerPngCopy(module);
  registerDiagramLenses(module);
  registerExportAll(module);
  registerFreshness(module);
  registerFolderFreshness(module);
  registerAutoExport(module);
  registerFolderExport(module);
  registerFolderCheck(module);
  registerPreviewRefresh(module);
  registerDiagnostics(module);
  registerExportMenu(module);
  registerCompletion(module);
  registerEditing(module);
  registerDependencies(module);
  registerDiagramCommands(module);

  return undefined;
});

/**
 * VS Code reads `extendMarkdownIt` off whatever `activate` resolves to, so it
 * is declared rather than assembled by hand: the framework builds it last in
 * activation, from the same instance the clear-cache command and the theme
 * watcher got.
 */
const app = defineExtension({
  name: EXTENSION_NAME,
  modules: [plantuml],
  exports: {
    inject: { plugin: Plugin },
    create: ({ plugin }) => ({
      extendMarkdownIt: (md: MarkdownIt): MarkdownIt => plugin.extendMarkdownIt(md),
    }),
  },
});

export const activate = app.activate;

// The compiled plan, for tooling: `vscode-ext-kit plan` and `vscode-ext-kit
// manifest` read it off the built bundle, and a test can hand it to
// `createTestHost`. Data only — nothing callable is reachable through it.
export const plan = app.plan;
export const deactivate = app.deactivate;
