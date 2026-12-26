import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { context, makeEditor, recordOf, vscodeStub, waitFor } from './helpers/extension-harness';
import type { TextEditorStub, TreeItemStub, TreeViewHandle, VscodeStub } from './helpers/vscode-stub';

describe('diagram dependencies (dist)', () => {
  const DOCUMENT = [
    '# Dependencies',
    '',
    '```plantuml deps',
    '@startuml',
    '!include common.puml',
    '!theme mine from themes',
    '!$name = "dyn"',
    '!include $name.iuml',
    '!include gone.puml',
    '!include after.puml',
    'Alice -> Bob',
    '@enduml',
    '```',
    '',
    '```plantuml link',
    '@startuml',
    '!include linked/secret.puml',
    '@enduml',
    '```',
    '',
    '```plantuml outside',
    '@startuml',
    '!include ../../outside/secret.puml',
    '@enduml',
    '```',
    '',
    '```plantuml library',
    '@startuml',
    '!include <C4/C4_Context>',
    'Person(a, "A")',
    '@enduml',
    '```',
  ];
  const SHARED = ['!include parts/inner.puml', 'Alice -> Bob : fromShared'];
  let base = '';
  let root = '';
  let folderOf: VscodeStub['workspace']['getWorkspaceFolder'] = () => undefined;
  let parse: VscodeStub['Uri']['parse'] = (value) => vscodeStub.Uri.file(value);
  const pathOf = (name: string): string => join(root, ...name.split('/'));
  const uriOf = (name: string): string => vscodeStub.Uri.file(pathOf(name)).toString();
  /** An editor of a document in the workspace folder on disk, its path as the platform writes it. */
  const onDisk = (name: string, lines: readonly string[], line = 0, languageId = 'markdown'): TextEditorStub => {
    const editor = makeEditor(uriOf(name), lines.join('\n'), line, { languageId });
    return { ...editor, document: { ...editor.document, uri: { ...editor.document.uri, fsPath: pathOf(name) } } };
  };
  const view = (): TreeViewHandle => {
    const handle = vscodeStub._test.treeViews.get('plantumlLocal.dependencies');
    if (handle === undefined) {
      throw new Error('the view was not created');
    }
    return handle;
  };
  /** The items under `element` as the view shows them: label and description, with the items under each. */
  async function shown(element?: unknown): Promise<unknown[]> {
    const { provider } = view();
    return Promise.all(
      (await provider.getChildren(element)).map(async (child) => {
        const { label, description } = await provider.getTreeItem(child);
        const said = description === undefined || description === '' ? label : `${label} — ${description}`;
        const under = await shown(child);
        return under.length === 0 ? said : [said, under];
      })
    );
  }
  /** The view, once each diagram of the active editor has a drawing of it as it is. */
  async function drawn(): Promise<unknown[]> {
    let tree: unknown[] = [];
    for (let waited = 0; waited < 30_000; waited += 100) {
      tree = await shown();
      if (!/drawing…|changed since drawn/.test(JSON.stringify(tree))) {
        return tree;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`not drawn: ${JSON.stringify(tree)}`);
  }
  /** The item reached from the top through the items labelled `labels`. */
  async function itemAt(...labels: string[]): Promise<{ element: unknown; item: TreeItemStub }> {
    const { provider } = view();
    let found: { element: unknown; item: TreeItemStub } | undefined;
    for (const label of labels) {
      const children = await provider.getChildren(found?.element);
      const items = await Promise.all(children.map(async (element) => ({ element, item: await provider.getTreeItem(element) })));
      found = items.find((entry) => entry.item.label === label);
      if (found === undefined) {
        throw new Error(`no ${label} among ${items.map((entry) => entry.item.label).join(', ')}`);
      }
    }
    if (found === undefined) {
      throw new Error('no item named');
    }
    return found;
  }
  const run = (id: string, ...args: unknown[]): Promise<unknown> =>
    Promise.resolve(vscodeStub._test.registeredCommands.get(id)?.(...args));
  /** Makes `editor` the active one, and waits for the view to say that it changed, as the editor does before it asks again. */
  async function activate(editor: TextEditorStub): Promise<void> {
    const changed = new Promise<void>((resolve) => {
      const listening = view().provider.onDidChangeTreeData?.(() => {
        listening?.dispose();
        resolve();
      });
    });
    vscodeStub._test.setActiveEditor(editor);
    await changed;
  }
  /** Runs `body` with `editors` open, the first one active, and the view shown; then puts all back. */
  async function withView(editors: readonly TextEditorStub[], body: () => Promise<void>): Promise<void> {
    for (const editor of editors) {
      vscodeStub._test.openDocument(editor.document);
    }
    vscodeStub._test.setActiveEditor(editors[0]);
    view().setVisible(true);
    try {
      await body();
    } finally {
      view().setVisible(false);
      vscodeStub._test.setActiveEditor(undefined);
      for (const editor of editors) {
        vscodeStub._test.closeDocument(editor.document);
      }
    }
  }

  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-dependencies-')));
    root = join(base, 'ws');
    await mkdir(pathOf('docs'), { recursive: true });
    await mkdir(pathOf('shared/parts'), { recursive: true });
    await mkdir(pathOf('shared/themes'), { recursive: true });
    await mkdir(join(base, 'outside'), { recursive: true });
    // The same name at the top of the folder, where the diagram does not look.
    await writeFile(pathOf('common.puml'), 'Alice -> Bob : fromTop\n');
    await writeFile(pathOf('shared/common.puml'), `${SHARED.join('\n')}\n`);
    await writeFile(pathOf('shared/parts/inner.puml'), '!include ../common.puml\nCarol -> Dave : fromInner\n');
    await writeFile(pathOf('shared/themes/puml-theme-mine.puml'), '!include skin.iuml\n');
    await writeFile(pathOf('shared/skin.iuml'), 'skinparam shadowing false\n');
    await writeFile(pathOf('docs/dyn.iuml'), 'Eve -> Frank : fromDyn\n');
    await writeFile(join(base, 'outside', 'secret.puml'), 'Mallory -> Bob : secret\n');
    await symlink(join(base, 'outside'), pathOf('docs/linked'), 'junction');
    // The stub's folder, /c, is on no disk: this one is, so that its includes are read.
    folderOf = vscodeStub.workspace.getWorkspaceFolder;
    const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
    const under = `${vscodeStub.Uri.file(root).toString()}/`;
    vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
    // A drawing takes the path of its document from the document's URI, as the platform writes it.
    parse = vscodeStub.Uri.parse;
    vscodeStub.Uri.parse = (value) =>
      value.startsWith(under) ? { ...parse(value), fsPath: pathOf(value.slice(under.length)) } : parse(value);
    vscodeStub._test.setConfiguration('includePaths', ['shared']);
  });

  afterAll(async () => {
    vscodeStub._test.setConfiguration('includePaths', undefined);
    vscodeStub.Uri.parse = parse;
    vscodeStub.workspace.getWorkspaceFolder = folderOf;
    await rm(base, { recursive: true, force: true });
  });

  it('lists what each diagram asked for under the file that asked, apart from its include lines no request matches', async () => {
    await withView([onDisk('docs/doc.md', DOCUMENT)], async () => {
      expect(await drawn()).toEqual([
        [
          'deps',
          [
            [
              'common.puml — !include · read · line 5',
              [['parts/inner.puml — !include · read', ['../common.puml — !include · read · in a cycle']]],
            ],
            'themes/puml-theme-mine.puml — !theme · read · line 6',
            // Written in the theme: asked for as the diagram asks, by none of its lines.
            'skin.iuml — !include · read',
            'dyn.iuml — !include · read',
            'gone.puml — !include · not found · line 9',
            [
              'Other include lines — 2',
              [
                '$name.iuml — !include · path worked out when drawn · line 8',
                // After the file not found, where the drawing stopped.
                'after.puml — !include · not asked for when drawn · line 10',
              ],
            ],
          ],
        ],
        ['link', ['linked/secret.puml — !include · refused · line 17']],
        ['outside', ['../../outside/secret.puml — !include · outside the folder · line 23']],
        ['library', [['Bundled libraries — 2', ['C4/C4_Context.puml', 'C4/C4.puml']]]],
      ]);

      const tooltip = async (...labels: string[]): Promise<unknown> => (await itemAt(...labels)).item.tooltip;
      // Read from the folder of the setting once not found next to the document, not from the top of the folder.
      expect(await tooltip('deps', 'common.puml')).toBe(
        [
          'common.puml',
          '!include · read · line 5',
          'Asked for by the diagram.',
          `Read ${pathOf('shared/common.puml')}.`,
          `Looked at: ${pathOf('docs/common.puml')}`,
        ].join('\n')
      );
      expect(await tooltip('deps', 'common.puml', 'parts/inner.puml')).toBe(
        [
          'parts/inner.puml',
          '!include · read',
          `Asked for by ${pathOf('shared/common.puml')}.`,
          `Read ${pathOf('shared/parts/inner.puml')}.`,
        ].join('\n')
      );
      expect(await tooltip('deps', 'skin.iuml')).toBe(
        [
          'skin.iuml',
          '!include · read',
          'Asked for by the diagram.',
          `Read ${pathOf('shared/skin.iuml')}.`,
          `Looked at: ${pathOf('docs/skin.iuml')}`,
          'No line of the diagram asks for it as written, so the line that asked is not known.',
        ].join('\n')
      );
      expect(await tooltip('deps', 'gone.puml')).toBe(
        [
          'gone.puml',
          '!include · not found · line 9',
          'Asked for by the diagram.',
          'not found: File not found relative to the file containing this directive or in the plantumlLocal.includePaths folders.',
          `Looked at: ${pathOf('docs/gone.puml')}`,
          `Looked at: ${pathOf('shared/gone.puml')}`,
        ].join('\n')
      );
      expect(await tooltip('link', 'linked/secret.puml')).toBe(
        [
          'linked/secret.puml',
          '!include · refused · line 17',
          'Asked for by the diagram.',
          'refused: Files accessed through symbolic links or junctions cannot be included. Use a path within the workspace folder that does not pass through either.',
          `Looked at: ${pathOf('docs/linked/secret.puml')}`,
        ].join('\n')
      );
      expect(await tooltip('outside', '../../outside/secret.puml')).toBe(
        [
          '../../outside/secret.puml',
          '!include · outside the folder · line 23',
          'Asked for by the diagram.',
          "outside the folder: The path is outside the document's workspace folder. Move the file into that folder or correct the path.",
        ].join('\n')
      );
      // What was read was given to the engine; it is not said to be used.
      expect(await tooltip('deps')).toBe(
        [
          'deps',
          'What its last drawing asked for, and its include lines that no request matches. A file read was given to the engine, which may skip it or use only part of it.',
        ].join('\n')
      );
    });
  });

  it('does not navigate to the old include line after the same file was reopened', async () => {
    const editor = onDisk('docs/doc.md', DOCUMENT);
    await withView([editor], async () => {
      await drawn();
      const item = (await itemAt('deps', 'skin.iuml')).element;
      const reopened = onDisk('docs/doc.md', ['# replacement']);
      expect(reopened.document.version).toBe(editor.document.version);
      const shown = vscodeStub._test.shownDocuments.length;
      const infos = vscodeStub._test.notifications.info.length;
      const open = vscodeStub.workspace.openTextDocument;
      vscodeStub.workspace.openTextDocument = () => Promise.resolve(reopened.document);
      try {
        await run('plantumlLocal.goToIncludeLine', item);
      } finally {
        vscodeStub.workspace.openTextDocument = open;
      }
      expect(vscodeStub._test.shownDocuments).toHaveLength(shown);
      expect(vscodeStub._test.notifications.info.slice(infos).join(' ')).toContain('The document has changed.');
    });
  });

  it('opens a file read once found again where a drawing reads it, and goes to the line that asked', async () => {
    await withView([onDisk('docs/doc.md', DOCUMENT), onDisk('shared/common.puml', SHARED, 0, 'plantuml')], async () => {
      await drawn();
      const calls = vscodeStub._test.commandCalls.length;
      await run('plantumlLocal.openDependency', (await itemAt('deps', 'common.puml')).element);
      expect(
        vscodeStub._test.commandCalls
          .slice(calls)
          .filter(({ id }) => id === 'vscode.open')
          .map(({ args }) => String(args[0]))
      ).toEqual([uriOf('shared/common.puml')]);

      // Asked for by a file: the line of that file written as it asked.
      await run('plantumlLocal.goToIncludeLine', (await itemAt('deps', 'common.puml', 'parts/inner.puml')).element);
      expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: uriOf('shared/common.puml'), line: 0 });

      // Asked for from the theme: to the diagram, saying that the line is not known.
      const infos = vscodeStub._test.notifications.info.length;
      await run('plantumlLocal.goToIncludeLine', (await itemAt('deps', 'skin.iuml')).element);
      expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: uriOf('docs/doc.md'), line: 3 });

      // Gone since it was read: not opened.
      const dyn = await itemAt('deps', 'dyn.iuml');
      await rm(pathOf('docs/dyn.iuml'));
      try {
        await run('plantumlLocal.openDependency', dyn.element);
      } finally {
        await writeFile(pathOf('docs/dyn.iuml'), 'Eve -> Frank : fromDyn\n');
      }
      expect(vscodeStub._test.notifications.info.slice(infos)).toEqual([
        'The line that asked for skin.iuml is not known.',
        'dyn.iuml was not opened: it is no longer there.',
      ]);
      expect(
        vscodeStub._test.commandCalls
          .slice(calls)
          .filter(({ id }) => id === 'vscode.open')
          .map(({ args }) => String(args[0]))
      ).toEqual([uriOf('shared/common.puml')]);

      // Only an item the view made acts.
      const shownBefore = vscodeStub._test.shownDocuments.length;
      await run('plantumlLocal.goToIncludeLine', { type: 'request', node: { request: { from: null }, lines: [0] } });
      expect(vscodeStub._test.shownDocuments).toHaveLength(shownBefore);
    });
  });

  it('reads no file in Restricted Mode, and opens none a drawing read before', async () => {
    await withView([onDisk('docs/doc.md', DOCUMENT)], async () => {
      await drawn();
      const common = await itemAt('deps', 'common.puml');
      const restricted = onDisk('docs/restricted.md', ['```plantuml r', '@startuml', '!include common.puml', '@enduml', '```']);
      vscodeStub.workspace.isTrusted = false;
      try {
        const infos = vscodeStub._test.notifications.info.length;
        const calls = vscodeStub._test.commandCalls.length;
        await run('plantumlLocal.openDependency', common.element);
        expect(vscodeStub._test.notifications.info.slice(infos)).toEqual([
          'common.puml was not opened: files are not read for this document now.',
        ]);
        expect(vscodeStub._test.commandCalls.slice(calls).filter(({ id }) => id === 'vscode.open')).toEqual([]);

        vscodeStub._test.openDocument(restricted.document);
        await activate(restricted);
        expect(await drawn()).toEqual([['r', ['common.puml — !include · not read · line 3']]]);
        expect((await itemAt('r', 'common.puml')).item.tooltip).toBe(
          [
            'common.puml',
            '!include · not read · line 3',
            'Asked for by the diagram.',
            'not read: Local includes are unavailable in Restricted Mode. Trust this workspace to include files.',
          ].join('\n')
        );
      } finally {
        vscodeStub.workspace.isTrusted = true;
        vscodeStub._test.closeDocument(restricted.document);
      }
    });
  });

  it('lists the diagrams of open documents whose drawings read the active file, and goes to them', async () => {
    const shared = onDisk('shared/common.puml', SHARED, 0, 'plantuml');
    await withView([onDisk('docs/doc.md', DOCUMENT), shared], async () => {
      await drawn();
      await activate(shared);
      expect(await drawn()).toEqual([['Diagrams that read this file — in open documents', [`deps — ${uriOf('docs/doc.md')}`]]]);
      await run('plantumlLocal.openDependency', (await itemAt('Diagrams that read this file', 'deps')).element);
      expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: uriOf('docs/doc.md'), line: 3 });
    });
  });

  it('shows the view with the diagram at the cursor selected', async () => {
    const editor = onDisk('docs/doc.md', DOCUMENT, 16);
    vscodeStub._test.openDocument(editor.document);
    vscodeStub._test.setActiveEditor(editor);
    try {
      const calls = vscodeStub._test.commandCalls.length;
      await run('plantumlLocal.showDependencies');
      expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).toContain('plantumlLocal.dependencies.focus');
      expect((await view().provider.getTreeItem(view().revealed.at(-1))).label).toBe('link');
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(editor.document);
    }
  });

  describe('a folder export whose included file is saved as it draws', () => {
    const BEFORE = 'Alice -> Bob : before\n';
    const block = (name: string): string => ['```plantuml ' + name, '@startuml', '!include part.iuml', '@enduml', '```'].join('\n');
    const outputsIn = (folder: string): string[] => [uriOf(`${folder}/images/first.svg`), uriOf(`${folder}/images/second.svg`)];

    /**
     * Exports `folder`, whose two documents include part.iuml: the file is
     * saved with other text as the second document is about to be drawn,
     * and, when `back`, saved as it was once the export looks at the files
     * it is to write.
     */
    const exportWhileSaved = async (folder: string, back: boolean): Promise<void> => {
      const part = pathOf(`${folder}/part.iuml`);
      await mkdir(pathOf(folder), { recursive: true });
      await writeFile(part, BEFORE);
      const documents = [uriOf(`${folder}/a.md`), uriOf(`${folder}/b.md`)];
      vscodeStub._test.writtenFiles.set(documents[0]!, block('first'));
      vscodeStub._test.writtenFiles.set(documents[1]!, block('second'));
      const withProgress = vscodeStub.window.withProgress;
      vscodeStub.window.withProgress = (options, task) =>
        withProgress(options, (progress, token) =>
          task(
            {
              report: (value) => {
                if (JSON.stringify(value).includes('(2/2)')) {
                  writeFileSync(part, 'Alice -> Bob : after\n');
                }
                progress.report(value);
              },
            },
            token
          )
        );
      const stat = vscodeStub.workspace.fs.stat;
      vscodeStub.workspace.fs.stat = (uri) => {
        if (back && outputsIn(folder).includes(uri.toString())) {
          writeFileSync(part, BEFORE);
        }
        return stat(uri);
      };
      vscodeStub._test.messageReply = 'Export';
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportFolderSvg')?.(vscodeStub.Uri.parse(uriOf(folder)));
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub.window.withProgress = withProgress;
        vscodeStub.workspace.fs.stat = stat;
        for (const document of documents) {
          vscodeStub._test.writtenFiles.delete(document);
        }
      }
    };

    it('draws every document from the same read of the file', async () => {
      await exportWhileSaved('docs/together', true);

      const outputs = outputsIn('docs/together');
      for (const output of outputs) {
        expect(vscodeStub._test.writtenFiles.get(output), output).toContain('before');
      }
      // Recorded as read: once, by the same SHA-256.
      const files = outputs.map((output) => recordOf(output)?.input?.resources.files);
      expect(files[0]).toEqual([
        { file: pathOf('docs/together/part.iuml'), sha256: createHash('sha256').update(BEFORE).digest('hex'), origin: 'disk' },
      ]);
      expect(files[1]).toEqual(files[0]);
    });

    it('writes none of the drawings once the file is otherwise, and says why', async () => {
      const logsBefore = vscodeStub._test.logs.length;

      await exportWhileSaved('docs/apart', false);

      // The second document was drawn from the first read too, or it would be written.
      for (const output of outputsIn('docs/apart')) {
        expect(vscodeStub._test.writtenFiles.has(output), output).toBe(false);
        expect(recordOf(output), output).toBeUndefined();
      }
      expect(readFileSync(pathOf('docs/apart/part.iuml'), 'utf8')).toBe('Alice -> Bob : after\n');
      expect(vscodeStub._test.notifications.warn.at(-1)).toBe(
        'Diagrams that could not be exported: 2. See the Output panel for the reasons.'
      );
      const reasons = vscodeStub._test.logs.slice(logsBefore).filter((line) => line.includes('Could not export'));
      expect(reasons).toHaveLength(2);
      for (const reason of reasons) {
        expect(reason).toMatch(/What the diagram was drawn from changed during export, so it was not written: .*part\.iuml\. Export again\./);
      }
    });
  });

  describe('an export whose included file is saved while it asks about replacing the image', () => {
    /**
     * Exports the block of `lines` at `folder`/doc.md, named `name` when the
     * block has none, over an image drawn by hand: part.iuml is saved with
     * `saved` while the export asks, and the question is answered Overwrite.
     */
    const exportOver = async (folder: string, lines: readonly string[], saved: string, name?: string): Promise<void> => {
      const part = pathOf(`${folder}/part.iuml`);
      const warn = vscodeStub.window.showWarningMessage;
      vscodeStub.window.showWarningMessage = async (...args) => {
        writeFileSync(part, saved);
        return warn(...args);
      };
      vscodeStub._test.setActiveEditor(onDisk(`${folder}/doc.md`, lines, 2));
      vscodeStub._test.messageReply = 'Overwrite';
      vscodeStub._test.inputBoxReply = name ?? null;
      try {
        await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      } finally {
        vscodeStub._test.inputBoxReply = null;
        vscodeStub._test.messageReply = null;
        vscodeStub._test.setActiveEditor(undefined);
        vscodeStub.window.showWarningMessage = warn;
      }
    };
    const STALE = /^Could not export the diagram: What the diagram was drawn from changed during export, so it was not written: .*part\.iuml\. Export again\.$/;

    it('writes the diagram once exported again, not before', async () => {
      await mkdir(pathOf('docs/asked'), { recursive: true });
      await writeFile(pathOf('docs/asked/part.iuml'), 'Alice -> Bob : before\n');
      const target = uriOf('docs/asked/images/orders.svg');
      vscodeStub._test.writtenFiles.set(target, '<svg>drawn by hand</svg>');
      const lines = ['```plantuml orders', '@startuml', '!include part.iuml', '@enduml', '```'];

      await exportOver('docs/asked', lines, 'Alice -> Bob : after\n');
      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>drawn by hand</svg>');
      expect(recordOf(target)).toBeUndefined();
      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(STALE);

      // Drawn from the file as it is now, and saved the same while it asks.
      await exportOver('docs/asked', lines, 'Alice -> Bob : after\n');
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('after');
      expect(recordOf(target)).toBeDefined();
    });

    it('looks again at an included file open with changes not saved as the editor has it, as it was drawn', async () => {
      await mkdir(pathOf('docs/open'), { recursive: true });
      await writeFile(pathOf('docs/open/part.iuml'), 'Alice -> Bob : saved\n');
      const target = uriOf('docs/open/images/orders.svg');
      vscodeStub._test.writtenFiles.set(target, '<svg>drawn by hand</svg>');
      const open = onDisk('docs/open/part.iuml', ['Alice -> Bob : unsaved'], 0, 'plantuml').document;
      vscodeStub._test.openDocument(open);
      try {
        await exportOver('docs/open', ['```plantuml orders', '@startuml', '!include part.iuml', '@enduml', '```'], 'Alice -> Bob : saved\n');
      } finally {
        vscodeStub._test.closeDocument(open);
      }

      expect(vscodeStub._test.writtenFiles.get(target)).toContain('unsaved');
      expect(recordOf(target)?.input?.resources.files).toEqual([
        {
          file: pathOf('docs/open/part.iuml'),
          sha256: createHash('sha256').update('Alice -> Bob : unsaved').digest('hex'),
          origin: 'editor',
        },
      ]);
    });

    it('looks again at the includes of a diagram exported under a name asked for', async () => {
      await mkdir(pathOf('docs/unnamed'), { recursive: true });
      await writeFile(pathOf('docs/unnamed/part.iuml'), 'Alice -> Bob : before\n');
      const target = uriOf('docs/unnamed/images/billing.svg');
      vscodeStub._test.writtenFiles.set(target, '<svg>drawn by hand</svg>');

      await exportOver('docs/unnamed', ['```plantuml', '@startuml', '!include part.iuml', '@enduml', '```'], 'Alice -> Bob : after\n', 'billing');

      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>drawn by hand</svg>');
      expect(vscodeStub._test.notifications.error.at(-1)).toMatch(STALE);
    });
  });

  describe('checking the images exported from a document that includes files', () => {
    /** Checks the images exported from the document of the active editor: the line it wrote of the last, without the fields the logger adds. */
    const checked = async (): Promise<string | undefined> => {
      const logs = vscodeStub._test.logs.length;
      await vscodeStub._test.registeredCommands.get('plantumlLocal.checkExportFreshness')?.();
      return vscodeStub._test.logs.slice(logs).at(-1)?.replace(/ \{"application":.*\}$/, '');
    };
    /** Exports `folder`/doc.md, whose diagram includes `include`, as SVG, leaving its editor the active one. */
    const exported = async (folder: string, include: string): Promise<void> => {
      vscodeStub._test.setActiveEditor(onDisk(`${folder}/doc.md`, ['```plantuml orders', '@startuml', `!include ${include}`, '@enduml', '```'], 1));
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      expect(recordOf(uriOf(`${folder}/images/orders.svg`))?.input?.resources.files).toHaveLength(1);
    };
    const row = (state: string): RegExp => new RegExp(`^info: orders as SVG, .*images/orders\\.svg: ${state}$`);

    it('finds an image out of date once a file it includes changed, not saved again the same, and checks one open as the editor has it', async () => {
      const part = pathOf('docs/fresh-part/part.iuml');
      await mkdir(pathOf('docs/fresh-part'), { recursive: true });
      await writeFile(part, 'Alice -> Bob : before\n');
      await exported('docs/fresh-part', 'part.iuml');

      await writeFile(part, 'Alice -> Bob : before\n');
      expect(await checked()).toMatch(row('Recorded inputs and output match\\.'));
      await writeFile(part, 'Alice -> Bob : after\n');
      expect(await checked()).toMatch(row('Out of date\\. An included file changed: .*part\\.iuml\\.'));

      // Open with unsaved changes that put it back as it was drawn.
      const open = Object.assign(onDisk('docs/fresh-part/part.iuml', ['Alice -> Bob : before', ''], 0, 'plantuml').document, { isDirty: true });
      vscodeStub._test.openDocument(open);
      try {
        expect(await checked()).toMatch(row('Recorded inputs and output match\\. Checked against the unsaved changes of files it includes\\.'));
      } finally {
        vscodeStub._test.closeDocument(open);
      }
    });

    it('finds an image out of date once an include is found where it is looked for first', async () => {
      await mkdir(pathOf('docs/fresh-found'), { recursive: true });
      await writeFile(pathOf('shared/fresh-found.iuml'), 'Alice -> Bob : shared\n');
      await exported('docs/fresh-found', 'fresh-found.iuml');
      expect(await checked()).toMatch(row('Recorded inputs and output match\\.'));

      // Beside the document, where it is looked for before the include paths.
      await writeFile(pathOf('docs/fresh-found/fresh-found.iuml'), 'Alice -> Bob : beside\n');

      expect(await checked()).toMatch(row('Out of date\\. An include is found elsewhere now, or not at all: fresh-found\\.iuml\\.'));
    });

    it('cannot tell an image drawn from a file it includes that reads the time, and names the file', async () => {
      await mkdir(pathOf('docs/fresh-dated'), { recursive: true });
      await writeFile(pathOf('docs/fresh-dated/part.iuml'), 'Alice -> Bob : %date()\n');
      await exported('docs/fresh-dated', 'part.iuml');

      expect(await checked()).toMatch(
        row(
          'Cannot be determined\\. It uses %date\\(\\) in .*part\\.iuml, which can draw it differently each time\\. ' +
            'What it was drawn from is what it would be drawn from now\\.'
        )
      );
    });
  });

  it('with onSave, draws a PlantUML file again once a file it includes is saved, or its edits are undone, not as it is edited', async () => {
    const folder = uriOf('docs/viewed');
    await mkdir(pathOf('docs/viewed'), { recursive: true });
    await writeFile(pathOf('docs/viewed/part.iuml'), 'Alice -> Bob : before\n');
    const flow = onDisk('docs/viewed/flow.puml', ['@startuml', '!include part.iuml', '@enduml'], 1, 'plantuml');
    const part = onDisk('docs/viewed/part.iuml', ['Alice -> Bob : before', ''], 0, 'plantuml').document;
    vscodeStub._test.openDocument(flow.document);
    vscodeStub._test.openDocument(part);
    vscodeStub._test.setActiveEditor(flow);
    vscodeStub._test.setConfiguration('preview.updateMode', 'onSave', folder);
    const before = vscodeStub._test.webviewPanels.length;
    await vscodeStub._test.registeredCommands.get('plantumlLocal.openPreview')?.();
    const panel = vscodeStub._test.webviewPanels[before]!;
    const posted = (type: string): { svg?: string; text?: string }[] =>
      (panel.webview.posted as { type: string; svg?: string; text?: string }[]).filter((message) => message.type === type);
    const status = (): string | undefined => posted('status').at(-1)?.text;
    panel.receive({ type: 'ready' });
    try {
      expect(await waitFor(() => posted('render').at(-1)?.svg?.includes('before') === true)).toBe(true);
      const drawn = posted('render').length;

      part.setText('Alice -> Bob : edited\n');
      vscodeStub._test.changeDocument(part);
      expect(await waitFor(() => status() === 'Preview is out of date. Save the file to refresh it.')).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(posted('render')).toHaveLength(drawn);

      part.setText('Alice -> Bob : before\n');
      vscodeStub._test.changeDocument(part, [{}], false);
      expect(await waitFor(() => posted('render').length > drawn && status() === '')).toBe(true);

      part.setText('Alice -> Bob : edited\n');
      vscodeStub._test.changeDocument(part);
      await writeFile(pathOf('docs/viewed/part.iuml'), 'Alice -> Bob : edited\n');
      vscodeStub._test.saveDocument(part);
      expect(await waitFor(() => posted('render').at(-1)?.svg?.includes('edited') === true)).toBe(true);
    } finally {
      vscodeStub._test.setConfiguration('preview.updateMode', undefined, folder);
      vscodeStub._test.closeDocument(part);
      vscodeStub._test.closeDocument(flow.document);
      panel.dispose();
    }
  });

  it('draws a PlantUML file again once a folder with a file it includes is renamed, and renamed back', async () => {
    await mkdir(pathOf('docs/moved/parts/deep'), { recursive: true });
    await writeFile(pathOf('docs/moved/parts/deep/part.iuml'), 'Alice -> Bob : before\n');
    const flow = onDisk('docs/moved/flow.puml', ['@startuml', '!include parts/deep/part.iuml', '@enduml'], 1, 'plantuml');
    /** Tells the watchers that see it of a change on disk, as VS Code does: those of the folder itself and of the one it is in. */
    const tell = (kind: 'create' | 'delete', name: string): void => {
      const path = pathOf(name);
      const watching = [path, dirname(path)].map((folder) => folder.toLowerCase());
      for (const watcher of [...vscodeStub._test.fileWatchers]) {
        const { base: watched } = watcher.pattern as unknown as { base?: { fsPath: string } };
        if (watched !== undefined && watching.includes(watched.fsPath.toLowerCase())) {
          watcher.fire(kind, { ...vscodeStub.Uri.file(path), fsPath: path });
        }
      }
    };
    vscodeStub._test.changeWorkspaceFolders([{ uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 }]);
    vscodeStub._test.openDocument(flow.document);
    vscodeStub._test.setActiveEditor(flow);
    const before = vscodeStub._test.webviewPanels.length;
    await run('plantumlLocal.openPreview');
    const panel = vscodeStub._test.webviewPanels[before]!;
    const shows = (text: string): boolean =>
      (panel.webview.posted as { type: string; svg?: string }[]).filter(({ type }) => type === 'render').at(-1)?.svg?.includes(text) === true;
    panel.receive({ type: 'ready' });
    try {
      expect(await waitFor(() => shows('before'))).toBe(true);

      await rename(pathOf('docs/moved/parts'), pathOf('docs/moved/other'));
      tell('delete', 'docs/moved/parts');
      tell('create', 'docs/moved/other');
      expect(await waitFor(() => !shows('before'))).toBe(true);

      await writeFile(pathOf('docs/moved/other/deep/part.iuml'), 'Alice -> Bob : after\n');
      await rename(pathOf('docs/moved/other'), pathOf('docs/moved/parts'));
      tell('delete', 'docs/moved/other');
      tell('create', 'docs/moved/parts');
      expect(await waitFor(() => shows('after'))).toBe(true);
    } finally {
      vscodeStub._test.closeDocument(flow.document);
      vscodeStub._test.setActiveEditor(undefined);
      panel.dispose();
      vscodeStub._test.changeWorkspaceFolders(undefined);
    }
  });

  describe('a diagram exported on save', () => {
    /** Writes `text` to the file `name` and saves it, as an editor does. */
    const save = async (name: string, text: string): Promise<void> => {
      await writeFile(pathOf(name), text);
      vscodeStub._test.saveDocument(onDisk(name, [text], 0, 'plantuml').document);
    };
    const until = async (done: () => boolean, what: string): Promise<void> => {
      expect(await waitFor(done, 20_000), what).toBe(true);
    };

    const permits = (): unknown[] | undefined =>
      (context.workspaceState.get('svgAutoExport') as { value: { permits: unknown[] } } | undefined)?.value.permits;
    /** Exports the diagram at the cursor of `editor` as SVG and allows its export on save, turned on, then closes the document. */
    const allow = async (editor: TextEditorStub): Promise<void> => {
      vscodeStub._test.openDocument(editor.document);
      vscodeStub._test.setActiveEditor(editor);
      vscodeStub._test.messageReply = 'Allow';
      try {
        await run('plantumlLocal.exportSvg');
        await run('plantumlLocal.enableSvgAutoExport');
      } finally {
        vscodeStub._test.messageReply = null;
        vscodeStub._test.setActiveEditor(undefined);
        vscodeStub._test.closeDocument(editor.document);
      }
      expect(permits()).toHaveLength(1);
      vscodeStub._test.setConfiguration('autoExport.enabled', true);
    };

    afterEach(async () => {
      vscodeStub._test.setConfiguration('autoExport.enabled', undefined);
      await context.workspaceState.update('svgAutoExport', undefined);
    });

    it('is exported again once a file it includes is saved, and once it includes a file not found, once that file is saved', async () => {
      await mkdir(pathOf('docs/sync'), { recursive: true });
      await writeFile(pathOf('docs/sync/part.iuml'), 'Alice -> Bob : before\n');
      const editor = onDisk('docs/sync/doc.md', ['```plantuml orders', '@startuml', '!include part.iuml', '@enduml', '```'], 1);
      const target = uriOf('docs/sync/images/orders.svg');
      const { warn } = vscodeStub._test.notifications;
      vscodeStub._test.openDocuments.push(editor.document);
      vscodeStub._test.setActiveEditor(editor);
      try {
        await run('plantumlLocal.exportSvg');
        vscodeStub._test.messageReply = 'Allow';
        try {
          await run('plantumlLocal.enableSvgAutoExport');
        } finally {
          vscodeStub._test.messageReply = null;
        }
        expect((context.workspaceState.get('svgAutoExport') as { value: { permits: unknown[] } } | undefined)?.value.permits).toHaveLength(1);
        vscodeStub._test.setConfiguration('autoExport.enabled', true);

        await save('docs/sync/part.iuml', 'Alice -> Bob : after\n');
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('after') === true, 'exported once the included file was saved');
        const recorded = recordOf(target);

        // It includes a file that is not there: left as it is, and so is its record.
        const warns = warn.length;
        await save('docs/sync/part.iuml', '!include later.iuml\nAlice -> Bob : after\n');
        await until(() => warn.length > warns, 'told');
        expect(warn.slice(warns)).toEqual([expect.stringMatching(/^SVG auto export skipped orders\. /)]);
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('after');
        expect(recordOf(target)).toEqual(recorded);

        // The file it did not find, saved there.
        await save('docs/sync/later.iuml', 'Carol -> Dave : later\n');
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('later') === true, 'exported once the file not found was saved');
        // In the order of their paths.
        expect(recordOf(target)?.input?.resources.files.map(({ file }) => file)).toEqual([pathOf('docs/sync/later.iuml'), pathOf('docs/sync/part.iuml')]);
        // Its record names that file now.
        await save('docs/sync/later.iuml', 'Carol -> Dave : again\n');
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('again') === true, 'exported once that file was saved again');
      } finally {
        vscodeStub._test.setActiveEditor(undefined);
        vscodeStub._test.openDocuments.splice(vscodeStub._test.openDocuments.indexOf(editor.document), 1);
      }
    });

    it('keeps its permission while its document is not there, as on another branch, and is exported once a file it includes is saved with it back', async () => {
      await mkdir(pathOf('docs/sync-away'), { recursive: true });
      await writeFile(pathOf('docs/sync-away/part.iuml'), 'Alice -> Bob : before\n');
      const lines = ['```plantuml orders', '@startuml', '!include part.iuml', '@enduml', '```'];
      const doc = uriOf('docs/sync-away/doc.md');
      const target = uriOf('docs/sync-away/images/orders.svg');
      const { warn } = vscodeStub._test.notifications;
      await allow(onDisk('docs/sync-away/doc.md', lines, 1));
      const svg = vscodeStub._test.writtenFiles.get(target);
      const logs = vscodeStub._test.logs.length;
      const logged = (): string[] => vscodeStub._test.logs.slice(logs).filter((line) => line.includes('SVG auto export'));
      const warns = warn.length;

      // Closed, and not on disk any more.
      await save('docs/sync-away/part.iuml', 'Alice -> Bob : away\n');
      await until(() => logged().length > 0, 'left as it is');

      expect(logged()).toEqual([expect.stringMatching(/^info: SVG auto export skipped orders this time\. .*docs\/sync-away\/doc\.md is not there\. /)]);
      expect(warn.slice(warns)).toEqual([]);
      expect(permits()).toHaveLength(1);
      expect(vscodeStub._test.writtenFiles.get(target)).toBe(svg);

      vscodeStub._test.writtenFiles.set(doc, lines.join('\n'));
      try {
        await save('docs/sync-away/part.iuml', 'Alice -> Bob : back\n');
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('back') === true, 'exported once its document is back');
      } finally {
        vscodeStub._test.writtenFiles.delete(doc);
      }
    });

    it('is exported once the unsaved changes of the files it includes are undone, after it was left for them', async () => {
      await mkdir(pathOf('docs/sync-typed'), { recursive: true });
      const lines = ['```plantuml orders', '@startuml', '!include one.iuml', '!include two.iuml', '@enduml', '```'];
      const target = uriOf('docs/sync-typed/images/orders.svg');
      const doc = uriOf('docs/sync-typed/doc.md');
      const parts = ['one', 'two'].map((name) => ({ name, file: `docs/sync-typed/${name}.iuml`, text: `Alice -> Bob : ${name} saved\n` }));
      for (const { file, text } of parts) {
        await writeFile(pathOf(file), text);
      }
      await allow(onDisk('docs/sync-typed/doc.md', lines, 1));
      const before = vscodeStub._test.writtenBytes.get(target);
      const typed = parts.map(({ name, file }) => onDisk(file, [`Alice -> Bob : ${name} typed`], 0, 'plantuml').document);
      vscodeStub._test.writtenFiles.set(doc, lines.join('\n').replace('@enduml', 'Carol -> Dave : new\n@enduml'));
      for (const { file, text } of parts) {
        vscodeStub._test.writtenFiles.set(uriOf(file), text);
      }
      try {
        for (const document of typed) {
          vscodeStub._test.openDocument(document);
          vscodeStub._test.changeDocument(document);
        }
        const logs = vscodeStub._test.logs.length;
        const left = (): string[] => vscodeStub._test.logs.slice(logs).filter((line) => line.includes('SVG auto export skipped orders this time.'));
        vscodeStub._test.saveDocument(onDisk('docs/sync-typed/other.iuml', [''], 0, 'plantuml').document);
        vscodeStub._test.saveDocument(onDisk('docs/sync-typed/doc.md', lines, 1).document);
        await until(() => left().length > 0, 'left for the files typed in');
        expect(left()).toEqual([expect.stringMatching(/have unsaved changes: .*one\.iuml, .*two\.iuml\. /)]);

        // Once neither has unsaved changes, not before.
        for (const [index, document] of typed.entries()) {
          expect(vscodeStub._test.writtenBytes.get(target)).toBe(before);
          document.setText(parts[index]?.text ?? '');
          vscodeStub._test.changeDocument(document, [{}], false);
          if (index === 0) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('new') === true, 'exported once both are undone');
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('one saved');
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('two saved');
      } finally {
        for (const document of typed) {
          vscodeStub._test.closeDocument(document);
        }
        for (const uri of [doc, ...parts.map(({ file }) => uriOf(file))]) {
          vscodeStub._test.writtenFiles.delete(uri);
        }
      }
    });

    it('is drawn from its document as VS Code opens it once that is closed, and left as it is when the document is not text in its encoding', async () => {
      await mkdir(pathOf('docs/sync-closed'), { recursive: true });
      await writeFile(pathOf('docs/sync-closed/part.iuml'), 'Alice -> Bob : before\n');
      const lines = ['```plantuml orders', '@startuml', '!include part.iuml', 'Alice -> Bob : 注文', '@enduml', '```'];
      const doc = uriOf('docs/sync-closed/doc.md');
      const target = uriOf('docs/sync-closed/images/orders.svg');
      const { warn } = vscodeStub._test.notifications;
      await allow(onDisk('docs/sync-closed/doc.md', lines, 1));
      // 注文 in Shift_JIS.
      const [before = '', after = ''] = lines.join('\n').split('注文');
      vscodeStub._test.writtenFiles.set(doc, '');
      vscodeStub._test.writtenBytes.set(doc, Buffer.concat([Buffer.from(before), Buffer.from([0x92, 0x8d, 0x95, 0xb6]), Buffer.from(after)]));
      vscodeStub._test.encodings.set(doc, 'shift_jis');
      try {
        await save('docs/sync-closed/part.iuml', 'Alice -> Bob : after\n');
        await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('after') === true, 'exported once the included file was saved');
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('注文');

        // Read as UTF-8 now, which it is not.
        vscodeStub._test.encodings.delete(doc);
        const svg = vscodeStub._test.writtenFiles.get(target);
        const warns = warn.length;
        await save('docs/sync-closed/part.iuml', 'Alice -> Bob : again\n');
        await until(() => warn.length > warns, 'told');

        expect(warn.slice(warns)).toEqual([
          expect.stringMatching(
            /^SVG auto export skipped orders\. .*docs\/sync-closed\/doc\.md could not be read: The file is not text in the encoding VS Code reads it with\. /
          ),
        ]);
        expect(vscodeStub._test.writtenFiles.get(target)).toBe(svg);
        expect(permits()).toHaveLength(1);
      } finally {
        vscodeStub._test.encodings.delete(doc);
        vscodeStub._test.writtenFiles.delete(doc);
        vscodeStub._test.writtenBytes.delete(doc);
      }
    });
  });
});
