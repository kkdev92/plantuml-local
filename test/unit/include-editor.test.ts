import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type * as vscode from 'vscode';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { includeCompletions, includeDefinitions, libraryPathCompletions } from '../../src/includes/editor';
import { LibraryDeclarations } from '../../src/language/macro-sources';

/** As much of the `vscode` module as src/includes/editor.ts and host.ts use. */
const fake = vi.hoisted(() => {
  class Position {
    constructor(
      public line: number,
      public character: number
    ) {}
  }
  class Range {
    start: Position;
    end: Position;
    constructor(a: number | Position, b: number | Position, c = 0, d = 0) {
      if (typeof a === 'number' && typeof b === 'number') {
        this.start = new Position(a, b);
        this.end = new Position(c, d);
      } else {
        this.start = a as Position;
        this.end = b as Position;
      }
    }
  }
  class CompletionItem {
    insertText?: string;
    range?: unknown;
    command?: unknown;
    constructor(
      public label: unknown,
      public kind?: number
    ) {}
  }
  const file = (fsPath: string): { scheme: string; fsPath: string; toString(): string } => ({
    scheme: 'file',
    fsPath,
    toString: () => `file:///${fsPath.replace(/\\/g, '/')}`,
  });
  return { Position, Range, CompletionItem, file, state: { trusted: true, folder: '' } };
});

vi.mock('vscode', () => ({
  Position: fake.Position,
  Range: fake.Range,
  CompletionItem: fake.CompletionItem,
  CompletionItemKind: { File: 16, Folder: 18 },
  Uri: { file: fake.file },
  workspace: {
    get isTrusted(): boolean {
      return fake.state.trusted;
    },
    getWorkspaceFolder: (uri: { fsPath: string }) =>
      uri.fsPath.startsWith(`${fake.state.folder}${sep}`) ? { uri: fake.file(fake.state.folder) } : undefined,
    textDocuments: [],
  },
}));

let temp: string;
let root: string;
let docs: string;
const host = { includePaths: (): unknown => ['lib'] };

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-editor-')));
  root = join(temp, 'ws');
  docs = join(root, 'docs');
  await mkdir(join(docs, 'parts'), { recursive: true });
  await mkdir(join(root, 'lib'), { recursive: true });
  await mkdir(join(root, 'themes'), { recursive: true });
  await writeFile(join(docs, 'common.puml'), 'A -> B');
  await writeFile(join(docs, 'parts', 'a.iuml'), 'A -> B');
  await writeFile(join(root, 'lib', 'only-lib.puml'), 'A -> B');
  await writeFile(join(root, 'themes', 'puml-theme-local.puml'), 'skinparam backgroundColor #EEEEEE');
  fake.state.folder = root;
});

afterAll(async () => {
  await rm(temp, { recursive: true, force: true });
});

beforeEach(() => {
  fake.state.trusted = true;
});

function documentOf(name: string, text: string, languageId = 'plantuml'): vscode.TextDocument {
  const lines = text.split('\n');
  return {
    uri: fake.file(join(docs, name)),
    languageId,
    version: 1,
    getText: () => text,
    lineAt: (line: number) => ({ text: lines[line] ?? '' }),
  } as unknown as vscode.TextDocument;
}

const at = (line: number, character: number): vscode.Position =>
  new fake.Position(line, character) as unknown as vscode.Position;
const token = {} as vscode.CancellationToken;
const context = {} as vscode.CompletionContext;

describe('includeDefinitions', () => {
  const definitions = includeDefinitions(host);
  const goTo = async (
    document: vscode.TextDocument,
    line: number,
    character: number
  ): Promise<{ target: string; from: [number, number, number] } | undefined> => {
    const found = (await definitions.provideDefinition(document, at(line, character), token)) as
      | vscode.LocationLink[]
      | undefined;
    const link = found?.[0];
    if (link === undefined) {
      return undefined;
    }
    const range = link.originSelectionRange;
    return {
      target: link.targetUri.fsPath,
      from: [range?.start.line ?? -1, range?.start.character ?? -1, range?.end.character ?? -1],
    };
  };

  const DIAGRAM = [
    '@startuml',
    '!include parts/a.iuml',
    '!include only-lib.puml',
    '!include $f',
    '!include missing.puml',
    '@enduml',
  ].join('\n');

  it('goes to the file the render reads, from anywhere on its path', async () => {
    const document = documentOf('diagram.puml', DIAGRAM);
    await expect(goTo(document, 1, 12)).resolves.toEqual({
      target: join(docs, 'parts', 'a.iuml'),
      from: [1, 9, 21],
    });
    await expect(goTo(document, 1, 21)).resolves.toMatchObject({ target: join(docs, 'parts', 'a.iuml') });
    await expect(goTo(document, 2, 10)).resolves.toMatchObject({ target: join(root, 'lib', 'only-lib.puml') });
  });

  it('goes nowhere from a path worked out by the engine, a file not found, or the directive', async () => {
    const document = documentOf('diagram.puml', DIAGRAM);
    await expect(goTo(document, 3, 10)).resolves.toBeUndefined();
    await expect(goTo(document, 4, 10)).resolves.toBeUndefined();
    await expect(goTo(document, 1, 3)).resolves.toBeUndefined();
    await expect(goTo(document, 0, 3)).resolves.toBeUndefined();
  });

  it('uses the per-line quote width for an include target', async () => {
    const text = ['> ~~~plantuml', '> @startuml', '>!include common.puml', '>@enduml', '> ~~~'].join('\n');
    const document = documentOf('design.md', text, 'markdown');
    await expect(goTo(document, 2, 11)).resolves.toEqual({ target: join(docs, 'common.puml'), from: [2, 10, 21] });
  });

  it('goes from the diagram blocks of a Markdown document, past their quote markers', async () => {
    const document = documentOf(
      'design.md',
      ['# Title', '> ```plantuml', '> !include common.puml', '> ```', '!include common.puml'].join('\n'),
      'markdown'
    );
    await expect(goTo(document, 2, 12)).resolves.toEqual({ target: join(docs, 'common.puml'), from: [2, 11, 22] });
    await expect(goTo(document, 4, 10)).resolves.toBeUndefined();
  });

  it('goes nowhere in Restricted Mode, where the render reads no file', async () => {
    fake.state.trusted = false;
    await expect(goTo(documentOf('diagram.puml', DIAGRAM), 1, 12)).resolves.toBeUndefined();
  });

  it('reads the diagram the path is in alone, as the preview draws each diagram of a file', async () => {
    const document = documentOf(
      'diagrams.puml',
      [
        '@startuml',
        '!include common.puml',
        '@enduml',
        '!include common.puml',
        '@startuml',
        '!common = "other"',
        '!include common.puml',
        '@enduml',
      ].join('\n')
    );
    // Another diagram of the file defines a word of the path: this one reads it as written.
    await expect(goTo(document, 1, 12)).resolves.toEqual({ target: join(docs, 'common.puml'), from: [1, 9, 20] });
    // The diagram that defines the word puts the path together itself.
    await expect(goTo(document, 6, 12)).resolves.toBeUndefined();
  });

  it('goes nowhere from a path outside the diagrams, which the engine does not read', async () => {
    const document = documentOf(
      'outside.puml',
      [
        '!include common.puml',
        '@startuml',
        '@enduml',
        '!include common.puml',
        '@startuml',
        '@enduml',
        '!include common.puml',
      ].join('\n')
    );
    // Before the first diagram, between two and after the last.
    await expect(goTo(document, 0, 12)).resolves.toBeUndefined();
    await expect(goTo(document, 3, 12)).resolves.toBeUndefined();
    await expect(goTo(document, 6, 12)).resolves.toBeUndefined();
  });

  it('goes to the file of an !includesub, and to a theme read from a folder, from its name or its folder', async () => {
    const document = documentOf(
      'diagram.puml',
      ['!includesub parts/a.iuml!PART', '!includesub PART', '!theme local from ../themes', '!theme plain'].join('\n')
    );
    await expect(goTo(document, 0, 14)).resolves.toEqual({ target: join(docs, 'parts', 'a.iuml'), from: [0, 12, 24] });
    await expect(goTo(document, 1, 13)).resolves.toBeUndefined();
    const theme = join(root, 'themes', 'puml-theme-local.puml');
    await expect(goTo(document, 2, 8)).resolves.toEqual({ target: theme, from: [2, 7, 12] });
    await expect(goTo(document, 2, 20)).resolves.toEqual({ target: theme, from: [2, 18, 27] });
    await expect(goTo(document, 2, 15)).resolves.toBeUndefined();
    await expect(goTo(document, 3, 8)).resolves.toBeUndefined();
  });
});

describe('includeCompletions', () => {
  const completions = includeCompletions(host);
  type Offered = { label: string; description?: string; kind?: number; insert?: string; range: number[] };
  const complete = async (document: vscode.TextDocument, line: number, character: number): Promise<Offered[] | undefined> => {
    const items = (await completions.provideCompletionItems(document, at(line, character), token, context)) as
      | vscode.CompletionItem[]
      | undefined;
    return items?.map((item) => {
      const label = item.label;
      const range = item.range as { inserting: vscode.Range; replacing: vscode.Range };
      return {
        label: typeof label === 'string' ? label : label.label,
        ...(typeof label === 'string' ? {} : { description: label.description }),
        kind: item.kind,
        ...(item.insertText === undefined ? {} : { insert: item.insertText as string }),
        range: [range.inserting.start.character, range.inserting.end.character, range.replacing.end.character],
      };
    });
  };
  const labels = (offered: Offered[] | undefined): string[] => (offered ?? []).map((item) => item.label).sort();

  it('offers the names next to the document and in the search folders after the directive', async () => {
    const offered = await complete(documentOf('diagram.puml', '@startuml\n!include \n@enduml'), 1, 9);
    expect(labels(offered)).toEqual(['common.puml', 'only-lib.puml', 'parts']);
    expect(offered?.find((item) => item.label === 'only-lib.puml')).toMatchObject({ description: 'lib', kind: 16 });
    // A folder goes on: its slash is inserted and the list opens again.
    expect(offered?.find((item) => item.label === 'parts')).toMatchObject({ kind: 18, insert: 'parts/' });
    expect(offered?.[0]?.range).toEqual([9, 9, 9]);
  });

  it('does not suggest paths in prose after reopening a Markdown document', async () => {
    const first = documentOf('reopen.md', '~~~plantuml\n!include parts/a\n~~~', 'markdown');
    const next = documentOf('reopen.md', '# prose\n!include parts/a\n', 'markdown');
    expect(labels(await complete(first, 1, 16))).toEqual(['a.iuml']);
    expect(await complete(next, 1, 16)).toBeUndefined();
  });

  it('keeps the path columns after a leading comment', async () => {
    const prefix = "/' shared '/ !include parts/";
    const doc = documentOf('diagram.puml', '@startuml\n' + prefix + 'a\n@enduml');
    const n = prefix.length;
    expect(await complete(doc, 1, n + 1)).toEqual([{ label: 'a.iuml', kind: 16, range: [n, n + 1, n + 1] }]);
  });

  it('replaces the name being typed only, up to the next separator', async () => {
    const inFolder = await complete(documentOf('diagram.puml', '@startuml\n!include parts/a\n@enduml'), 1, 16);
    expect(inFolder).toEqual([{ label: 'a.iuml', kind: 16, range: [15, 16, 16] }]);
    const before = await complete(documentOf('diagram.puml', '@startuml\n!include pa/a.iuml\n@enduml'), 1, 11);
    expect(before?.[0]?.range).toEqual([9, 11, 11]);
    // Before a separator a folder is its name alone: the slash is there.
    expect(before?.find((item) => item.label === 'parts')).toEqual({ label: 'parts', kind: 18, range: [9, 11, 11] });
    // A comment that ends the line, and a selector, stay.
    const commented = await complete(documentOf('diagram.puml', "!include co!PART /' note '/"), 0, 11);
    expect(commented?.[0]?.range).toEqual([9, 11, 11]);
  });

  it('offers the same names after !includesub, and only folders after the from of a theme', async () => {
    expect(labels(await complete(documentOf('diagram.puml', '!includesub '), 0, 12))).toEqual([
      'common.puml',
      'only-lib.puml',
      'parts',
    ]);
    expect(await complete(documentOf('diagram.puml', '!theme local from '), 0, 18)).toEqual([
      { label: 'parts', kind: 18, insert: 'parts/', range: [18, 18, 18] },
    ]);
  });

  it('offers names in the diagram blocks of a Markdown document, past their quote markers', async () => {
    const document = documentOf('design.md', ['> ```plantuml', '> !include pa', '> ```'].join('\n'), 'markdown');
    expect(labels(await complete(document, 1, 13))).toEqual(['common.puml', 'only-lib.puml', 'parts']);
    expect((await complete(document, 1, 13))?.[0]?.range).toEqual([11, 13, 13]);
  });

  it.each([
    ['a comment line', "' !include ", 0, 11],
    ['a block comment', "/'\n!include \n'/", 1, 9],
    ['a quoted path', '!include "co', 0, 12],
    ['a library', '!include <C4/', 0, 13],
    ['the directive', '!include common.puml', 0, 4],
    ['an unknown directive', '!includedef ', 0, 12],
    ['the name of a theme', '!theme local from ', 0, 9],
    ['a theme from a library', '!theme plain from <', 0, 19],
  ])('offers nothing in %s', async (_where, text, line, character) => {
    await expect(complete(documentOf('diagram.puml', text), line, character)).resolves.toBeUndefined();
  });

  it('offers nothing outside the diagram blocks of a Markdown document', async () => {
    await expect(complete(documentOf('design.md', '!include ', 'markdown'), 0, 9)).resolves.toBeUndefined();
  });

  it('offers nothing in Restricted Mode, where the render reads no file', async () => {
    fake.state.trusted = false;
    await expect(complete(documentOf('diagram.puml', '!include '), 0, 9)).resolves.toBeUndefined();
  });
});

describe('libraryPathCompletions', () => {
  it('offers bundled files after a closed leading comment', async () => {
    const line = "/' shared '/ !include <C4/";
    const doc = documentOf('diagram.puml', '@startuml\n' + line + '\n@enduml');
    expect((await complete(doc, 1, line.length))?.map((item) => item.label)).toContain('C4_Context');
  });

  const completions = libraryPathCompletions(new LibraryDeclarations(join(__dirname, '../../assets/declarations')));
  type Offered = { label: string; kind?: number; insert?: string; again: boolean; range: number[] };
  const complete = async (
    document: vscode.TextDocument,
    line: number,
    character: number,
    provider = completions
  ): Promise<Offered[] | undefined> => {
    const items = (await provider.provideCompletionItems(document, at(line, character), token, context)) as
      | vscode.CompletionItem[]
      | undefined;
    return items?.map((item) => {
      const range = item.range as { inserting: vscode.Range; replacing: vscode.Range };
      return {
        label: item.label as string,
        kind: item.kind,
        ...(item.insertText === undefined ? {} : { insert: item.insertText as string }),
        again: item.command?.command === 'editor.action.triggerSuggest',
        range: [range.inserting.start.character, range.inserting.end.character, range.replacing.end.character],
      };
    });
  };
  const named = (offered: Offered[] | undefined, label: string): Offered | undefined =>
    offered?.find((item) => item.label === label);

  it('offers the bundled libraries after the < of an include, each going on with its slash', async () => {
    const offered = await complete(documentOf('diagram.puml', '@startuml\n!include <\n@enduml'), 1, 10);
    expect(offered).toEqual([
      { label: 'azure', kind: 18, insert: 'azure/', again: true, range: [10, 10, 10] },
      { label: 'C4', kind: 18, insert: 'C4/', again: true, range: [10, 10, 10] },
    ]);
    // What is typed of the name is replaced.
    expect((await complete(documentOf('diagram.puml', '!include_once <az'), 0, 17))?.[0]?.range).toEqual([15, 17, 17]);
  });

  it('offers the folders and the files of a library, a file with the > that closes the path', async () => {
    const offered = await complete(documentOf('diagram.puml', '!include <azure/'), 0, 16);
    expect(offered).toHaveLength(27);
    expect(named(offered, 'Compute')).toEqual({ label: 'Compute', kind: 18, insert: 'Compute/', again: true, range: [16, 16, 16] });
    expect(named(offered, 'AzureCommon')).toEqual({
      label: 'AzureCommon',
      kind: 16,
      insert: 'AzureCommon>',
      again: false,
      range: [16, 16, 16],
    });
    const c4 = await complete(documentOf('diagram.puml', '!include <C4/'), 0, 13);
    expect(c4?.map((item) => item.label).sort()).toEqual(
      ['C4', 'C4_Component', 'C4_Container', 'C4_Context', 'C4_Deployment', 'C4_Dynamic', 'C4_Sequence']
    );
    expect(named(c4, 'C4_Context')?.insert).toBe('C4_Context>');
  });

  it('offers the files of a folder, in whatever case the path is written, and replaces the name being typed', async () => {
    const offered = await complete(documentOf('diagram.puml', '!include <AZURE/compute/Azu'), 0, 27);
    expect(named(offered, 'AzureFunction')).toEqual({
      label: 'AzureFunction',
      kind: 16,
      insert: 'AzureFunction>',
      again: false,
      range: [24, 27, 27],
    });
    expect(named(offered, 'all')?.kind).toBe(16);
    expect(offered?.every((item) => item.kind === 16)).toBe(true);
  });

  it('leaves the > of a closed path and the rest of a longer one as they are', async () => {
    // Closed: the name alone, up to the >.
    const closed = await complete(documentOf('diagram.puml', '!include <C4/C4_Con>'), 0, 16);
    expect(named(closed, 'C4_Context')).toEqual({ label: 'C4_Context', kind: 16, again: false, range: [13, 16, 19] });
    // Before a separator: a folder is its name alone, and the name up to the separator is replaced.
    const before = await complete(documentOf('diagram.puml', '!include <az/Compute/AzureFunction>'), 0, 12);
    expect(named(before, 'azure')).toEqual({ label: 'azure', kind: 18, again: false, range: [10, 12, 12] });
    const folder = await complete(documentOf('diagram.puml', '!include <azure/Comp/AzureFunction>'), 0, 20);
    expect(named(folder, 'Compute')).toEqual({ label: 'Compute', kind: 18, again: false, range: [16, 20, 20] });
  });

  it('offers them in the diagram blocks of a Markdown document, past their quote markers', async () => {
    const document = documentOf('design.md', ['> ```plantuml', '> !include <C4/', '> ```'].join('\n'), 'markdown');
    const offered = await complete(document, 1, 15);
    expect(named(offered, 'C4_Context')).toEqual({
      label: 'C4_Context',
      kind: 16,
      insert: 'C4_Context>',
      again: false,
      range: [15, 15, 15],
    });
  });

  it('offers them in Restricted Mode too, where the bundled libraries are read as elsewhere', async () => {
    fake.state.trusted = false;
    expect(await complete(documentOf('diagram.puml', '!include <C4/'), 0, 13)).toHaveLength(7);
  });

  it.each([
    ['a comment line', "' !include <C4/", 0, 15],
    ['a block comment', "/'\n!include <C4/\n'/", 1, 13],
    ['a local path', '!include common', 0, 15],
    ['!includesub, which reads no library', '!includesub <C4/', 0, 16],
    ['a theme from a library', '!theme plain from <', 0, 19],
    ['a library that is not bundled', '!include <awslib/', 0, 17],
    ['a folder the library does not have', '!include <azure/Nothing/', 0, 24],
    ['after the path', '!include <C4/C4_Context>', 0, 24],
    ['a path the engine works out', '!include <$lib/', 0, 15],
  ])('offers nothing in %s', async (_where, text, line, character) => {
    await expect(complete(documentOf('diagram.puml', text), line, character)).resolves.toBeUndefined();
  });

  it('offers nothing outside the diagram blocks of a Markdown document', async () => {
    await expect(complete(documentOf('design.md', '!include <C4/', 'markdown'), 0, 13)).resolves.toBeUndefined();
  });

  it('offers nothing when the files of the library cannot be read', async () => {
    const unread = libraryPathCompletions(new LibraryDeclarations(join(temp, 'no-such-folder')));
    await expect(complete(documentOf('diagram.puml', '!include <C4/'), 0, 13, unread)).resolves.toBeUndefined();
    // The libraries themselves are known without their files.
    expect(await complete(documentOf('diagram.puml', '!include <'), 0, 10, unread)).toHaveLength(2);
  });
});
