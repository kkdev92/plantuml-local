import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';

import { makeEditor, vscodeStub } from './helpers/extension-harness';
import type { CompletionItemStub, MarkdownStringStub, SignatureHelpStub, TextEditorStub } from './helpers/vscode-stub';
import { englishMessages } from '../../src/core/messages';
import { expandSnippet, SNIPPETS } from '../../src/language/completion';
import { codeBlock, escapeLines, escapeMarkdown, helpMarkdown, inlineCode } from '../../src/language/hover';
import { propertyHelp, skinparamHelp, STYLE_RULES } from '../../src/language/style';

describe('completion (dist)', () => {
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

  it('is registered for Markdown and PlantUML files, opening on the characters suggestions follow', () => {
    expect(vscodeStub._test.completionProviders).toHaveLength(3);
    expect(vscodeStub._test.completionProviders[0]?.selector).toEqual([
      { language: 'markdown' },
      { language: 'plantuml' },
    ]);
    expect(vscodeStub._test.completionProviders[0]?.triggers).toEqual(['@', '!', '&', ' ', '$']);
  });

  it('completes the path of a local include, and goes to its file, in files on disk', async () => {
    const onDisk = [
      { language: 'markdown', scheme: 'file' },
      { language: 'plantuml', scheme: 'file' },
    ];
    expect(vscodeStub._test.completionProviders[1]?.selector).toEqual(onDisk);
    expect(vscodeStub._test.completionProviders[1]?.triggers).toEqual([' ', '/', '\\']);
    // Go to Definition of what diagrams define comes first, for every document.
    expect(vscodeStub._test.definitionProviders.map((registered) => registered.selector)).toEqual([
      [{ language: 'markdown' }, { language: 'plantuml' }],
      onDisk,
    ]);
    // The stub's workspace folder is no folder on disk: nothing is looked for in it.
    const document = makeEditor('file:///c/inc/a.puml', '!include common.puml', 0, { languageId: 'plantuml' }).document;
    await expect(
      vscodeStub._test.definitionProviders[1]?.provider.provideDefinition(document, new vscodeStub.Position(0, 12))
    ).resolves.toBeUndefined();
    await expect(
      vscodeStub._test.completionProviders[1]?.provider.provideCompletionItems(document, new vscodeStub.Position(0, 9))
    ).resolves.toBeUndefined();
  });

  it('completes the path of a bundled library after the < of an include, wherever the diagram is written', async () => {
    const registration = vscodeStub._test.completionProviders[2];
    expect(registration?.selector).toEqual([{ language: 'markdown' }, { language: 'plantuml' }]);
    expect(registration?.triggers).toEqual(['<', '/']);
    const offered = async (
      document: TextEditorStub['document'],
      line: number,
      character: number
    ): Promise<{ label: unknown; insert: unknown; kind: unknown; from: number; again: boolean }[]> =>
      ((await registration?.provider.provideCompletionItems(document, new vscodeStub.Position(line, character))) ?? []).map(
        (item) => ({
          label: item.label,
          insert: item.insertText,
          kind: item.kind,
          from: item.range?.replacing.start.character ?? -1,
          again: item.command?.command === 'editor.action.triggerSuggest',
        })
      );

    // A document on no disk: the libraries come with the extension.
    const untitled = makeEditor(
      'untitled:Untitled-1',
      ['@startuml', '!include <', '!include <azure/', '!include <azure/Compute/Azu', '!include <C4/C4_Con>', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;
    const folder = vscodeStub.CompletionItemKind.Folder;
    const file = vscodeStub.CompletionItemKind.File;
    expect(await offered(untitled, 1, 10)).toEqual([
      { label: 'azure', insert: 'azure/', kind: folder, from: 10, again: true },
      { label: 'C4', insert: 'C4/', kind: folder, from: 10, again: true },
    ]);
    const azure = await offered(untitled, 2, 16);
    expect(azure).toHaveLength(27);
    expect(azure).toContainEqual({ label: 'Compute', insert: 'Compute/', kind: folder, from: 16, again: true });
    expect(azure).toContainEqual({ label: 'AzureCommon', insert: 'AzureCommon>', kind: file, from: 16, again: false });
    expect(await offered(untitled, 3, 27)).toContainEqual({
      label: 'AzureFunction',
      insert: 'AzureFunction>',
      kind: file,
      from: 24,
      again: false,
    });
    // A path that is closed keeps its >.
    expect(await offered(untitled, 4, 16)).toContainEqual({
      label: 'C4_Context',
      insert: undefined,
      kind: file,
      from: 13,
      again: false,
    });

    // In a block of a Markdown document, past its quote markers; not outside one.
    const markdown = makeEditor(
      'file:///c/complete/library.md',
      ['!include <C4/', '> ```plantuml', '> !include <C4/', '> ```'].join('\n'),
      0
    ).document;
    expect(await offered(markdown, 0, 13)).toEqual([]);
    expect((await offered(markdown, 2, 15)).map((item) => item.label).sort()).toEqual(
      ['C4', 'C4_Component', 'C4_Container', 'C4_Context', 'C4_Deployment', 'C4_Dynamic', 'C4_Sequence']
    );
    // The provider of local paths stays out of a library's path.
    await expect(
      vscodeStub._test.completionProviders[1]?.provider.provideCompletionItems(markdown, new vscodeStub.Position(2, 15))
    ).resolves.toBeUndefined();
  });

  it('suggests in the diagram blocks of a Markdown document only', async () => {
    const document = makeEditor(
      'file:///c/complete/doc.md',
      ['# Title', '@', '```js', '@', '```', '```plantuml', '@', '```'].join('\n'),
      0
    ).document;

    expect(await complete(document, 1, 1)).toBeUndefined();
    expect(await complete(document, 3, 1)).toBeUndefined();
    const items = await complete(document, 6, 1);
    expect(items?.[0]).toMatchObject({ label: '@startuml', insertText: '@startuml' });
    expect(items?.[0]?.range?.replacing.start).toEqual({ line: 6, character: 0 });
  });

  it('offers the themes and icons the engine ships, read from its files', async () => {
    const document = makeEditor(
      'file:///c/complete/flows.puml',
      ['@startuml', '!theme ', 'A -> B : <&', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;

    const themes = (await complete(document, 1, 7))?.map((item) => item.label);
    expect(themes).toContain('cerulean');
    // Left out of the package for the licence its header declares.
    expect(themes).not.toContain('mars');
    expect(themes).toHaveLength(40);

    const icons = await complete(document, 2, 11);
    expect(icons).toHaveLength(223);
    expect(icons?.find((item) => item.label === 'heart')?.insertText).toBe('heart>');
  });

  it('keeps per-line quote spacing outside a completion', async () => {
    const document = makeEditor(
      'file:///c/complete/mixed.md',
      ['> ~~~plantuml', '>@startuml', '>@en', '> ~~~'].join('\n'),
      0
    ).document;
    const items = await complete(document, 2, 4);
    expect(items?.map((item) => item.label)).toEqual(['@enduml']);
    expect(items?.[0]?.range?.replacing).toEqual({
      start: { line: 2, character: 1 },
      end: { line: 2, character: 4 },
    });
  });

  it('leaves the quote markers of a block in a quote outside what it replaces', async () => {
    const document = makeEditor(
      'file:///c/complete/quote.md',
      ['> ```plantuml', '> @startuml', '> @en', '> ```'].join('\n'),
      0
    ).document;

    const items = await complete(document, 2, 5);
    expect(items?.map((item) => item.label)).toEqual(['@enduml']);
    expect(items?.[0]?.range?.replacing).toEqual({
      start: { line: 2, character: 2 },
      end: { line: 2, character: 5 },
    });
  });

  it('goes on with a diagram past an end line in the text of a note, in a block and in a PlantUML file', async () => {
    const diagram = ['@startuml', 'participant "Web shop" as web', 'note over web', '@enduml', '@', 'end note', '', '@enduml'];
    const block = makeEditor('file:///c/complete/note.md', ['```plantuml', ...diagram, '```'].join('\n'), 0).document;
    const file = makeEditor('file:///c/complete/note.puml', diagram.join('\n'), 0, { languageId: 'plantuml' }).document;

    for (const [document, first] of [[block, 1], [file, 0]] as const) {
      expect((await complete(document, first + 4, 1))?.map((item) => item.label)).toEqual(['@enduml']);
      expect((await complete(document, first + 6, 0))?.[0]?.label).toEqual({ label: 'web', description: 'Web shop' });
    }
  });

  describe('aliases, words and snippets', () => {
    /** As VS Code asks while a word is typed, or on Ctrl+Space. */
    const invoke = (document: TextEditorStub['document'], line: number, character: number): Promise<CompletionItemStub[] | undefined> => {
      const registration = vscodeStub._test.completionProviders[0];
      if (registration === undefined) {
        throw new Error('no completion provider registered');
      }
      return registration.provider.provideCompletionItems(
        document,
        new vscodeStub.Position(line, character),
        undefined,
        { triggerKind: vscodeStub.CompletionTriggerKind.Invoke }
      );
    };
    const labelOf = (item: CompletionItemStub): string => (typeof item.label === 'string' ? item.label : item.label.label);
    const inserted = (item: CompletionItemStub | undefined): string =>
      typeof item?.insertText === 'object' ? item.insertText.value : String(item?.insertText);
    const flows = [
      '@startuml',
      'participant "注文係" as A',
      'participant Server as B',
      'A -> B : hello',
      '',
      '@enduml',
      '@startuml',
      'participant "Other" as O',
      'O -> P : elsewhere',
      '@enduml',
    ].join('\n');

    it('offers what the calls of a bundled library declare as aliases of the diagram, each with its label', async () => {
      const document = makeEditor(
        'file:///c/names/c4.puml',
        [
          '@startuml',
          '!include <C4/C4_Context>',
          'Person(customer, "Customer")',
          'System(shop, "Web Shop")',
          'Rel(cu',
          '@enduml',
        ].join('\n'),
        0,
        { languageId: 'plantuml' }
      ).document;

      const items = (await invoke(document, 4, 6)) ?? [];
      expect(items.slice(0, 2)).toMatchObject([
        {
          label: { label: 'customer', description: 'Customer' },
          kind: vscodeStub.CompletionItemKind.Variable,
          detail: 'Alias in this diagram',
        },
        { label: { label: 'shop', description: 'Web Shop' }, detail: 'Alias in this diagram' },
      ]);
      // Once, as an alias: not again as a word of the diagram.
      expect(items.filter((item) => labelOf(item) === 'customer')).toHaveLength(1);
      expect(items.filter((item) => labelOf(item) === 'shop')).toHaveLength(1);
    });

    it('offers the aliases with what they stand for, then the snippets of the diagram type, then its words', async () => {
      const document = makeEditor('file:///c/names/flows.puml', flows, 0, { languageId: 'plantuml' }).document;

      const items = (await invoke(document, 4, 0)) ?? [];
      expect(items.map(labelOf)).toEqual([
        'A',
        'alt',
        'opt',
        'loop',
        'par',
        'ref',
        'note',
        'participant',
        'as',
        'Server',
        'B',
        'hello',
      ]);
      expect(items[0]).toMatchObject({
        label: { label: 'A', description: '注文係' },
        kind: vscodeStub.CompletionItemKind.Variable,
        detail: 'Alias in this diagram',
      });
      expect(items[1]).toMatchObject({
        label: { label: 'alt', description: 'Alternative paths' },
        kind: vscodeStub.CompletionItemKind.Snippet,
        keepWhitespace: true,
      });
      expect(inserted(items[1])).toBe('alt ${1:condition}\n  $2\nelse ${3:otherwise}\n  $4\nend');
      expect(items.at(-1)).toMatchObject({ kind: vscodeStub.CompletionItemKind.Text, detail: 'Word in this diagram' });
      // VS Code sorts by sortText after how well the typed word matches.
      const sorted = [...items].sort((a, b) => String(a.sortText).localeCompare(String(b.sortText)));
      expect(sorted.slice(0, 7).map(labelOf)).toEqual(['A', 'alt', 'opt', 'loop', 'par', 'ref', 'note']);
      expect(items[0]?.range).toEqual({
        inserting: { start: { line: 4, character: 0 }, end: { line: 4, character: 0 } },
        replacing: { start: { line: 4, character: 0 }, end: { line: 4, character: 0 } },
      });
    });

    it('replaces the whole word at the cursor, and leaves it out of the words', async () => {
      const document = makeEditor('file:///c/names/typed.md', '```plantuml\n@startuml\nA -> Server\nSerXY\n@enduml\n```', 0)
        .document;

      const items = (await invoke(document, 3, 3)) ?? [];
      expect(items.map(labelOf)).toEqual(['A', 'Server']);
      expect(items[0]?.range).toEqual({
        inserting: { start: { line: 3, character: 0 }, end: { line: 3, character: 3 } },
        replacing: { start: { line: 3, character: 0 }, end: { line: 3, character: 5 } },
      });
    });

    it('leaves a list of words alone to VS Code in a PlantUML file, unless word suggestions are on there', async () => {
      const source = '@startuml\nA -> Server\nSe\n@enduml';
      const file = makeEditor('file:///c/names/alone.puml', source, 0, { languageId: 'plantuml' }).document;
      const markdown = makeEditor('file:///c/names/alone.md', ['```plantuml', source, '```'].join('\n'), 0).document;

      // By default VS Code lists no words while inline suggestions are on, which cannot be told.
      expect(await invoke(file, 2, 2)).toBeUndefined();
      // In Markdown it lists them, and the list opens only when asked for.
      expect((await invoke(markdown, 3, 2))?.map(labelOf)).toEqual(['A', 'Server']);
      try {
        for (const value of ['currentDocument', 'matchingDocuments', 'allDocuments']) {
          vscodeStub._test.setLanguageConfiguration('plantuml', 'editor.wordBasedSuggestions', value);
          expect((await invoke(file, 2, 2))?.map(labelOf), value).toEqual(['A', 'Server']);
        }
      } finally {
        vscodeStub._test.setLanguageConfiguration('plantuml', 'editor.wordBasedSuggestions', undefined);
      }
    });

    it('offers what follows a trigger character only, and nothing else on one', async () => {
      const document = makeEditor('file:///c/names/space.puml', flows, 0, { languageId: 'plantuml' }).document;

      const typed = await vscodeStub._test.completionProviders[0]?.provider.provideCompletionItems(
        document,
        new vscodeStub.Position(3, 5),
        undefined,
        { triggerKind: vscodeStub.CompletionTriggerKind.TriggerCharacter, triggerCharacter: ' ' }
      );
      expect(typed).toBeUndefined();
      expect((await invoke(document, 3, 5))?.map(labelOf)).toContain('Server');
    });

    it('takes the words of the Markdown block only, and carries its quote markers into a snippet', async () => {
      const document = makeEditor(
        'file:///c/names/quote.md',
        ['# Prose words', '> ```plantuml', '> @startuml', '> participant A', '>   al', '> ```', 'tail'].join('\n'),
        0
      ).document;

      const items = (await invoke(document, 4, 6)) ?? [];
      expect(items.map(labelOf)).toEqual(['alt', 'opt', 'loop', 'par', 'ref', 'note', 'participant', 'A']);
      expect(inserted(items[0])).toBe('alt ${1:condition}\n>     $2\n>   else ${3:otherwise}\n>     $4\n>   end');
      expect(items[0]?.range?.replacing).toEqual({
        start: { line: 4, character: 4 },
        end: { line: 4, character: 6 },
      });
      // Outside the block: VS Code's own suggestions.
      expect(await invoke(document, 0, 7)).toBeUndefined();
      expect(await invoke(document, 6, 4)).toBeUndefined();
    });

    it('offers nothing where a name would end the block: in its quote markers, or left of its list item', async () => {
      const quote = makeEditor(
        'file:///c/names/markers.md',
        ['> ```plantuml', '> participant "Web shop" as web', '>  we -> Bank', '>', '> ```'].join('\n'),
        0
      ).document;
      const list = makeEditor(
        'file:///c/names/item.md',
        ['> 1. ```plantuml', '>    participant "Web shop" as web', '>', '>    ', '>    ```'].join('\n'),
        0
      ).document;
      const first = async (document: TextEditorStub['document'], line: number, character: number): Promise<unknown> =>
        (await invoke(document, line, character))?.map(labelOf)[0];

      for (const character of [0, 1]) {
        expect(await first(quote, 2, character), String(character)).toBeUndefined();
      }
      for (const character of [2, 3, 5]) {
        expect(await first(quote, 2, character), String(character)).toBe('web');
      }
      // Without its space, the marker keeps the line in the quote, but not in the list item.
      expect(await first(quote, 3, 1)).toBe('web');
      expect(await first(list, 2, 1)).toBeUndefined();
      expect(await first(list, 3, 5)).toBe('web');
    });

    it('goes on with a block left open on the empty last line of the document', async () => {
      const at = async (...lines: string[]): Promise<unknown> => {
        const document = makeEditor('file:///c/names/open.md', [...lines, ''].join('\n'), 0).document;
        return (await invoke(document, lines.length, 0))?.map(labelOf)[0];
      };

      expect(await at('```plantuml', 'participant "Web shop" as web')).toBe('web');
      // Text there would end the quote or the list item, and the block in it.
      expect(await at('> ```plantuml', '> participant "Web shop" as web')).toBeUndefined();
      expect(await at('- ```plantuml', '  participant "Web shop" as web')).toBeUndefined();
      expect(await at('```plantuml', 'participant "Web shop" as web', '```')).toBeUndefined();
    });

    it('offers nothing in a comment, in quoted text, or where nothing is found', async () => {
      const document = makeEditor(
        'file:///c/names/quiet.puml',
        ['@startuml', "' a comment", 'participant "Web" as W', '@enduml', '@startuml', '', '@enduml'].join('\n'),
        0,
        { languageId: 'plantuml' }
      ).document;

      expect(await invoke(document, 1, 5)).toBeUndefined();
      expect(await invoke(document, 2, 15)).toBeUndefined();
      expect(await invoke(document, 5, 0)).toBeUndefined();
    });

    it('leaves out the words where word suggestions are turned off for PlantUML, in a Markdown block too', async () => {
      const file = makeEditor('file:///c/names/off.puml', flows, 0, { languageId: 'plantuml' }).document;
      const markdown = makeEditor('file:///c/names/off.md', ['```plantuml', flows, '```'].join('\n'), 0).document;
      try {
        vscodeStub._test.setLanguageConfiguration('markdown', 'editor.wordBasedSuggestions', 'off');
        // In a block, VS Code reads the settings of the language at the cursor.
        expect((await invoke(markdown, 5, 0))?.map(labelOf)).toContain('hello');

        vscodeStub._test.setLanguageConfiguration('plantuml', 'editor.wordBasedSuggestions', 'off');
        for (const [document, line] of [
          [file, 4],
          [markdown, 5],
        ] as const) {
          expect((await invoke(document, line, 0))?.map(labelOf)).toEqual(['A', 'alt', 'opt', 'loop', 'par', 'ref', 'note']);
        }
      } finally {
        vscodeStub._test.setLanguageConfiguration('markdown', 'editor.wordBasedSuggestions', undefined);
        vscodeStub._test.setLanguageConfiguration('plantuml', 'editor.wordBasedSuggestions', undefined);
      }
    });
  });
});

describe('style items and skinparams in completion and hovers (dist)', () => {
  /** As VS Code asks while a word is typed, or on Ctrl+Space. */
  const invoke = async (document: TextEditorStub['document'], line: number, character: number): Promise<CompletionItemStub[] | undefined> =>
    await vscodeStub._test.completionProviders[0]?.provider.provideCompletionItems(
      document,
      new vscodeStub.Position(line, character),
      undefined,
      { triggerKind: vscodeStub.CompletionTriggerKind.Invoke }
    );
  const labelOf = (item: CompletionItemStub): string => (typeof item.label === 'string' ? item.label : item.label.label);
  /** The hover at the position: its sections, as Markdown, and the columns it is for on its line. */
  const hoverAt = async (
    document: TextEditorStub['document'],
    line: number,
    character: number
  ): Promise<{ sections: string[]; columns: [number, number] } | undefined> => {
    const hover = await vscodeStub._test.hoverProviders[0]?.provider.provideHover(document, new vscodeStub.Position(line, character), {
      isCancellationRequested: false,
    });
    if (hover === undefined) {
      return undefined;
    }
    for (const section of hover.contents) {
      expect(section.isTrusted).toBe(false);
      expect(section.supportHtml).toBe(false);
    }
    return {
      sections: hover.contents.map((section) => section.value),
      columns: [hover.range?.start.character ?? -1, hover.range?.end.character ?? -1],
    };
  };
  const participant = STYLE_RULES.find(({ selectors }) => selectors.at(-1) === 'participant')!;
  /**
   * A diagram whose participant rule holds `line`, on line 4, and whose
   * line 8 is `skinparam`; its end line is line 10. What follows the cursor
   * is not read, what precedes it is: a property left without a value
   * takes the next line as its value, as the engine reads it.
   */
  const sheet = (line: string, skinparam = 'skinparam default'): string =>
    ['@startuml', '<style>', 'sequenceDiagram {', '  participant {', `    ${line}`, '  }', '}', '</style>', skinparam, 'Alice -> Bob', '@enduml'].join(
      '\n'
    );

  it('offers the properties of a rule, each with its help, replacing the name only', async () => {
    const document = makeEditor('file:///c/style/props.puml', sheet('Font'), 0, { languageId: 'plantuml' }).document;

    const items = (await invoke(document, 4, 8)) ?? [];
    expect(items.map(labelOf)).toEqual(['FontName', 'FontSize', 'FontColor', 'BackGroundColor', 'LineColor', 'LineThickness']);
    expect(items[2]).toMatchObject({ kind: vscodeStub.CompletionItemKind.Property, insertText: 'FontColor' });
    expect(items[2]?.range).toEqual({
      inserting: { start: { line: 4, character: 4 }, end: { line: 4, character: 8 } },
      replacing: { start: { line: 4, character: 4 }, end: { line: 4, character: 8 } },
    });
    const documentation = items[2]?.documentation as MarkdownStringStub;
    expect(documentation).toMatchObject({ isTrusted: false, supportHtml: false });
    expect(documentation.value).toBe(helpMarkdown(propertyHelp(participant, 'FontColor', englishMessages), englishMessages));
  });

  it('offers the values of a property, in the form typed, replacing the value only, and opens on no space', async () => {
    const document = makeEditor('file:///c/style/values.puml', sheet('FontColor: #to;'), 0, { languageId: 'plantuml' }).document;

    const colours = (await invoke(document, 4, 18)) ?? [];
    const tomato = colours.find((item) => labelOf(item) === '#tomato');
    expect(tomato).toMatchObject({ kind: vscodeStub.CompletionItemKind.Color, detail: '#FF6347', insertText: '#tomato' });
    // The semicolon after the value stays.
    expect(tomato?.range?.replacing).toEqual({ start: { line: 4, character: 15 }, end: { line: 4, character: 18 } });
    // After a space, the list waits for a letter or Ctrl+Space.
    const spacedDocument = makeEditor('file:///c/style/space.puml', sheet('LineColor '), 0, { languageId: 'plantuml' }).document;
    const spaced = await vscodeStub._test.completionProviders[0]?.provider.provideCompletionItems(
      spacedDocument,
      new vscodeStub.Position(4, 14),
      undefined,
      { triggerKind: vscodeStub.CompletionTriggerKind.TriggerCharacter, triggerCharacter: ' ' }
    );
    expect(spaced).toBeUndefined();
    expect((await invoke(spacedDocument, 4, 14))?.map(labelOf)).toContain('#tomato');
  });

  it('offers the skinparams and their values, and nothing in a rule it does not offer', async () => {
    const document = makeEditor('file:///c/style/skinparams.puml', sheet('FontColor red'), 0, { languageId: 'plantuml' }).document;

    const names = (await invoke(document, 8, 17)) ?? [];
    expect(names.map(labelOf)).toEqual(['defaultFontName', 'defaultFontSize', 'defaultFontColor', 'backgroundColor']);
    expect(names[0]?.range?.replacing).toEqual({ start: { line: 8, character: 10 }, end: { line: 8, character: 17 } });
    expect((names[3]?.documentation as MarkdownStringStub).value).toBe(
      helpMarkdown(skinparamHelp('backgroundColor', englishMessages), englishMessages)
    );
    const value = makeEditor('file:///c/style/value.puml', sheet('FontColor red', 'skinparam backgroundColor '), 0, {
      languageId: 'plantuml',
    }).document;
    expect((await invoke(value, 8, 26))?.map(labelOf)).toContain('#white');
    // A rule the catalogue has not: nothing, as before.
    const other = makeEditor('file:///c/style/other.puml', ['@startuml', '<style>', 'note {', '  Font', '}', '</style>', '@enduml'].join('\n'), 0, {
      languageId: 'plantuml',
    }).document;
    expect(await invoke(other, 3, 6)).toBeUndefined();
  });

  it('works in a Markdown block in a quote, its markers outside what it replaces, the other words after', async () => {
    const document = makeEditor(
      'file:///c/style/quote.md',
      [
        '> ```plantuml',
        '> <style>',
        '> element {',
        '>   LineColor: #E0',
        '> }',
        '> </style>',
        '> skinparam defaultFontSize ',
        '> skinparam BackgroundColor #FFF',
        '> skinparam ',
        '> Alice -> Bob',
        '> ```',
      ].join('\n'),
      0
    ).document;

    const colours = (await invoke(document, 3, 18)) ?? [];
    expect(colours.length).toBeGreaterThan(100);
    expect(colours[0]?.range?.replacing).toEqual({ start: { line: 3, character: 15 }, end: { line: 3, character: 18 } });
    const sizes = (await invoke(document, 6, 28)) ?? [];
    expect(sizes.slice(0, 7).map(labelOf)).toEqual(['10', '12', '14', '16', '18', '20', '24']);
    expect(sizes[0]?.range?.replacing).toEqual({ start: { line: 6, character: 28 }, end: { line: 6, character: 28 } });
    // Markdown lists the words of the block too, as it did.
    expect(sizes.map(labelOf)).toContain('Alice');
    // But not a word that is a name offered, in any case.
    const names = ((await invoke(document, 8, 12)) ?? []).map(labelOf);
    expect(names.slice(0, 4)).toEqual(['defaultFontName', 'defaultFontSize', 'defaultFontColor', 'backgroundColor']);
    expect(names.filter((name) => name.toLowerCase() === 'backgroundcolor')).toEqual(['backgroundColor']);
    expect(names).toContain('Alice');
  });

  it('puts what it offers before the aliases of a Markdown block, as VS Code sorts the list', async () => {
    const document = makeEditor(
      'file:///c/style/order.md',
      ['```plantuml', 'participant "Web shop" as Shop', 'skinparam ', 'skinparam backgroundColor ', 'Shop -> Bob', '```'].join('\n'),
      0
    ).document;
    // With no word typed, VS Code keeps the order of its first sort: by the
    // sort text in lower case, then by the label.
    const sorted = (items: CompletionItemStub[]): string[] => {
      const key = (item: CompletionItemStub): string => (item.sortText ?? labelOf(item)).toLowerCase();
      return [...items]
        .sort((one, other) => (key(one) < key(other) ? -1 : key(one) > key(other) ? 1 : labelOf(one) < labelOf(other) ? -1 : 1))
        .map(labelOf);
    };

    const names = sorted((await invoke(document, 2, 10)) ?? []);
    expect(names.slice(0, 5)).toEqual(['defaultFontName', 'defaultFontSize', 'defaultFontColor', 'backgroundColor', 'Shop']);
    const colours = (await invoke(document, 3, 26)) ?? [];
    const values = colours.filter((item) => item.kind === vscodeStub.CompletionItemKind.Color).length;
    expect(values).toBeGreaterThan(100);
    expect(sorted(colours).indexOf('Shop')).toBe(values);
  });

  it('explains a property and a skinparam on hover, in any case, and nothing on a value or a selector', async () => {
    const document = makeEditor(
      'file:///c/style/hover.puml',
      [
        '@startuml',
        '<style>',
        'sequenceDiagram {',
        '  participant {',
        '    fontcolor: red;',
        '  }',
        '}',
        '</style>',
        'skinparam BackgroundColor #FFF',
        'Alice -> Bob',
        '@enduml',
      ].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;

    expect(await hoverAt(document, 4, 6)).toEqual({
      sections: [helpMarkdown(propertyHelp(participant, 'FontColor', englishMessages), englishMessages)],
      columns: [4, 13],
    });
    expect(await hoverAt(document, 8, 12)).toEqual({
      sections: [helpMarkdown(skinparamHelp('backgroundColor', englishMessages), englishMessages)],
      columns: [10, 25],
    });
    expect(await hoverAt(document, 4, 16)).toBeUndefined();
    expect(await hoverAt(document, 2, 4)).toBeUndefined();
    expect(await hoverAt(document, 8, 27)).toBeUndefined();
  });

  it('offers and explains nothing while plantumlLocal.styleHelp.enabled is off for the document, and leaves the rest', async () => {
    const document = makeEditor('file:///c/styleoff/props.puml', sheet('Font'), 0, { languageId: 'plantuml' }).document;
    const hovered = makeEditor('file:///c/styleoff/hover.puml', sheet('FontColor red'), 0, { languageId: 'plantuml' }).document;
    try {
      vscodeStub._test.setConfiguration('styleHelp.enabled', false, 'file:///c/styleoff');
      expect(await invoke(document, 4, 8)).toBeUndefined();
      expect(await invoke(document, 8, 17)).toBeUndefined();
      expect(await hoverAt(hovered, 4, 6)).toBeUndefined();
      // The other suggestions stay: the end line of the diagram.
      expect((await invoke(document, 10, 3))?.map(labelOf)).toContain('@enduml');
      // Another folder keeps the help.
      const other = makeEditor('file:///c/style/props.puml', sheet('Font'), 0, { languageId: 'plantuml' }).document;
      expect((await invoke(other, 4, 8))?.map(labelOf)).toContain('FontColor');
    } finally {
      vscodeStub._test.setConfiguration('styleHelp.enabled', undefined, 'file:///c/styleoff');
    }
    expect((await invoke(document, 4, 8))?.map(labelOf)).toContain('FontColor');
    expect(await hoverAt(hovered, 4, 6)).toBeDefined();
  });

  it('explains each snippet of syntax in the details of the list, with the lines it inserts', async () => {
    const document = makeEditor('file:///c/style/snippets.puml', ['@startuml', 'participant A', 'A -> B : hi', '', '@enduml'].join('\n'), 0, {
      languageId: 'plantuml',
    }).document;

    const snippets = ((await invoke(document, 3, 0)) ?? []).filter((item) => item.kind === vscodeStub.CompletionItemKind.Snippet);
    expect(snippets.map(labelOf)).toEqual(SNIPPETS.sequence.map(({ label }) => label));
    for (const [index, item] of snippets.entries()) {
      const documentation = item.documentation as MarkdownStringStub;
      expect(documentation).toMatchObject({ isTrusted: false, supportHtml: false });
      expect(documentation.value).toContain(codeBlock(expandSnippet(SNIPPETS.sequence[index]?.body ?? ''), 'plantuml'));
    }
    expect((snippets[0]?.documentation as MarkdownStringStub).value).toBe(
      [
        escapeMarkdown('A box of messages for each case: those sent when the condition holds, then, after else, the others.'),
        codeBlock('alt condition\n  \nelse otherwise\n  \nend', 'plantuml'),
      ].join('\n\n')
    );
  });
});

describe('definitions in completion and parameter hints (dist)', () => {
  const provide = (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    options: { trigger?: string; cancelled?: boolean } = {}
  ): Promise<CompletionItemStub[] | undefined> => {
    const registration = vscodeStub._test.completionProviders[0];
    if (registration === undefined) {
      throw new Error('no completion provider registered');
    }
    return registration.provider.provideCompletionItems(
      document,
      new vscodeStub.Position(line, character),
      { isCancellationRequested: options.cancelled === true },
      options.trigger === undefined
        ? { triggerKind: vscodeStub.CompletionTriggerKind.Invoke }
        : { triggerKind: vscodeStub.CompletionTriggerKind.TriggerCharacter, triggerCharacter: options.trigger }
    );
  };
  const hints = (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    options: { chosen?: SignatureHelpStub; cancelled?: boolean } = {}
  ): Promise<SignatureHelpStub | undefined> => {
    const registration = vscodeStub._test.signatureProviders[0];
    if (registration === undefined) {
      throw new Error('no signature help provider registered');
    }
    return registration.provider.provideSignatureHelp(
      document,
      new vscodeStub.Position(line, character),
      { isCancellationRequested: options.cancelled === true },
      options.chosen === undefined
        ? {
            triggerKind: vscodeStub.SignatureHelpTriggerKind.TriggerCharacter,
            triggerCharacter: '(',
            isRetrigger: false,
            activeSignatureHelp: undefined,
          }
        : {
            triggerKind: vscodeStub.SignatureHelpTriggerKind.ContentChange,
            triggerCharacter: undefined,
            isRetrigger: true,
            activeSignatureHelp: options.chosen,
          }
    );
  };
  const labelOf = (item: CompletionItemStub): string => (typeof item.label === 'string' ? item.label : item.label.label);
  /** The Markdown of the details or the parameter hints, which, as a hover, may run no command and let no HTML through. */
  const markdownOf = (documentation: unknown): string => {
    const markdown = documentation as MarkdownStringStub;
    expect(markdown.isTrusted).toBe(false);
    expect(markdown.supportHtml).toBe(false);
    return markdown.value;
  };
  const status = (): (typeof vscodeStub._test.languageStatusItems)[number] | undefined =>
    vscodeStub._test.languageStatusItems.find((item) => item.id === 'plantumlLocal.definitions');
  const boxes = (call: string): string =>
    [
      '@startuml',
      "' Draws a box",
      '!procedure Box($a, $b = "x")',
      '!endprocedure',
      '!$size = 3',
      '!function $twice($n) !return $n * 2',
      call,
      '@enduml',
    ].join('\n');

  it('offers what the diagram defines before the cursor, with where and how it is defined', async () => {
    const document = makeEditor('file:///c/defs/boxes.puml', boxes('Bo'), 0, { languageId: 'plantuml' }).document;

    const items = (await provide(document, 6, 2)) ?? [];
    const box = items.find((item) => labelOf(item) === 'Box');
    expect(box).toMatchObject({
      label: { label: 'Box', detail: '($a, $b = "x")', description: 'this diagram · procedure' },
      kind: vscodeStub.CompletionItemKind.Method,
      insertText: { value: 'Box(${1:\\$a})' },
      sortText: '21Box 002',
      command: { title: '', command: 'editor.action.triggerParameterHints' },
      range: {
        inserting: { start: { line: 6, character: 0 }, end: { line: 6, character: 2 } },
        replacing: { start: { line: 6, character: 0 }, end: { line: 6, character: 2 } },
      },
    });
    expect(markdownOf(box?.documentation)).toBe(
      [
        inlineCode('!procedure Box($a, $b = "x")'),
        escapeMarkdown('this diagram, line 3'),
        escapeLines('Draws a box'),
      ].join('\n\n')
    );
    expect(items.find((item) => labelOf(item) === '$twice')).toMatchObject({
      label: { label: '$twice', detail: '($n)', description: 'this diagram · function' },
      kind: vscodeStub.CompletionItemKind.Function,
      insertText: { value: '\\$twice(${1:\\$n})' },
    });
    const size = items.find((item) => labelOf(item) === '$size');
    expect(size).toMatchObject({
      label: { label: '$size', description: 'this diagram · variable' },
      kind: vscodeStub.CompletionItemKind.Variable,
      insertText: { value: '\\$size' },
    });
    expect(size).not.toHaveProperty('command');
    // The definitions come before the words, which VS Code would not list alone in a PlantUML file.
    const sorted = [...items].sort((a, b) => String(a.sortText).localeCompare(String(b.sortText)));
    expect(sorted.slice(0, 3).map(labelOf)).toEqual(['$size', '$twice', 'Box']);
    expect(sorted.slice(3).every((item) => item.kind === vscodeStub.CompletionItemKind.Text)).toBe(true);
    // A word that is a definition's name is offered once, as the definition.
    expect(sorted.slice(3).map(labelOf)).toEqual(expect.arrayContaining(['procedure', 'size']));
    expect(items.filter((item) => labelOf(item) === 'Box')).toHaveLength(1);
  });

  it('offers what a file of a bundled library declares, and the files it includes, from the package', async () => {
    const document = makeEditor(
      'file:///c/defs/context.puml',
      ['@startuml', '!include <C4/C4_Context>', 'Per', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;

    const items = (await provide(document, 2, 3)) ?? [];
    const person = items.find((item) => labelOf(item) === 'Person');
    expect(person).toMatchObject({
      label: {
        label: 'Person',
        detail: '($alias, $label, $descr = "", $sprite = "", $tags = "", $link = "", $type = "")',
        description: '<C4/C4_Context> · procedure',
      },
      insertText: { value: 'Person(${1:\\$alias}, ${2:\\$label})' },
    });
    const declared = [
      inlineCode('!unquoted procedure Person($alias, $label, $descr = "", $sprite = "", $tags = "", $link = "", $type = "")'),
      escapeMarkdown('<C4/C4_Context>, line 366'),
    ].join('\n\n');
    expect(markdownOf(person?.documentation).slice(0, declared.length)).toBe(declared);
    // C4_Context includes C4, which declares the tags.
    expect(items.find((item) => labelOf(item) === 'AddElementTag')).toMatchObject({
      label: { description: '<C4/C4> · procedure' },
    });
  });

  it('offers only the names that start with `$` on `$`, and none of the words', async () => {
    const document = makeEditor('file:///c/defs/dollar.puml', boxes('!$y = $'), 0, { languageId: 'plantuml' }).document;

    expect((await provide(document, 6, 7, { trigger: '$' }))?.map(labelOf)).toEqual(['$size', '$twice']);
    expect((await provide(document, 6, 7))?.map(labelOf)).toEqual(['$size', '$twice']);
    // On another trigger character, nothing.
    expect(await provide(document, 6, 7, { trigger: ' ' })).toBeUndefined();
    // Where nothing is defined, `$` leaves the list to VS Code.
    const bare = makeEditor('file:///c/defs/none.puml', '@startuml\nA -> B : $\n@enduml', 0, { languageId: 'plantuml' })
      .document;
    expect(await provide(bare, 1, 10, { trigger: '$' })).toBeUndefined();
  });

  it('shows the parameter hints of a call, the parameter the cursor is in highlighted', async () => {
    expect(vscodeStub._test.signatureProviders).toHaveLength(1);
    expect(vscodeStub._test.signatureProviders[0]).toMatchObject({
      selector: [{ language: 'markdown' }, { language: 'plantuml' }],
      metadata: { triggerCharacters: ['(', ','], retriggerCharacters: [')'] },
    });
    const document = makeEditor('file:///c/defs/call.puml', boxes('Box(1, '), 0, { languageId: 'plantuml' }).document;

    const help = await hints(document, 6, 7);
    expect(help).toMatchObject({
      activeSignature: 0,
      activeParameter: 1,
      signatures: [{ label: 'Box($a, $b = "x")', parameters: [{ label: [4, 6] }, { label: [8, 16] }], activeParameter: 1 }],
    });
    expect(markdownOf(help?.signatures[0]?.documentation)).toBe(
      [escapeMarkdown('this diagram · procedure'), codeBlock('Draws a box', 'text')].join('\n\n')
    );
    // Outside a call, and on a name nothing defines: none.
    expect(await hints(document, 6, 0)).toBeUndefined();
    const unknown = makeEditor('file:///c/defs/unknown.puml', boxes('Nope('), 0, { languageId: 'plantuml' }).document;
    expect(await hints(unknown, 6, 5)).toBeUndefined();
  });

  it('shows the comment above a definition as written in the details and the parameter hints, as the hovers do', async () => {
    const comment = [
      "<img src='https://example.com/x.png'> <b>bold</b> <script>alert(1)</script>",
      '[run](command:workbench.action.quit) ![image](https://example.com/y.png) **not bold**',
      '&lt;i&gt; &amp; https://example.com www.example.com',
      '```',
    ];
    const hostile = (call: string): string =>
      ['@startuml', ...comment.map((line) => `' ${line}`), '!procedure Box($a)', '!endprocedure', call, '@enduml'].join('\n');
    const typed = makeEditor('file:///c/defs/hostile.puml', hostile('Bo'), 0, { languageId: 'plantuml' }).document;
    const box = ((await provide(typed, 7, 2)) ?? []).find((item) => labelOf(item) === 'Box');
    const called = makeEditor('file:///c/defs/hostile-call.puml', hostile('Box('), 0, { languageId: 'plantuml' }).document;
    const help = await hints(called, 7, 4);
    expect(box?.documentation).toBeDefined();
    expect(help?.signatures[0]?.documentation).toBeDefined();

    // Read back the way most permissive: HTML let through and bare links turned into links.
    const md = new MarkdownIt({ html: true, linkify: true });
    const details = md.render(markdownOf(box?.documentation));
    const shown = md.render(markdownOf(help?.signatures[0]?.documentation));
    const lines = comment.map((line) => md.utils.escapeHtml(line));
    for (const html of [details, shown]) {
      expect(html).not.toMatch(/<(?:a|img|b|script)\b/);
    }
    // The details break the lines where the comment does, as text that wraps; the hints keep them in a code block.
    expect(details).toContain(lines.join('<br>\n'));
    expect(details).not.toMatch(/<pre\b/);
    expect(shown).toContain(lines.join('\n'));
  });

  it('reads a call in a Markdown block from its quote markers on, and keeps the definition picked while it takes the arguments', async () => {
    const markdown = makeEditor(
      'file:///c/defs/doc.md',
      [
        '> ```plantuml',
        '> !procedure P($a)',
        '> !endprocedure',
        '> !procedure P($a, $b)',
        '> !endprocedure',
        '> P(',
        "> ' P(",
        '> ```',
      ].join('\n'),
      0
    ).document;

    // A comment, after the quote marker.
    expect(await hints(markdown, 6, 6)).toBeUndefined();
    const first = await hints(markdown, 5, 4);
    expect(first).toMatchObject({
      activeSignature: 0,
      activeParameter: 0,
      signatures: [{ label: 'P($a)' }, { label: 'P($a, $b)' }],
    });
    if (first === undefined) {
      throw new Error('no hints');
    }
    expect(await hints(markdown, 5, 4, { chosen: { ...first, activeSignature: 1 } })).toMatchObject({ activeSignature: 1 });
    // Picked, but past what it takes: the first that takes them.
    const more = makeEditor(
      'file:///c/defs/more.md',
      ['```plantuml', '!procedure P($a)', '!endprocedure', '!procedure P($a, $b)', '!endprocedure', 'P(1, ', '```'].join('\n'),
      0
    ).document;
    expect(await hints(more, 5, 5, { chosen: { ...first, activeSignature: 0 } })).toMatchObject({ activeSignature: 1 });
  });

  it('shows in the language status what was read, and says once in the output why something was not', async () => {
    expect(status()).toMatchObject({
      selector: [{ language: 'markdown' }, { language: 'plantuml' }],
      name: 'PlantUML Definitions',
    });
    const partial = makeEditor(
      'file:///c/defs/partial.puml',
      ['@startuml', '!include <C4/C4_Nothing>', '!include <C4/C4_Context>', 'Per', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    const other = makeEditor('file:///c/defs/other.puml', boxes('Bo'), 0, { languageId: 'plantuml' });
    vscodeStub._test.setActiveEditor(partial);
    const logged = vscodeStub._test.logs.length;

    await provide(partial.document, 3, 3);
    await provide(partial.document, 3, 2);
    await hints(partial.document, 3, 3);
    expect(status()).toMatchObject({
      text: 'Definitions: diagram and includes (partial)',
      severity: vscodeStub.LanguageStatusSeverity.Warning,
      detail: 'Some definitions are missing. See the Output panel for the reasons.',
    });
    expect(vscodeStub._test.logs.slice(logged)).toEqual([
      expect.stringMatching(
        /^info: Completion, parameter hints, hovers, Go to Definition and Find All References in defs\/partial\.puml did not read:\ndefs\/partial\.puml, line 2: <C4\/C4_Nothing> was not read\. No bundled library has this file\./
      ),
    ]);

    // Another document in the editor: what was read for it.
    vscodeStub._test.setActiveEditor(other);
    await provide(other.document, 6, 2);
    expect(status()).toMatchObject({
      text: 'Definitions: diagram and includes',
      severity: vscodeStub.LanguageStatusSeverity.Information,
      detail:
        'Completion, parameter hints, hovers, Go to Definition and Find All References read what this diagram and the files it includes define.',
    });
    vscodeStub._test.setActiveEditor(partial);
    expect(status()?.text).toBe('Definitions: diagram and includes (partial)');

    // Once the include is fixed, all of it.
    partial.document.setText(['@startuml', '!include <C4/C4_Container>', '!include <C4/C4_Context>', 'Per', '@enduml'].join('\n'));
    await provide(partial.document, 3, 3);
    expect(status()?.text).toBe('Definitions: diagram and includes');
    expect(vscodeStub._test.logs.slice(logged)).toHaveLength(1);
    vscodeStub._test.setActiveEditor(undefined);
  });

  it('reads a file with no start line whole, as a file only included', async () => {
    const fragment = makeEditor(
      'file:///c/defs/parts.iuml',
      ['!procedure Box($a)', '!endprocedure', 'Bo', 'Box('].join('\n'),
      0,
      { languageId: 'plantuml' }
    ).document;
    expect((await provide(fragment, 2, 2))?.map(labelOf)).toContain('Box');
    expect(await hints(fragment, 3, 4)).toMatchObject({ signatures: [{ label: 'Box($a)' }] });
  });

  it('reads no definitions of a document past the limits, and says so', async () => {
    const big = makeEditor(
      'file:///c/defs/big.puml',
      ['@startuml', '!$size = 3', ...Array<string>(50_000).fill('A -> B'), '$', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    vscodeStub._test.setActiveEditor(big);

    expect(await provide(big.document, 50_002, 1, { trigger: '$' })).toBeUndefined();
    expect(status()).toMatchObject({
      text: 'Definitions: not read',
      severity: vscodeStub.LanguageStatusSeverity.Warning,
      detail:
        'The document is larger than 2 MiB or longer than 50000 lines, so completion, parameter hints, hovers, Go to Definition and Find All References do not read its definitions.',
    });
    vscodeStub._test.setActiveEditor(undefined);
  });

  it('answers nothing once the request is cancelled or the document changes while it reads', async () => {
    const document = makeEditor('file:///c/defs/stale.puml', boxes('Box(1, '), 0, { languageId: 'plantuml' }).document;
    // A version for each time it is read: edited between any two reads.
    let reads = 0;
    const changing: TextEditorStub['document'] = {
      ...document,
      get version(): number {
        reads += 1;
        return reads;
      },
    };

    expect(await provide(document, 6, 2, { cancelled: true })).toBeUndefined();
    expect(await hints(document, 6, 7, { cancelled: true })).toBeUndefined();
    expect(await provide(changing, 6, 2)).toBeUndefined();
    expect(await hints(changing, 6, 7)).toBeUndefined();
    expect(reads).toBeGreaterThan(0);
    // As it is, it answers.
    expect(await hints(document, 6, 7)).toMatchObject({ activeParameter: 1 });
  });
});
