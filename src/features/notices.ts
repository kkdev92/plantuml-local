/** The notifications the commands show: their buttons, and what the buttons open. */

import type { OperationContext } from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { EXTENSION_ID, EXTENSION_NAME, PACKAGE_ID } from '../core/constants';
import { plainText } from '../core/messages';

/** A button on a notification, and what it does. */
export interface NoticeAction {
  title: string;
  run(): Promise<unknown>;
}

/**
 * Shows a notification with buttons. VS Code shows a notification without
 * buttons on a single line, so a message longer than that comes with one: a
 * way on from what it says.
 */
export async function notifyWith(
  context: OperationContext,
  severity: 'info' | 'warn' | 'error',
  message: string,
  actions: readonly NoticeAction[]
): Promise<void> {
  const choice = await context.notify[severity](plainText(message), {
    actions: actions.map((action, index) => ({ title: action.title, value: index })),
  });
  if (choice !== undefined) {
    await actions[choice]?.run();
  }
}

/** A button that opens the Settings editor at this extension's setting `key`. */
export function settingsButton(context: OperationContext, key: string): NoticeAction {
  return {
    title: context.l10n.t('Open Settings'),
    run: () => context.commands.execute('workbench.action.openSettings', `@id:${EXTENSION_ID}.${key}`),
  };
}

/**
 * A button that selects `uri` in the Explorer view. With `orFolder`, a file
 * that may not be there: the folder it would be in is selected instead.
 */
export function explorerButton(context: OperationContext, uri: vscode.Uri, orFolder = false): NoticeAction {
  return {
    title: context.l10n.t('Show in Explorer'),
    run: async (): Promise<void> => {
      const there =
        !orFolder ||
        (await Promise.resolve(vscode.workspace.fs.stat(uri)).then(
          () => true,
          () => false
        ));
      await context.commands.execute('revealInExplorer', there ? uri : vscode.Uri.joinPath(uri, '..'));
    },
  };
}

/** A button that shows the Problems panel, where the diagnostics say what is wrong in a diagram. */
export function problemsButton(context: OperationContext): NoticeAction {
  return {
    title: context.l10n.t('Show Problems'),
    run: () => context.commands.execute('workbench.actions.view.problems'),
  };
}

/** A button that shows the extension's output channel. */
export function outputButton(context: OperationContext): NoticeAction {
  return { title: context.l10n.t('Show Output'), run: () => showOutput(context) };
}

/**
 * Says that exporting needs a trusted workspace, with VS Code's own way of
 * granting it.
 */
export async function refuseUntrusted(context: OperationContext): Promise<void> {
  await notifyWith(
    context,
    'warn',
    context.l10n.t('Export is unavailable in Restricted Mode. Trust this workspace to export diagrams. You can still use the preview.'),
    [{ title: context.l10n.t('Manage Workspace Trust'), run: (): Promise<unknown> => context.commands.execute('workbench.trust.manage') }]
  );
}

/**
 * Shows the PlantUML Local output channel. The kit owns the channel, so it
 * is shown through the command VS Code gives each channel, named after the
 * channel's id: the extension's id and the name of the channel's log file.
 * That id is an internal detail of VS Code, so the list of channels stands in
 * if it ever changes.
 */
async function showOutput(context: OperationContext): Promise<void> {
  try {
    await context.commands.execute(`workbench.action.output.show.${PACKAGE_ID}.${EXTENSION_NAME}.log`);
  } catch {
    await context.commands.execute('workbench.action.showOutputChannels');
  }
}
