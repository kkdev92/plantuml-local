import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { makeEditor, vscodeStub } from './helpers/extension-harness';
import type { TextEditorStub, VscodeStub } from './helpers/vscode-stub';
import { englishMessages } from '../../src/core/messages';
import { codeBlock, escapeMarkdown, helpFor, helpMarkdown, type BuiltinTarget } from '../../src/language/hover';

describe('Go to Definition (dist)', () => {
  type RangeLike = { start: { line: number; character: number }; end: { line: number; character: number } };
  interface LinkStub {
    originSelectionRange: RangeLike;
    targetUri: { toString(): string };
    targetRange: RangeLike;
    targetSelectionRange?: RangeLike;
  }
  /** `line:character-line:character`. */
  const span = (range: RangeLike | undefined): string =>
    range === undefined
      ? ''
      : `${String(range.start.line)}:${String(range.start.character)}-${String(range.end.line)}:${String(range.end.character)}`;
  /** Where Go to Definition at the position leads: the name it starts from, the URI, the range and the name there. */
  const definitions = async (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    options: { cancelled?: boolean } = {}
  ): Promise<{ from: string; to: string; range: string; name: string }[] | undefined> => {
    const registration = vscodeStub._test.definitionProviders[0];
    if (registration === undefined) {
      throw new Error('no definition provider registered');
    }
    const links = (await registration.provider.provideDefinition(document, new vscodeStub.Position(line, character), {
      isCancellationRequested: options.cancelled === true,
    })) as LinkStub[] | undefined;
    return links?.map((link) => ({
      from: span(link.originSelectionRange),
      to: link.targetUri.toString(),
      range: span(link.targetRange),
      name: span(link.targetSelectionRange),
    }));
  };
  const puml = (path: string, lines: readonly string[]): TextEditorStub['document'] =>
    makeEditor(path, lines.join('\n'), 0, { languageId: 'plantuml' }).document;
  /** The text the package bundles of a file of C4. */
  const c4Text = (key: string): string =>
    (JSON.parse(readFileSync(join(__dirname, '../../dist/stdlib/c4.json'), 'utf8')) as { entries: Record<string, string> })
      .entries[key] ?? '';

  it('goes to what the diagram the cursor is in declares, and not to the same name in another diagram', async () => {
    const two = puml('file:///c/goto/two.puml', [
      '@startuml(id=first)',
      'participant "注文係" as A',
      'participant Server as B',
      'A -> B : hello A',
      '@enduml',
      '@startuml(id=second)',
      'participant "Other" as A',
      'A -> A : ping',
      '@enduml',
    ]);

    expect(await definitions(two, 3, 0)).toEqual([
      { from: '3:0-3:1', to: 'file:///c/goto/two.puml', range: '1:0-1:22', name: '1:21-1:22' },
    ]);
    expect(await definitions(two, 7, 5)).toEqual([
      { from: '7:5-7:6', to: 'file:///c/goto/two.puml', range: '6:0-6:24', name: '6:23-6:24' },
    ]);
    // A word of a label, even an alias, names nothing; nor does a name nothing declares.
    expect(await definitions(two, 3, 15)).toBeUndefined();
    expect(await definitions(two, 3, 10)).toBeUndefined();
  });

  it('goes nowhere from a word of a line that shows its words as text, and to a variable written there', async () => {
    const uri = 'file:///c/goto/text-lines.puml';
    const lines = [
      '@startuml',
      'participant "Orders" as ORD',
      '!$who = "Ann"',
      'title ORD and $who',
      '== ORD ==',
      'alt ORD pays',
      'ORD -> ORD : pay',
      'return ORD done',
      'end',
      '@enduml',
    ];
    const document = puml(uri, lines);

    // A title, a divider, the label of a group and of a return: the word is text, not the participant.
    for (const line of [3, 4, 5, 7]) {
      expect(await definitions(document, line, (lines[line] ?? '').indexOf('ORD')), lines[line]).toBeUndefined();
    }
    // A message names it; and the preprocessor reads a variable in a title as anywhere.
    expect(await definitions(document, 6, 0)).toEqual([{ from: '6:0-6:3', to: uri, range: '1:0-1:27', name: '1:24-1:27' }]);
    expect(await definitions(document, 3, 15)).toMatchObject([{ from: '3:14-3:18', to: uri, name: '2:1-2:5' }]);
  });

  it('goes to each line that declares an element, a body to its end, in a Markdown block from its quote markers on', async () => {
    const markdown = makeEditor(
      'file:///c/goto/doc.md',
      [
        '# Order',
        '> ```plantuml',
        '> participant "注文係" as A',
        '> package P {',
        '>   class C',
        '> }',
        '> class C',
        '> A -> C : hello',
        '> ```',
      ].join('\n'),
      0
    ).document;

    expect(await definitions(markdown, 7, 2)).toEqual([
      { from: '7:2-7:3', to: 'file:///c/goto/doc.md', range: '2:0-2:24', name: '2:23-2:24' },
    ]);
    expect(await definitions(markdown, 7, 7)).toEqual([
      { from: '7:7-7:8', to: 'file:///c/goto/doc.md', range: '4:0-4:11', name: '4:10-4:11' },
      { from: '7:7-7:8', to: 'file:///c/goto/doc.md', range: '6:0-6:9', name: '6:8-6:9' },
    ]);
    // In the text of the document, nothing.
    expect(await definitions(markdown, 0, 3)).toBeUndefined();
  });

  it('goes to the definition a call stands for by the arguments it is given, from its line to the end of its body', async () => {
    const calls = puml('file:///c/goto/calls.puml', [
      '@startuml',
      '!procedure P($a)',
      '!endprocedure',
      '!procedure P($a, $b = 2)',
      '  A -> B : $b',
      '!endprocedure',
      '!$size = 3',
      'P(1, "a, b")',
      'P(1)',
      'A -> B : "$size"',
      "' P(1)",
      'P(1, 2, 3)',
      '@enduml',
    ]);

    expect(await definitions(calls, 7, 0)).toEqual([
      { from: '7:0-7:1', to: 'file:///c/goto/calls.puml', range: '3:0-5:13', name: '3:11-3:12' },
    ]);
    expect(await definitions(calls, 8, 0)).toEqual([
      { from: '8:0-8:1', to: 'file:///c/goto/calls.puml', range: '1:0-2:13', name: '1:11-1:12' },
    ]);
    // A variable in quoted text, the cursor on its `$`.
    expect(await definitions(calls, 9, 10)).toEqual([
      { from: '9:10-9:15', to: 'file:///c/goto/calls.puml', range: '6:0-6:10', name: '6:1-6:6' },
    ]);
    // A parameter in the body it is a parameter of: on the line that declares it.
    expect(await definitions(calls, 4, 11)).toEqual([
      { from: '4:11-4:13', to: 'file:///c/goto/calls.puml', range: '3:0-3:24', name: '3:17-3:19' },
    ]);
    // A comment, and a call no definition takes.
    expect(await definitions(calls, 10, 2)).toBeUndefined();
    expect(await definitions(calls, 11, 0)).toBeUndefined();
  });

  it('gives each definition a call may stand for, and none where text that was not read may define it again', async () => {
    const branches = puml('file:///c/goto/branches.puml', [
      '@startuml',
      '!if %true()',
      '!procedure P()',
      '!endprocedure',
      '!else',
      '!procedure P()',
      '!endprocedure',
      '!endif',
      'P()',
      '@enduml',
    ]);
    expect((await definitions(branches, 8, 0))?.map(({ name }) => name)).toEqual(['2:11-2:12', '5:11-5:12']);

    const dynamic = makeEditor(
      'file:///c/goto/dynamic.puml',
      ['@startuml', '!procedure P()', '!endprocedure', '!$file = "parts.puml"', '!include $file', 'P()', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    vscodeStub._test.setActiveEditor(dynamic);
    const logged = vscodeStub._test.logs.length;
    expect(await definitions(dynamic.document, 5, 0)).toBeUndefined();
    expect(vscodeStub._test.languageStatusItems.find((item) => item.id === 'plantumlLocal.definitions')).toMatchObject({
      text: 'Definitions: diagram and includes (partial)',
    });
    expect(vscodeStub._test.logs.slice(logged)).toEqual([
      expect.stringMatching(
        /^info: Completion, parameter hints, hovers, Go to Definition and Find All References in goto\/dynamic\.puml did not read:\ngoto\/dynamic\.puml, line 5: \$file was not read\./
      ),
    ]);
    vscodeStub._test.setActiveEditor(undefined);
  });

  it('opens what a bundled library defines in its read-only view, at the definition the completion picks', async () => {
    const context = puml('file:///c/goto/context.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(user, "User")',
      '@enduml',
    ]);
    const person = await definitions(context, 2, 3);
    expect(person).toEqual([
      {
        from: '2:0-2:6',
        to: 'plantuml-local-library:/C4/C4_Context.puml',
        range: `365:0-379:${String(c4Text('c4_context').split('\n')[379]?.length)}`,
        name: '365:20-365:26',
      },
    ]);
    expect(c4Text('c4_context').split('\n')[365]?.slice(20, 26)).toBe('Person');

    // The name of an argument leads to the parameter it names, not to a variable of the diagram.
    const named = puml('file:///c/goto/named.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      '!$descr = "mine"',
      'Person(user, "User", $descr = $descr)',
      '@enduml',
    ]);
    const declared = c4Text('c4_context').split('\n')[365] ?? '';
    const at = declared.indexOf('$descr');
    expect(at).toBeGreaterThan(-1);
    expect((await definitions(named, 3, 23))?.map(({ from, to, name }) => `${from} ${to}#${name}`)).toEqual([
      `3:21-3:27 plantuml-local-library:/C4/C4_Context.puml#365:${String(at)}-365:${String(at + 6)}`,
    ]);
    expect((await definitions(named, 3, 32))?.map(({ from, name }) => `${from} ${name}`)).toEqual(['3:30-3:36 2:1-2:7']);

    // In a Dynamic diagram, `Rel` with three arguments may be either of the two C4_Dynamic defines.
    const dynamic = puml('file:///c/goto/dynamic-c4.puml', [
      '@startuml',
      '!include <C4/C4_Dynamic>',
      'Person(a, "A")',
      'Person(b, "B")',
      'Rel(a, b, "asks")',
      '@enduml',
    ]);
    const rel = await definitions(dynamic, 4, 1);
    expect(rel?.map(({ to, name }) => `${to}#${name}`)).toEqual([
      'plantuml-local-library:/C4/C4_Dynamic.puml#37:20-37:23',
      'plantuml-local-library:/C4/C4_Dynamic.puml#33:20-33:23',
    ]);
    expect(c4Text('c4_dynamic').split('\n')[37]?.slice(20, 23)).toBe('Rel');
  });

  it('goes to the call of a bundled library that declares an element, from a call and from a relation that name it', async () => {
    const uri = 'file:///c/goto/c4-elements.puml';
    const document = puml(uri, [
      '@startuml',
      '!include <C4/C4_Container>',
      'Person(customer, "Customer")',
      'System_Boundary(shop, "Web Shop") {',
      '  Container(web, "Web", "TypeScript")',
      '}',
      'Rel(customer, web, "orders")',
      'customer --> shop : visits',
      'Rel(customer, nowhere, "none")',
      '@enduml',
    ]);

    // From each end of Rel, and from a relation written without it.
    expect(await definitions(document, 6, 5)).toEqual([{ from: '6:4-6:12', to: uri, range: '2:0-2:28', name: '2:7-2:15' }]);
    expect(await definitions(document, 6, 15)).toEqual([{ from: '6:14-6:17', to: uri, range: '4:0-4:37', name: '4:12-4:15' }]);
    expect(await definitions(document, 7, 14)).toEqual([{ from: '7:13-7:17', to: uri, range: '3:0-3:35', name: '3:16-3:20' }]);
    // The procedure called leads to the library, as before; a word of a label and a name no call declares, nowhere.
    expect((await definitions(document, 2, 3))?.map(({ to }) => to)).toEqual(['plantuml-local-library:/C4/C4_Context.puml']);
    expect(await definitions(document, 6, 21)).toBeUndefined();
    expect(await definitions(document, 8, 16)).toBeUndefined();

    // The same calls with no include: nothing defines them, so they declare nothing.
    const bare = puml('file:///c/goto/no-include.puml', ['@startuml', 'Person(customer, "Customer")', 'customer --> shop', '@enduml']);
    expect(await definitions(bare, 2, 3)).toBeUndefined();
  });

  it('goes to the library file after a leading comment', async () => {
    const doc = puml('file:///c/goto/comment.puml', ['@startuml', "/' ok '/ !include <C4/C4_Context>", '@enduml']);
    expect((await definitions(doc, 1, 21))?.map(({ to }) => to)).toEqual(['plantuml-local-library:/C4/C4_Context.puml']);
  });

  it('goes from the path of an include of a bundled library to its file, named as upstream writes it', async () => {
    const includes = puml('file:///c/goto/includes.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      '!include <azure/Compute/AzureFunction>',
      '!include <C4/C4_Nothing>',
      '@enduml',
    ]);

    expect(await definitions(includes, 1, 12)).toEqual([
      { from: '1:9-1:24', to: 'plantuml-local-library:/C4/C4_Context.puml', range: '0:0-0:0', name: '' },
    ]);
    expect((await definitions(includes, 2, 20))?.map(({ to }) => to)).toEqual([
      'plantuml-local-library:/azure/Compute/AzureFunction.puml',
    ]);
    // A file no bundled library has: nothing, as the engine includes nothing.
    expect(await definitions(includes, 3, 12)).toBeUndefined();
  });

  it('leaves the path of a local include, an !includesub and a theme to the provider of include paths', async () => {
    // A word of a path names nothing, not even a variable a label names.
    for (const path of ['!include lib/shapes.iuml', '!includesub parts/a.iuml!shapes']) {
      const words = puml('file:///c/goto/paths.puml', ['@startuml', '!shapes = "s"', 'A -> B : shapes', path, '@enduml']);
      expect((await definitions(words, 2, 10))?.map(({ name }) => name)).toEqual(['1:1-1:7']);
      expect(await definitions(words, 3, path.lastIndexOf('shapes') + 1)).toBeUndefined();
    }
    const paths = puml('file:///c/goto/paths.puml', [
      '@startuml',
      '!$dir = "lib"',
      '!theme local from ../themes',
      '!include $dir/shapes.iuml',
      '@enduml',
    ]);
    expect(await definitions(paths, 2, 8)).toBeUndefined();
    expect(await definitions(paths, 2, 22)).toBeUndefined();
    // A name that starts with `$` in the path is a reference to its variable.
    expect((await definitions(paths, 3, 11))?.map(({ name }) => name)).toEqual(['1:1-1:5']);
  });

  it('gives the text the package bundles of a library file, under the scheme of its read-only view', async () => {
    expect(vscodeStub._test.contentProviders.map(({ scheme }) => scheme)).toEqual(['plantuml-local-library']);
    const provider = vscodeStub._test.contentProviders[0]?.provider;
    const view = (path: string): Promise<string | undefined> | string | undefined =>
      provider?.provideTextDocumentContent(vscodeStub.Uri.from({ scheme: 'plantuml-local-library', path }));

    expect(await view('/C4/C4_Context.puml')).toBe(c4Text('c4_context'));
    expect(await view('/c4/c4_context.puml')).toBe(c4Text('c4_context'));
    expect(await view('/C4/C4_Nothing.puml')).toBeUndefined();
    expect(await view('/other/x.puml')).toBeUndefined();
  });

  it('reads a file with no start line whole, as the view of a library file or a file only included', async () => {
    // In the view of C4_Context.puml, $toElementArg, which C4.puml defines, on the line after Person's.
    const lines = c4Text('c4_context').split('\n');
    expect(lines[366]?.slice(9, 22)).toBe('$toElementArg');
    const view = puml('plantuml-local-library:/C4/C4_Context.puml', lines);
    expect((await definitions(view, 366, 12))?.map(({ from, to, name }) => `${from} ${to}#${name}`)).toEqual([
      '366:9-366:22 plantuml-local-library:/C4/C4.puml#397:19-397:32',
    ]);
    expect(c4Text('c4').split('\n')[397]?.slice(19, 32)).toBe('$toElementArg');

    const body = ['!procedure P($name)', '  rectangle $name', '!endprocedure', 'P(x)'];
    const included = puml('file:///c/goto/parts.iuml', body);
    expect((await definitions(included, 1, 13))?.map(({ name }) => name)).toEqual(['0:13-0:18']);
    expect((await definitions(included, 3, 0))?.map(({ name }) => name)).toEqual(['0:11-0:12']);
    // The same lines in a diagram: the same definitions, a line further down.
    const diagram = puml('file:///c/goto/parts.puml', ['@startuml', ...body, '@enduml']);
    expect((await definitions(diagram, 2, 13))?.map(({ name }) => name)).toEqual(['1:13-1:18']);
    expect((await definitions(diagram, 4, 0))?.map(({ name }) => name)).toEqual(['1:11-1:12']);
    // In a file with a start line, a line outside its diagrams is in none.
    const outside = puml('file:///c/goto/outside.puml', [...body, '@startuml', 'A -> B', '@enduml']);
    expect(await definitions(outside, 3, 0)).toBeUndefined();
  });

  it('answers nothing once the request is cancelled or the document changes while it reads', async () => {
    const document = puml('file:///c/goto/cancelled.puml', ['@startuml', '!procedure P()', '!endprocedure', 'P()', '@enduml']);
    expect(await definitions(document, 3, 0, { cancelled: true })).toBeUndefined();
    expect(await definitions(document, 3, 0)).toHaveLength(1);

    // Edited once the request has started: after what it first reads of the document.
    const library = puml('file:///c/goto/changing.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(a, "A")',
      '@enduml',
    ]);
    let reads = 0;
    const changing: TextEditorStub['document'] = {
      ...library,
      get version(): number {
        reads += 1;
        return reads === 1 ? 1 : 2;
      },
    };
    expect(await definitions(changing, 1, 12)).toBeUndefined();
    reads = 0;
    expect(await definitions(changing, 2, 1)).toBeUndefined();
    expect(await definitions(library, 1, 12)).toHaveLength(1);
    expect(await definitions(library, 2, 1)).toHaveLength(1);
  });
});

describe('Find All References (dist)', () => {
  type RangeLike = { start: { line: number; character: number }; end: { line: number; character: number } };
  /** What Find All References at the position lists: `uri#line:character-line:character`, in order. */
  const references = async (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    options: { includeDeclaration?: boolean; cancelled?: boolean } = {}
  ): Promise<string[] | undefined> => {
    const registration = vscodeStub._test.referenceProviders[0];
    if (registration === undefined) {
      throw new Error('no reference provider registered');
    }
    const locations = await registration.provider.provideReferences(
      document,
      new vscodeStub.Position(line, character),
      { includeDeclaration: options.includeDeclaration ?? true },
      { isCancellationRequested: options.cancelled === true }
    );
    const span = ({ start, end }: RangeLike): string =>
      `${String(start.line)}:${String(start.character)}-${String(end.line)}:${String(end.character)}`;
    return locations?.map(({ uri, range }) => `${uri.toString()}#${span(range)}`);
  };
  const puml = (path: string, lines: readonly string[]): TextEditorStub['document'] =>
    makeEditor(path, lines.join('\n'), 0, { languageId: 'plantuml' }).document;
  const status = (): (typeof vscodeStub._test.languageStatusItems)[number] | undefined =>
    vscodeStub._test.languageStatusItems.find((item) => item.id === 'plantumlLocal.definitions');

  it('finds the calls and variables that stand for the definition, in the diagram it is in alone', async () => {
    const two = 'file:///c/refs/two.puml';
    const document = puml(two, [
      '@startuml(id=first)',
      '!procedure P($a)',
      '  A -> B : $a',
      '!endprocedure',
      '!procedure P($a, $b)',
      '!endprocedure',
      'P(1)',
      "' P(2)",
      'A -> B : "P(3)"',
      'P(4, 5)',
      'P(6)',
      '@enduml',
      '@startuml(id=second)',
      '!procedure P($a)',
      '!endprocedure',
      'P(7)',
      '@enduml',
    ]);

    // From a call or from the name its definition declares: the definition first, then each call that picks it.
    const first = [`${two}#1:11-1:12`, `${two}#6:0-6:1`, `${two}#10:0-10:1`];
    expect(await references(document, 6, 0)).toEqual(first);
    expect(await references(document, 1, 11)).toEqual(first);
    expect(await references(document, 10, 1, { includeDeclaration: false })).toEqual(first.slice(1));
    // The definition the arguments pick instead; the one of the other diagram.
    expect(await references(document, 9, 0)).toEqual([`${two}#4:11-4:12`, `${two}#9:0-9:1`]);
    expect(await references(document, 15, 0)).toEqual([`${two}#13:11-13:12`, `${two}#15:0-15:1`]);
    // A parameter, in the body of its procedure.
    const parameter = [`${two}#1:13-1:15`, `${two}#2:11-2:13`];
    expect(await references(document, 2, 12)).toEqual(parameter);
    expect(await references(document, 1, 14)).toEqual(parameter);

    // A variable given a new value is another definition from there on; a parameter of its name, another still.
    const sizes = 'file:///c/refs/sizes.puml';
    const variables = puml(sizes, [
      '@startuml',
      '!$size = 3',
      'A -> B : $size',
      '!$size = 4',
      'A -> B : "$size"',
      '!procedure Box($size)',
      '  A -> B : $size',
      '!endprocedure',
      '@enduml',
    ]);
    expect(await references(variables, 2, 10)).toEqual([`${sizes}#1:1-1:6`, `${sizes}#2:9-2:14`]);
    expect(await references(variables, 3, 2)).toEqual([`${sizes}#3:1-3:6`, `${sizes}#4:10-4:15`]);
    expect(await references(variables, 6, 12)).toEqual([`${sizes}#5:15-5:20`, `${sizes}#6:11-6:16`]);
  });

  it('finds an element where a line names it before its label, and not in a label or another diagram', async () => {
    const elements = 'file:///c/refs/elements.puml';
    const document = puml(elements, [
      '@startuml(id=first)',
      'participant "Order" as A',
      'participant B',
      'A -> B : hello A',
      'B -> A',
      '@enduml',
      '@startuml(id=second)',
      'participant A',
      'A -> A',
      '@enduml',
    ]);

    const first = [`${elements}#1:23-1:24`, `${elements}#3:0-3:1`, `${elements}#4:5-4:6`];
    expect(await references(document, 3, 0)).toEqual(first);
    expect(await references(document, 1, 23)).toEqual(first);
    expect(await references(document, 4, 5, { includeDeclaration: false })).toEqual(first.slice(1));
    expect(await references(document, 3, 5)).toEqual([`${elements}#2:12-2:13`, `${elements}#3:5-3:6`, `${elements}#4:0-4:1`]);
    expect(await references(document, 8, 5)).toEqual([
      `${elements}#7:12-7:13`,
      `${elements}#8:0-8:1`,
      `${elements}#8:5-8:6`,
    ]);
  });

  it('finds an element a call of a bundled library declares, where a call or a relation names it', async () => {
    const elements = 'file:///c/refs/c4-elements.puml';
    const document = puml(elements, [
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(customer, "Customer")',
      'System(shop, "customer shop")',
      'Rel(customer, shop, "customer orders")',
      'customer --> shop : pays',
      '@enduml',
    ]);

    const customer = [`${elements}#2:7-2:15`, `${elements}#4:4-4:12`, `${elements}#5:0-5:8`];
    expect(await references(document, 2, 8)).toEqual(customer);
    expect(await references(document, 4, 5)).toEqual(customer);
    expect(await references(document, 5, 0, { includeDeclaration: false })).toEqual(customer.slice(1));
    expect(await references(document, 5, 14)).toEqual([
      `${elements}#3:7-3:11`,
      `${elements}#4:14-4:18`,
      `${elements}#5:13-5:17`,
    ]);
  });

  it('lists no word of a line that shows its words as text for an element, and finds nothing from one', async () => {
    const uri = 'file:///c/refs/text-lines.puml';
    const lines = [
      '@startuml',
      'participant "Orders" as ORD',
      'title ORD and the rest',
      '== ORD ==',
      'alt ORD pays',
      'ORD -> ORD : pay',
      'return ORD done',
      'end',
      '@enduml',
    ];
    const document = puml(uri, lines);

    const named = [`${uri}#1:24-1:27`, `${uri}#5:0-5:3`, `${uri}#5:7-5:10`];
    expect(await references(document, 1, 25)).toEqual(named);
    expect(await references(document, 5, 1)).toEqual(named);
    for (const line of [2, 3, 4, 6]) {
      expect(await references(document, line, (lines[line] ?? '').indexOf('ORD')), lines[line]).toBeUndefined();
    }
  });

  it('finds nothing on a comment, a word of a label or a name no line declares', async () => {
    const document = puml('file:///c/refs/words.puml', ['@startuml', 'participant A', "' A", 'A -> B : hello', '@enduml']);
    expect(await references(document, 2, 2)).toBeUndefined();
    expect(await references(document, 3, 10)).toBeUndefined();
    expect(await references(document, 3, 5)).toBeUndefined();
    expect(await references(document, 3, 0)).toHaveLength(2);
  });

  it('uses the per-line quote width for the declaration and both references', async () => {
    const uri = 'file:///c/refs/mixed.md';
    const text = ['> ~~~plantuml', '>@startuml', '>participant A', '> A -> A', '>@enduml', '> ~~~'].join('\n');
    const document = makeEditor(uri, text, 0).document;
    expect(await references(document, 3, 2)).toEqual([`${uri}#2:13-2:14`, `${uri}#3:2-3:3`, `${uri}#3:7-3:8`]);
  });

  it('counts the quote markers before the lines of a Markdown block', async () => {
    const doc = 'file:///c/refs/doc.md';
    const markdown = makeEditor(
      doc,
      ['# Order', '> ```plantuml', '> !procedure P()', '> !endprocedure', '> participant A', '> P()', '> A -> A', '> ```'].join('\n'),
      0
    ).document;

    expect(await references(markdown, 5, 2)).toEqual([`${doc}#2:13-2:14`, `${doc}#5:2-5:3`]);
    expect(await references(markdown, 6, 2)).toEqual([`${doc}#4:14-4:15`, `${doc}#6:2-6:3`, `${doc}#6:7-6:8`]);
    // In the text of the document, nothing.
    expect(await references(markdown, 0, 3)).toBeUndefined();
  });

  it('leaves out a place that text not read may define again, and says why', async () => {
    const uri = 'file:///c/refs/dynamic.puml';
    const dynamic = makeEditor(
      uri,
      ['@startuml', '!procedure P()', '!endprocedure', 'P()', '!$file = "parts.puml"', '!include $file', 'P()', '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    vscodeStub._test.setActiveEditor(dynamic);
    const logged = vscodeStub._test.logs.length;

    // From the call after it, nothing to look for, and why.
    expect(await references(dynamic.document, 6, 0)).toBeUndefined();
    expect(status()).toMatchObject({
      text: 'Definitions: diagram and includes (partial)',
      severity: vscodeStub.LanguageStatusSeverity.Warning,
      detail: 'Some definitions are missing. See the Output panel for the reasons.',
    });
    expect(vscodeStub._test.logs.slice(logged)).toEqual([
      expect.stringMatching(
        /^info: Completion, parameter hints, hovers, Go to Definition and Find All References in refs\/dynamic\.puml did not read:\nrefs\/dynamic\.puml, line 6: \$file was not read\./
      ),
    ]);
    // From the call before it, that call alone, for the same reason.
    expect(await references(dynamic.document, 3, 0)).toEqual([`${uri}#1:11-1:12`, `${uri}#3:0-3:1`]);
    expect(status()?.text).toBe('Definitions: diagram and includes (partial)');
    expect(vscodeStub._test.logs.slice(logged)).toHaveLength(1);
    vscodeStub._test.setActiveEditor(undefined);
  });

  it('lists the first 5000 references, and says that the list stops there', async () => {
    const uri = 'file:///c/refs/many.puml';
    const many = makeEditor(
      uri,
      ['@startuml', '!procedure P()', '!endprocedure', ...Array<string>(5_001).fill('P()'), '@enduml'].join('\n'),
      0,
      { languageId: 'plantuml' }
    );
    vscodeStub._test.setActiveEditor(many);
    const logged = vscodeStub._test.logs.length;

    const found = await references(many.document, 3, 0);
    expect(found).toHaveLength(5_000);
    expect(found?.slice(0, 2)).toEqual([`${uri}#1:11-1:12`, `${uri}#3:0-3:1`]);
    expect(found?.at(-1)).toBe(`${uri}#5001:0-5001:1`);
    expect(status()).toMatchObject({
      text: 'Definitions: diagram and includes (partial)',
      severity: vscodeStub.LanguageStatusSeverity.Warning,
      detail: 'Only the first 5000 references are listed.',
    });
    expect(vscodeStub._test.logs.slice(logged)).toEqual([
      expect.stringMatching(
        /^info: Completion, parameter hints, hovers, Go to Definition and Find All References in refs\/many\.puml did not read:\nOnly the first 5000 references are listed\./
      ),
    ]);
    // Without the definition, a call more.
    expect((await references(many.document, 3, 0, { includeDeclaration: false }))?.at(-1)).toBe(`${uri}#5002:0-5002:1`);
    expect(vscodeStub._test.logs.slice(logged)).toHaveLength(1);
    vscodeStub._test.setActiveEditor(undefined);
  });

  it('answers nothing once the request is cancelled or the document changes while it reads', async () => {
    const uri = 'file:///c/refs/cancelled.puml';
    const document = puml(uri, ['@startuml', '!procedure P()', '!endprocedure', 'P()', '@enduml']);
    expect(await references(document, 3, 0, { cancelled: true })).toBeUndefined();
    expect(await references(document, 3, 0)).toEqual([`${uri}#1:11-1:12`, `${uri}#3:0-3:1`]);

    // Edited once the request has started: after what it first reads of the document.
    let reads = 0;
    const changing: TextEditorStub['document'] = {
      ...document,
      get version(): number {
        reads += 1;
        return reads === 1 ? 1 : 2;
      },
    };
    expect(await references(changing, 3, 0)).toBeUndefined();
    reads = 0;
    expect(await references(changing, 1, 11)).toBeUndefined();
  });

  describe('with the local files a diagram includes', () => {
    const PARTS = [
      '!procedure Box($n)',
      '  rectangle "box $n"',
      '!endprocedure',
      '!procedure Boxes()',
      '  Box(1)',
      '  Box(2)',
      '!endprocedure',
    ];
    const MAIN = ['@startuml', '!include parts.iuml', '!include <C4/C4_Context>', 'Box(1)', 'Person(a, "A")', '@enduml'];
    let root = '';
    let folderOf: VscodeStub['workspace']['getWorkspaceFolder'] = () => undefined;
    const uriOf = (name: string): string => vscodeStub.Uri.file(join(root, name)).toString();
    /** A document in the workspace folder on disk: its URI as VS Code writes it, its path as the platform does. */
    const onDisk = (name: string, lines: readonly string[]): TextEditorStub['document'] => {
      const document = puml(uriOf(name), lines);
      return { ...document, uri: { ...document.uri, fsPath: join(root, name) } };
    };

    beforeAll(async () => {
      root = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-refs-')));
      await writeFile(join(root, 'parts.iuml'), PARTS.join('\n'));
      // The stub's folder, /c, is on no disk: this one is, so that its includes are read.
      folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = `${vscodeStub.Uri.file(root).toString()}/`;
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
    });

    afterAll(async () => {
      vscodeStub.workspace.getWorkspaceFolder = folderOf;
      await rm(root, { recursive: true, force: true });
    });

    it('looks in the local files the diagram includes, as the editor has them', async () => {
      const main = onDisk('main.puml', MAIN);
      const box = [
        `${uriOf('parts.iuml')}#0:11-0:14`,
        `${uriOf('main.puml')}#3:0-3:3`,
        `${uriOf('parts.iuml')}#4:2-4:5`,
        `${uriOf('parts.iuml')}#5:2-5:5`,
      ];
      expect(await references(main, 3, 0)).toEqual(box);
      expect(await references(main, 3, 0, { includeDeclaration: false })).toEqual(box.slice(1));

      // A change not saved yet.
      const edited = onDisk('parts.iuml', [...PARTS.slice(0, 6), '  Box(3)', ...PARTS.slice(6)]);
      vscodeStub._test.openDocument(edited);
      try {
        expect(await references(main, 3, 0)).toEqual([...box, `${uriOf('parts.iuml')}#6:2-6:5`]);
      } finally {
        vscodeStub._test.closeDocument(edited);
      }

      // Defined again after the include: the file's calls are to the one defined before them.
      const again = onDisk('again.puml', ['@startuml', '!include parts.iuml', '!procedure Box($n)', '!endprocedure', 'Box(3)', '@enduml']);
      expect(await references(again, 4, 0)).toEqual([`${uriOf('again.puml')}#2:11-2:14`, `${uriOf('again.puml')}#4:0-4:3`]);
    });

    it("lists where a bundled library defines a name, and not where the library's own files use it", async () => {
      const main = onDisk('main.puml', MAIN);
      expect(await references(main, 4, 0)).toEqual([
        'plantuml-local-library:/C4/C4_Context.puml#365:20-365:26',
        `${uriOf('main.puml')}#4:0-4:6`,
      ]);
      expect(await references(main, 4, 0, { includeDeclaration: false })).toEqual([`${uriOf('main.puml')}#4:0-4:6`]);
    });

    it('searches a file with no start line within itself, and not the diagrams that include it', async () => {
      const parts = onDisk('parts.iuml', PARTS);
      expect(await references(parts, 4, 2)).toEqual([
        `${uriOf('parts.iuml')}#0:11-0:14`,
        `${uriOf('parts.iuml')}#4:2-4:5`,
        `${uriOf('parts.iuml')}#5:2-5:5`,
      ]);
    });
  });
});

describe('hovers (dist)', () => {
  type RangeLike = { start: { line: number; character: number }; end: { line: number; character: number } };
  /** The hover at the position: its sections, as Markdown, and the range it is for, `line:character-line:character`. */
  const hoverAt = async (
    document: TextEditorStub['document'],
    line: number,
    character: number,
    options: { cancelled?: boolean } = {}
  ): Promise<{ sections: string[]; range: string } | undefined> => {
    const registration = vscodeStub._test.hoverProviders[0];
    if (registration === undefined) {
      throw new Error('no hover provider registered');
    }
    const hover = await registration.provider.provideHover(document, new vscodeStub.Position(line, character), {
      isCancellationRequested: options.cancelled === true,
    });
    if (hover === undefined) {
      return undefined;
    }
    // Nothing a hover shows may run a command or let HTML through.
    for (const section of hover.contents) {
      expect(section.isTrusted).toBe(false);
      expect(section.supportHtml).toBe(false);
    }
    const span = ({ start, end }: RangeLike): string =>
      `${String(start.line)}:${String(start.character)}-${String(end.line)}:${String(end.character)}`;
    return { sections: hover.contents.map((section) => section.value), range: hover.range === undefined ? '' : span(hover.range) };
  };
  const puml = (path: string, lines: readonly string[]): TextEditorStub['document'] =>
    makeEditor(path, lines.join('\n'), 0, { languageId: 'plantuml' }).document;
  /** The Markdown of the built-in help of `target`, as the module that writes it gives it. */
  const help = (target: BuiltinTarget): string => {
    const found = helpFor(target, englishMessages);
    if (found === null) {
      throw new Error(`no help for ${target.name}`);
    }
    return helpMarkdown(found, englishMessages);
  };

  it('is registered for Markdown and PlantUML files', () => {
    expect(vscodeStub._test.hoverProviders.map(({ selector }) => selector)).toEqual([
      [{ language: 'markdown' }, { language: 'plantuml' }],
    ]);
  });

  it('gives built-in help on a directive, the kind of a diagram, a bundled theme and an icon, in their own case only', async () => {
    const document = puml('file:///c/hover/builtin.puml', [
      '@startgantt',
      '[Design] lasts 5 days',
      '@endgantt',
      '@startuml',
      '!theme plain',
      '  !foreach $name in ["Alice", "Bob"]',
      'participant $name <&heart>',
      '!endfor',
      '!final procedure $box($a) ',
      '!endprocedure',
      '!function $twice($n) !return $n * 2',
      '!Include common.puml',
      '!theme Plain',
      'A -> B : <&Heart>',
      '@enduml',
    ]);

    expect(await hoverAt(document, 0, 4)).toEqual({
      sections: [help({ kind: 'diagram', name: 'gantt', start: 0, end: 0 })],
      range: '0:0-0:11',
    });
    expect(await hoverAt(document, 2, 4)).toBeUndefined();
    expect(await hoverAt(document, 4, 2)).toEqual({
      sections: [help({ kind: 'directive', name: 'theme', start: 0, end: 0 })],
      range: '4:0-4:6',
    });
    expect(await hoverAt(document, 4, 9)).toEqual({
      sections: [help({ kind: 'theme', name: 'plain', start: 0, end: 0 })],
      range: '4:7-4:12',
    });
    expect(await hoverAt(document, 5, 3)).toEqual({
      sections: [help({ kind: 'directive', name: 'foreach', start: 0, end: 0 })],
      range: '5:2-5:10',
    });
    expect(await hoverAt(document, 6, 20)).toEqual({
      sections: [help({ kind: 'icon', name: 'heart', start: 0, end: 0 })],
      range: '6:18-6:26',
    });
    expect((await hoverAt(document, 8, 2))?.range).toBe('8:0-8:6');
    expect((await hoverAt(document, 8, 10))?.sections).toEqual([help({ kind: 'directive', name: 'procedure', start: 0, end: 0 })]);
    expect(await hoverAt(document, 10, 23)).toEqual({
      sections: [help({ kind: 'directive', name: 'return', start: 0, end: 0 })],
      range: '10:21-10:28',
    });
    for (const [line, character] of [
      [11, 3],
      [12, 9],
      [13, 11],
    ] as const) {
      expect(await hoverAt(document, line, character), `${String(line)}:${String(character)}`).toBeUndefined();
    }
  });

  it('shows the variable, not built-in help, on an icon or a theme whose name the text defines, as the engine puts its value there', async () => {
    const document = puml('file:///c/hover/replaced.puml', [
      '@startuml',
      '!heart = "person"',
      '!plain = "cerulean"',
      '!theme plain',
      'A -> B : <&heart> <&person>',
      '@enduml',
    ]);

    expect((await hoverAt(document, 4, 11))?.sections).toEqual([
      escapeMarkdown('this diagram · variable'),
      [codeBlock('!heart = "person"', 'plantuml'), escapeMarkdown('this diagram, line 2')].join('\n\n'),
    ]);
    expect((await hoverAt(document, 4, 21))?.sections).toEqual([help({ kind: 'icon', name: 'person', start: 0, end: 0 })]);
    expect(await hoverAt(document, 3, 9)).toEqual({
      sections: [
        escapeMarkdown('this diagram · variable'),
        [codeBlock('!plain = "cerulean"', 'plantuml'), escapeMarkdown('this diagram, line 3')].join('\n\n'),
      ],
      range: '3:7-3:12',
    });
  });

  it('gives built-in help on an icon or a theme that only another diagram of the file defines, as each diagram is drawn alone', async () => {
    const document = puml('file:///c/hover/diagrams.puml', [
      '@startuml',
      '!theme plain',
      'A -> B : <&heart>',
      '@enduml',
      '@startuml',
      '!heart = "person"',
      '!plain = "cerulean"',
      '@enduml',
    ]);

    expect((await hoverAt(document, 1, 9))?.sections).toEqual([help({ kind: 'theme', name: 'plain', start: 0, end: 0 })]);
    expect((await hoverAt(document, 2, 11))?.sections).toEqual([help({ kind: 'icon', name: 'heart', start: 0, end: 0 })]);
  });

  it('counts the quote markers before the lines of a Markdown block, and gives nothing in the text around it', async () => {
    const markdown = makeEditor(
      'file:///c/hover/doc.md',
      ['# Notes', '> ```plantuml', '> !foreach $x in [1, 2]', '> A -> B : <&heart> $x', '> !endfor', '> ```'].join('\n'),
      0
    ).document;

    expect((await hoverAt(markdown, 2, 3))?.range).toBe('2:2-2:10');
    expect((await hoverAt(markdown, 3, 14))?.range).toBe('3:11-3:19');
    expect(await hoverAt(markdown, 0, 3)).toBeUndefined();
  });

  it('gives nothing on the keywords of a diagram, its skinparam, a comment, a word of a label or a name no line declares', async () => {
    const document = puml('file:///c/hover/keywords.puml', [
      '@startuml',
      'skinparam monochrome true',
      'participant Alice',
      "' !include common.puml",
      'Alice -> Bob : hello Alice',
      '@enduml',
    ]);
    for (const [line, character] of [
      [1, 3],
      [1, 12],
      [2, 3],
      [3, 4],
      [4, 10],
      [4, 16],
      [4, 23],
    ] as const) {
      expect(await hoverAt(document, line, character), `${String(line)}:${String(character)}`).toBeUndefined();
    }
  });

  describe('on the name of an element', () => {
    const display = '[run](command:workbench.action.quit) <b>注文</b> `x`';
    const lines = [
      '@startuml',
      `  participant "${display}" as ORD`,
      'participant "請求サービス" as BILL',
      'database Twice',
      'database Twice',
      '!define BILL Billing',
      'ORD -> BILL : ORD pays',
      'note over ORD : ORD is told',
      'note right of ORD',
      '  ORD waits',
      'end note',
      "' ORD",
      'Twice -> Nowhere',
      'Person(ORD, "a call")',
      'title ORD and the rest',
      '== ORD ==',
      'alt ORD pays',
      'return ORD done',
      'end',
      'activate ORD',
      '@enduml',
    ];
    /** The column of the `nth` time `word` is written on line `line`. */
    const columnOf = (line: number, word: string, nth = 0): number => {
      let at = -1;
      for (let time = 0; time <= nth; time++) {
        at = (lines[line] ?? '').indexOf(word, at + 1);
      }
      if (at === -1) {
        throw new Error(`line ${String(line)} does not have ${word} ${String(nth + 1)} times`);
      }
      return at;
    };
    const span = (line: number, start: number, length: number): string =>
      `${String(line)}:${String(start)}-${String(line)}:${String(start + length)}`;
    const described = [
      escapeMarkdown(`participant · ${display}`),
      [codeBlock(`participant "${display}" as ORD`, 'plantuml'), escapeMarkdown('this diagram, line 2')].join('\n\n'),
    ];

    it('shows the keyword, the name shown for the alias and the declaring line, from a reference and from the declaration alike', async () => {
      const document = puml('file:///c/hover/elements.puml', lines);
      // A reference, in the middle of the name and at its end.
      expect(await hoverAt(document, 6, 1)).toEqual({ sections: described, range: span(6, 0, 3) });
      expect(await hoverAt(document, 6, 3)).toEqual({ sections: described, range: span(6, 0, 3) });
      // The declaration itself, and the names a note and a call are given.
      expect(await hoverAt(document, 1, columnOf(1, 'ORD') + 1)).toEqual({
        sections: described,
        range: span(1, columnOf(1, 'ORD'), 3),
      });
      expect(await hoverAt(document, 7, columnOf(7, 'ORD'))).toEqual({ sections: described, range: span(7, columnOf(7, 'ORD'), 3) });
      expect((await hoverAt(document, 8, columnOf(8, 'ORD')))?.sections).toEqual(described);
      expect((await hoverAt(document, 13, columnOf(13, 'ORD')))?.sections).toEqual(described);
      expect((await hoverAt(document, 19, columnOf(19, 'ORD')))?.sections).toEqual(described);
    });

    it('shows nothing on a word of a line that shows its words as text: a title, a divider, a group, a return', async () => {
      const document = puml('file:///c/hover/elements.puml', lines);
      for (const line of [14, 15, 16, 17]) {
        expect(await hoverAt(document, line, columnOf(line, 'ORD')), lines[line]).toBeUndefined();
      }
    });

    it('shows nothing in a label, the text of a note or a comment, nor under a name declared twice or by no line', async () => {
      const document = puml('file:///c/hover/elements.puml', lines);
      for (const [line, character] of [
        // The name shown, in its quotes.
        [1, columnOf(1, 'run')],
        // The label of a message and of a note, the body of a note, a comment.
        [6, columnOf(6, 'ORD', 1)],
        [7, columnOf(7, 'ORD', 1)],
        [9, columnOf(9, 'ORD')],
        [11, columnOf(11, 'ORD')],
        // Declared twice, on a declaration and in a reference; declared by no line.
        [3, columnOf(3, 'Twice')],
        [12, columnOf(12, 'Twice')],
        [12, columnOf(12, 'Nowhere')],
      ] as const) {
        expect(await hoverAt(document, line, character), `${String(line)}:${String(character)}`).toBeUndefined();
      }
    });

    it('shows the definition of a name the preprocessor defines too, as before', async () => {
      const document = puml('file:///c/hover/elements.puml', lines);
      expect(await hoverAt(document, 6, columnOf(6, 'BILL'))).toEqual({
        sections: [
          escapeMarkdown('this diagram · constant'),
          [codeBlock('!define BILL Billing', 'plantuml'), escapeMarkdown('this diagram, line 6')].join('\n\n'),
        ],
        range: span(6, columnOf(6, 'BILL'), 4),
      });
    });

    it('counts the lines of the document and the quote markers of a Markdown block', async () => {
      const markdown = makeEditor(
        'file:///c/hover/elements.md',
        ['# Notes', '', '> ```plantuml', '> class Order <<aggregate>>', '> Order --> Order', '> ```', '', 'Order'].join('\n'),
        0
      ).document;
      expect(await hoverAt(markdown, 4, 3)).toEqual({
        sections: [
          'class',
          [codeBlock('class Order <<aggregate>>', 'plantuml'), escapeMarkdown('this diagram, line 4')].join('\n\n'),
        ],
        range: '4:2-4:7',
      });
      expect(await hoverAt(markdown, 7, 2)).toBeUndefined();
    });

    it('answers nothing once the request is cancelled or the document changes while it reads', async () => {
      const document = puml('file:///c/hover/elements.puml', lines);
      expect(await hoverAt(document, 6, 1, { cancelled: true })).toBeUndefined();
      let reads = 0;
      const changing: TextEditorStub['document'] = {
        ...document,
        get version(): number {
          reads += 1;
          return reads === 1 ? 1 : 2;
        },
      };
      expect(await hoverAt(changing, 6, 1)).toBeUndefined();
      expect(await hoverAt(document, 6, 1)).toBeDefined();
    });
  });

  it('says what a call of a bundled library declares under a name: the procedure called, the label given and the line', async () => {
    const document = puml('file:///c/hover/c4-elements.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(customer, "Customer")',
      'System(shop, "Shop")',
      'System(shop, "Again")',
      'Rel(customer, shop, "orders")',
      '@enduml',
    ]);
    const described = [
      escapeMarkdown('Person · Customer'),
      [codeBlock('Person(customer, "Customer")', 'plantuml'), escapeMarkdown('this diagram, line 3')].join('\n\n'),
    ];

    // From a call that names it, and from the call that declares it.
    expect(await hoverAt(document, 5, 6)).toEqual({ sections: described, range: '5:4-5:12' });
    expect(await hoverAt(document, 2, 9)).toEqual({ sections: described, range: '2:7-2:15' });
    // Two calls declare it: nothing says which one is meant.
    expect(await hoverAt(document, 5, 15)).toBeUndefined();
  });

  it('shows each definition a name may stand for, with how sure that is, and the comment above it as written', async () => {
    const comment = [
      '<img src="https://example.com/x.png"> <b>bold</b> <script>alert(1)</script>',
      '[run](command:workbench.action.quit) ![image](https://example.com/y.png)',
    ];
    const document = puml('file:///c/hover/defined.puml', [
      '@startuml',
      ...comment.map((line) => `' ${line}`),
      '!procedure Box($name)',
      '  rectangle $name',
      '!endprocedure',
      'Box("a")',
      '!if %true()',
      '!procedure P()',
      '!endprocedure',
      '!else',
      '!procedure P()',
      '!endprocedure',
      '!endif',
      'P()',
      '@enduml',
    ]);

    expect(await hoverAt(document, 6, 1)).toEqual({
      sections: [
        escapeMarkdown('this diagram · procedure'),
        [
          codeBlock('!procedure Box($name)', 'plantuml'),
          escapeMarkdown('this diagram, line 4'),
          codeBlock(comment.join('\n'), 'text'),
        ].join('\n\n'),
      ],
      range: '6:0-6:3',
    });
    // A parameter, in the body of its procedure.
    expect(await hoverAt(document, 4, 14)).toEqual({
      sections: [
        escapeMarkdown('this diagram · parameter'),
        [codeBlock('$name', 'plantuml'), escapeMarkdown('this diagram, line 4')].join('\n\n'),
      ],
      range: '4:12-4:17',
    });
    expect(await hoverAt(document, 14, 0)).toEqual({
      sections: [
        escapeMarkdown('2 definitions · procedure · ambiguous'),
        [codeBlock('!procedure P()', 'plantuml'), escapeMarkdown('this diagram, line 9')].join('\n\n'),
        [codeBlock('!procedure P()', 'plantuml'), escapeMarkdown('this diagram, line 12')].join('\n\n'),
      ],
      range: '14:0-14:1',
    });
    // The keyword of the body, and the end of the diagram.
    expect(await hoverAt(document, 4, 4)).toBeUndefined();
    expect(await hoverAt(document, 15, 3)).toBeUndefined();
  });

  it('says what a bundled library or a URL an include names is, or why it is not read', async () => {
    const document = puml('file:///c/hover/libraries.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      '!include <C4/C4_Nothing>',
      '!include <nosuchlibrary/x>',
      '!include https://example.com/x.puml',
      '@enduml',
    ]);

    expect(await hoverAt(document, 1, 12)).toEqual({
      sections: [escapeMarkdown('Reads <C4/C4_Context>, bundled with this extension.')],
      range: '1:9-1:24',
    });
    expect((await hoverAt(document, 2, 12))?.sections).toEqual([
      escapeMarkdown('<C4/C4_Nothing> is not read. No bundled library has this file.'),
    ]);
    const notBundled = escapeMarkdown(
      '<nosuchlibrary/x> is not read. The nosuchlibrary standard library is not included with this extension. The bundled standard libraries are '
    );
    expect((await hoverAt(document, 3, 12))?.sections[0]?.startsWith(notBundled)).toBe(true);
    expect(await hoverAt(document, 4, 20)).toEqual({
      sections: [
        escapeMarkdown(
          'Loading files or themes from URLs (!include, !theme) is not supported. Use files in your workspace or bundled libraries and themes.'
        ),
      ],
      range: '4:9-4:35',
    });
  });

  it('answers nothing once the request is cancelled or the document changes while it reads', async () => {
    const document = puml('file:///c/hover/cancelled.puml', [
      '@startuml',
      '!include <C4/C4_Context>',
      '!procedure P()',
      '!endprocedure',
      'P()',
      '@enduml',
    ]);
    expect(await hoverAt(document, 1, 12, { cancelled: true })).toBeUndefined();
    expect(await hoverAt(document, 4, 0, { cancelled: true })).toBeUndefined();
    let reads = 0;
    const changing: TextEditorStub['document'] = {
      ...document,
      get version(): number {
        reads += 1;
        return reads === 1 ? 1 : 2;
      },
    };
    expect(await hoverAt(changing, 1, 12)).toBeUndefined();
    reads = 0;
    expect(await hoverAt(changing, 4, 0)).toBeUndefined();
    expect(await hoverAt(document, 4, 0)).toBeDefined();
  });

  describe('with the local files a diagram includes', () => {
    let base = '';
    let root = '';
    let folderOf: VscodeStub['workspace']['getWorkspaceFolder'] = () => undefined;
    const uriOf = (name: string): string => vscodeStub.Uri.file(join(root, name)).toString();
    /** A document in the workspace folder on disk: its URI as VS Code writes it, its path as the platform does. */
    const onDisk = (name: string, lines: readonly string[]): TextEditorStub['document'] => {
      const document = puml(uriOf(name), lines);
      return { ...document, uri: { ...document.uri, fsPath: join(root, name) } };
    };
    const LINES = [
      '@startuml',
      '!include parts.iuml',
      '!include missing.iuml',
      '!include ../outside.iuml',
      '!$dir = "."',
      '!include $dir/parts.iuml',
      '!procedure P()',
      '!include parts.iuml',
      '!endprocedure',
      '!theme local from themes',
      'Alice -> Bob : $dir',
      '@enduml',
    ];

    beforeAll(async () => {
      base = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-hover-')));
      root = join(base, 'ws');
      await mkdir(join(root, 'themes'), { recursive: true });
      await writeFile(join(root, 'parts.iuml'), 'Alice -> Bob : parts\n');
      await writeFile(join(root, 'themes', 'puml-theme-local.puml'), 'skinparam monochrome true\n');
      await writeFile(join(base, 'outside.iuml'), 'Alice -> Bob : outside\n');
      // The stub's folder, /c, is on no disk: this one is, so that its includes are read.
      folderOf = vscodeStub.workspace.getWorkspaceFolder;
      const folder = { uri: { ...vscodeStub.Uri.file(root), fsPath: root }, name: 'ws', index: 0 };
      const under = `${vscodeStub.Uri.file(root).toString()}/`;
      vscodeStub.workspace.getWorkspaceFolder = (uri) => (uri.toString().startsWith(under) ? folder : folderOf(uri));
    });

    afterAll(async () => {
      vscodeStub.workspace.getWorkspaceFolder = folderOf;
      await rm(base, { recursive: true, force: true });
    });

    it('shows the path and range after a leading comment', async () => {
      const prefix = "/' ok '/ ";
      const doc = onDisk('leading.puml', [
        '@startuml', prefix + '!include parts.iuml', prefix + '!theme local from themes', '@enduml',
      ]);
      expect(await hoverAt(doc, 1, prefix.length + 12)).toEqual({
        sections: [escapeMarkdown('Reads parts.iuml.')],
        range: '1:18-1:28',
      });
      expect((await hoverAt(doc, 2, prefix.length + 9))?.sections)
        .toEqual([escapeMarkdown('Reads themes/puml-theme-local.puml.')]);
    });

    it('says which file a path read as written reads, as a drawing finds it, or why it reads none', async () => {
      const main = onDisk('main.puml', LINES);

      expect(await hoverAt(main, 1, 12)).toEqual({ sections: [escapeMarkdown('Reads parts.iuml.')], range: '1:9-1:19' });
      expect(await hoverAt(main, 2, 12)).toEqual({
        sections: [
          escapeMarkdown('missing.iuml is not read. File not found. Check the path relative to the file containing this directive.'),
        ],
        range: '2:9-2:21',
      });
      expect((await hoverAt(main, 3, 12))?.sections).toEqual([
        escapeMarkdown(
          "../outside.iuml is not read. The path is outside the document's workspace folder. Move the file into that folder or correct the path."
        ),
      ]);
      // A theme read from a folder, from its name and from its folder.
      for (const character of [9, 20]) {
        expect((await hoverAt(main, 9, character))?.sections).toEqual([escapeMarkdown('Reads themes/puml-theme-local.puml.')]);
      }
    });

    it('takes a path as written when only another diagram of the file defines a word of it', async () => {
      const main = onDisk('diagrams.puml', ['@startuml', '!include parts.iuml', '@enduml', '@startuml', '!parts = "other"', '@enduml']);

      expect(await hoverAt(main, 1, 12)).toEqual({ sections: [escapeMarkdown('Reads parts.iuml.')], range: '1:9-1:19' });
    });

    it('says why it does not look up a path the diagram puts together, or one in a procedure, and shows the variable in it', async () => {
      const main = onDisk('main.puml', LINES);

      expect(await hoverAt(main, 5, 16)).toEqual({
        sections: [escapeMarkdown('$dir/parts.iuml is not looked up here. Its path is put together when the diagram is drawn.')],
        range: '5:9-5:24',
      });
      expect((await hoverAt(main, 5, 10))?.sections).toEqual([
        escapeMarkdown('this diagram · variable'),
        [codeBlock('!$dir = "."', 'plantuml'), escapeMarkdown('this diagram, line 5')].join('\n\n'),
      ]);
      // After that include, which may set it again: shown, unlike Go to Definition, and marked so.
      expect(await hoverAt(main, 10, 16)).toEqual({
        sections: [
          escapeMarkdown('this diagram · variable · unresolved'),
          [codeBlock('!$dir = "."', 'plantuml'), escapeMarkdown('this diagram, line 5')].join('\n\n'),
        ],
        range: '10:15-10:19',
      });
      expect((await hoverAt(main, 7, 12))?.sections).toEqual([
        escapeMarkdown(
          'parts.iuml is not looked up here. It is read when the procedure or function it is written in runs.'
        ),
      ]);
    });

    it('reads no local file in Restricted Mode, and says so', async () => {
      const main = onDisk('main.puml', LINES);
      vscodeStub.workspace.isTrusted = false;
      try {
        expect((await hoverAt(main, 1, 12))?.sections).toEqual([
          escapeMarkdown(
            'parts.iuml is not read. Local includes are unavailable in Restricted Mode. Trust this workspace to include files.'
          ),
        ]);
        // Built-in help needs nothing of the workspace.
        expect((await hoverAt(main, 1, 2))?.sections).toEqual([help({ kind: 'directive', name: 'include', start: 0, end: 0 })]);
      } finally {
        vscodeStub.workspace.isTrusted = true;
      }
    });
  });
});
