/** What the settings say for a document, as the features read them. */

import { checkRelativePath, type OperationContext } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG } from '../core/constants';
import { PNG_SCALES } from '../export/exporter';
import type { UpdateMode } from '../preview/plugin';
import { notifyWith, settingsButton } from './notices';

/**
 * Whether to draw with the dark palette.
 *
 * `auto` follows the editor; the other two pin it. Read per diagram rather than
 * captured, so changing either the theme or the setting affects the next render.
 */
export function isDark(theme: 'auto' | 'light' | 'dark'): boolean {
  if (theme === 'light') {
    return false;
  }
  if (theme === 'dark') {
    return true;
  }
  const kind = vscode.window.activeColorTheme.kind;
  return kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
}

/** How the settings accessor is seen by the features' helpers. */
export type SettingsReader = {
  read(scope?: { resource: vscode.Uri }): { values: Record<string, unknown> };
  inspect(
    key: typeof CONFIG.INCLUDE_PATHS | typeof CONFIG.WORKSPACE_SYMBOLS_EXCLUDE,
    scope?: { resource: vscode.Uri }
  ): { globalValue?: unknown; workspaceValue?: unknown; workspaceFolderValue?: unknown } | undefined;
};

/** How the localisation service is seen by the features' helpers. */
export type L10n = { t(message: string, ...args: string[]): string };

/**
 * `plantumlLocal.includePaths` for `document` as written, the folder's value
 * first: a value of the wrong type is reported as such, where the validated
 * read would take it as no folders.
 */
export function includePathsOf(settings: SettingsReader, document: vscode.Uri): unknown {
  const tiers = settings.inspect(CONFIG.INCLUDE_PATHS, { resource: document });
  return tiers?.workspaceFolderValue ?? tiers?.workspaceValue ?? tiers?.globalValue ?? [];
}

/** `plantumlLocal.workspaceSymbols.exclude` for a workspace folder as written, read as {@link includePathsOf} reads. */
export function workspaceSymbolsExcludeOf(settings: SettingsReader, folder: vscode.Uri): unknown {
  const tiers = settings.inspect(CONFIG.WORKSPACE_SYMBOLS_EXCLUDE, { resource: folder });
  return tiers?.workspaceFolderValue ?? tiers?.workspaceValue ?? tiers?.globalValue ?? [];
}

/**
 * The export directory configured for `document`, or null after rejecting
 * a bad one.
 */
export function exportDirectory(
  context: OperationContext,
  settings: SettingsReader,
  document: vscode.Uri
): string | null {
  const directory = String(settings.read({ resource: document }).values[CONFIG.EXPORT_DIRECTORY]);
  // A mistyped value, not hostile input -- but `../..` or an absolute path
  // would scatter files outside the document's folder, where no Markdown link
  // could reach them.
  const problem = checkRelativePath(directory);
  if (problem !== undefined) {
    void notifyWith(
      context,
      'error',
      problem === 'empty'
        ? context.l10n.t('No folder is set for exported images. Enter one in Settings, for example images.')
        : context.l10n.t(
            'The folder for exported images, {0}, cannot be used. In Settings, enter a folder inside the file\'s folder, for example images.',
            directory
          ),
      [settingsButton(context, CONFIG.EXPORT_DIRECTORY)]
    );
    return null;
  }
  return directory;
}

/** When the changed diagrams of the document at `uri` are drawn again. */
export function updateModeOf(settings: SettingsReader, uri: vscode.Uri): UpdateMode {
  const mode = settings.read({ resource: uri }).values[CONFIG.PREVIEW_UPDATE_MODE];
  return mode === 'onSave' || mode === 'manual' ? mode : 'onChange';
}

/**
 * Whether the preview of the PlantUML file at `uri` goes on showing a
 * diagram as it was last drawn while its source has an error.
 */
export function keepsDiagramOnError(settings: SettingsReader, uri: vscode.Uri): boolean {
  return settings.read({ resource: uri }).values[CONFIG.PREVIEW_KEEP_DIAGRAM_ON_ERROR] !== false;
}

/** The note on a diagram not drawn again since its file changed. */
export function notUpdatedNote(
  l10n: { t(message: string, ...args: string[]): string },
  mode: Exclude<UpdateMode, 'onChange'>
): string {
  return mode === 'onSave'
    ? l10n.t('Preview is out of date. Save the file to refresh it.')
    : l10n.t('Preview is out of date. Run "PlantUML Local: Clear Render Cache and Re-render" to refresh it.');
}

/** The scale a PNG exported from `document` is drawn at: 1, 2 or 4 times the diagram's size. */
export function exportPngScale(settings: SettingsReader, document: vscode.Uri): number {
  const scale = settings.read({ resource: document }).values[CONFIG.EXPORT_PNG_SCALE];
  return PNG_SCALES.includes(scale as 1 | 2 | 4) ? Number(scale) : 2;
}

/**
 * Whether the images exported from `document` are drawn in dark colours.
 * Exports default to the light palette regardless of the editor theme: the
 * files face hosts like GitHub, whose background this extension does not
 * control, and a dark diagram on a white page reads as broken. `preview`
 * restores the old follow-the-editor behaviour.
 */
export function exportsDark(settings: SettingsReader, document: vscode.Uri): boolean {
  const mode = settings.read({ resource: document }).values[CONFIG.EXPORT_THEME] as 'light' | 'dark' | 'preview';
  if (mode === 'dark') {
    return true;
  }
  if (mode === 'preview') {
    return isDark(settings.read().values[CONFIG.THEME] as 'auto' | 'light' | 'dark');
  }
  return false;
}
