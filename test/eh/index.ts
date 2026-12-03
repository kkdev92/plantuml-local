/**
 * The extension, in a real VS Code.
 *
 * The other tests run against a stand-in for `vscode`
 * (test/integration/helpers/vscode-stub.ts), which is only as right as its
 * reading of VS Code. This loads the built extension into a real one and
 * goes through what a user does first: it starts, a diagram of a Markdown
 * file is drawn, the preview of a PlantUML file opens, and a diagram is
 * exported. test/eh/run.mjs launches it.
 *
 * Nothing here answers a prompt: a dialog would hold VS Code until the run
 * is stopped.
 */

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as vscode from 'vscode';

const EXTENSION_ID = 'kkdev92.plantuml-local';

/** How long a drawing may take, in milliseconds: the first one loads the engine. */
const DRAWN_WITHIN = 90_000;

const DIAGRAM = ['@startuml', 'Alice -> Bob: hello', '@enduml'].join('\n');

/** The folder VS Code was opened on, which test/eh/run.mjs made empty. */
function folder(): string {
  const first = vscode.workspace.workspaceFolders?.[0];
  assert.ok(first !== undefined, 'VS Code has no folder open');
  return first.uri.fsPath;
}

/** Writes a file of the folder and shows it in an editor. */
async function show(name: string, text: string): Promise<vscode.TextEditor> {
  const path = join(folder(), name);
  await writeFile(path, text);
  return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(path)), vscode.ViewColumn.One);
}

/** What `look` comes to once it is no longer undefined; fails when it stays so. */
async function until<T>(what: string, look: () => Promise<T | undefined> | T | undefined, within = DRAWN_WITHIN): Promise<T> {
  const deadline = Date.now() + within;
  for (;;) {
    const found = await look();
    if (found !== undefined) {
      return found;
    }
    if (Date.now() > deadline) {
      assert.fail(`${what} did not come within ${String(within / 1000)} s`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The tab of the preview of a PlantUML file, when one is open. */
function previewTab(): vscode.Tab | undefined {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .find((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('plantumlLocal.viewer'));
}

interface Case {
  readonly name: string;
  run(): Promise<void>;
}

const cases: readonly Case[] = [
  {
    name: 'starts, and registers every command its manifest declares',
    async run() {
      const extension = vscode.extensions.getExtension(EXTENSION_ID);
      assert.ok(extension !== undefined, `${EXTENSION_ID} is not among the extensions`);
      await extension.activate();
      assert.equal(extension.isActive, true);
      const manifest = extension.packageJSON as { contributes: { commands: { command: string }[] } };
      const registered = new Set(await vscode.commands.getCommands(true));
      const missing = manifest.contributes.commands.map((each) => each.command).filter((id) => !registered.has(id));
      assert.deepEqual(missing, []);
    },
  },
  {
    name: 'draws a diagram of a Markdown file, as its preview renders it',
    async run() {
      const editor = await show('smoke.md', ['# Smoke', '', '```plantuml', DIAGRAM, '```', ''].join('\n'));
      // What the Markdown preview renders with. The first rendering asks for
      // the drawing and holds its place; a later one has it.
      const html = await until('the drawing in the rendered Markdown', async () => {
        const rendered = await vscode.commands.executeCommand<string>('markdown.api.render', editor.document);
        const failed = rendered.indexOf('plantuml-error');
        assert.ok(failed === -1, `the diagram was not drawn: ${rendered.slice(failed, failed + 400)}`);
        return rendered.includes('plantuml-diagram--') ? rendered : undefined;
      });
      assert.match(html, /<svg[\s\S]*Alice[\s\S]*<\/svg>/);
    },
  },
  {
    name: 'opens the preview of a PlantUML file',
    async run() {
      await show('smoke.puml', `${DIAGRAM}\n`);
      await vscode.commands.executeCommand('plantumlLocal.openPreviewToSide');
      // What its page shows cannot be read from here: the tab is the panel's.
      const tab = await until('the tab of the preview', previewTab, 30_000);
      assert.match(tab.label, /smoke\.puml/);
    },
  },
  {
    name: 'exports a diagram as SVG',
    async run() {
      // The diagram of a PlantUML file goes by the file's name, so the export
      // asks for none.
      const editor = await show('export.puml', `${DIAGRAM}\n`);
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      // Not awaited: the command ends when the notification of the export is
      // closed, which nothing here does.
      let failure: unknown;
      vscode.commands.executeCommand('plantumlLocal.exportSvg').then(undefined, (error: unknown) => {
        failure = error ?? new Error('the command was rejected');
      });
      const svg = await until('images/export.svg', async () => {
        assert.ok(failure === undefined, `the command failed: ${String(failure)}`);
        return readFile(join(folder(), 'images', 'export.svg'), 'utf8').catch(() => undefined);
      });
      assert.match(svg, /<svg[\s\S]*Alice[\s\S]*<\/svg>/);
    },
  },
];

/** What VS Code runs, once it has started with the extension (the `extensionTestsPath` of test/eh/run.mjs). */
export async function run(): Promise<void> {
  const failures: string[] = [];
  for (const each of cases) {
    try {
      await each.run();
      process.stdout.write(`  ok    ${each.name}\n`);
    } catch (error) {
      failures.push(`${each.name}: ${error instanceof Error ? error.message : String(error)}`);
      process.stdout.write(`  FAIL  ${each.name}\n`);
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
  if (failures.length > 0) {
    throw new Error(`${String(failures.length)} of ${String(cases.length)} failed in VS Code ${vscode.version}:\n  - ${failures.join('\n  - ')}`);
  }
  process.stdout.write(`PlantUML Local works in VS Code ${vscode.version} (${String(cases.length)} cases)\n`);
}
