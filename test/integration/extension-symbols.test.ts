import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { makeEditor, vscodeStub, waitFor } from './helpers/extension-harness';
import type {
  CancellationTokenStub,
  ColorInformationStub,
  ColorRegistrationStub,
  DocumentSymbolStub,
  FileWatcherStub,
  FoldingRangeStub,
  RenameRegistrationStub,
  SymbolInformationStub,
  TextEditorStub,
  UriStub,
  VscodeStub,
  WorkspaceSymbolRegistrationStub,
} from './helpers/vscode-stub';

describe('folding (dist)', () => {
  const fold = (text: string): FoldingRangeStub[] | undefined => {
    const registration = vscodeStub._test.foldingProviders[0];
    if (registration === undefined) {
      throw new Error('no folding provider registered');
    }
    return registration.provider.provideFoldingRanges(
      makeEditor('file:///c/fold/flows.puml', text, 0, { languageId: 'plantuml' }).document
    );
  };

  it('is registered for PlantUML files only, so Markdown keeps its own folding', () => {
    expect(vscodeStub._test.foldingProviders).toHaveLength(1);
    expect(vscodeStub._test.foldingProviders[0]?.selector).toEqual({ language: 'plantuml' });
  });

  it('folds by syntax, a block comment as a comment', () => {
    expect(fold(["/'", 'note', "'/", '@startuml', 'alt', '  A -> B', 'end', '@enduml'].join('\n'))).toEqual([
      { start: 0, end: 2, kind: vscodeStub.FoldingRangeKind.Comment },
      { start: 3, end: 6, kind: undefined },
      { start: 4, end: 5, kind: undefined },
    ]);
  });

  it('gives no list for a file with nothing to fold, which leaves it folding by indentation', () => {
    expect(fold('A -> B\n  B -> C')).toBeUndefined();
  });
});

describe('symbols (dist)', () => {
  const symbols = (text: string): DocumentSymbolStub[] => {
    const registration = vscodeStub._test.symbolProviders[0];
    if (registration === undefined) {
      throw new Error('no document symbol provider registered');
    }
    return registration.provider.provideDocumentSymbols(
      makeEditor('file:///c/symbols/flows.puml', text, 0, { languageId: 'plantuml' }).document
    );
  };
  const at = (line: number, character: number): { line: number; character: number } => ({ line, character });

  it('is registered for PlantUML files only, so Markdown keeps its outline of headings', () => {
    expect(vscodeStub._test.symbolProviders).toHaveLength(1);
    expect(vscodeStub._test.symbolProviders[0]?.selector).toEqual({ language: 'plantuml' });
  });

  it('gives a diagram the lines it spans, and a declaration its line, its alias and what it holds', () => {
    const text = ['@startuml(id=orders)', 'participant "Web App" as App', 'package P {', '  class C', '}', '@enduml'];

    expect(symbols(text.join('\n'))).toMatchObject([
      {
        name: 'orders',
        detail: '@startuml',
        kind: vscodeStub.SymbolKind.Module,
        range: { start: at(0, 0), end: at(5, 7) },
        selectionRange: { start: at(0, 0), end: at(0, 20) },
        children: [
          {
            name: 'App',
            detail: 'Web App',
            kind: vscodeStub.SymbolKind.Object,
            range: { start: at(1, 0), end: at(1, 28) },
            selectionRange: { start: at(1, 0), end: at(1, 28) },
            children: [],
          },
          {
            name: 'P',
            detail: '',
            kind: vscodeStub.SymbolKind.Package,
            range: { start: at(2, 0), end: at(4, 1) },
            selectionRange: { start: at(2, 0), end: at(2, 11) },
            children: [
              {
                name: 'C',
                kind: vscodeStub.SymbolKind.Class,
                range: { start: at(3, 0), end: at(3, 9) },
                // From the keyword, past the indentation.
                selectionRange: { start: at(3, 2), end: at(3, 9) },
                children: [],
              },
            ],
          },
        ],
      },
    ]);
  });

  it('lists the procedures, functions and macros a file defines, each picked by its name, with its parameters beside it', () => {
    const { Method, Function: Callable, Constant, Module, Object: Element } = vscodeStub.SymbolKind;
    const library = [
      '!procedure $send($target, $text = "hello")',
      '  Alice -> $target : $text',
      '!endprocedure',
      '  !function $label($value) !return $value',
      '!define WIDTH 120',
      '!if %true()',
      '!definelong Pair(a, b)',
      'a -> b',
      '!enddefinelong',
      '!endif',
      '!procedure $open()',
    ];
    expect(symbols(library.join('\n'))).toMatchObject([
      {
        name: '$send',
        detail: '($target, $text = "hello")',
        kind: Method,
        range: { start: at(0, 0), end: at(2, 13) },
        selectionRange: { start: at(0, 11), end: at(0, 16) },
        children: [],
      },
      {
        name: '$label',
        detail: '($value)',
        kind: Callable,
        range: { start: at(3, 0), end: at(3, 41) },
        selectionRange: { start: at(3, 12), end: at(3, 18) },
      },
      { name: 'WIDTH', detail: '', kind: Constant, selectionRange: { start: at(4, 8), end: at(4, 13) } },
      { name: 'Pair', detail: '(a, b) · conditional', kind: Callable, range: { start: at(6, 0), end: at(8, 14) } },
      {
        name: '$open',
        detail: '() · unclosed',
        kind: Method,
        range: { start: at(10, 0), end: at(10, 18) },
        selectionRange: { start: at(10, 11), end: at(10, 16) },
      },
    ]);

    // In a file of diagrams: under the diagram that defines it, among what the diagram declares.
    const diagrams = ['@startuml(id=orders)', 'participant App', '!procedure $box()', '!endprocedure', 'class Last', '@enduml'];
    expect(symbols(diagrams.join('\n'))).toMatchObject([
      {
        name: 'orders',
        kind: Module,
        children: [
          { name: 'App', kind: Element, selectionRange: { start: at(1, 0), end: at(1, 15) } },
          { name: '$box', detail: '()', kind: Method, range: { start: at(2, 0), end: at(3, 13) } },
          { name: 'Last' },
        ],
      },
    ]);
  });

  it('gives every symbol a name and a selection inside its range, as VS Code requires', () => {
    const text = [
      '@startuml',
      'package P {',
      '  !procedure $inP($a)',
      '  !endprocedure',
      '}',
      '!function $f() !return 1',
      '!procedure $open()',
      '@enduml',
      '@startuml',
      '!define X(y) y',
      '@enduml',
    ].join('\n');
    const within = (inner: DocumentSymbolStub['range'], outer: DocumentSymbolStub['range']): boolean =>
      (inner.start.line > outer.start.line ||
        (inner.start.line === outer.start.line && inner.start.character >= outer.start.character)) &&
      (inner.end.line < outer.end.line || (inner.end.line === outer.end.line && inner.end.character <= outer.end.character));
    let seen = 0;
    const visit = (symbol: DocumentSymbolStub, parent?: DocumentSymbolStub): void => {
      seen += 1;
      expect(symbol.name).not.toBe('');
      expect(within(symbol.selectionRange, symbol.range), symbol.name).toBe(true);
      if (parent !== undefined) {
        expect(within(symbol.range, parent.range), symbol.name).toBe(true);
      }
      symbol.children.forEach((child) => {
        visit(child, symbol);
      });
    };
    symbols(text).forEach((symbol) => {
      visit(symbol);
    });
    expect(seen).toBe(7);
  });

  it('lists the diagrams and what they declare, and no definition, for a file past the limits of the analysis', () => {
    const text = ['@startuml', 'class Kept', '!procedure $left()', '!endprocedure', '@enduml', ...Array.from({ length: 50_000 }, () => '')];
    expect(symbols(text.join('\n'))).toMatchObject([{ name: '@startuml', children: [{ name: 'Kept' }] }]);
    expect(symbols(text.join('\n'))[0]?.children).toHaveLength(1);
    expect(symbols(text.slice(0, 5).join('\n'))[0]?.children.map(({ name }) => name)).toEqual(['Kept', '$left']);
  });

  it('lists nothing for a file that declares nothing', () => {
    expect(symbols('A -> B\nB -> C')).toEqual([]);
  });
});

describe('Go to Symbol in Workspace (dist)', () => {
  type FolderStub = { uri: UriStub; name: string; index: number };
  const ORDERS = [
    '@startuml(id=orders)',
    'participant OrderService',
    '!if %true()',
    'class Billing',
    '!endif',
    '!procedure $notify()',
    '!endprocedure',
    '@enduml',
  ];
  const PARTIAL = 'PlantUML Local: not every Markdown and PlantUML file was searched. See the Output panel for why.';
  let base = '';
  let ws = '';
  let folderOf: VscodeStub['workspace']['getWorkspaceFolder'] = () => undefined;
  let relativeOf: VscodeStub['workspace']['asRelativePath'] = () => '';

  /** A workspace folder on disk: its URI as VS Code writes it, its path as the platform does. */
  const folderAt = (path: string, name: string, index: number): FolderStub => ({
    uri: { ...vscodeStub.Uri.file(path), fsPath: path },
    name,
    index,
  });
  const folders = (): FolderStub[] => (vscodeStub.workspace.workspaceFolders ?? []) as FolderStub[];
  /** A file of the folder `ws`, by the URI the search gives it. */
  const uriOf = (path: string): UriStub => vscodeStub.Uri.file(join(ws, path));
  const write = (path: string, lines: readonly string[]): Promise<void> => writeFile(join(ws, path), lines.join('\n'));
  const provider = (): WorkspaceSymbolRegistrationStub => {
    const registration = vscodeStub._test.workspaceSymbolProviders[0];
    if (registration === undefined) {
      throw new Error('no workspace symbol provider registered');
    }
    return registration;
  };
  const token = (cancelled: boolean): CancellationTokenStub => ({
    isCancellationRequested: cancelled,
    onCancellationRequested: () => ({ dispose: () => undefined }),
  });
  const search = (query: string, cancelled = false): Promise<SymbolInformationStub[]> =>
    provider().provideWorkspaceSymbols(query, token(cancelled));
  const resolve = (symbol: SymbolInformationStub, cancelled = false): Promise<SymbolInformationStub> =>
    provider().resolveWorkspaceSymbol(symbol, token(cancelled));
  const only = (symbols: readonly SymbolInformationStub[]): SymbolInformationStub => {
    expect(symbols).toHaveLength(1);
    return symbols[0] as SymbolInformationStub;
  };
  /** What VS Code shows of each symbol: its name, what it is in, and the path of its file. */
  const rows = (symbols: readonly SymbolInformationStub[]): string[] =>
    symbols.map(
      ({ name, containerName, location }) => `${name} | ${containerName} | ${vscodeStub.workspace.asRelativePath(location.uri)}`
    );
  /** Where a symbol takes the editor, `line:character-line:character`. */
  const placeOf = ({ location: { range } }: SymbolInformationStub): string =>
    range === undefined
      ? 'nowhere'
      : `${String(range.start.line)}:${String(range.start.character)}-${String(range.end.line)}:${String(range.end.character)}`;
  const watcher = (): FileWatcherStub => {
    const found = vscodeStub._test.fileWatchers.find(({ pattern }) => (pattern as unknown) === '**/*');
    if (found === undefined) {
      throw new Error('the workspace is not watched');
    }
    return found;
  };
  const status = (): string | undefined => vscodeStub._test.statusBarMessages.at(-1);
  const warnings = (): string[] => vscodeStub._test.notifications.warn;
  /** What was written to the output after the first `from` lines, without the fields the logger adds to each. */
  const writtenSince = (from: number): string[] =>
    vscodeStub._test.logs.slice(from).map((line) => line.replace(/ \{"application":.*\}$/, ''));

  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-workspace-symbols-')));
    ws = join(base, 'ws');
    await mkdir(join(ws, 'docs'), { recursive: true });
    await mkdir(join(ws, 'node_modules', 'pkg'), { recursive: true });
    await mkdir(join(base, 'other'));
    await write('orders.puml', ORDERS);
    await write('docs/guide.md', ['# Guide', '', '```plantuml shop', 'participant OrderService', '```']);
    await write('node_modules/pkg/skipped.puml', ['participant OrderService']);
    await write('notes.txt', ['participant OrderService']);
    await writeFile(join(base, 'other', 'other.puml'), 'participant OtherService');
    // The stub's folder, /c, is on no disk: these are. As VS Code finds the
    // innermost folder of a URI, and writes a path from it, after the folder's
    // name when there are several.
    folderOf = vscodeStub.workspace.getWorkspaceFolder;
    relativeOf = vscodeStub.workspace.asRelativePath;
    const within = (uri: { toString(): string }): FolderStub | undefined =>
      folders()
        .filter((folder) => uri.toString() === folder.uri.toString() || uri.toString().startsWith(`${folder.uri.toString()}/`))
        .sort((a, b) => b.uri.toString().length - a.uri.toString().length)[0];
    vscodeStub.workspace.getWorkspaceFolder = (uri) => within(uri) ?? folderOf(uri);
    vscodeStub.workspace.asRelativePath = (uri) => {
      const folder = within(uri);
      if (folder === undefined) {
        return relativeOf(uri);
      }
      const path = uri.toString().slice(folder.uri.toString().length + 1);
      return folders().length > 1 ? `${folder.name}/${path}` : path;
    };
    vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
  });

  afterAll(async () => {
    vscodeStub._test.changeWorkspaceFolders(undefined);
    vscodeStub.workspace.getWorkspaceFolder = folderOf;
    vscodeStub.workspace.asRelativePath = relativeOf;
    await rm(base, { recursive: true, force: true });
  });

  it('reads nothing until a query is typed', async () => {
    expect(vscodeStub._test.workspaceSymbolProviders).toHaveLength(1);
    const watchers = vscodeStub._test.fileWatchers.length;
    expect(await search('')).toEqual([]);
    expect(status()).toBe('Type to search the diagrams and declarations of the Markdown and PlantUML files.');
    expect(vscodeStub._test.fileWatchers).toHaveLength(watchers);
  });

  it('lists the diagrams and declarations of the Markdown and PlantUML files, by path and line', async () => {
    const said = vscodeStub._test.statusBarMessages.length;
    const found = await search('OrdSvc');
    expect(rows(found)).toEqual([
      'OrderService | shop · participant · line 4 | docs/guide.md',
      'OrderService | orders · participant · line 2 | orders.puml',
    ]);
    // Without a place in the file, until one is picked.
    expect(found.map(({ kind, location }) => [kind, location.range])).toEqual([
      [vscodeStub.SymbolKind.Object, undefined],
      [vscodeStub.SymbolKind.Object, undefined],
    ]);

    // Once searched, an empty query gets all that was found: nothing from a folder skipped or a file of another kind.
    const all = await search('');
    expect(rows(all)).toEqual([
      'shop | ```plantuml · line 3 | docs/guide.md',
      'OrderService | shop · participant · line 4 | docs/guide.md',
      'orders | @startuml · line 1 | orders.puml',
      'OrderService | orders · participant · line 2 | orders.puml',
      'Billing | orders · class · line 4 · conditional | orders.puml',
      '$notify | orders · !procedure · line 6 | orders.puml',
    ]);
    const { Module, Object: Element, Class, Method } = vscodeStub.SymbolKind;
    expect(all.map(({ kind }) => kind)).toEqual([Module, Element, Module, Element, Class, Method]);
    // Nothing was left out, so nothing is said.
    expect(vscodeStub._test.statusBarMessages).toHaveLength(said);
  });

  it('goes to a symbol where it is when it is picked, and not to one changed or gone since', async () => {
    const billing = only(await search('Billing'));
    const picked = await resolve(billing);
    expect(picked).toMatchObject({ name: 'Billing', kind: vscodeStub.SymbolKind.Class, containerName: billing.containerName });
    expect(picked.location.uri.toString()).toBe(uriOf('orders.puml').toString());
    expect(placeOf(picked)).toBe('3:6-3:13');

    const warned = warnings().length;
    const gone = 'Billing in orders.puml has changed or is gone since the search. Search for it again.';
    try {
      // A line added above it since: the one Billing of its diagram, where it is now.
      await write('orders.puml', [...ORDERS.slice(0, 1), 'participant Added', ...ORDERS.slice(1)]);
      expect(placeOf(await resolve(billing))).toBe('4:6-4:13');
      // Declared twice, or not at all: nothing to go to, and a warning.
      await write('orders.puml', [...ORDERS.slice(0, 4), 'class Billing', ...ORDERS.slice(4)]);
      await expect(resolve(billing)).rejects.toMatchObject({ name: 'Canceled' });
      await write('orders.puml', ORDERS.filter((line) => line !== 'class Billing'));
      await expect(resolve(billing)).rejects.toMatchObject({ name: 'Canceled' });
      expect(await waitFor(() => warnings().length >= warned + 2, 5_000)).toBe(true);
      expect(warnings().slice(warned)).toEqual([gone, gone]);
      // Cancelled: no answer, and nothing said.
      await expect(resolve(billing, true)).rejects.toMatchObject({ name: 'Canceled' });
      expect(warnings()).toHaveLength(warned + 2);
    } finally {
      await write('orders.puml', ORDERS);
    }
  });

  it('searches an open document as the editor has it', async () => {
    const editor = makeEditor(
      uriOf('orders.puml').toString(),
      [...ORDERS.slice(0, 2), 'participant Unsaved', ...ORDERS.slice(2)].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    vscodeStub._test.openDocument(editor.document);
    try {
      const unsaved = only(await search('Unsaved'));
      expect(rows([unsaved])).toEqual(['Unsaved | orders · participant · line 3 | orders.puml']);
      expect(placeOf(await resolve(unsaved))).toBe('2:12-2:19');
      expect(rows(await search('Billing'))).toEqual(['Billing | orders · class · line 5 · conditional | orders.puml']);
    } finally {
      vscodeStub._test.closeDocument(editor.document);
    }
    // Closed without being saved: as on disk.
    expect(await search('Unsaved')).toEqual([]);
  });

  it('finds an element by the name its diagram shows, lists it once by both names, and goes to its alias', async () => {
    await search('OrdSvc');
    const events = watcher();
    const SHOP = [
      '@startuml(id=shop)',
      'participant "注文サービス" as ZQA',
      'participant Desk as "Desk of payments"',
      'ZQA -> Desk : invoice',
      '@enduml',
    ];
    const warned = warnings().length;
    try {
      await write('shown.puml', SHOP);
      await write('docs/shown.puml', ['participant "注文サービス" as ZQB']);
      events.fire('create', uriOf('shown.puml'));
      events.fire('create', uriOf('docs/shown.puml'));

      // By the name shown, or a part of it: each declaration once, told apart by its alias and its place.
      expect(rows(await search('注文'))).toEqual([
        'ZQB — 注文サービス | participant · line 1 | docs/shown.puml',
        'ZQA — 注文サービス | shop · participant · line 2 | shown.puml',
      ]);
      expect(rows(await search('サービス'))).toEqual([
        'ZQB — 注文サービス | participant · line 1 | docs/shown.puml',
        'ZQA — 注文サービス | shop · participant · line 2 | shown.puml',
      ]);
      // By the alias, as before, and by what both names match: still once.
      const byAlias = only(await search('ZQA'));
      expect(rows([byAlias])).toEqual(['ZQA — 注文サービス | shop · participant · line 2 | shown.puml']);
      expect(rows(await search('Desk'))).toEqual(['Desk — Desk of payments | shop · participant · line 3 | shown.puml']);
      // The first word of a name of several, which is what VS Code asks for.
      expect(rows(await search('payments'))).toEqual(['Desk — Desk of payments | shop · participant · line 3 | shown.puml']);

      // Picked: the alias, where it is then, under the name it was listed by.
      const picked = await resolve(byAlias);
      expect(picked.name).toBe('ZQA — 注文サービス');
      expect(placeOf(picked)).toBe('1:24-1:27');
      // The name shown changed since, and a line added above: the declaration of the alias still.
      await write('shown.puml', [SHOP[0] ?? '', 'participant Added', 'participant "受注サービス" as ZQA', ...SHOP.slice(2)]);
      expect(placeOf(await resolve(byAlias))).toBe('2:24-2:27');
      // The alias gone: nothing to go to, and a warning by the name it was listed by.
      await write('shown.puml', SHOP.filter((line) => !line.includes('as ZQA')));
      await expect(resolve(byAlias)).rejects.toMatchObject({ name: 'Canceled' });
      expect(await waitFor(() => warnings().length >= warned + 1, 5_000)).toBe(true);
      expect(warnings().slice(warned)).toEqual([
        'ZQA — 注文サービス in shown.puml has changed or is gone since the search. Search for it again.',
      ]);

      // An open document is searched by the name it shows now, and no longer by the one on disk.
      await write('shown.puml', SHOP);
      events.fire('change', uriOf('shown.puml'));
      const editor = makeEditor(uriOf('shown.puml').toString(), SHOP.join('\n').replace('注文サービス', '受注サービス'), 0, {
        languageId: 'plantuml',
      });
      vscodeStub._test.openDocument(editor.document);
      try {
        expect(rows(await search('受注'))).toEqual(['ZQA — 受注サービス | shop · participant · line 2 | shown.puml']);
        expect(rows(await search('注文'))).toEqual(['ZQB — 注文サービス | participant · line 1 | docs/shown.puml']);
      } finally {
        vscodeStub._test.closeDocument(editor.document);
      }
    } finally {
      await rm(join(ws, 'shown.puml'), { force: true });
      await rm(join(ws, 'docs', 'shown.puml'), { force: true });
      events.fire('delete', uriOf('shown.puml'));
      events.fire('delete', uriOf('docs/shown.puml'));
    }
  });

  it('searches again when a file or a folder is created or deleted, and reads a file again when it changes', async () => {
    await search('OrdSvc');
    const events = watcher();
    try {
      await write('later.puml', ['participant Later']);
      // Not told of it yet.
      expect(await search('Later')).toEqual([]);
      // A change of a file it does not read, something created in a folder it skips: nothing to do.
      events.fire('change', uriOf('notes.txt'));
      events.fire('create', uriOf('node_modules/pkg/later.puml'));
      expect(await search('Later')).toEqual([]);
      events.fire('create', uriOf('later.puml'));
      expect(rows(await search('Later'))).toEqual(['Later | participant · line 1 | later.puml']);

      // Changed: that file read again, and nothing else.
      await write('later.puml', ['participant Later', 'participant Sooner']);
      await write('unseen.puml', ['participant Unseen']);
      events.fire('change', uriOf('later.puml'));
      expect(rows(await search('Sooner'))).toEqual(['Sooner | participant · line 2 | later.puml']);
      expect(await search('Unseen')).toEqual([]);

      await rm(join(ws, 'unseen.puml'));
      await rm(join(ws, 'later.puml'));
      events.fire('delete', uriOf('later.puml'));
      expect(await search('Later')).toEqual([]);
    } finally {
      await rm(join(ws, 'unseen.puml'), { force: true });
      await rm(join(ws, 'later.puml'), { force: true });
    }
  });

  it('answers from the search under way when files are created meanwhile, and searches again at the next query', async () => {
    await search('OrdSvc');
    const events = watcher();
    const created = (): void => events.fire('create', uriOf('app.log'));
    const disk = createRequire(import.meta.url)('node:fs/promises') as typeof import('node:fs/promises');
    const listed = vi.spyOn(disk, 'opendir');
    /** How often the folder was gone through. */
    const searches = (): number => listed.mock.calls.filter(([path]) => path === ws).length;
    created();
    // A build that writes one file after another.
    const writing = setInterval(created, 1);
    try {
      for (let round = 1; round <= 5; round++) {
        const [services, billing] = await Promise.all([search('OrdSvc'), search('Billing')]);
        expect(rows(services), String(round)).toHaveLength(2);
        expect(rows(billing), String(round)).toHaveLength(1);
        // One search for the two queries, and none that starts by itself.
        expect(searches(), String(round)).toBeLessThanOrEqual(round);
      }
    } finally {
      clearInterval(writing);
    }

    // Created after its folder was gone through: found by the query after.
    created();
    const before = searches();
    const underWay = search('Later');
    expect(await waitFor(() => searches() > before, 5_000)).toBe(true);
    await write('later.puml', ['participant Later']);
    events.fire('create', uriOf('later.puml'));
    try {
      await underWay;
      expect(rows(await search('Later'))).toEqual(['Later | participant · line 1 | later.puml']);
      expect(searches()).toBe(before + 2);
    } finally {
      listed.mockRestore();
      await rm(join(ws, 'later.puml'));
      events.fire('delete', uriOf('later.puml'));
    }
  });

  it('answers nothing from a search under way once the folders change, and goes through the new ones', async () => {
    vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    const underWay = search('OrdSvc');
    vscodeStub._test.changeWorkspaceFolders([folderAt(join(base, 'other'), 'other', 0)]);
    try {
      expect(await underWay).toEqual([]);
      expect(rows(await search('Service'))).toEqual(['OtherService | participant · line 1 | other.puml']);
    } finally {
      vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    }
  });

  it('says in the status bar and in the output what a search left out', async () => {
    await writeFile(join(ws, 'latin1.puml'), Buffer.from('participant Caf\xe9\n', 'latin1'));
    const logged = vscodeStub._test.logs.length;
    try {
      vscodeStub._test.changeWorkspaceFolders([
        folderAt(ws, 'ws', 0),
        { uri: vscodeStub.Uri.parse('vscode-vfs://github/owner/repo'), name: 'remote', index: 1 },
        folderAt(join(base, 'missing'), 'missing', 2),
      ]);
      expect(rows(await search('OrdSvc'))).toEqual([
        'OrderService | shop · participant · line 4 | ws/docs/guide.md',
        'OrderService | orders · participant · line 2 | ws/orders.puml',
      ]);
      expect(status()).toBe(PARTIAL);
      expect(writtenSince(logged)).toEqual([
        [
          'info: Go to Symbol in Workspace did not search every Markdown and PlantUML file:',
          'remote: the folder is not on disk, and is not searched.',
          'missing: the folder cannot be read.',
          'ws/latin1.puml: not UTF-8 text, and not read.',
        ].join('\n'),
      ]);
      // Said with each answer, written once for the search.
      const said = vscodeStub._test.statusBarMessages.length;
      await search('Billing');
      expect(vscodeStub._test.statusBarMessages.slice(said)).toEqual([PARTIAL]);
      expect(writtenSince(logged)).toHaveLength(1);
    } finally {
      await rm(join(ws, 'latin1.puml'));
      vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    }
  });

  it('searches each file once, for the innermost folder, when a folder is inside another or opened twice', async () => {
    const said = vscodeStub._test.statusBarMessages.length;
    try {
      vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0), folderAt(join(ws, 'docs'), 'docs', 1), folderAt(ws, 'again', 2)]);
      expect(rows(await search('OrdSvc'))).toEqual([
        'OrderService | orders · participant · line 2 | ws/orders.puml',
        'OrderService | shop · participant · line 4 | docs/guide.md',
      ]);
      expect(vscodeStub._test.statusBarMessages).toHaveLength(said);
    } finally {
      vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    }
  });

  it('leaves out what the settings of a folder leave out, and does not search a folder with an exclude it cannot read', async () => {
    const folder = folderAt(ws, 'ws', 0);
    const other = folderAt(join(base, 'other'), 'other', 1);
    const warned = warnings().length;
    try {
      vscodeStub._test.changeWorkspaceFolders([folder, other]);
      vscodeStub._test.setConfiguration('workspaceSymbols.exclude', ['docs/**'], folder.uri.toString());
      expect(rows(await search('Service'))).toEqual([
        'OrderService | orders · participant · line 2 | ws/orders.puml',
        'OtherService | participant · line 1 | other/other.puml',
      ]);

      // Turned off for one folder, the other is searched; for every folder, nothing is, and nothing is said.
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', false, folder.uri.toString());
      expect(rows(await search('Service'))).toEqual(['OtherService | participant · line 1 | other/other.puml']);
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', false, other.uri.toString());
      const said = vscodeStub._test.statusBarMessages.length;
      expect(await search('Service')).toEqual([]);
      expect(vscodeStub._test.statusBarMessages).toHaveLength(said);
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', undefined, folder.uri.toString());
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', undefined, other.uri.toString());

      // A pattern it cannot read: the folder is not searched, rather than searched more widely.
      vscodeStub._test.notificationReply = 'Open Settings';
      vscodeStub._test.setConfiguration('workspaceSymbols.exclude', ['docs/'], folder.uri.toString());
      const logged = vscodeStub._test.logs.length;
      expect(rows(await search('Service'))).toEqual(['OtherService | participant · line 1 | other/other.puml']);
      expect(status()).toBe(PARTIAL);
      const problem = 'Pattern 1, "docs/", ends with /. For a folder and what it holds, write folder/**.';
      const opened = (): { id: string; args: unknown[] }[] =>
        vscodeStub._test.commandCalls.filter(({ id }) => id === 'workbench.action.openSettings');
      expect(await waitFor(() => opened().length > 0, 5_000)).toBe(true);
      expect(warnings().slice(warned)).toEqual([
        `Go to Symbol in Workspace does not search the folder ws until plantumlLocal.workspaceSymbols.exclude is fixed. ${problem}`,
      ]);
      expect(opened().at(-1)?.args).toEqual(['@id:plantumlLocal.workspaceSymbols.exclude']);
      expect(writtenSince(logged)).toEqual([
        `info: Go to Symbol in Workspace did not search every Markdown and PlantUML file:\nws: plantumlLocal.workspaceSymbols.exclude is not valid, and the folder is not searched. ${problem}`,
      ]);
      // Searched again with the same setting: not warned again.
      vscodeStub._test.setConfiguration('workspaceSymbols.exclude', ['docs/'], folder.uri.toString());
      await search('Service');
      expect(warnings()).toHaveLength(warned + 1);
    } finally {
      vscodeStub._test.notificationReply = null;
      vscodeStub._test.setConfiguration('workspaceSymbols.exclude', undefined, folder.uri.toString());
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', undefined, folder.uri.toString());
      vscodeStub._test.setConfiguration('workspaceSymbols.enabled', undefined, other.uri.toString());
      vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    }
  });

  it('answers nothing in Restricted Mode, and searches again once the workspace is trusted', async () => {
    await search('OrdSvc');
    await write('trusted.puml', ['participant Trusted']);
    try {
      vscodeStub.workspace.isTrusted = false;
      try {
        expect(await search('Trusted')).toEqual([]);
        expect(status()).toBe('PlantUML Local does not search the Markdown and PlantUML files of the workspace in Restricted Mode.');
      } finally {
        vscodeStub._test.grantTrust();
      }
      expect(rows(await search('Trusted'))).toEqual(['Trusted | participant · line 1 | trusted.puml']);
    } finally {
      await rm(join(ws, 'trusted.puml'));
      watcher().fire('delete', uriOf('trusted.puml'));
    }
  });

  it('does not search for a long text, and lists the first 5000 of what it finds', async () => {
    await search('OrdSvc');
    expect(await search('x'.repeat(257))).toEqual([]);
    expect(status()).toBe('PlantUML Local does not search for text longer than 256 characters.');

    await write('many.puml', Array.from({ length: 5_001 }, (_, index) => `participant P${String(index)}`));
    try {
      watcher().fire('create', uriOf('many.puml'));
      expect(await search('P')).toHaveLength(5_000);
      expect(status()).toBe('PlantUML Local: only the first 5000 diagrams and declarations are listed.');
    } finally {
      await rm(join(ws, 'many.puml'));
      watcher().fire('delete', uriOf('many.puml'));
    }
  });

  it('answers nothing to a request cancelled, and goes on searching for the next', async () => {
    vscodeStub._test.changeWorkspaceFolders([folderAt(ws, 'ws', 0)]);
    expect(await search('OrdSvc', true)).toEqual([]);
    expect(rows(await search('OrdSvc'))).toHaveLength(2);
  });
});

describe('Rename Symbol on an alias (dist)', () => {
  const provider = (): RenameRegistrationStub['provider'] => {
    const registration = vscodeStub._test.renameProviders[0];
    if (registration === undefined) {
      throw new Error('no rename provider registered');
    }
    return registration.provider;
  };
  const token = (cancelled = false): CancellationTokenStub => ({
    isCancellationRequested: cancelled,
    onCancellationRequested: () => ({ dispose: () => undefined }),
  });
  const markdown = (path: string, lines: readonly string[], options?: { isUntitled?: boolean }): TextEditorStub['document'] =>
    makeEditor(path, lines.join('\n'), 0, options).document;
  const DIAGRAM = ['# Orders', '', '```plantuml', '@startuml', 'participant "Orders desk" as A', 'A -> B : A', '@enduml', '```', ''];
  type RangeLike = { start: { line: number; character: number }; end: { line: number; character: number } };
  const span = ({ start, end }: RangeLike): string =>
    `${String(start.line)}:${String(start.character)}-${String(end.line)}:${String(end.character)}`;

  /** What F2 at the place prepares: the range and the name put in the box; or why it refuses. */
  const prepare = (document: TextEditorStub['document'], line: number, character: number): string | undefined => {
    try {
      const prepared = provider().prepareRename(document, new vscodeStub.Position(line, character), token());
      return prepared === undefined ? undefined : `${span(prepared.range)} ${prepared.placeholder}`;
    } catch (error) {
      return `refused: ${(error as Error).message}`;
    }
  };

  /** The text once the edits for `newName` are made, each a replacement in the document; or why it refuses. */
  const rename = (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    newName: string,
    cancelled = false
  ): string | undefined => {
    let edit: ReturnType<RenameRegistrationStub['provider']['provideRenameEdits']>;
    try {
      edit = provider().provideRenameEdits(document, new vscodeStub.Position(line, character), newName, token(cancelled));
    } catch (error) {
      return `refused: ${(error as Error).message}`;
    }
    if (edit === undefined) {
      return undefined;
    }
    const lines = document.getText().split('\n');
    for (const op of [...edit.ops].reverse()) {
      expect(op.type).toBe('replace');
      expect(op.uri).toBe(document.uri.toString());
      if (op.type === 'replace') {
        expect(op.start.line).toBe(op.end.line);
        const old = lines[op.start.line] ?? '';
        lines[op.start.line] = old.slice(0, op.start.character) + op.text + old.slice(op.end.character);
      }
    }
    return lines.join('\n');
  };

  it('is registered for Markdown files on disk and untitled, and not for PlantUML files', () => {
    expect(vscodeStub._test.renameProviders.map(({ selector }) => selector)).toEqual([
      [
        { language: 'markdown', scheme: 'file' },
        { language: 'markdown', scheme: 'untitled' },
      ],
    ]);
  });

  it('prepares on an alias and renames it with one edit, the label left as it is', () => {
    const document = markdown('file:///c/rename/orders.md', DIAGRAM);
    expect(prepare(document, 4, 29)).toBe('4:29-4:30 A');
    expect(prepare(document, 5, 0)).toBe('5:0-5:1 A');
    expect(rename(document, 5, 1, 'Orders')).toBe(
      ['# Orders', '', '```plantuml', '@startuml', 'participant "Orders desk" as Orders', 'Orders -> B : A', '@enduml', '```', ''].join('\n')
    );
  });

  it('renames in an untitled document', () => {
    const document = markdown('untitled:Untitled-1', DIAGRAM, { isUntitled: true });
    expect(prepare(document, 4, 29)).toBe('4:29-4:30 A');
    expect(rename(document, 4, 29, 'Orders')).toContain('Orders -> B : A');
  });

  it('answers nothing where the cursor is on no participant name, for the Markdown rename to answer', () => {
    const document = markdown('file:///c/rename/elsewhere.md', DIAGRAM);
    for (const [line, character] of [
      [0, 3],
      [2, 4],
      [3, 3],
      [4, 15],
      [5, 10],
      [7, 1],
    ] as const) {
      expect(prepare(document, line, character), `${String(line)}:${String(character)}`).toBeUndefined();
    }
  });

  it('refuses on a participant name that cannot be renamed, with the reason', () => {
    const document = markdown('file:///c/rename/implicit.md', DIAGRAM);
    const reason =
      'refused: PlantUML Local does not rename B: it is not declared, so it is also the name the diagram shows. Give it an alias with as to rename it.';
    expect(prepare(document, 5, 5)).toBe(reason);
    expect(rename(document, 5, 5, 'Shop')).toBe(reason);
  });

  it('refuses a diagram with a line it does not read, giving the line', () => {
    const document = markdown('file:///c/rename/box.md', [...DIAGRAM.slice(0, 6), 'box "Shop"', 'end box', ...DIAGRAM.slice(6)]);
    const reason =
      'refused: PlantUML Local does not rename in this diagram: line 7 is not of a form it reads, so what the line names cannot be told.';
    expect(prepare(document, 4, 29)).toBe(reason);
    expect(rename(document, 4, 29, 'Orders')).toBe(reason);
  });

  it('refuses a new name with the reason, and changes nothing', () => {
    const document = markdown('file:///c/rename/names.md', DIAGRAM);
    expect(rename(document, 4, 29, 'B')).toBe(
      'refused: PlantUML Local does not rename to B: a participant of the diagram has that name already.'
    );
    expect(rename(document, 4, 29, 'End')).toBe('refused: PlantUML Local does not rename to End: it is a keyword of the diagram.');
    expect(rename(document, 4, 29, '1a')).toBe(
      'refused: PlantUML Local does not rename to 1a: an alias is of ASCII letters, digits and _, and does not start with a digit.'
    );
    expect(rename(document, 4, 29, 'a'.repeat(129))).toBe(
      'refused: PlantUML Local does not rename to a name longer than 128 characters.'
    );
    expect(document.getText()).toBe(DIAGRAM.join('\n'));
  });

  it('makes no change for the same name', () => {
    const document = markdown('file:///c/rename/same.md', DIAGRAM);
    expect(rename(document, 4, 29, 'A')).toBe(DIAGRAM.join('\n'));
    expect(provider().provideRenameEdits(document, new vscodeStub.Position(4, 29), 'A', token())?.ops).toEqual([]);
  });

  it('reads the document again when the edits are asked for', () => {
    const document = markdown('file:///c/rename/changed.md', DIAGRAM);
    expect(prepare(document, 4, 29)).toBe('4:29-4:30 A');
    document.setText([...DIAGRAM.slice(0, 6), 'hide footbox', ...DIAGRAM.slice(6)].join('\n'));
    expect(rename(document, 4, 29, 'Orders')).toBe(
      'refused: PlantUML Local does not rename in this diagram: line 7 is not of a form it reads, so what the line names cannot be told.'
    );
    document.setText(['', ...DIAGRAM].join('\n'));
    expect(rename(document, 4, 29, 'Orders')).toBe('refused: PlantUML Local finds no alias of a participant to rename here.');
  });

  it('makes no edit when cancelled, or past the most places', () => {
    const document = markdown('file:///c/rename/limits.md', DIAGRAM);
    expect(rename(document, 4, 29, 'Orders', true)).toBeUndefined();
    const many = markdown('file:///c/rename/many.md', [
      ...DIAGRAM.slice(0, 6),
      ...Array.from({ length: 1_000 }, () => 'A -> B : again'),
      ...DIAGRAM.slice(6),
    ]);
    const reason = 'refused: PlantUML Local does not rename A: it is used in more than 1000 places.';
    expect(prepare(many, 4, 29)).toBe(reason);
    expect(rename(many, 4, 29, 'Orders')).toBe(reason);
  });

  it('leaves a document past the limits of the analysis to the Markdown rename, and refuses its edits', () => {
    const document = markdown('file:///c/rename/large.md', [...DIAGRAM, ...Array.from({ length: 50_000 }, () => '')]);
    expect(prepare(document, 4, 29)).toBeUndefined();
    expect(rename(document, 4, 29, 'Orders')).toBe(
      'refused: PlantUML Local does not rename in a document larger than 2 MiB or longer than 50000 lines.'
    );
  });

  it('answers nothing when plantumlLocal.rename.enabled is off', () => {
    vscodeStub._test.setConfiguration('rename.enabled', false);
    try {
      const document = markdown('file:///c/rename/off.md', DIAGRAM);
      expect(prepare(document, 4, 29)).toBeUndefined();
      expect(rename(document, 4, 29, 'Orders')).toBeUndefined();
    } finally {
      vscodeStub._test.setConfiguration('rename.enabled', undefined);
    }
    expect(prepare(markdown('file:///c/rename/on.md', DIAGRAM), 4, 29)).toBe('4:29-4:30 A');
  });
});

describe('colours (dist)', () => {
  const provider = (): ColorRegistrationStub['provider'] => {
    const registration = vscodeStub._test.colorProviders[0];
    if (registration === undefined) {
      throw new Error('no colour provider registered');
    }
    return registration.provider;
  };
  const token = { isCancellationRequested: false };
  const summary = (info: ColorInformationStub): [number, number, number, string] => [
    info.range.start.line,
    info.range.start.character,
    info.range.end.character,
    `${Math.round(info.color.red * 255)},${Math.round(info.color.green * 255)},${Math.round(info.color.blue * 255)},${String(info.color.alpha)}`,
  ];

  it('is registered for Markdown and PlantUML files', () => {
    expect(vscodeStub._test.colorProviders).toHaveLength(1);
    expect(vscodeStub._test.colorProviders[0]?.selector).toEqual([{ language: 'markdown' }, { language: 'plantuml' }]);
  });

  it('shows the colours of a block in a quote where they are in the document, and none in a heading, a comment or a URL', () => {
    const text = [
      '# ABC',
      '',
      '> ```plantuml',
      '> skinparam backgroundColor #ABC',
      "> ' class Hidden #DEF",
      '> class Foo #pink',
      '> Foo -> Bar : [[http://example.com/#123]]',
      '> ```',
    ].join('\n');
    const colors = provider().provideDocumentColors(makeEditor('file:///c/colors/doc.md', text, 0).document, token) ?? [];
    expect(colors.map(summary)).toEqual([
      [3, 28, 32, '170,187,204,1'],
      [5, 12, 17, '255,192,203,1'],
    ]);
  });

  it.each([
    ['  ~~~plantuml', '  @startuml', '  class Foo #pink', '  @enduml', '  ~~~'],
    ['> ~~~plantuml', '> @startuml', '>class Foo #pink', '>@enduml', '> ~~~'],
    ['> > ~~~plantuml', '>> @startuml', '>>class Foo #pink', '>>@enduml', '>>~~~'],
    ['~~~plantuml', '', '    class Foo #pink  ', '', '~~~'],
    ['~~~plantuml', '@startuml', 'class Foo #pink', '@enduml', '~~~'],
  ])('uses the per-line prefix when changing a colour under %s', (open, before, line, after, close) => {
    const text = [open, before, line, after, close].join('\r\n');
    const document = makeEditor('file:///c/colors/indent.md', text, 0).document;
    const colors = provider().provideDocumentColors(document, token) ?? [];
    expect(colors).toHaveLength(1);
    const range = colors[0]!.range;
    expect([range.start.line, range.end.line]).toEqual([2, 2]);
    const picked = provider().provideColorPresentations(new vscodeStub.Color(1, 0, 0, 1), { document, range }, token);
    expect(line.slice(0, range.start.character) + picked?.[0]?.label + line.slice(range.end.character))
      .toBe(line.replace('#pink', '#FF0000'));
  });

  it('shows the colours of a PlantUML file with its own columns, and offers a pick as #RRGGBB unless it has an alpha', () => {
    const document = makeEditor('file:///c/colors/flows.puml', '@startuml\nclass Foo #pink\n@enduml', 0, { languageId: 'plantuml' }).document;
    const colors = provider().provideDocumentColors(document, token) ?? [];
    expect(colors.map(summary)).toEqual([[1, 10, 15, '255,192,203,1']]);

    const range = colors[0]!.range;
    const opaque = provider().provideColorPresentations(new vscodeStub.Color(1, 0.5, 0, 1), { document, range }, token) ?? [];
    expect(opaque.map((presentation) => presentation.label)).toEqual(['#FF8000']);
    const translucent = provider().provideColorPresentations(new vscodeStub.Color(1, 0.5, 0, 0.5), { document, range }, token) ?? [];
    expect(translucent).toEqual([]);
  });
});
