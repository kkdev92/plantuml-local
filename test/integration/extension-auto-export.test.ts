import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { context, makeEditor, recordOf, vscodeStub, waitFor } from './helpers/extension-harness';
import type { TextEditorStub } from './helpers/vscode-stub';
import type { ArtifactRecord } from '../../src/export/history';
import { isInputManifest } from '../../src/export/manifest';

describe('allowing SVG auto export (dist)', () => {
  const ENABLE = 'plantumlLocal.enableSvgAutoExport';
  const DISABLE = 'plantumlLocal.disableSvgAutoExport';
  /** A named diagram that says `label`. */
  const diagram = (name: string, label = 'hi'): string => ['```plantuml ' + name, '@startuml', `Alice -> Bob : ${label}`, '@enduml', '```'].join('\n');
  interface StoredPermit {
    key: { documentUri: string; name: string; format: string };
    output: string;
    root: string;
    context: unknown;
    includePaths: string;
    renderer: { engine: string; build: string; contract: number };
    palette: string;
    generation: string;
  }
  /** The permissions as stored, or undefined when none were. */
  const stored = (): { schemaVersion: number; permits: StoredPermit[] } | undefined =>
    (context.workspaceState.get('svgAutoExport') as { value: { schemaVersion: number; permits: StoredPermit[] } } | undefined)?.value;
  /** A permission for a diagram of its own, as this version stores one. */
  const permitFor = (index: number): StoredPermit & { key: Record<string, unknown> } => ({
    key: {
      documentUri: `file:///c/auto-many/d${String(index)}.md`,
      container: 'markdown',
      nameBasis: 'fence',
      name: `d${String(index)}`,
      childId: null,
      page: null,
      format: 'svg',
    },
    output: `file:///c/auto-many/images/d${String(index)}.svg`,
    root: 'file:///c',
    context: null,
    includePaths: '[]',
    renderer: { engine: '1.2026.9', build: 'a'.repeat(64), contract: 1 },
    palette: 'light',
    generation: index.toString(16).padStart(32, '0'),
  });
  const run = async (id: string, editor: TextEditorStub | undefined): Promise<void> => {
    vscodeStub._test.setActiveEditor(editor);
    await vscodeStub._test.registeredCommands.get(id)?.();
  };
  /** Exports the diagram at the cursor of `editor` as SVG. */
  const exportSvg = (editor: TextEditorStub): Promise<void> => run('plantumlLocal.exportSvg', editor);
  /**
   * Allows SVG auto export for the diagram at the cursor of `editor`,
   * answering the question with `reply`: the questions asked, and the
   * messages shown besides.
   */
  const enable = async (
    editor: TextEditorStub,
    reply: string | null = 'Allow'
  ): Promise<{ modals: { message: string; detail: string | undefined; buttons: string[] }[]; info: string[]; warn: string[]; error: string[] }> => {
    const { info, warn, error } = vscodeStub._test.notifications;
    const before = { modals: vscodeStub._test.modals.length, info: info.length, warn: warn.length, error: error.length };
    vscodeStub._test.messageReply = reply;
    try {
      await run(ENABLE, editor);
    } finally {
      vscodeStub._test.messageReply = null;
    }
    const modals = vscodeStub._test.modals.slice(before.modals);
    // A question is a warning too: not counted twice.
    const questions = new Set(modals.map((modal) => modal.message));
    return {
      modals,
      info: info.slice(before.info),
      warn: warn.slice(before.warn).filter((message) => !questions.has(message)),
      error: error.slice(before.error),
    };
  };
  /** Disables SVG auto export with `editor` the active one, picking `reply` if asked: the lists shown, and the messages. */
  const disable = async (
    editor: TextEditorStub | undefined,
    reply: string | null = null
  ): Promise<{ shown: { title: string | undefined; labels: string[] }[]; info: string[]; warn: string[] }> => {
    const { info, warn } = vscodeStub._test.notifications;
    const before = { picks: vscodeStub._test.quickPicksShown.length, info: info.length, warn: warn.length };
    vscodeStub._test.quickPickReply = reply;
    try {
      await run(DISABLE, editor);
    } finally {
      vscodeStub._test.quickPickReply = null;
    }
    return { shown: vscodeStub._test.quickPicksShown.slice(before.picks), info: info.slice(before.info), warn: warn.slice(before.warn) };
  };
  const refusal = (name: string, reason: string): string => `SVG auto export cannot be allowed for ${name}. ${reason}`;
  const turnedOff = 'Automatic export is turned off on this computer: nothing is exported until it is turned on in Settings.';
  const allowedButOff = (name: string): string =>
    `SVG auto export is allowed for ${name}, but automatic export is turned off on this computer. Turn it on in Settings to start.`;

  afterEach(async () => {
    await context.workspaceState.update('svgAutoExport', undefined);
    vscodeStub.workspace.isTrusted = true;
    vscodeStub._test.notificationReply = null;
  });

  it('allows it for a diagram exported as SVG, after saying what it does, and writes no file', async () => {
    const editor = makeEditor('file:///c/auto-allow/doc.md', `# Design\n\n${diagram('orders')}`, 3);
    await exportSvg(editor);
    const writes = vscodeStub._test.fileWrites.length;
    const logs = vscodeStub._test.logs.length;

    const { modals, info, warn } = await enable(editor);

    expect(modals).toEqual([
      {
        message: 'Allow SVG auto export for orders?',
        detail: [
          [
            'Diagram: orders',
            'Document: auto-allow/doc.md',
            'Workspace folder: /c',
            'SVG file: /c/auto-allow/images/orders.svg',
            'Palette: light',
          ].join('\n'),
          'Each time the document or a file it includes is saved, the SVG file is exported again: drawn from the saved files alone, ' +
            'and only while the diagram draws without errors, the same way each time, and the file is as it was last exported. ' +
            'Otherwise the file is left as it is, and you are told.',
          'The permission is kept with the state of this workspace in VS Code on this computer, not on the remote machine in a remote window, ' +
            'and is neither synced nor written to the repository. It ends once the SVG file, the workspace folder, where included files are ' +
            'looked for, the plantumlLocal.includePaths setting, the palette or the renderer changes: allow it again then.',
          turnedOff,
        ].join('\n\n'),
        buttons: ['Allow'],
      },
    ]);
    expect(warn).toEqual([]);
    expect(info).toEqual([allowedButOff('orders')]);
    expect(stored()).toEqual({
      schemaVersion: 1,
      permits: [
        {
          key: { documentUri: 'file:///c/auto-allow/doc.md', container: 'markdown', nameBasis: 'fence', name: 'orders', childId: null, page: null, format: 'svg' },
          output: 'file:///c/auto-allow/images/orders.svg',
          root: 'file:///c',
          context: expect.anything() as unknown,
          includePaths: expect.any(String) as unknown,
          renderer: rendererOf(recordOf('file:///c/auto-allow/images/orders.svg')),
          palette: 'light',
          generation: expect.stringMatching(/^[0-9a-f]{32}$/) as unknown,
        },
      ],
    });
    expect(vscodeStub._test.fileWrites).toHaveLength(writes);
    expect(vscodeStub._test.logs.slice(logs).map((line) => line.replace(/ \{"application":.*\}$/, ''))).toContain(
      'info: SVG auto export is allowed for orders in auto-allow/doc.md, to file:///c/auto-allow/images/orders.svg.'
    );
  });

  it('says a diagram is allowed already under the same terms, and asks again to replace one given in another palette', async () => {
    const editor = makeEditor('file:///c/auto-again/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    await enable(editor);
    const first = stored()?.permits[0]?.generation;

    expect(await enable(editor)).toEqual({
      modals: [],
      info: ['SVG auto export is already allowed for orders, but automatic export is turned off on this computer. Turn it on in Settings to start.'],
      warn: [],
      error: [],
    });
    vscodeStub._test.setConfiguration('autoExport.enabled', true);
    try {
      expect((await enable(editor)).info).toEqual(['SVG auto export is already allowed for orders.']);
      vscodeStub._test.setConfiguration('exportTheme', 'dark');
      const { modals, info } = await enable(editor);
      expect(modals[0]?.detail).toContain('Palette: dark');
      expect(modals[0]?.detail?.split('\n\n').at(-1)).toBe('This replaces the permission given before, which differs in the palette.');
      expect(info).toEqual(['SVG auto export is allowed for orders: saving its files exports auto-again/images/orders.svg again.']);
      expect(stored()?.permits).toMatchObject([{ palette: 'dark' }]);
      expect(stored()?.permits[0]?.generation).not.toBe(first);
    } finally {
      vscodeStub._test.setConfiguration('exportTheme', undefined);
      vscodeStub._test.setConfiguration('autoExport.enabled', undefined);
    }
  });

  it('gives none when the question is not answered', async () => {
    const editor = makeEditor('file:///c/auto-declined/doc.md', diagram('orders'), 1);
    await exportSvg(editor);

    const { modals, info, warn } = await enable(editor, null);

    expect(modals).toHaveLength(1);
    expect([info, warn]).toEqual([[], []]);
    expect(stored()).toBeUndefined();
  });

  it('refuses in Restricted Mode, offering to manage trust', async () => {
    const editor = makeEditor('file:///c/auto-trust/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    vscodeStub.workspace.isTrusted = false;
    vscodeStub._test.notificationReply = 'Manage Workspace Trust';
    const calls = vscodeStub._test.commandCalls.length;

    const { modals, warn } = await enable(editor);

    expect(modals).toEqual([]);
    expect(warn).toEqual(['SVG auto export is unavailable in Restricted Mode. Trust this workspace to use it.']);
    expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).toContain('workbench.trust.manage');
    expect(stored()).toBeUndefined();
  });

  it('refuses a diagram without a name of its own, offering to name it where it is', async () => {
    const text = ['# Design', '', '```plantuml', '@startuml', 'Alice -> Bob : hi', '@enduml', '```'].join('\n');
    const editor = makeEditor('file:///c/auto-unnamed/doc.md', text, 3);
    vscodeStub._test.notificationReply = 'Name Diagram…';
    const calls = vscodeStub._test.commandCalls.length;
    const shown = vscodeStub._test.shownDocuments.length;

    const { modals, warn } = await enable(editor);

    expect(modals).toEqual([]);
    expect(warn).toEqual(['Name the diagram first: SVG auto export is only for a diagram with a name of its own, which ties it to its SVG file.']);
    expect(vscodeStub._test.shownDocuments.slice(shown)).toEqual([{ uri: 'file:///c/auto-unnamed/doc.md', line: 2 }]);
    expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
      id: 'plantumlLocal.assignDiagramName',
      args: ['file:///c/auto-unnamed/doc.md', 2, 1],
    });
  });

  it("refuses a diagram drawn in the preview's palette, or with unsaved changes, before drawing it", async () => {
    const editor = makeEditor('file:///c/auto-refused/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    vscodeStub._test.setConfiguration('exportTheme', 'preview');
    try {
      expect((await enable(editor)).warn).toEqual([
        refusal('orders', "It would be drawn in the preview's palette: set plantumlLocal.exportTheme to light or dark to use it."),
      ]);
    } finally {
      vscodeStub._test.setConfiguration('exportTheme', undefined);
    }
    Object.assign(editor.document, { isDirty: true });

    const { modals, warn } = await enable(editor);

    expect(modals).toEqual([]);
    expect(warn).toEqual([refusal('orders', 'Save auto-refused/doc.md first: what is exported on save is drawn from saved files only.')]);
    expect(stored()).toBeUndefined();
  });

  it('refuses a diagram not exported yet, or whose SVG file changed since, offering to export it', async () => {
    const editor = makeEditor('file:///c/auto-missing/doc.md', diagram('orders'), 1);
    const target = 'file:///c/auto-missing/images/orders.svg';
    vscodeStub._test.notificationReply = 'Export as SVG';
    const calls = vscodeStub._test.commandCalls.length;

    expect((await enable(editor)).warn).toEqual([
      refusal('orders', 'auto-missing/images/orders.svg is not there. Export the diagram as SVG first: saving only keeps an exported file up to date.'),
    ]);
    expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
      id: 'plantumlLocal.exportSvg',
      args: [{ uri: 'file:///c/auto-missing/doc.md', line: 0 }],
    });
    vscodeStub._test.notificationReply = null;
    await exportSvg(editor);
    vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
    vscodeStub._test.writtenBytes.delete(target);

    expect((await enable(editor)).warn).toEqual([
      refusal('orders', 'auto-missing/images/orders.svg changed after it was exported. Export the diagram as SVG first, which asks before overwriting it.'),
    ]);
    expect(stored()).toBeUndefined();
  });

  it('exports the diagram from where it is once the button of a refusal is pressed, the document edited meanwhile', async () => {
    const editor = makeEditor('file:///c/auto-moved/doc.md', diagram('orders'), 1);
    const calls = vscodeStub._test.commandCalls.length;
    const showWarningMessage = vscodeStub.window.showWarningMessage;
    vscodeStub.window.showWarningMessage = (...args) => {
      // Another diagram takes its place while the notification is shown.
      editor.document.setText(`${diagram('billing', 'pay')}\n\n${diagram('orders')}`);
      return showWarningMessage(...args);
    };
    vscodeStub._test.notificationReply = 'Export as SVG';
    try {
      expect((await enable(editor)).warn).toHaveLength(1);
    } finally {
      vscodeStub.window.showWarningMessage = showWarningMessage;
    }
    expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
      id: 'plantumlLocal.exportSvg',
      args: [{ uri: 'file:///c/auto-moved/doc.md', line: 6 }],
    });
  });

  it("refuses a diagram whose SVG file is another diagram's export, or open with unsaved changes", async () => {
    const first = makeEditor('file:///c/auto-shared/first.md', diagram('orders'), 1);
    const second = makeEditor('file:///c/auto-shared/second.md', diagram('orders', 'other'), 1);
    const target = 'file:///c/auto-shared/images/orders.svg';
    await exportSvg(first);

    expect((await enable(second)).warn).toEqual([
      refusal(
        'orders',
        'auto-shared/images/orders.svg is recorded as the image of orders in auto-shared/first.md. Give this diagram another name, or use separate export folders.'
      ),
    ]);
    const open = Object.assign(makeEditor(target, vscodeStub._test.writtenFiles.get(target)!, 0, { languageId: 'xml' }).document, { isDirty: true });
    vscodeStub._test.openDocuments.push(open);
    try {
      expect((await enable(first)).warn).toEqual([
        refusal('orders', 'auto-shared/images/orders.svg is open with unsaved changes. Save or revert it first.'),
      ]);
    } finally {
      vscodeStub._test.openDocuments.splice(vscodeStub._test.openDocuments.indexOf(open), 1);
    }
    expect(stored()).toBeUndefined();
  });

  it('takes an SVG file no record names that holds just what the diagram draws for its export once allowed, and no other', async () => {
    // The same diagram exported from another folder draws the same bytes.
    const source = makeEditor('file:///c/auto-source/doc.md', diagram('orders'), 1);
    await exportSvg(source);
    const bytes = vscodeStub._test.writtenBytes.get('file:///c/auto-source/images/orders.svg')!;
    const editor = makeEditor('file:///c/auto-adopt/doc.md', diagram('orders'), 1);
    const target = 'file:///c/auto-adopt/images/orders.svg';
    vscodeStub._test.writtenFiles.set(target, '<svg>by hand</svg>');

    expect((await enable(editor)).warn).toEqual([
      refusal(
        'orders',
        "auto-adopt/images/orders.svg is not recorded as this diagram's export, and holds something else. Export the diagram as SVG first, which asks before overwriting it."
      ),
    ]);
    vscodeStub._test.writtenFiles.set(target, Buffer.from(bytes).toString('utf8'));
    vscodeStub._test.writtenBytes.set(target, Uint8Array.from(bytes));
    const adopted =
      "auto-adopt/images/orders.svg holds just what the diagram draws, but is not recorded as its export. Allowing records it as the diagram's export, and saving the diagram's files then overwrites it.";

    const declined = await enable(editor, null);
    expect(declined.modals[0]?.detail?.split('\n\n')).toContain(adopted);
    expect(recordOf(target)).toBeUndefined();
    expect(stored()).toBeUndefined();

    const writes = vscodeStub._test.fileWrites.length;
    const { modals, info } = await enable(editor);
    expect(modals[0]?.detail?.split('\n\n')).toContain(adopted);
    expect(info).toEqual([allowedButOff('orders')]);
    const record = recordOf(target);
    expect(record?.key).toMatchObject({ documentUri: 'file:///c/auto-adopt/doc.md', name: 'orders', format: 'svg' });
    expect(record?.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(isInputManifest(record?.input, record!.key)).toBe(true);
    expect(stored()?.permits.map(({ key, output }) => [key.name, output])).toEqual([['orders', target]]);
    expect(vscodeStub._test.fileWrites).toHaveLength(writes);
  });

  it('gives none when the SVG file it would take cannot be recorded as the export, and says so', async () => {
    const source = makeEditor('file:///c/auto-source2/doc.md', diagram('orders'), 1);
    await exportSvg(source);
    const bytes = vscodeStub._test.writtenBytes.get('file:///c/auto-source2/images/orders.svg')!;
    const editor = makeEditor('file:///c/auto-unrecorded/doc.md', diagram('orders'), 1);
    const target = 'file:///c/auto-unrecorded/images/orders.svg';
    vscodeStub._test.writtenFiles.set(target, Buffer.from(bytes).toString('utf8'));
    vscodeStub._test.writtenBytes.set(target, Uint8Array.from(bytes));
    const update = context.workspaceState.update.bind(context.workspaceState);
    const failing = vi
      .spyOn(context.workspaceState, 'update')
      .mockImplementation((key, value) => (key === 'exportHistory' ? Promise.reject(new Error('The state could not be saved.')) : update(key, value)));
    const logs = vscodeStub._test.logs.length;
    let shown: Awaited<ReturnType<typeof enable>>;
    try {
      shown = await enable(editor);
    } finally {
      failing.mockRestore();
    }

    expect(shown.modals).toHaveLength(1);
    expect(shown.info).toEqual([]);
    expect(shown.error).toEqual([
      'SVG auto export was not allowed for orders: auto-unrecorded/images/orders.svg could not be recorded as its export. See the Output panel for why.',
    ]);
    expect(vscodeStub._test.logs.slice(logs).some((line) => line.includes('The state could not be saved.'))).toBe(true);
    expect(recordOf(target)).toBeUndefined();
    expect(stored()).toBeUndefined();
  });

  it('does not grant permission if the source was closed while asking', async () => {
    const editor = makeEditor('file:///c/closed-permit/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    const show = vscodeStub.window.showWarningMessage;
    vscodeStub.window.showWarningMessage = async (...args: unknown[]): Promise<unknown> => {
      const answer = await show(...args);
      if ((args[1] as { modal?: boolean } | undefined)?.modal === true) {
        Object.defineProperty(editor.document, 'isClosed', { value: true });
      }
      return answer;
    };
    try {
      const { modals, warn } = await enable(editor);
      expect(modals).toHaveLength(1);
      expect(warn).toEqual(['orders or its SVG file changed while asking, so SVG auto export was not allowed. Run the command again.']);
    } finally {
      vscodeStub.window.showWarningMessage = show;
    }
    expect(stored()).toBeUndefined();
  });

  it('gives none when the SVG file changed while asking', async () => {
    const editor = makeEditor('file:///c/auto-meanwhile/doc.md', diagram('orders'), 1);
    const target = 'file:///c/auto-meanwhile/images/orders.svg';
    await exportSvg(editor);
    const show = vscodeStub.window.showWarningMessage;
    vscodeStub.window.showWarningMessage = async (...args: unknown[]): Promise<unknown> => {
      const answer = await show(...args);
      if ((args[1] as { modal?: boolean } | undefined)?.modal === true) {
        vscodeStub._test.writtenFiles.set(target, '<svg>edited meanwhile</svg>');
        vscodeStub._test.writtenBytes.delete(target);
      }
      return answer;
    };
    try {
      const { modals, warn } = await enable(editor);
      expect(modals).toHaveLength(1);
      expect(warn).toEqual(['orders or its SVG file changed while asking, so SVG auto export was not allowed. Run the command again.']);
    } finally {
      vscodeStub.window.showWarningMessage = show;
    }
    expect(stored()).toBeUndefined();
  });

  it('gives no diagram past the 128th a permission, offering to disable another', async () => {
    await context.workspaceState.update('svgAutoExport', {
      v: 1,
      value: { schemaVersion: 1, permits: Array.from({ length: 128 }, (_, index) => permitFor(index)) },
    });
    const editor = makeEditor('file:///c/auto-full/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    vscodeStub._test.notificationReply = 'Disable SVG Auto Export…';
    const calls = vscodeStub._test.commandCalls.length;

    const { modals, warn } = await enable(editor);

    expect(modals).toEqual([]);
    expect(warn).toEqual([
      refusal('orders', 'SVG auto export is allowed for 128 diagrams in this workspace, the most it can be. Disable it for another diagram first.'),
    ]);
    expect(vscodeStub._test.commandCalls.slice(calls).map(({ id }) => id)).toContain(DISABLE);
    expect(stored()?.permits).toHaveLength(128);
  });

  it('leaves the permissions of a later version as they are', async () => {
    const later = { v: 1, value: { schemaVersion: 2, permits: [{ anything: true }] } };
    await context.workspaceState.update('svgAutoExport', later);
    const editor = makeEditor('file:///c/auto-later/doc.md', diagram('orders'), 1);
    await exportSvg(editor);
    const message = 'A later version of PlantUML Local keeps the SVG auto export permissions of this workspace, so they are left as they are.';

    expect((await enable(editor)).warn).toEqual([message]);
    expect((await disable(editor)).warn).toEqual([message]);
    expect(context.workspaceState.get('svgAutoExport')).toBe(later);
  });

  it('disables it for the diagram at the cursor, without trust, and leaves its SVG file as it is', async () => {
    const editor = makeEditor('file:///c/auto-off/doc.md', `${diagram('orders')}\n\n${diagram('billing', 'pay')}`, 1);
    await exportSvg(editor);
    await enable(editor);
    const svg = vscodeStub._test.writtenFiles.get('file:///c/auto-off/images/orders.svg');
    vscodeStub.workspace.isTrusted = false;

    const { shown, info } = await disable(editor);

    expect(shown).toEqual([]);
    expect(info).toEqual(['SVG auto export is disabled for orders. Its SVG file is left as it is.']);
    expect(stored()?.permits).toEqual([]);
    expect(vscodeStub._test.writtenFiles.get('file:///c/auto-off/images/orders.svg')).toBe(svg);
  });

  it('disables it for the diagrams picked from all of them, those of the active document first, when the cursor is on none', async () => {
    const other = makeEditor('file:///c/auto-pick/other.md', diagram('billing', 'pay'), 1);
    const editor = makeEditor('file:///c/auto-pick/doc.md', `# Design\n\n${diagram('orders')}`, 3);
    for (const each of [other, editor]) {
      await exportSvg(each);
      await enable(each);
    }
    editor.selection.active.line = 0;

    const { shown, info } = await disable(editor, 'billing');

    expect(shown).toEqual([{ title: 'Disable SVG Auto Export', labels: ['orders', 'billing'] }]);
    expect(info).toEqual(['SVG auto export is disabled for billing. Its SVG file is left as it is.']);
    expect(stored()?.permits.map(({ key }) => key.name)).toEqual(['orders']);
    // Dismissed, nothing is taken out.
    expect((await disable(editor, null)).info).toEqual([]);
    expect(stored()?.permits.map(({ key }) => key.name)).toEqual(['orders']);
  });

  it('says when no diagram has it to disable', async () => {
    expect((await disable(undefined)).info).toEqual(['SVG auto export is not allowed for any diagram in this workspace.']);
  });

  describe('on save', () => {
    /** The documents a test opened in an editor, closed after it. */
    const opened: TextEditorStub['document'][] = [];
    /** Turns automatic export on, as the setting does on this computer. */
    const turnOn = (): void => {
      vscodeStub._test.setConfiguration('autoExport.enabled', true);
    };
    /**
     * The bytes of the file at `uri`: others once it is written again, as
     * an export writes beside it and puts what it wrote in its place.
     */
    const bytesOf = (uri: string): Uint8Array | undefined => vscodeStub._test.writtenBytes.get(uri);
    /** What was logged since `from`, without the fields the logger adds. */
    const loggedSince = (from: number): string[] => vscodeStub._test.logs.slice(from).map((line) => line.replace(/ \{"application":.*\}$/, ''));
    /** What was logged since `from` of exporting on save. */
    const syncLogsSince = (from: number): string[] =>
      loggedSince(from).filter((line) => /on save\.$|already holds|SVG auto export (skipped|ended)/.test(line));
    /** Waits until `done` holds, failing as `what` after a while, with what was logged meanwhile. */
    const until = async (done: () => boolean, what: string): Promise<void> => {
      const logs = vscodeStub._test.logs.length;
      if (!(await waitFor(done, 20_000))) {
        expect.fail(`${what}: not so after a while. Logged meanwhile:\n${loggedSince(logs).join('\n')}`);
      }
    };
    /** The warnings shown since `from`, besides the questions asked. */
    const warnedSince = (from: number): string[] => {
      const questions = new Set(vscodeStub._test.modals.map(({ message }) => message));
      return vscodeStub._test.notifications.warn.slice(from).filter((message) => !questions.has(message));
    };
    /**
     * Opens an editor of `text` at /c/`folder`/doc.md, with no unsaved
     * changes, and allows SVG auto export for its diagram at `line` once
     * it is exported.
     */
    const allowedAt = async (folder: string, text: string, line = 1): Promise<TextEditorStub> => {
      const editor = makeEditor(`file:///c/${folder}/doc.md`, text, line);
      vscodeStub._test.openDocuments.push(editor.document);
      opened.push(editor.document);
      await exportSvg(editor);
      expect((await enable(editor)).modals, `asked to allow it in ${folder}`).toHaveLength(1);
      return editor;
    };
    let barriers = 0;
    /**
     * Waits until what was saved before is exported, and what came of it
     * told: saves a diagram of its own, allowed and its SVG file edited
     * since, whose turn comes after theirs, and waits for it to be told —
     * with what they had left to tell, or after it. What it is told as on
     * its own.
     */
    const settled = async (): Promise<string> => {
      barriers += 1;
      const folder = `sync-barrier-${String(barriers)}`;
      const editor = await allowedAt(folder, diagram('barrier'));
      const target = `file:///c/${folder}/images/barrier.svg`;
      vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
      vscodeStub._test.writtenBytes.delete(target);
      const { warn } = vscodeStub._test.notifications;
      const from = warn.length;
      vscodeStub._test.saveDocument(editor.document);
      await until(() => warnedSince(from).some((message) => message.includes('barrier')), 'the barrier told');
      return (
        `SVG auto export skipped barrier. ${folder}/images/barrier.svg changed after it was exported, so it is not overwritten. ` +
        'Export the diagram as SVG to overwrite it, which asks first.'
      );
    };

    afterEach(() => {
      for (const document of opened.splice(0)) {
        vscodeStub._test.openDocuments.splice(vscodeStub._test.openDocuments.indexOf(document), 1);
      }
      vscodeStub._test.setConfiguration('autoExport.enabled', undefined);
    });

    it('exports the SVG file of the diagram once its document was not saved again for a while, as saved last, and tells nothing', async () => {
      const text = (label: string): string => `# Design\n\n${diagram('orders', label)}\n\n${diagram('billing', 'pay')}`;
      const editor = await allowedAt('sync-save', text('hi'), 3);
      // The other diagram of the document is exported, but not allowed.
      editor.selection.active.line = 9;
      await exportSvg(editor);
      turnOn();
      const orders = 'file:///c/sync-save/images/orders.svg';
      const billing = 'file:///c/sync-save/images/billing.svg';
      const before = { orders: bytesOf(orders), billing: bytesOf(billing) };
      const { info, warn, error } = vscodeStub._test.notifications;
      const told = { info: info.length, warn: warn.length, error: error.length };
      const logs = vscodeStub._test.logs.length;

      // Saved again and again, as Auto Save does while typing.
      for (const label of ['one', 'two', 'three']) {
        editor.document.setText(text(label));
        vscodeStub._test.saveDocument(editor.document);
      }
      await until(() => bytesOf(orders) !== before.orders, 'exported on save');
      // Its SVG file, open as text and saved, is not one of its files.
      vscodeStub._test.saveDocument(makeEditor(orders, vscodeStub._test.writtenFiles.get(orders)!, 0, { languageId: 'xml' }).document);
      const barrier = await settled();

      expect(vscodeStub._test.writtenFiles.get(orders)).toContain('three');
      expect(bytesOf(billing)).toBe(before.billing);
      // Once, not for each save.
      expect(syncLogsSince(logs).filter((line) => !line.includes('barrier'))).toEqual(['info: Exported sync-save/images/orders.svg for orders on save.']);
      expect([...info.slice(told.info), ...warnedSince(told.warn), ...error.slice(told.error)].filter((message) => !message.includes('barrier'))).toEqual(
        []
      );
      expect(warnedSince(told.warn)).toEqual([barrier]);
      // Recorded as its export again, so the next save writes it again.
      expect(recordOf(orders)?.sha256).toBe(createHash('sha256').update(vscodeStub._test.writtenBytes.get(orders)!).digest('hex'));
      editor.document.setText(text('four'));
      vscodeStub._test.saveDocument(editor.document);
      await until(() => vscodeStub._test.writtenFiles.get(orders)?.includes('four') === true, 'exported on the next save');
    });

    it('exports nothing while automatic export is off, and starts at the next save once it is turned on', async () => {
      const editor = await allowedAt('sync-off', diagram('orders'));
      const target = 'file:///c/sync-off/images/orders.svg';
      const before = bytesOf(target);
      const logs = vscodeStub._test.logs.length;

      editor.document.setText(diagram('orders', 'saved while off'));
      vscodeStub._test.saveDocument(editor.document);
      // Turned on, it waits for the next save.
      turnOn();
      await settled();

      expect(bytesOf(target)).toBe(before);
      expect(syncLogsSince(logs).filter((line) => line.includes('orders'))).toEqual([]);
      vscodeStub._test.saveDocument(editor.document);
      await until(() => bytesOf(target) !== before, 'exported on the next save');
      expect(vscodeStub._test.writtenFiles.get(target)).toContain('saved while off');
    });

    it('exports nothing for a save in Restricted Mode, though the workspace is trusted before it would start, nor for one due when automatic export is turned off, if turned on again before it starts', async () => {
      const editor = await allowedAt('sync-stopped', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-stopped/images/orders.svg';
      const before = bytesOf(target);
      const logs = vscodeStub._test.logs.length;
      editor.document.setText(diagram('orders', 'changed'));

      vscodeStub.workspace.isTrusted = false;
      try {
        vscodeStub._test.saveDocument(editor.document);
      } finally {
        // Trusted at once, well before the save would be exported: the next save is.
        vscodeStub._test.grantTrust();
      }
      await settled();
      expect(bytesOf(target)).toBe(before);

      vscodeStub._test.saveDocument(editor.document);
      // Due, not started yet.
      await new Promise((resolve) => setTimeout(resolve, 200));
      vscodeStub._test.setConfiguration('autoExport.enabled', false);
      turnOn();
      await settled();

      expect(bytesOf(target)).toBe(before);
      expect(syncLogsSince(logs).filter((line) => line.includes('orders'))).toEqual([]);
    });

    it('writes nothing once disabled for the diagram while it is exported', async () => {
      const editor = await allowedAt('sync-taken-back', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-taken-back/images/orders.svg';
      const before = bytesOf(target);
      const logs = vscodeStub._test.logs.length;
      editor.document.setText(diagram('orders', 'changed'));
      const readFile = vscodeStub.workspace.fs.readFile;
      let looked = false;
      // Disabled as the export looks at the file it is to write.
      vscodeStub.workspace.fs.readFile = async (uri) => {
        if (uri.toString() === target && !looked) {
          looked = true;
          expect((await disable(editor)).info).toEqual(['SVG auto export is disabled for orders. Its SVG file is left as it is.']);
        }
        return readFile(uri);
      };
      try {
        vscodeStub._test.saveDocument(editor.document);
        await until(() => looked, 'looked at the file');
        await settled();
      } finally {
        vscodeStub.workspace.fs.readFile = readFile;
      }

      expect(bytesOf(target)).toBe(before);
      expect(syncLogsSince(logs).filter((line) => line.includes('orders'))).toEqual([]);
    });

    it('leaves the SVG file as it is while the document has unsaved changes, telling nothing, and exports it once they are saved', async () => {
      const editor = await allowedAt('sync-dirty', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-dirty/images/orders.svg';
      const before = bytesOf(target);
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const logs = vscodeStub._test.logs.length;

      vscodeStub._test.saveDocument(editor.document);
      // Typing goes on before the export starts.
      editor.document.setText(diagram('orders', 'unsaved'));
      Object.assign(editor.document, { isDirty: true });
      const barrier = await settled();

      expect(bytesOf(target)).toBe(before);
      expect(syncLogsSince(logs).filter((line) => line.includes('orders'))).toEqual([
        'info: SVG auto export skipped orders this time. sync-dirty/doc.md has unsaved changes: it is exported once they are saved.',
      ]);
      expect(warnedSince(warns)).toEqual([barrier]);
      Object.assign(editor.document, { isDirty: false });
      vscodeStub._test.saveDocument(editor.document);
      await until(() => vscodeStub._test.writtenFiles.get(target)?.includes('unsaved') === true, 'exported once saved');
    });

    it('exports the diagram it left for unsaved changes once those are undone, or dropped as its document is closed, unless turned off meanwhile', async () => {
      const uri = 'file:///c/sync-undone/doc.md';
      const target = 'file:///c/sync-undone/images/orders.svg';
      const { document } = await allowedAt('sync-undone', diagram('orders'));
      turnOn();
      const svg = (): string => vscodeStub._test.writtenFiles.get(target) ?? '';
      const typed = diagram('orders', 'typed');
      const put = (text: string): void => {
        document.setText(text);
        vscodeStub._test.writtenFiles.set(uri, text);
      };
      const type = (): void => {
        document.setText(typed);
        vscodeStub._test.changeDocument(document);
      };
      /** Saves the diagram saying `label`, types over it before that is exported, and waits until it is left for what is typed. */
      const left = async (label: string): Promise<void> => {
        const logs = vscodeStub._test.logs.length;
        put(diagram('orders', label));
        vscodeStub._test.saveDocument(document);
        type();
        await until(() => syncLogsSince(logs).some((line) => line.includes('skipped orders this time')), `left once typed over ${label}`);
      };
      const undo = (label: string): void => {
        document.setText(diagram('orders', label));
        vscodeStub._test.changeDocument(document, [{}], false);
      };

      await left('first');
      undo('first');
      await until(() => svg().includes('first'), 'exported once undone');

      // Typed over while it was drawn, and undone since.
      const readFile = vscodeStub.workspace.fs.readFile;
      const logs = vscodeStub._test.logs.length;
      let drawn = false;
      vscodeStub.workspace.fs.readFile = (each) => {
        if (each.toString() === target && !drawn) {
          drawn = true;
          type();
        }
        return readFile(each);
      };
      try {
        put(diagram('orders', 'second'));
        vscodeStub._test.saveDocument(document);
        await until(() => syncLogsSince(logs).some((line) => line.includes('changed during export')), 'left once typed over as it was drawn');
      } finally {
        vscodeStub.workspace.fs.readFile = readFile;
      }
      expect(svg()).toContain('first');
      undo('second');
      await until(() => svg().includes('second'), 'exported once undone again');

      // As VS Code moves or deletes a file: what was typed is not unsaved any
      // more, and is still there until the document is closed.
      await left('third');
      vscodeStub._test.changeDocument(document, [], false);
      await settled();
      expect(svg()).toContain('second');
      opened.splice(opened.indexOf(document), 1);
      vscodeStub._test.closeDocument(document);
      await until(() => svg().includes('third'), 'exported as saved once closed');

      // Turned off, and on again: it starts at the next save.
      vscodeStub._test.openDocument(document);
      opened.push(document);
      await left('fourth');
      vscodeStub._test.setConfiguration('autoExport.enabled', false);
      turnOn();
      undo('fourth');
      await settled();
      expect(svg()).toContain('third');
      expect(svg()).not.toContain('typed');
    });

    it('exports the diagram once its document is saved under another case of its path, where that is the same file', async () => {
      const caseBlind = process.platform === 'win32' || process.platform === 'darwin';
      const editor = await allowedAt('sync-spelt', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-spelt/images/orders.svg';
      // Opened again as another program or a link in a terminal spells it.
      vscodeStub._test.closeDocument(editor.document);
      const other = makeEditor('file:///c/Sync-Spelt/doc.md', diagram('orders', 'respelt'), 1).document;
      vscodeStub._test.writtenFiles.set('file:///c/sync-spelt/doc.md', diagram('orders', 'on disk'));
      vscodeStub._test.openDocument(other);
      opened.splice(opened.indexOf(editor.document), 1, other);

      vscodeStub._test.saveDocument(other);
      await settled();
      expect(vscodeStub._test.writtenFiles.get(target)?.includes('respelt')).toBe(caseBlind);

      // Taken out of it, the diagram loses its permission there too.
      other.setText('# Design\n');
      vscodeStub._test.saveDocument(other);
      await settled();
      expect(stored()?.permits.some(({ key }) => key.name === 'orders')).toBe(!caseBlind);
    });

    it('leaves an SVG file edited since it was exported as it is, and tells so once, offering to export the diagram by hand', async () => {
      const editor = await allowedAt('sync-edited', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-edited/images/orders.svg';
      vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
      vscodeStub._test.writtenBytes.delete(target);
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const calls = vscodeStub._test.commandCalls.length;
      vscodeStub._test.notificationReply = 'Export as SVG';

      vscodeStub._test.saveDocument(editor.document);
      await until(() => warnedSince(warns).length > 0, 'told');
      await until(() => vscodeStub._test.commandCalls.slice(calls).some(({ id }) => id === 'plantumlLocal.exportSvg'), 'offered to export it');
      vscodeStub._test.notificationReply = null;

      expect(warnedSince(warns)).toEqual([
        'SVG auto export skipped orders. sync-edited/images/orders.svg changed after it was exported, so it is not overwritten. ' +
          'Export the diagram as SVG to overwrite it, which asks first.',
      ]);
      expect(vscodeStub._test.commandCalls.slice(calls)).toContainEqual({
        id: 'plantumlLocal.exportSvg',
        args: [{ uri: 'file:///c/sync-edited/doc.md', line: 0 }],
      });
      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>edited</svg>');
      // Saved again, it is not told again.
      const again = warn.length;
      vscodeStub._test.saveDocument(editor.document);
      const barrier = await settled();
      expect(warnedSince(again)).toEqual([barrier]);
      expect(vscodeStub._test.writtenFiles.get(target)).toBe('<svg>edited</svg>');
    });

    it('exports the diagram from where it is once the button is pressed, the document edited meanwhile, and none when it is gone or doubled', async () => {
      const { warn } = vscodeStub._test.notifications;
      const showWarningMessage = vscodeStub.window.showWarningMessage;
      turnOn();
      /** What the button exports, the document saying `text` by the time it is pressed, and what is said besides the notification it is on. */
      const pressed = async (folder: string, text: string): Promise<{ exported: unknown[]; said: string[] }> => {
        const editor = await allowedAt(folder, diagram('orders'));
        const target = `file:///c/${folder}/images/orders.svg`;
        vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
        vscodeStub._test.writtenBytes.delete(target);
        const warns = warn.length;
        const calls = vscodeStub._test.commandCalls.length;
        const exported = (): unknown[] =>
          vscodeStub._test.commandCalls.slice(calls).flatMap(({ id, args }) => (id === 'plantumlLocal.exportSvg' ? args : []));
        vscodeStub.window.showWarningMessage = (...args) => {
          editor.document.setText(text);
          return showWarningMessage(...args);
        };
        vscodeStub._test.notificationReply = 'Export as SVG';
        try {
          vscodeStub._test.saveDocument(editor.document);
          await until(() => exported().length > 0 || warnedSince(warns).length > 1, `the button pressed in ${folder}`);
        } finally {
          vscodeStub.window.showWarningMessage = showWarningMessage;
          vscodeStub._test.notificationReply = null;
        }
        return { exported: exported(), said: warnedSince(warns).slice(1) };
      };

      expect(await pressed('sync-moved-down', `${diagram('billing', 'pay')}\n\n${diagram('orders')}`)).toEqual({
        exported: [{ uri: 'file:///c/sync-moved-down/doc.md', line: 6 }],
        said: [],
      });
      const changed = { exported: [], said: ['The file has changed. Check the diagram again.'] };
      expect(await pressed('sync-taken-out', diagram('billing', 'pay'))).toEqual(changed);
      expect(await pressed('sync-named-twice', `${diagram('orders')}\n\n${diagram('orders', 'again')}`)).toEqual(changed);
    });

    it('tells of an SVG file edited again once the diagram was exported by hand meanwhile', async () => {
      const editor = await allowedAt('sync-again', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-again/images/orders.svg';
      const { warn } = vscodeStub._test.notifications;
      for (const time of ['at first', 'again']) {
        vscodeStub._test.writtenFiles.set(target, `<svg>edited ${time}</svg>`);
        vscodeStub._test.writtenBytes.delete(target);
        const warns = warn.length;
        vscodeStub._test.saveDocument(editor.document);
        await until(() => warnedSince(warns).length > 0, `told ${time}`);
        expect(warnedSince(warns), time).toEqual([
          'SVG auto export skipped orders. sync-again/images/orders.svg changed after it was exported, so it is not overwritten. ' +
            'Export the diagram as SVG to overwrite it, which asks first.',
        ]);
        vscodeStub._test.messageReply = 'Overwrite';
        try {
          await exportSvg(editor);
        } finally {
          vscodeStub._test.messageReply = null;
        }
        expect(vscodeStub._test.writtenFiles.get(target)).toContain('hi');
      }
    });

    it('leaves an SVG file open with unsaved changes as it is, and tells so once, offering the output', async () => {
      const editor = await allowedAt('sync-svg-dirty', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-svg-dirty/images/orders.svg';
      const before = bytesOf(target);
      // The SVG file open as text, edited and not saved.
      const svg = makeEditor(target, '<svg>typing</svg>', 0, { languageId: 'xml' }).document;
      Object.assign(svg, { isDirty: true });
      vscodeStub._test.openDocuments.push(svg);
      opened.push(svg);
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const calls = vscodeStub._test.commandCalls.length;
      const outputShown = (): boolean => vscodeStub._test.commandCalls.slice(calls).some(({ id }) => id.startsWith('workbench.action.output.show.'));
      vscodeStub._test.notificationReply = 'Show Output';
      try {
        vscodeStub._test.saveDocument(editor.document);
        await until(outputShown, 'offered the output');
      } finally {
        vscodeStub._test.notificationReply = null;
      }

      expect(warnedSince(warns)).toEqual([
        'SVG auto export skipped orders. sync-svg-dirty/images/orders.svg is open with unsaved changes, so it is not overwritten. Save or revert it.',
      ]);
      expect(bytesOf(target)).toBe(before);
      // Saved again, it is not told again.
      const again = warn.length;
      vscodeStub._test.saveDocument(editor.document);
      const barrier = await settled();
      expect(warnedSince(again)).toEqual([barrier]);
      expect(bytesOf(target)).toBe(before);
    });

    it('does not make an SVG file that is gone again, offering to export the diagram', async () => {
      const editor = await allowedAt('sync-missing', diagram('orders'));
      turnOn();
      const target = 'file:///c/sync-missing/images/orders.svg';
      await vscodeStub.workspace.fs.delete(vscodeStub.Uri.parse(target));
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const calls = vscodeStub._test.commandCalls.length;
      vscodeStub._test.notificationReply = 'Export as SVG';

      vscodeStub._test.saveDocument(editor.document);
      await until(() => vscodeStub._test.commandCalls.slice(calls).some(({ id }) => id === 'plantumlLocal.exportSvg'), 'offered to export it');
      vscodeStub._test.notificationReply = null;

      expect(warnedSince(warns)).toEqual([
        'SVG auto export skipped orders. sync-missing/images/orders.svg is not there, and saving does not make it again. Export the diagram as SVG to make it.',
      ]);
      expect(vscodeStub._test.writtenFiles.has(target)).toBe(false);
    });

    it('leaves the SVG file as it is when the diagram as saved does not draw, offering the problems, or the output when they are not listed', async () => {
      const broken = ['```plantuml orders', '@startuml', 'this is invalid ;;; [[[', '@enduml', '```'].join('\n');
      const { warn } = vscodeStub._test.notifications;
      /** The panels shown by a notice's button since `from`: the Problems panel, or the Output panel. */
      const panelsSince = (from: number): string[] =>
        vscodeStub._test.commandCalls
          .slice(from)
          .map(({ id }) => id)
          .filter((id) => id === 'workbench.actions.view.problems' || id.startsWith('workbench.action.output.show.'));
      for (const [folder, listed] of [
        ['sync-broken', true],
        ['sync-broken-unlisted', false],
      ] as const) {
        const editor = await allowedAt(folder, diagram('orders'));
        turnOn();
        vscodeStub._test.setConfiguration('diagnostics.enabled', listed ? undefined : false);
        const target = `file:///c/${folder}/images/orders.svg`;
        const svg = vscodeStub._test.writtenFiles.get(target);
        const warns = warn.length;
        const calls = vscodeStub._test.commandCalls.length;
        vscodeStub._test.notificationReply = listed ? 'Show Problems' : 'Show Output';
        try {
          editor.document.setText(broken);
          vscodeStub._test.saveDocument(editor.document);
          await until(() => panelsSince(calls).length > 0, `offered what to look at in ${folder}`);
        } finally {
          vscodeStub._test.notificationReply = null;
          vscodeStub._test.setConfiguration('diagnostics.enabled', undefined);
        }

        // The line of the document it is on.
        expect(warnedSince(warns)).toEqual([
          'SVG auto export skipped orders. PlantUML error on line 3: Syntax error. Detected diagram type: Sequence diagram. Check the syntax for that type.',
        ]);
        expect(panelsSince(calls)).toEqual([listed ? 'workbench.actions.view.problems' : expect.stringMatching(/^workbench\.action\.output\.show\./)]);
        expect(vscodeStub._test.writtenFiles.get(target)).toBe(svg);
      }
    });

    it.each([['sync-pages', '!define BREAK newpage', 'BREAK'], ['sync-joined', '!$cut = "new"+"page"', '$cut']])(
      'keeps the previous SVG when saving a diagram that expands to two pages in %s', async (folder, definition, command) => {
      const editor = await allowedAt(folder, diagram('orders'));
      turnOn();
      const target = `file:///c/${folder}/images/orders.svg`;
      const svg = vscodeStub._test.writtenFiles.get(target);
      expect(svg).toContain('<svg');
      const warns = vscodeStub._test.notifications.warn.length;
      const writes = vscodeStub._test.fileWrites.length;
      editor.document.setText(['```plantuml orders', '@startuml', definition, 'A -> B', command, 'B -> A', '@enduml', '```'].join('\n'));
      vscodeStub._test.saveDocument(editor.document);
      await until(() => warnedSince(warns).length > 0, 'warned about a page break on save');
      expect(warnedSince(warns).join(' ')).toContain('newpage');
      expect(vscodeStub._test.fileWrites).toHaveLength(writes);
      expect(vscodeStub._test.writtenFiles.get(target)).toBe(svg);
    });

    it('tells of several diagrams stopped at once in one notice, naming them', async () => {
      const first = await allowedAt('sync-many-1', diagram('orders'));
      const second = await allowedAt('sync-many-2', diagram('billing', 'pay'));
      turnOn();
      for (const target of ['file:///c/sync-many-1/images/orders.svg', 'file:///c/sync-many-2/images/billing.svg']) {
        vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
        vscodeStub._test.writtenBytes.delete(target);
      }
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const logs = vscodeStub._test.logs.length;

      vscodeStub._test.saveDocument(first.document);
      vscodeStub._test.saveDocument(second.document);
      await until(() => warnedSince(warns).length > 0, 'told');

      // By name, whichever ended first.
      expect(warnedSince(warns)).toEqual(['SVG auto export stopped for 2 diagrams: billing, orders. See the Output panel for why.']);
      // Logged as each stopped, which can be in either order.
      expect(syncLogsSince(logs).sort()).toEqual([
        'warn: SVG auto export skipped billing. sync-many-2/images/billing.svg changed after it was exported, so it is not overwritten. ' +
          'Export the diagram as SVG to overwrite it, which asks first.',
        'warn: SVG auto export skipped orders. sync-many-1/images/orders.svg changed after it was exported, so it is not overwritten. ' +
          'Export the diagram as SVG to overwrite it, which asks first.',
      ]);
    });

    it('names five diagrams at most in that notice, by name, the rest left to an ellipsis', async () => {
      const names = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];
      const editors: TextEditorStub[] = [];
      for (const name of names) {
        editors.push(await allowedAt(`sync-six-${name}`, diagram(name)));
      }
      turnOn();
      for (const name of names) {
        const target = `file:///c/sync-six-${name}/images/${name}.svg`;
        vscodeStub._test.writtenFiles.set(target, '<svg>edited</svg>');
        vscodeStub._test.writtenBytes.delete(target);
      }
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;

      // Saved last first: the order they end in, which the file system's answers
      // can shuffle besides, is not the order they are named in.
      for (const editor of [...editors].reverse()) {
        vscodeStub._test.saveDocument(editor.document);
      }
      await until(() => warnedSince(warns).length > 0, 'told');

      expect(warnedSince(warns)).toEqual(['SVG auto export stopped for 6 diagrams: n1, n2, n3, n4, n5, …. See the Output panel for why.']);
    });

    it('does not transfer permission to a diagram renamed only in case', async () => {
      const editor = await allowedAt('sync-renamed-case', diagram('orders', 'before'));
      const target = 'file:///c/sync-renamed-case/images/orders.svg';
      const original = bytesOf(target);
      const warns = vscodeStub._test.notifications.warn.length;
      turnOn();
      editor.document.setText(diagram('Orders', 'after'));
      vscodeStub._test.saveDocument(editor.document);
      await until(() => warnedSince(warns).length > 0, 'ended the previous permission');
      expect(warnedSince(warns).join(' ')).toContain('no longer in');
      expect(stored()?.permits).toEqual([]);
      expect(bytesOf(target)).toBe(original);
      expect(vscodeStub._test.writtenFiles.has('file:///c/sync-renamed-case/images/Orders.svg')).toBe(false);
    });

    it('ends permission for a second diagram with the same output ignoring case', async () => {
      const editor = await allowedAt('sync-case', diagram('orders', 'before'));
      const target = 'file:///c/sync-case/images/orders.svg';
      const original = bytesOf(target);
      const warns = vscodeStub._test.notifications.warn.length;
      turnOn();
      editor.document.setText([diagram('orders', 'after'), diagram('Orders', 'other')].join('\n\n'));
      vscodeStub._test.saveDocument(editor.document);
      await until(() => warnedSince(warns).length > 0 || bytesOf(target) !== original, 'handled the saved document');
      expect(bytesOf(target)).toBe(original);
      expect(stored()?.permits).toEqual([]);
      expect(warnedSince(warns).join(' ')).toContain('More than one diagram');
    });

    it('ends the permission of a diagram taken out of its document, automatic export on or not, and of one given its name twice, in Restricted Mode too', async () => {
      const removed = await allowedAt('sync-gone', diagram('orders'));
      const doubled = await allowedAt('sync-doubled', diagram('billing', 'pay'));
      const { warn } = vscodeStub._test.notifications;
      let warns = warn.length;

      removed.document.setText('# Design\n');
      vscodeStub._test.saveDocument(removed.document);
      await until(() => warnedSince(warns).length > 0, 'told');
      expect(warnedSince(warns)).toEqual([
        'SVG auto export ended for orders. The diagram is no longer in sync-gone/doc.md. A diagram given its name later is not exported on save until that is allowed again.',
      ]);
      expect(stored()?.permits.map(({ key }) => key.name)).toEqual(['billing']);

      turnOn();
      vscodeStub.workspace.isTrusted = false;
      warns = warn.length;
      doubled.document.setText(`${diagram('billing', 'pay')}\n\n${diagram('billing', 'again')}`);
      vscodeStub._test.saveDocument(doubled.document);
      await until(() => warnedSince(warns).length > 0, 'told');
      vscodeStub.workspace.isTrusted = true;
      expect(warnedSince(warns)).toEqual([
        'SVG auto export ended for billing. More than one diagram in sync-doubled/doc.md has its name. Give each its own name, then allow it again.',
      ]);
      expect(stored()?.permits).toEqual([]);

      // Given its name again, the diagram is not exported under the permission that ended.
      const target = 'file:///c/sync-gone/images/orders.svg';
      const before = bytesOf(target);
      removed.document.setText(diagram('orders', 'back'));
      vscodeStub._test.saveDocument(removed.document);
      await settled();
      expect(bytesOf(target)).toBe(before);
    });

    it('ends the permission of a document renamed, moved or deleted in VS Code, alone or with its folder, automatic export on or not, and tells so', async () => {
      const { warn } = vscodeStub._test.notifications;
      const allowed = (): string[] | undefined => stored()?.permits.map(({ key }) => key.name);
      const ended = (name: string, document: string): string =>
        `SVG auto export ended for ${name}. The diagram is no longer in ${document}. A diagram given its name later is not exported on save until that is allowed again.`;
      const renamed = await allowedAt('sync-renamed', diagram('renamed'));
      await allowedAt('sync-folder/a', diagram('first'));
      await allowedAt('sync-folder/b', diagram('second'));
      await allowedAt('sync-deleted', diagram('deleted'));
      // In folders named like those, and further.
      await allowedAt('sync-folder-2', diagram('beside'));

      let warns = warn.length;
      vscodeStub._test.renameFile('file:///c/sync-renamed/doc.md', 'file:///c/sync-renamed/design.md');
      await until(() => warnedSince(warns).length > 0, 'told of the document renamed');
      expect(warnedSince(warns)).toEqual([ended('renamed', 'sync-renamed/doc.md')]);
      expect(allowed()).toEqual(['first', 'second', 'deleted', 'beside']);

      turnOn();
      const logs = vscodeStub._test.logs.length;
      warns = warn.length;
      vscodeStub._test.renameFile('file:///c/sync-folder', 'file:///c/moved/sync-folder');
      await until(() => warnedSince(warns).length > 0, 'told of the documents moved with their folder');
      // Both in one notification.
      expect(warnedSince(warns)).toEqual(['SVG auto export stopped for 2 diagrams: first, second. See the Output panel for why.']);
      expect(syncLogsSince(logs)).toEqual([`warn: ${ended('first', 'sync-folder/a/doc.md')}`, `warn: ${ended('second', 'sync-folder/b/doc.md')}`]);
      expect(allowed()).toEqual(['deleted', 'beside']);

      vscodeStub.workspace.isTrusted = false;
      warns = warn.length;
      vscodeStub._test.deleteFile('file:///c/sync-deleted/doc.md');
      await until(() => warnedSince(warns).length > 0, 'told of the document deleted');
      vscodeStub.workspace.isTrusted = true;
      expect(warnedSince(warns)).toEqual([ended('deleted', 'sync-deleted/doc.md')]);
      expect(allowed()).toEqual(['beside']);

      // A document given the name later is not exported under the permission that ended.
      const target = 'file:///c/sync-renamed/images/renamed.svg';
      const before = bytesOf(target);
      renamed.document.setText(diagram('renamed', 'another'));
      vscodeStub._test.saveDocument(renamed.document);
      await settled();
      expect(bytesOf(target)).toBe(before);
    });

    it('keeps the permission of a document renamed only in case where that is the same file, and those of others', async () => {
      const caseBlind = process.platform === 'win32' || process.platform === 'darwin';
      await allowedAt('sync-recased', diagram('recased'));
      await allowedAt('sync-other', diagram('other'));
      turnOn();
      vscodeStub._test.renameFile('file:///c/sync-recased/doc.md', 'file:///c/sync-recased/Doc.md');
      vscodeStub._test.renameFile('file:///c/sync-other/images', 'file:///c/sync-other/pictures');
      await settled();
      expect(stored()?.permits.map(({ key }) => key.name)).toEqual([...(caseBlind ? ['recased'] : []), 'other', 'barrier']);
    });

    it('ends the permission once the SVG file or the palette it was given for changes, writing neither file', async () => {
      const editor = await allowedAt('sync-terms', diagram('orders'));
      turnOn();
      const { warn } = vscodeStub._test.notifications;
      const warns = warn.length;
      const writes = vscodeStub._test.fileWrites.length;
      vscodeStub._test.setConfiguration('exportDirectory', 'diagrams');
      vscodeStub._test.setConfiguration('exportTheme', 'dark');
      try {
        vscodeStub._test.saveDocument(editor.document);
        await until(() => warnedSince(warns).length > 0, 'told');
      } finally {
        vscodeStub._test.setConfiguration('exportDirectory', undefined);
        vscodeStub._test.setConfiguration('exportTheme', undefined);
      }

      expect(warnedSince(warns)).toEqual([
        'SVG auto export ended for orders. What it was allowed under changed: the SVG file, the palette. Allow it again to go on.',
      ]);
      expect(stored()?.permits).toEqual([]);
      // Neither where it was, nor where it would be now.
      expect(vscodeStub._test.fileWrites.slice(writes)).toEqual([]);
      expect(vscodeStub._test.writtenFiles.has('file:///c/sync-terms/diagrams/orders.svg')).toBe(false);
    });
  });
});

/** The renderer a record's inputs were drawn by, as a permission holds it. */
function rendererOf(record: ArtifactRecord | undefined): { engine: string; build: string; contract: number } {
  const renderer = record?.input?.renderer;
  if (renderer === undefined) {
    throw new Error('no record of what the image was drawn from');
  }
  return { engine: renderer.engine, build: renderer.build, contract: renderer.contract };
}
