import { describe, expect, it } from 'vitest';

import { findPlantUmlBlocks } from '../../src/document/blocks';
import { expandSnippet, TEMPLATES } from '../../src/language/completion';
import { makeEditor, NAMED_BLOCK, vscodeStub, waitFor } from './helpers/extension-harness';
import {
  asSeen,
  MESSAGE_LINK,
  type CodeActionStub,
  type CodeLensStub,
  type CompletionItemStub,
  type DiagnosticStub,
  type TextEditorStub,
  type WebviewPanelStub,
} from './helpers/vscode-stub';

describe('Insert Diagram Template (dist)', () => {
  const insert = async (editor: TextEditorStub, reply: string | null): Promise<void> => {
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.quickPickReply = reply;
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.insertTemplate')?.();
    } finally {
      vscodeStub._test.quickPickReply = null;
    }
  };

  it('offers nineteen templates, and inserts the one picked as one edit where a diagram can start', async () => {
    const editor = makeEditor('file:///c/tpl/doc.md', '# Title\n\nText\n', 1);
    const shown = vscodeStub._test.quickPicksShown.length;

    await insert(editor, 'Sequence diagram');

    expect(vscodeStub._test.quickPicksShown.slice(shown)).toEqual([
      {
        title: 'Insert Diagram Template',
        labels: [
          'Sequence diagram',
          'Class diagram',
          'Activity diagram',
          'State diagram',
          'Component diagram',
          'Use case diagram',
          'Object diagram',
          'Entity relationship diagram',
          'Deployment diagram',
          'Timing diagram',
          'Gantt chart',
          'Mind map',
          'Work breakdown structure',
          'Salt wireframe',
          'JSON data',
          'YAML data',
          'C4 system context',
          'C4 container diagram',
          'Azure Functions and Storage',
        ],
      },
    ]);
    expect(editor.inserted).toEqual([
      {
        // Apart from the heading above it.
        value: expect.stringMatching(/^\n```plantuml \$\{1:sequence-diagram\}\n@startuml\n[^]*\n@enduml\n```\n$/),
        line: 1,
        character: 0,
        options: { undoStopBefore: true, undoStopAfter: true, keepWhitespace: true },
      },
    ]);
  });

  it('inserts below the existing image when the cursor is in the gap or the diagram', async () => {
    const image = '![Order flow](images/orders.svg#plantuml-local "Keep this")';
    const text = [NAMED_BLOCK, '', image, '', 'More text'].join('\n');
    for (const line of [2, 5]) {
      const editor = makeEditor('file:///c/tpl/image.md', text, line);
      const modals = vscodeStub._test.modals.length;
      vscodeStub._test.messageReply = 'Insert Below';
      try {
        await insert(editor, 'Class diagram');
      } finally {
        vscodeStub._test.messageReply = null;
      }
      expect(vscodeStub._test.modals.length - modals).toBe(line === 2 ? 1 : 0);
      expect(editor.inserted).toMatchObject([{ line: 7, character: 0 }]);
    }
  });

  it('asks before adding a block after one that holds a diagram, and refuses one inside a diagram', async () => {
    const markdown = makeEditor('file:///c/tpl/full.md', NAMED_BLOCK, 2);
    const modals = vscodeStub._test.modals.length;

    // Dismissed, as the stub answers by default.
    await insert(markdown, 'Class diagram');
    expect(markdown.inserted).toEqual([]);
    vscodeStub._test.messageReply = 'Insert Below';
    try {
      await insert(markdown, 'Class diagram');
    } finally {
      vscodeStub._test.messageReply = null;
    }
    expect(vscodeStub._test.modals.slice(modals).map((modal) => modal.message)).toEqual([
      'This code block already contains a diagram. Insert the template in a new code block below it?',
      'This code block already contains a diagram. Insert the template in a new code block below it?',
    ]);
    // After the closing fence, the last line of the document, and apart from it.
    expect(markdown.inserted).toMatchObject([
      { line: 4, character: 3, value: expect.stringMatching(/^\n\n```plantuml \$\{1:class-diagram\}\n/) },
    ]);

    const flows = makeEditor('file:///c/tpl/flows.puml', '@startuml\nA -> B\n@enduml', 1, { languageId: 'plantuml' });
    await insert(flows, 'State diagram');
    expect(flows.inserted).toEqual([]);
    expect(vscodeStub._test.notifications.warn.at(-1)).toBe('Templates cannot be inserted inside an existing diagram.');
  });

  it('does not insert at a stale position if the diagram changes while confirming Insert Below', async () => {
    const editor = makeEditor('file:///c/tpl/changed.md', NAMED_BLOCK, 2);
    const show = vscodeStub.window.showInformationMessage;
    const warnings = vscodeStub._test.notifications.warn.length;
    vscodeStub.window.showInformationMessage = (...args) => {
      Object.assign(editor.document, { version: editor.document.version + 1 });
      return show(...args);
    };
    vscodeStub._test.messageReply = 'Insert Below';
    try {
      await insert(editor, 'Class diagram');
    } finally {
      vscodeStub._test.messageReply = null;
      vscodeStub.window.showInformationMessage = show;
    }
    expect(editor.inserted).toEqual([]);
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['The document has changed. Insert the template again.']);
  });

  it('says so when VS Code does not insert the template, as when the document changed first', async () => {
    const editor = makeEditor('file:///c/tpl/typed.md', '# Title\n\nText\n', 1);
    // VS Code answers false, having inserted nothing, when the document changed after the
    // command read it (a key typed as the picker closed); then true, the next time.
    const answers = [false, true];
    editor.insertSnippet = (snippet, location, options) => {
      editor.inserted?.push({ value: snippet.value, line: location.line, character: location.character, options });
      return Promise.resolve(answers.shift() ?? true);
    };
    const warnings = vscodeStub._test.notifications.warn.length;

    await insert(editor, 'Sequence diagram');
    await insert(editor, 'Sequence diagram');

    expect(editor.inserted).toHaveLength(2);
    // Once, for the template VS Code did not insert.
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([
      'The document has changed. Insert the template again.',
    ]);
  });
});

describe('templates (dist)', () => {
  const complete = (
    document: TextEditorStub['document'],
    line: number,
    character: number
  ): Promise<CompletionItemStub[] | undefined> => {
    const registration = vscodeStub._test.completionProviders[0];
    if (registration === undefined) {
      throw new Error('no completion provider registered');
    }
    return registration.provider.provideCompletionItems(
      document,
      new vscodeStub.Position(line, character)
    );
  };
  const inserted = (item: CompletionItemStub | undefined): string =>
    typeof item?.insertText === 'object' ? item.insertText.value : String(item?.insertText);

  it('does not reuse an old fence when the same path is reopened at version one', async () => {
    const uri = 'file:///c/templates/reopen.md';
    const first = makeEditor(uri, '~~~plantuml\npu\n~~~', 1).document;
    const next = makeEditor(uri, '# Title\npu\n', 1).document;
    expect(inserted((await complete(first, 1, 2))?.[0])).toMatch(/^@startuml/);
    expect(inserted((await complete(next, 1, 2))?.[0])).toMatch(/^```plantuml/);
  });

  it('offers a whole block in the text of a Markdown document, the bare diagram in an empty block', async () => {
    const document = makeEditor(
      'file:///c/templates/doc.md',
      ['# Title', '', 'pu', '', '```plantuml', 'pu', '```', '```plantuml', '@startuml', 'pu', '```'].join('\n'),
      0
    ).document;

    const text = await complete(document, 2, 2);
    expect(text?.[0]?.label).toEqual({ label: 'puml-sequence', description: 'Sequence diagram' });
    expect(inserted(text?.[0])).toMatch(/^```plantuml \$\{1:sequence-diagram\}\n@startuml\n[\s\S]*\n@enduml\n```$/);
    expect(text?.[0]?.keepWhitespace).toBe(true);
    expect(text).toHaveLength(19);
    // Each kind under its own start line, as the engine wants it.
    expect(text?.map((item) => inserted(item).split('\n')[1])).toEqual([
      ...Array<string>(6).fill('@startuml'),
      '@startuml',
      '@startuml',
      '@startuml',
      '@startuml',
      '@startgantt',
      '@startmindmap',
      '@startwbs',
      '@startsalt',
      '@startjson',
      '@startyaml',
      '@startuml',
      '@startuml',
      '@startuml',
    ]);

    expect(inserted((await complete(document, 5, 2))?.[0])).toMatch(/^@startuml\n[\s\S]*\n@enduml$/);
    // Inside a diagram: no second start line.
    expect(await complete(document, 9, 2)).toBeUndefined();
  });

  it.each([
    ['a quote', ['> ```plantuml', '> pu', '> ```']],
    ['a quote, further in', ['> ```plantuml', '>   pu', '> ```']],
    ['a quote without spaces', ['>```plantuml', '>pu', '>```']],
    ['a list item', ['1. ```plantuml', '   pu', '   ```']],
    ['a list item in a quote', ['> - ```plantuml', '>   pu', '>   ```']],
  ])('keeps every line of a template in the empty block of %s', async (_container, [open = '', typed = '', close = '']) => {
    const later = ['', '```plantuml later', 'A -> B', '```'];
    const document = makeEditor('file:///c/templates/contained.md', [open, typed, close, ...later].join('\n'), 0).document;

    const item = (await complete(document, 1, typed.length))?.[0];

    const from = item?.range?.replacing.start.character;
    const accepted = typed.slice(0, from) + expandSnippet(inserted(item));
    const blocks = findPlantUmlBlocks([open, accepted, close, ...later].join('\n'));
    expect(blocks.map(({ name, closed }) => ({ name, closed }))).toEqual([
      { name: null, closed: true },
      { name: 'later', closed: true },
    ]);
    const trimmed = (text = ''): string[] => text.split('\n').map((line) => line.trim());
    expect(trimmed(blocks[0]?.source)).toEqual(trimmed(expandSnippet(TEMPLATES[0]?.diagram ?? '')));
  });

  it('offers nothing in another code block', async () => {
    const document = makeEditor('file:///c/templates/js.md', ['```js', 'pu', '```'].join('\n'), 0).document;

    expect(await complete(document, 1, 2)).toBeUndefined();
  });

  it('offers a block only where its fence would open one', async () => {
    const offered = async (lines: string[]): Promise<string | undefined> => {
      const document = makeEditor('file:///c/templates/indent.md', lines.join('\n'), 0).document;
      const label = (await complete(document, lines.length - 1, lines.at(-1)?.length ?? 0))?.[0]?.label;
      return typeof label === 'object' ? label.label : label;
    };

    // Four columns in, a fence is code, or goes on with the paragraph above it.
    for (const lines of [['text', '    pu'], ['text', '\tpu'], ['text', '', '    pu'], ['> text', '>     pu'], ['- item', '', '      pu']]) {
      expect(await offered(lines), lines.join('|')).toBeUndefined();
    }
    for (const lines of [['text', '   pu'], ['> text', '>    pu'], ['- item', '  pu'], ['- item', '', '\tpu'], ['1. item', '', '      pu']]) {
      expect(await offered(lines), lines.join('|')).toBe('puml-sequence');
    }
  });

  it('does not offer a start line that would hide a diagram without delimiters', async () => {
    const file = makeEditor('file:///c/templates/bare.puml', 'A -> B\npu', 1, { languageId: 'plantuml' }).document;
    const block = makeEditor('file:///c/templates/bare.md', '~~~plantuml\npu\nA -> B\n~~~', 1).document;
    expect(await complete(file, 1, 2)).toBeUndefined();
    // No template among them: the words of the diagram the line is in.
    expect((await complete(block, 1, 2))?.map((item) => item.label)).toEqual(['A', 'B']);
  });

  it('offers the names of a diagram without delimiters as a word that could start a template is typed', async () => {
    const lines = ['participant "Payment" as pay', 'p'];
    const file = makeEditor('file:///c/templates/names.puml', lines.join('\n'), 1, { languageId: 'plantuml' }).document;
    const block = makeEditor('file:///c/templates/names.md', ['```plantuml', ...lines, '```'].join('\n'), 2).document;

    for (const [document, line] of [[file, 1], [block, 2]] as const) {
      const labels = (await complete(document, line, 1))?.map(({ label }) => (typeof label === 'string' ? label : label.label));
      expect(labels?.[0]).toBe('pay');
      expect(labels?.filter((label) => label.startsWith('puml-'))).toEqual([]);
    }
  });

  it('offers no second diagram in a Markdown block, which holds one', async () => {
    const diagram = ['@startuml', 'A -> B', '@enduml'];
    const inBlock = (lines: string[]): TextEditorStub['document'] =>
      makeEditor('file:///c/templates/one.md', ['> ```plantuml', ...lines.map((line) => `> ${line}`), '> ```'].join('\n'), 0).document;
    const start = expect.objectContaining({ label: '@startuml' }) as unknown;

    for (const typed of ['pu', '@']) {
      expect(await complete(inBlock([...diagram, '', typed]), 5, 2 + typed.length), typed).toBeUndefined();
      expect(await complete(inBlock([typed, '', ...diagram]), 1, 2 + typed.length), typed).toBeUndefined();
    }
    // The diagram may be the one that has no start line yet.
    expect((await complete(inBlock(['@', 'A -> B', '@enduml']), 1, 3))?.[0]).toEqual(start);
    // A PlantUML file holds any number.
    const file = makeEditor('file:///c/templates/two.puml', [...diagram, '@'].join('\n'), 0, { languageId: 'plantuml' }).document;
    expect((await complete(file, 3, 1))?.[0]).toEqual(start);
  });

  it('offers a diagram in a block typed above another, which it takes in until it is closed', async () => {
    const above = (typed: string): TextEditorStub['document'] =>
      makeEditor(
        'file:///c/templates/above.md',
        ['```plantuml', typed, '', '```plantuml later', '@startuml', 'A -> B', '@enduml', '```'].join('\n'),
        0
      ).document;

    expect((await complete(above('@'), 1, 1))?.[0]?.label).toBe('@startuml');
    expect(inserted((await complete(above('pu'), 1, 2))?.[0])).toMatch(/^@startuml\n/);
  });

  it('offers the bare diagram between the diagrams of a PlantUML file', async () => {
    const document = makeEditor(
      'file:///c/templates/flows.puml',
      ['@startuml', 'A -> B', '@enduml', 'pu'].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;

    expect(inserted((await complete(document, 3, 2))?.[0])).toMatch(/^@startuml\n/);
    // Inside a diagram: no template, and its words alone are left to VS Code by default.
    expect(await complete(document, 1, 2)).toBeUndefined();
  });
});

describe('naming a diagram (dist)', () => {
  const actionsAt = (editor: TextEditorStub, line: number, diagnostics: DiagnosticStub[] = []): CodeActionStub[] | undefined => {
    const registration = vscodeStub._test.actionProviders[0];
    if (registration === undefined) {
      throw new Error('no code action provider registered');
    }
    const at = new vscodeStub.Position(line, 0);
    return registration.provider.provideCodeActions(editor.document, { start: at, end: at }, { diagnostics });
  };
  /** The warning the Problems panel shows for a diagram without its end line, on its start line. */
  const missingEnd = (line: number): DiagnosticStub => {
    const problem = new vscodeStub.Diagnostic(new vscodeStub.Range(line, 0, line, 9), 'The closing @enduml line is missing.', 1);
    problem.code = 'PLLOCAL-DOC002';
    problem.source = 'PlantUML Local';
    return problem;
  };
  const run = async (action: CodeActionStub | undefined): Promise<void> => {
    await vscodeStub._test.registeredCommands.get(action?.command?.command ?? '')?.(...(action?.command?.arguments ?? []));
  };

  it('is offered for Markdown and PlantUML files, as a quick fix', () => {
    expect(vscodeStub._test.actionProviders).toHaveLength(1);
    expect(vscodeStub._test.actionProviders[0]?.selector).toEqual([{ language: 'markdown' }, { language: 'plantuml' }]);
    expect(vscodeStub._test.actionProviders[0]?.metadata).toEqual({ providedCodeActionKinds: ['quickfix'] });
  });

  it('reports when the editor refuses either quick fix', async () => {
    const text = '~~~plantuml\n@startuml\nA -> B\n~~~';
    const editor = makeEditor('file:///c/naming/refused.md', text, 0);
    const hooks = vscodeStub._test;
    hooks.setActiveEditor(editor);
    hooks.openDocument(editor.document);
    const before = hooks.notifications.warn.length;
    const apply = vscodeStub.workspace.applyEdit;
    vscodeStub.workspace.applyEdit = () => Promise.resolve(false);
    hooks.inputBoxReply = 'orders';
    try {
      await run(actionsAt(editor, 0)?.[0]);
      await run(actionsAt(editor, 1, [missingEnd(1)])?.[0]);
    } finally {
      hooks.inputBoxReply = null;
      vscodeStub.workspace.applyEdit = apply;
      hooks.closeDocument(editor.document);
    }
    expect(editor.document.getText()).toBe(text);
    expect(hooks.notifications.warn.slice(before)).toEqual([
      'Could not apply the edit. Check the file and try again.',
      'Could not apply the edit. Check the file and try again.',
    ]);
  });

  it('checks the document before reading the old line after a name was entered', async () => {
    const editor = makeEditor('file:///c/naming/gone.md', '# title\n~~~plantuml\nA -> B\n~~~', 1);
    const hooks = vscodeStub._test;
    hooks.setActiveEditor(editor);
    hooks.openDocument(editor.document);
    const action = actionsAt(editor, 1)?.[0];
    const create = vscodeStub.window.createInputBox;
    const before = hooks.notifications.warn.length;
    vscodeStub.window.createInputBox = () => {
      editor.document.setText('# title');
      editor.document.version++;
      editor.document.lineAt = () => { throw new Error('stale line read'); };
      return create();
    };
    hooks.inputBoxReply = 'orders';
    try {
      await run(action);
    } finally {
      hooks.inputBoxReply = null;
      vscodeStub.window.createInputBox = create;
      hooks.closeDocument(editor.document);
    }
    expect(editor.document.getText()).toBe('# title');
    expect(hooks.notifications.warn.slice(before)).toEqual(['The file has changed. Name the diagram again.']);
  });

  it('names an unnamed block on its opening line, changing that line only', async () => {
    const text = ['# Doc', '', '```plantuml', '@startuml', 'A -> B', '@enduml', '```'].join('\n');
    const editor = makeEditor('file:///c/naming/doc.md', text, 2);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);

    expect(actionsAt(editor, 3)).toBeUndefined();
    const [action] = actionsAt(editor, 2) ?? [];
    expect(action).toMatchObject({
      title: 'Name this diagram for export…',
      kind: 'quickfix',
      command: { command: 'plantumlLocal.assignDiagramName', arguments: ['file:///c/naming/doc.md', 2, 1] },
    });

    vscodeStub._test.inputBoxReply = 'orders';
    try {
      await run(action);
    } finally {
      vscodeStub._test.inputBoxReply = null;
    }
    expect(vscodeStub._test.inputBoxPrompts.at(-1)).toBe('Diagram name (used as the exported file name)');
    expect(editor.document.getText()).toBe(text.replace('```plantuml', '```plantuml orders'));
    // Named now: nothing more is offered.
    expect(actionsAt(editor, 2)).toBeUndefined();
  });

  it('adds the end line a diagram lacks, on the warning that reports it, with the quote marker of its block', async () => {
    const text = ['> ```plantuml', '> @startuml', '> A -> B', '>', '> ```'].join('\n');
    const editor = makeEditor('file:///c/ending/quoted.md', text, 1);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);

    // Without the warning, nothing is offered on that line.
    expect(actionsAt(editor, 1)).toBeUndefined();
    const actions = actionsAt(editor, 1, [missingEnd(1)]) ?? [];
    expect(actions.map((action) => action.title)).toEqual(['Add the missing @enduml line']);
    expect(actions[0]).toMatchObject({
      kind: 'quickfix',
      isPreferred: true,
      command: { command: 'plantumlLocal.addMissingEnd', arguments: ['file:///c/ending/quoted.md', 1, 1] },
    });
    expect(actions[0]?.diagnostics).toHaveLength(1);

    await run(actions[0]);
    expect(editor.document.getText()).toBe(['> ```plantuml', '> @startuml', '> A -> B', '> @enduml', '>', '> ```'].join('\n'));
  });

  it('ends a diagram of a PlantUML file before the next one, and does nothing a second time', async () => {
    const text = ['@startuml(id=one)', 'A -> B', '', '@startuml(id=two)', 'C -> D', '@enduml', ''].join('\n');
    const editor = makeEditor('file:///c/ending/flows.puml', text, 0, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);
    const [action] = actionsAt(editor, 0, [missingEnd(0)]) ?? [];
    expect(action?.title).toBe('Add the missing @enduml line');

    await run(action);
    const fixed = ['@startuml(id=one)', 'A -> B', '@enduml', '', '@startuml(id=two)', 'C -> D', '@enduml', ''].join('\n');
    expect(editor.document.getText()).toBe(fixed);

    // Run again from the same offer: the diagram has its end line now.
    const warnings = vscodeStub._test.notifications.warn.length;
    await run(action);
    expect(editor.document.getText()).toBe(fixed);
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['The file has changed. Check the diagram again.']);
    // Offered on an earlier version of the document: the same.
    await run({ ...action!, command: { ...action!.command!, arguments: ['file:///c/ending/flows.puml', 0, 0] } });
    expect(editor.document.getText()).toBe(fixed);
  });

  it('writes nothing once the document has changed since the name was offered', async () => {
    const text = ['```plantuml', 'A -> B', '```'].join('\n');
    const editor = makeEditor('file:///c/naming/changed.md', text, 0);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);
    const [action] = actionsAt(editor, 0) ?? [];
    const command = action?.command;
    if (command === undefined) {
      throw new Error('no action offered');
    }

    vscodeStub._test.inputBoxReply = 'orders';
    try {
      // As though offered on an earlier version of the document.
      await run({ ...action!, command: { ...command, arguments: ['file:///c/naming/changed.md', 0, 0] } });
    } finally {
      vscodeStub._test.inputBoxReply = null;
    }
    expect(editor.document.getText()).toBe(text);
    expect(vscodeStub._test.notifications.warn.at(-1)).toBe('The file has changed. Name the diagram again.');
  });

  it('gives every kind of diagram of a PlantUML file an id', async () => {
    const text = ['@startuml(id=first)', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml', '@startmindmap', '* root', '@endmindmap'].join('\n');
    const editor = makeEditor('file:///c/naming/flows.puml', text, 3, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);

    for (const [line, name] of [
      [3, 'second'],
      [6, 'mind'],
    ] as const) {
      vscodeStub._test.inputBoxReply = name;
      try {
        await run((actionsAt(editor, line) ?? [])[0]);
      } finally {
        vscodeStub._test.inputBoxReply = null;
      }
    }
    const lines = editor.document.getText().split('\n');
    expect(lines[3]).toBe('@startuml(id=second)');
    expect(lines[6]).toBe('@startmindmap(id=mind)');
  });
});

describe('going to a diagram (dist)', () => {
  const run = (): Promise<unknown> => Promise.resolve(vscodeStub._test.registeredCommands.get('plantumlLocal.goToDiagram')?.());
  const QUOTED = ['> ```puml', '> @startmindmap', '> * Root', '> @endmindmap', '> ```'].join('\n');

  it('lists the diagrams of the active Markdown document in source order, and moves to the one picked', async () => {
    const editor = makeEditor('file:///c/goto/doc.md', ['# Doc', '', NAMED_BLOCK, '', QUOTED].join('\n'), 0);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.quickPickReply = 'Diagram without a name';
    try {
      await run();
    } finally {
      vscodeStub._test.quickPickReply = null;
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(vscodeStub._test.quickPicksShown.at(-1)).toEqual({ title: 'Go to Diagram in Document', labels: ['orders', 'Diagram without a name'] });
    expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: 'file:///c/goto/doc.md', line: 8 });
  });

  it('reads the document again when it changes while the list is open, and moves to where the block is then', async () => {
    const editor = makeEditor('file:///c/goto/moving.md', ['# Doc', NAMED_BLOCK].join('\n'), 0);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.quickPickReply = 'orders';
    const shown = vscodeStub._test.quickPicksShown.length;
    const done = run();
    // The list is open: two lines go in above the block before the pick.
    expect(vscodeStub._test.quickPicksShown).toHaveLength(shown + 1);
    editor.document.setText(['# Doc', '', 'intro', NAMED_BLOCK].join('\n'));
    editor.document.version = 2;
    vscodeStub._test.changeDocument(editor.document);
    try {
      await done;
    } finally {
      vscodeStub._test.quickPickReply = null;
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: 'file:///c/goto/moving.md', line: 3 });
  });

  it('moves nowhere when the list is dismissed, says when there is no diagram, and asks for a Markdown file', async () => {
    const moved = vscodeStub._test.shownDocuments.length;
    const shown = vscodeStub._test.quickPicksShown.length;
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/goto/dismissed.md', NAMED_BLOCK, 0));
    await run();
    expect(vscodeStub._test.quickPicksShown).toHaveLength(shown + 1);
    expect(vscodeStub._test.shownDocuments).toHaveLength(moved);

    const infos = vscodeStub._test.notifications.info.length;
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/goto/empty.md', '# Nothing here\n', 0));
    await run();
    expect(vscodeStub._test.notifications.info.slice(infos)).toEqual(['No diagrams found in this file.']);

    const warnings = vscodeStub._test.notifications.warn.length;
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/goto/flows.puml', '@startuml\nA -> B\n@enduml', 0, { languageId: 'plantuml' }));
    try {
      await run();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['Open a Markdown file to go to one of its diagrams.']);
    expect(vscodeStub._test.quickPicksShown).toHaveLength(shown + 1);
    expect(vscodeStub._test.shownDocuments).toHaveLength(moved);
  });
});

describe('copying SVG text (dist)', () => {
  const copies = (): string[] => vscodeStub._test.clipboardWrites;
  const run = async (...args: unknown[]): Promise<void> => {
    await vscodeStub._test.registeredCommands.get('plantumlLocal.copySvgText')?.(...args);
  };

  it('copies the block under the cursor as the SVG export writes it, without writing a file', async () => {
    const editor = makeEditor('file:///c/copy/design.md', `intro\n\n${NAMED_BLOCK}`, 3);
    vscodeStub._test.setActiveEditor(editor);
    const written = vscodeStub._test.writtenFiles.size;
    const count = copies().length;
    const infos = vscodeStub._test.notifications.info.length;
    try {
      await run();
      expect(copies()).toHaveLength(count + 1);
      const svg = copies().at(-1) ?? '';
      expect(svg).toMatch(/^<svg/);
      expect(svg).toContain('hi');
      expect(svg).toContain('fill="#FFFFFF"');
      expect(svg).not.toMatch(/<script/i);
      expect(vscodeStub._test.writtenFiles.size).toBe(written);
      expect(vscodeStub._test.notifications.info.slice(infos)).toEqual(['Copied the diagram as SVG text.']);

      // The same text the export writes.
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportSvg')?.();
      expect(vscodeStub._test.writtenFiles.get('file:///c/copy/images/orders.svg')).toBe(svg);
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
  });

  it.each(['"newpage"', '"new" + "page"'])('refuses a first page from %s before opening the PNG panel for either copy or export', async (value) => {
    const panels = vscodeStub._test.webviewPanels.length;
    const writes = vscodeStub._test.fileWrites.length;
    const errors = vscodeStub._test.notifications.error.length;
    const source = ['@startuml', '!$cut = ' + value, 'A -> B', '$cut', 'B -> A', '@enduml'].join('\n');
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/pngcopy/pages.puml', source, 2, { languageId: 'plantuml' }));
    try {
      await run();
      await vscodeStub._test.registeredCommands.get('plantumlLocal.exportPng')?.();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    expect(vscodeStub._test.fileWrites).toHaveLength(writes);
    expect(vscodeStub._test.notifications.error.slice(errors)).toEqual([expect.stringContaining('newpage'), expect.stringContaining('newpage')]);
  });

  it('copies from an untitled document and in a restricted workspace, where nothing is written', async () => {
    const count = copies().length;
    const warnings = vscodeStub._test.notifications.warn.length;
    vscodeStub._test.setActiveEditor(makeEditor('untitled:Untitled-1', NAMED_BLOCK, 1, { isUntitled: true }));
    try {
      await run();
      expect(copies()).toHaveLength(count + 1);
      expect(copies().at(-1)).toContain('hi');

      vscodeStub.workspace.isTrusted = false;
      await run();
      expect(copies()).toHaveLength(count + 2);
    } finally {
      vscodeStub.workspace.isTrusted = true;
      vscodeStub._test.setActiveEditor(undefined);
    }
    // Neither the export's refusal of an untitled document nor Restricted Mode's.
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([]);
  });

  it('copies the diagram a file and a line name, as the .puml preview asks, wherever the cursor is', async () => {
    const flows = makeEditor('file:///c/copyview/flows.puml', '@startuml(id=orders)\nAlice -> Bob : named\n@enduml\n\n@startuml\nC -> D : second\n@enduml', 0, {
      languageId: 'plantuml',
    });
    vscodeStub._test.openDocument(flows.document);
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/copyview/other.md', NAMED_BLOCK, 1));
    const count = copies().length;
    try {
      await run({ uri: 'file:///c/copyview/flows.puml', line: 4 });
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(flows.document);
    }
    expect(copies()).toHaveLength(count + 1);
    expect(copies().at(-1)).toContain('second');
    expect(copies().at(-1)).not.toContain('named');
  });

  it('copies nothing for a diagram the engine rejects, and points to the Problems panel', async () => {
    vscodeStub._test.setActiveEditor(
      makeEditor('file:///c/copybad/design.md', ['```plantuml', '@startuml', 'Alice -> Bob', 'this is not valid ;;; [[[', '@enduml', '```'].join('\n'), 2)
    );
    const count = copies().length;
    const errors = vscodeStub._test.notifications.error.length;
    try {
      await run();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(copies()).toHaveLength(count);
    expect(vscodeStub._test.notifications.error.slice(errors)).toEqual([
      expect.stringMatching(/^Could not copy the diagram: PlantUML error on line 4: /) as unknown,
    ]);
  });

  const HOSTILE = '[here](command:workbench.action.quickOpen?%5B%22seen%22%5D)';

  it.each([
    ['an assertion', `!assert 1 == 2 : "Press ${HOSTILE} to repair"`],
    ['the path of an include', `!include ${HOSTILE}`],
    ['the name of a theme', `!theme ${HOSTILE}`],
  ])('says %s as written, with no link in it', async (_what, line) => {
    vscodeStub._test.setActiveEditor(
      makeEditor('file:///c/copylink/flows.puml', ['@startuml', line, 'Alice -> Bob', '@enduml'].join('\n'), 2, { languageId: 'plantuml' })
    );
    const errors = vscodeStub._test.notifications.error.length;
    try {
      await run();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    const [message, ...rest] = vscodeStub._test.notifications.error.slice(errors);
    expect(rest).toEqual([]);
    expect(message).toMatch(/^Could not copy the diagram: /);
    expect(asSeen(message)).toContain(HOSTILE);
    expect(message).not.toMatch(MESSAGE_LINK);
  });

  it('asks for a new name in the place of one that holds a link', async () => {
    const editor = makeEditor('file:///c/namelink/doc.md', [`\`\`\`plantuml ${HOSTILE}`, '@startuml', 'A -> B', '@enduml', '```'].join('\n'), 0);
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.openDocument(editor.document);
    const prompts = vscodeStub._test.inputBoxPrompts.length;
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.assignDiagramName')?.('file:///c/namelink/doc.md', 0, 1);
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(editor.document);
    }
    const [prompt, ...rest] = vscodeStub._test.inputBoxPrompts.slice(prompts);
    expect(rest).toEqual([]);
    expect(asSeen(prompt)).toContain(`replaces ${HOSTILE} and`);
    expect(prompt).not.toMatch(MESSAGE_LINK);
  });

  it('says when the clipboard does not take the text, and asks where to put the cursor', async () => {
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/copyheld/design.md', `intro\n\n${NAMED_BLOCK}`, 3));
    const count = copies().length;
    const errors = vscodeStub._test.notifications.error.length;
    const warnings = vscodeStub._test.notifications.warn.length;
    vscodeStub._test.failClipboard = true;
    try {
      await run();
    } finally {
      vscodeStub._test.failClipboard = false;
    }
    expect(copies()).toHaveLength(count);
    expect(vscodeStub._test.notifications.error.slice(errors)).toEqual([
      'Could not copy the diagram: The clipboard did not take the text. Try again, or export the diagram as SVG.',
    ]);

    // Outside the block, with two blocks to choose between: nothing to copy.
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/copyheld/two.md', [NAMED_BLOCK, '', NAMED_BLOCK.replace('orders', 'billing')].join('\n'), 5));
    try {
      await run();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(copies()).toHaveLength(count);
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['Place the cursor inside the PlantUML code block you want to export.']);
  });
});

describe('exporting a diagram whose copy failed (dist)', () => {
  /**
   * What *Export as SVG* exports, the diagram at the cursor not taken by the
   * clipboard and the document edited to say `text` before it is pressed, or
   * left as it was; and the warnings shown.
   */
  const pressed = async (editor: TextEditorStub, text?: string): Promise<{ exported: unknown[]; said: string[] }> => {
    const calls = vscodeStub._test.commandCalls.length;
    const warnings = vscodeStub._test.notifications.warn.length;
    const showErrorMessage = vscodeStub.window.showErrorMessage;
    vscodeStub.window.showErrorMessage = (...args) => {
      if (text !== undefined) {
        editor.document.setText(text);
        editor.document.version += 1;
      }
      return showErrorMessage(...args);
    };
    vscodeStub._test.setActiveEditor(editor);
    vscodeStub._test.failClipboard = true;
    vscodeStub._test.notificationReply = 'Export as SVG';
    try {
      await vscodeStub._test.registeredCommands.get('plantumlLocal.copySvgText')?.();
    } finally {
      vscodeStub.window.showErrorMessage = showErrorMessage;
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.failClipboard = false;
      vscodeStub._test.notificationReply = null;
    }
    return {
      exported: vscodeStub._test.commandCalls.slice(calls).flatMap(({ id, args }) => (id === 'plantumlLocal.exportSvg' ? args : [])),
      said: vscodeStub._test.notifications.warn.slice(warnings),
    };
  };
  const UNNAMED = NAMED_BLOCK.replace(' orders', '');

  it('finds it by its name once the document is edited, and by its line until then', async () => {
    const uri = 'file:///c/copymoved/design.md';
    const other = NAMED_BLOCK.replace('orders', 'billing');
    expect(await pressed(makeEditor(uri, NAMED_BLOCK, 1))).toEqual({ exported: [{ uri, line: 0 }], said: [] });
    expect(await pressed(makeEditor(uri, NAMED_BLOCK, 1), `${other}\n\n${NAMED_BLOCK}`)).toEqual({ exported: [{ uri, line: 6 }], said: [] });
    // Without a name, or with its name gone, it is not known where it is.
    const changed = { exported: [], said: ['The file has changed. Check the diagram again.'] };
    expect(await pressed(makeEditor(uri, UNNAMED, 1))).toEqual({ exported: [{ uri, line: 0 }], said: [] });
    expect(await pressed(makeEditor(uri, UNNAMED, 1), `${other}\n\n${UNNAMED}`)).toEqual(changed);
    expect(await pressed(makeEditor(uri, NAMED_BLOCK, 1), other)).toEqual(changed);
  });
});

describe('diagram lenses (dist)', () => {
  const FLOWS = ['@startuml(id=first)', 'Alice -> Bob : first', '@enduml', '', '@startuml(id=second)', 'Carol -> Dave : second', '@enduml', ''].join(
    '\n'
  );
  const lensesOf = (document: TextEditorStub['document']): CodeLensStub[] => {
    const registration = vscodeStub._test.codeLensProviders[0];
    if (registration === undefined) {
      throw new Error('no code lens provider registered');
    }
    return registration.provider.provideCodeLenses(document, { isCancellationRequested: false }) ?? [];
  };
  const summary = (lens: CodeLensStub): [number, string | undefined] => [lens.range.start.line, lens.command?.title];
  const run = async (lens: CodeLensStub | undefined): Promise<void> => {
    await vscodeStub._test.registeredCommands.get(lens?.command?.command ?? '')?.(...(lens?.command?.arguments ?? []));
  };
  const written = (folder: string): string[] => [...vscodeStub._test.writtenFiles.keys()].filter((key) => key.startsWith(folder)).sort();
  const commandsSince = (count: number): { id: string; args: unknown[] }[] =>
    vscodeStub._test.commandCalls.slice(count).filter((call) => call.id !== 'setContext');

  it('is registered for Markdown and PlantUML files, and says when its lenses change', () => {
    expect(vscodeStub._test.codeLensProviders).toHaveLength(1);
    expect(vscodeStub._test.codeLensProviders[0]?.selector).toEqual([{ language: 'markdown' }, { language: 'plantuml' }]);
    expect(typeof vscodeStub._test.codeLensProviders[0]?.provider.onDidChangeCodeLenses).toBe('function');
  });

  it('puts Preview, Export SVG and Export PNG above each diagram of a PlantUML file, naming the document as it is', () => {
    const lenses = lensesOf(makeEditor('file:///c/lens/flows.puml', FLOWS, 0, { languageId: 'plantuml' }).document);
    expect(lenses.map(summary)).toEqual([
      [0, 'Preview'],
      [0, 'Export SVG'],
      [0, 'Export PNG'],
      [4, 'Preview'],
      [4, 'Export SVG'],
      [4, 'Export PNG'],
    ]);
    expect(lenses[4]?.command).toEqual({
      title: 'Export SVG',
      command: 'plantumlLocal.diagramAction',
      arguments: [{ action: 'svg', uri: 'file:///c/lens/flows.puml', version: 1, line: 4, name: 'second' }],
    });
    // A file with no start line holds lines to include: nothing to act on.
    const shared = makeEditor('file:///c/lens/shared.iuml', '!procedure $x()\nA -> B\n!endprocedure\n', 0, { languageId: 'plantuml' });
    expect(lensesOf(shared.document)).toEqual([]);
  });

  it('puts them above a Markdown block, and Preview only above a block holding several diagrams', () => {
    const text = ['# Doc', '', NAMED_BLOCK, '', '```plantuml', '@startuml', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml', '```'].join('\n');
    const lenses = lensesOf(makeEditor('file:///c/lens/doc.md', text, 0).document);
    expect(lenses.map(summary)).toEqual([
      [2, 'Preview'],
      [2, 'Export SVG'],
      [2, 'Export PNG'],
      [8, 'Preview'],
    ]);
    expect(lenses[0]?.command?.arguments).toEqual([{ action: 'preview', uri: 'file:///c/lens/doc.md', version: 1, line: 2, name: 'orders' }]);
    expect(lenses[3]?.command?.arguments).toEqual([{ action: 'preview', uri: 'file:///c/lens/doc.md', version: 1, line: 8, name: null }]);
  });

  it('shows none while plantumlLocal.codeLens.enabled is off for the document, and says so when that changes', () => {
    const editor = makeEditor('file:///c/lensoff/flows.puml', FLOWS, 0, { languageId: 'plantuml' });
    let changes = 0;
    const listening = vscodeStub._test.codeLensProviders[0]!.provider.onDidChangeCodeLenses!(() => {
      changes += 1;
    });
    try {
      vscodeStub._test.setConfiguration('codeLens.enabled', false, 'file:///c/lensoff');
      expect(changes).toBe(1);
      expect(lensesOf(editor.document)).toEqual([]);
      // Another folder keeps its lenses.
      expect(lensesOf(makeEditor('file:///c/lens/flows.puml', FLOWS, 0, { languageId: 'plantuml' }).document)).toHaveLength(6);
    } finally {
      vscodeStub._test.setConfiguration('codeLens.enabled', undefined, 'file:///c/lensoff');
      listening.dispose();
    }
    expect(changes).toBe(2);
    expect(lensesOf(editor.document)).toHaveLength(6);
  });

  it('exports the diagram the lens belongs to, wherever the cursor is', async () => {
    const flows = makeEditor('file:///c/lensexport/flows.puml', FLOWS, 0, { languageId: 'plantuml' });
    vscodeStub._test.openDocument(flows.document);
    // The cursor is in another document meanwhile.
    vscodeStub._test.setActiveEditor(makeEditor('file:///c/lensexport/other.md', NAMED_BLOCK, 1));
    try {
      await run(lensesOf(flows.document)[4]);
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(flows.document);
    }
    expect(written('file:///c/lensexport/')).toEqual(['file:///c/lensexport/images/second.svg']);
    expect(vscodeStub._test.writtenFiles.get('file:///c/lensexport/images/second.svg')).toContain('second');
  });

  it('finds a named diagram again once lines were added above it, and leaves an unnamed one alone once its document changed', async () => {
    const flows = makeEditor('file:///c/lensstale/flows.puml', FLOWS, 0, { languageId: 'plantuml' });
    vscodeStub._test.openDocument(flows.document);
    const lens = lensesOf(flows.document)[4];
    // The first diagram grows by a line: the second starts on line 5 now.
    flows.document.setText(FLOWS.replace('Alice -> Bob : first', 'Alice -> Bob : first\nBob -> Alice : again'));
    flows.document.version = 2;

    const blocks = ['```plantuml', '@startuml', 'A -> B : one', '@enduml', '```', '', '```plantuml', '@startuml', 'A -> B : two', '@enduml', '```'];
    const notes = makeEditor('file:///c/lensstale/notes.md', blocks.join('\n'), 0);
    vscodeStub._test.openDocument(notes.document);
    const unnamed = lensesOf(notes.document)[4];
    expect(unnamed?.command?.arguments).toEqual([{ action: 'svg', uri: 'file:///c/lensstale/notes.md', version: 1, line: 6, name: null }]);
    notes.document.setText(['# Title', ...blocks].join('\n'));
    notes.document.version = 2;

    const warnings = vscodeStub._test.notifications.warn.length;
    const prompts = vscodeStub._test.inputBoxPrompts.length;
    try {
      await run(lens);
      await run(unnamed);
    } finally {
      vscodeStub._test.closeDocument(flows.document);
      vscodeStub._test.closeDocument(notes.document);
    }
    expect(written('file:///c/lensstale/')).toEqual(['file:///c/lensstale/images/second.svg']);
    expect(vscodeStub._test.writtenFiles.get('file:///c/lensstale/images/second.svg')).toContain('second');
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['The file has changed. Check the diagram again.']);
    expect(vscodeStub._test.inputBoxPrompts).toHaveLength(prompts);
  });

  it("opens the .puml preview on the lens's diagram, leaving the cursor where it is", async () => {
    // Named apart from the other tests' flows.puml: the viewer tests find their panel by its title.
    const flows = makeEditor('file:///c/lensview/lensed.puml', FLOWS, 0, { languageId: 'plantuml' });
    vscodeStub._test.openDocument(flows.document);
    vscodeStub._test.setActiveEditor(flows);
    const before = vscodeStub._test.webviewPanels.length;
    try {
      await run(lensesOf(flows.document)[3]);
      const panel = vscodeStub._test.webviewPanels[before];
      expect(panel).toMatchObject({ viewType: 'plantumlLocal.viewer', title: 'Preview: lensed.puml' });
      expect(panel?.column).toBe(vscodeStub.ViewColumn.Beside);
      panel?.receive({ type: 'ready' });
      const posted = (): { type: string; items?: string[]; selected?: number }[] =>
        (panel?.webview.posted ?? []) as { type: string; items?: string[]; selected?: number }[];
      expect(await waitFor(() => posted().some((message) => message.type === 'render'), 30_000)).toBe(true);
      expect(posted().find((message) => message.type === 'diagrams')).toMatchObject({
        items: ['first (line 1)', 'second (line 5)'],
        selected: 1,
      });
      expect(flows.selection.active.line).toBe(0);
      panel?.dispose();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
      vscodeStub._test.closeDocument(flows.document);
    }
  });

  it("selects a Markdown block's source and opens the Markdown preview beside it", async () => {
    const editor = makeEditor('file:///c/lensmd/doc.md', `# Doc\n\n${NAMED_BLOCK}\n`, 0);
    vscodeStub._test.openDocument(editor.document);
    const calls = vscodeStub._test.commandCalls.length;
    try {
      await run(lensesOf(editor.document)[0]);
    } finally {
      vscodeStub._test.closeDocument(editor.document);
    }
    expect(vscodeStub._test.shownDocuments.at(-1)).toEqual({ uri: 'file:///c/lensmd/doc.md', line: 2 });
    expect(commandsSince(calls)).toEqual([{ id: 'markdown.showPreviewToSide', args: [editor.document.uri] }]);
  });

  it('acts on nothing for an argument it did not make, or a document that is not open', async () => {
    const warnings = vscodeStub._test.notifications.warn.length;
    const calls = vscodeStub._test.commandCalls.length;
    const panels = vscodeStub._test.webviewPanels.length;
    const command = vscodeStub._test.registeredCommands.get('plantumlLocal.diagramAction')!;
    await command({ action: 'open', uri: 'file:///c/lens/flows.puml', version: 1, line: 0, name: null });
    await command('file:///c/lens/flows.puml');
    expect(vscodeStub._test.notifications.warn).toHaveLength(warnings);
    await command({ action: 'preview', uri: 'file:///c/lens/absent.puml', version: 1, line: 0, name: null });
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual(['The file has changed. Check the diagram again.']);
    expect(commandsSince(calls)).toEqual([]);
    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
  });
});

describe('copying a diagram as PNG (dist)', () => {
  const run = async (...args: unknown[]): Promise<void> => {
    await vscodeStub._test.registeredCommands.get('plantumlLocal.copyPng')?.(...args);
  };
  const panelsOpen = (): WebviewPanelStub[] =>
    vscodeStub._test.webviewPanels.filter((panel) => panel.viewType === 'plantumlLocal.pngCopy' && !panel.disposed);
  interface Shown { type: string; token: number; name: string; size: string; notes: string; svg: string; width: number; height: number; background: string }
  const posted = (panel: WebviewPanelStub, type: string): Record<string, unknown>[] =>
    (panel.webview.posted as Record<string, unknown>[]).filter((message) => message['type'] === type);
  /** Runs the command on `editor` and answers as the page does once it is loaded: the panel, and the picture it was sent. */
  const open = async (editor: TextEditorStub, ...args: unknown[]): Promise<{ panel: WebviewPanelStub; shown: Shown }> => {
    vscodeStub._test.setActiveEditor(editor);
    await run(...args);
    const panel = panelsOpen().at(-1);
    if (panel === undefined) {
      throw new Error('no panel was opened');
    }
    if (posted(panel, 'show').length === 0) {
      panel.receive({ type: 'ready' });
    }
    return { panel, shown: posted(panel, 'show').at(-1) as unknown as Shown };
  };
  const closeAll = (): void => {
    for (const panel of panelsOpen()) {
      panel.dispose();
    }
    vscodeStub._test.setActiveEditor(undefined);
  };

  it('shows the picture in a panel, and copies it at a press of its button, without writing a file', async () => {
    const written = vscodeStub._test.writtenFiles.size;
    const infos = vscodeStub._test.notifications.info.length;
    const texts = vscodeStub._test.clipboardWrites.length;
    try {
      const { panel, shown } = await open(makeEditor('file:///c/pngcopy/design.md', `intro\n\n${NAMED_BLOCK}`, 3));
      expect(panel.title).toBe('Copy Diagram as PNG');
      expect(panel.webview.html).toContain('/media/png/copy.js');
      expect(panel.webview.html).toContain('id="copy"');
      // The page is given the picture as Export Diagram as PNG draws it: the
      // export palette, the size at plantumlLocal.exportPngScale.
      expect(shown).toMatchObject({ type: 'show', name: 'orders', notes: '', background: '#FFFFFF' });
      expect(shown.svg).toMatch(/^<svg/);
      expect(shown.svg).toContain('hi');
      expect(shown.svg).not.toMatch(/<script/i);
      expect(shown.width).toBeGreaterThan(0);
      expect(shown.size).toBe(`${String(shown.width)} × ${String(shown.height)} pixels`);

      // The press: the page asks, and is told to go on; then says it is done.
      panel.receive({ type: 'copy', token: shown.token, id: 1 });
      expect(posted(panel, 'go')).toEqual([{ type: 'go', token: shown.token, id: 1 }]);
      expect(panel.disposed).toBe(false);
      panel.receive({ type: 'copied', token: shown.token, id: 1 });
      await waitFor(() => vscodeStub._test.notifications.info.length > infos);
      expect(panel.disposed).toBe(true);
      expect(vscodeStub._test.notifications.info.slice(infos)).toEqual(['Copied the diagram to the clipboard.']);
      // No file, and no text put on the clipboard in the image's place.
      expect(vscodeStub._test.writtenFiles.size).toBe(written);
      expect(vscodeStub._test.clipboardWrites).toHaveLength(texts);
    } finally {
      closeAll();
    }
  });

  it('refuses a copy when the source changed before the panel opened', async () => {
    const editor = makeEditor('file:///c/pngcopy/early.md', NAMED_BLOCK, 1);
    // Let editor activation and the menu scan complete before Copy reads it.
    vscodeStub._test.setActiveEditor(editor);
    const get = editor.document.getText;
    let read = false;
    editor.document.getText = () => {
      if (!read) {
        read = true;
        const original = get();
        editor.document.version++;
        editor.document.setText(NAMED_BLOCK.replace('hi', 'new diagram'));
        return original;
      }
      return get();
    };
    try {
      await run();
      const panel = panelsOpen().at(-1);
      if (panel === undefined) {
        throw new Error('no panel was opened');
      }
      panel.receive({ type: 'ready' });
      const shown = posted(panel, 'show').at(-1) as unknown as Shown;
      expect(shown.svg).toContain('>hi<');
      expect(editor.document.getText()).toContain('new diagram');
      panel.receive({ type: 'copy', token: shown.token, id: 1 });
      expect(posted(panel, 'stale').at(-1)).toEqual({ type: 'stale', token: shown.token });
      expect(posted(panel, 'go')).toEqual([]);
      expect(posted(panel, 'refuse')).toHaveLength(1);
    } finally {
      closeAll();
    }
  });

  it('restores the disabled copy button when a stale panel reloads', async () => {
    const editor = makeEditor('file:///c/pngcopy/reload.md', NAMED_BLOCK, 1);
    try {
      const { panel, shown } = await open(editor);
      editor.document.setText('# no diagram');
      vscodeStub._test.changeDocument(editor.document);
      expect(posted(panel, 'stale')).toHaveLength(1);
      panel.receive({ type: 'ready' });
      expect(posted(panel, 'show')).toHaveLength(2);
      expect(panel.webview.posted.at(-1)).toEqual({ type: 'stale', token: shown.token });
    } finally {
      closeAll();
    }
  });

  it('refuses a press once the diagram has changed, and takes it again when the change is undone', async () => {
    const path = 'file:///c/pngcopy/changing.md';
    const editor = makeEditor(path, NAMED_BLOCK, 1);
    try {
      const { panel, shown } = await open(editor);
      // An edit elsewhere in the file leaves the picture what the diagram draws.
      vscodeStub._test.changeDocument(makeEditor(path, `A new paragraph.\n\n${NAMED_BLOCK}`, 1).document);
      expect(posted(panel, 'stale')).toEqual([]);

      vscodeStub._test.changeDocument(makeEditor(path, NAMED_BLOCK.replace('hi', 'hello'), 1).document);
      expect(posted(panel, 'stale')).toEqual([{ type: 'stale', token: shown.token }]);
      panel.receive({ type: 'copy', token: shown.token, id: 1 });
      expect(posted(panel, 'go')).toEqual([]);
      expect(posted(panel, 'refuse')).toEqual([
        { type: 'refuse', token: shown.token, id: 1, message: 'The diagram has changed since this picture was made. Run Copy Diagram as PNG again.' },
      ]);
      // A copy that was refused is not taken for done.
      panel.receive({ type: 'copied', token: shown.token, id: 1 });
      expect(panel.disposed).toBe(false);

      vscodeStub._test.changeDocument(editor.document);
      expect(posted(panel, 'fresh')).toEqual([{ type: 'fresh', token: shown.token }]);
      panel.receive({ type: 'copy', token: shown.token, id: 2 });
      expect(posted(panel, 'go')).toEqual([{ type: 'go', token: shown.token, id: 2 }]);

      // Closing the file leaves nothing to compare the picture with.
      vscodeStub._test.openDocument(editor.document);
      vscodeStub._test.closeDocument(editor.document);
      expect(posted(panel, 'stale')).toHaveLength(2);
    } finally {
      closeAll();
    }
  });

  it('shows the next diagram in the same panel, and takes nothing more for the one before', async () => {
    const infos = vscodeStub._test.notifications.info.length;
    try {
      const first = await open(makeEditor('file:///c/pngcopy/first.md', NAMED_BLOCK, 1));
      const second = await open(
        makeEditor('file:///c/pngcopy/flows.puml', '@startuml\nC -> D : second\n@enduml\n\n@startuml\nE -> F : third\n@enduml', 5, { languageId: 'plantuml' })
      );
      expect(second.panel).toBe(first.panel);
      expect(panelsOpen()).toHaveLength(1);
      expect(first.panel.revealed).toBe(1);
      expect(second.shown.token).not.toBe(first.shown.token);
      // The diagram under the cursor, named by its place in the file.
      expect(second.shown.name).toBe('Diagram 2 of flows.puml');
      expect(second.shown.svg).toContain('third');
      expect(second.shown.svg).not.toContain('second');

      first.panel.receive({ type: 'copy', token: first.shown.token, id: 1 });
      expect(posted(first.panel, 'go')).toEqual([]);
      // The page loaded again, as after its tab was hidden, is shown the same picture.
      first.panel.receive({ type: 'ready' });
      expect(posted(first.panel, 'show').at(-1)).toEqual(second.shown);
    } finally {
      closeAll();
    }
    expect(vscodeStub._test.notifications.info.slice(infos)).toEqual([]);
  });

  it('acts on nothing else the page sends, and on nothing after the panel is closed', async () => {
    const infos = vscodeStub._test.notifications.info.length;
    try {
      const { panel, shown } = await open(makeEditor('file:///c/pngcopy/guarded.md', NAMED_BLOCK, 1));
      const before = panel.webview.posted.length;
      for (const message of [
        null,
        'copy',
        { type: 'copy' },
        { type: 'copy', token: shown.token },
        { type: 'copy', token: shown.token, id: 0 },
        { type: 'copy', token: shown.token, id: 1.5 },
        { type: 'copy', token: String(shown.token), id: 1 },
        { type: 'copy', token: shown.token + 1, id: 1 },
        // Done, of a copy that was never asked for.
        { type: 'copied', token: shown.token, id: 7 },
        { type: 'export', token: shown.token, id: 1 },
      ]) {
        panel.receive(message);
      }
      expect(panel.webview.posted).toHaveLength(before);
      expect(panel.disposed).toBe(false);

      panel.receive({ type: 'copy', token: shown.token, id: 3 });
      panel.dispose();
      panel.receive({ type: 'copied', token: shown.token, id: 3 });
    } finally {
      closeAll();
    }
    expect(vscodeStub._test.notifications.info.slice(infos)).toEqual([]);
  });

  it('opens no panel for a diagram the engine rejects, and points to the Problems panel', async () => {
    const errors = vscodeStub._test.notifications.error.length;
    const panels = vscodeStub._test.webviewPanels.length;
    vscodeStub._test.setActiveEditor(
      makeEditor('file:///c/pngcopy/bad.md', ['```plantuml', '@startuml', 'Alice -> Bob', 'this is not valid ;;; [[[', '@enduml', '```'].join('\n'), 2)
    );
    try {
      await run();
    } finally {
      vscodeStub._test.setActiveEditor(undefined);
    }
    expect(vscodeStub._test.webviewPanels).toHaveLength(panels);
    expect(vscodeStub._test.notifications.error.slice(errors)).toHaveLength(1);
    expect(vscodeStub._test.notifications.error.at(-1)).toMatch(/^Could not copy the diagram: /);
  });

  it('copies from an untitled document and in a restricted workspace, where nothing is written', async () => {
    const warnings = vscodeStub._test.notifications.warn.length;
    try {
      const untitled = await open(makeEditor('untitled:Untitled-1', NAMED_BLOCK, 1, { isUntitled: true }));
      expect(untitled.shown.svg).toContain('hi');
      untitled.panel.dispose();

      vscodeStub.workspace.isTrusted = false;
      const restricted = await open(makeEditor('file:///c/pngcopy/restricted.md', NAMED_BLOCK, 1));
      expect(restricted.shown.svg).toContain('hi');
    } finally {
      vscodeStub.workspace.isTrusted = true;
      closeAll();
    }
    expect(vscodeStub._test.notifications.warn.slice(warnings)).toEqual([]);
  });
});
