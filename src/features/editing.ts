/** Editing help that reads only the document: colours, the lenses above a diagram, folding, symbols, renaming, templates, quick fixes and Go to Diagram. */

import {
  Commands,
  Localization,
  Notifications,
  type ModuleBuilder,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { COMMANDS, CONFIG, EXTENSION_ID, EXTENSION_NAME } from '../core/constants';
import { isValidBlockName } from '../document/blocks';
import { findColors, hexOf, rgbOf } from '../core/colors';
import { splitLines } from '../core/lines';
import { plainText } from '../core/messages';
import { documentColumnOf, documentLineOf } from '../core/positions';
import { TEMPLATES } from '../language/completion';
import { templatePlace } from '../language/templates';
import { selectedMessages } from '../language/wrap';
import { missingEndAt, namesDiagram, unnamedAt, withName } from '../language/code-actions';
import { diagramLenses, type DiagramAction, type DiagramTarget } from '../language/code-lens';
import { listDiagrams } from '../language/diagram-list';
import { foldingRanges } from '../language/folding';
import { pastAnalysisLimits } from '../language/macros';
import { declarations, outlineOf, type Declaration } from '../language/symbols';
import { WorkspaceSymbolSearch } from '../language/workspace-symbol-provider';
import { AliasRename } from '../language/alias-rename-provider';
import { PROBLEM_CODES } from '../diagnostics/problems';
import { includeCompletions, includeDefinitions, libraryPathCompletions } from '../includes/editor';
import { AddMissingEnd, AssignDiagramName, GoToDiagram, InsertTemplate, Settings, WrapMessages } from './contracts';
import { diagramsOf, fileNameOf, isDiagramFile, withoutExtension } from './documents';
import { Declarations } from './services';
import { includePathsOf, workspaceSymbolsExcludeOf } from './settings';

/** What each kind of template is shown as, in the display language. */
export function templateNames(l10n: { t(message: string): string }): Record<string, string> {
  return {
    sequence: l10n.t('Sequence diagram'),
    class: l10n.t('Class diagram'),
    activity: l10n.t('Activity diagram'),
    state: l10n.t('State diagram'),
    component: l10n.t('Component diagram'),
    usecase: l10n.t('Use case diagram'),
    object: l10n.t('Object diagram'),
    er: l10n.t('Entity relationship diagram'),
    deployment: l10n.t('Deployment diagram'),
    timing: l10n.t('Timing diagram'),
    gantt: l10n.t('Gantt chart'),
    mindmap: l10n.t('Mind map'),
    wbs: l10n.t('Work breakdown structure'),
    salt: l10n.t('Salt wireframe'),
    json: l10n.t('JSON data'),
    yaml: l10n.t('YAML data'),
    'c4-context': l10n.t('C4 system context'),
    'c4-container': l10n.t('C4 container diagram'),
    'azure-functions-storage': l10n.t('Azure Functions and Storage'),
  };
}

/** Declares the colour swatches of a diagram and the lenses above it. */
export function registerDiagramLenses(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.colors',
    bind: ({ registrations }): undefined => {
      // A swatch beside each colour a diagram sets where the picker can edit
      // it (src/core/colors.ts), and VS Code's colour picker on it. The
      // swatch shows the colour as written, not as the palette draws it.
      // `editor.colorDecorators` turns the swatches off; a pick writes
      // `#RRGGBB`, and a pick with an alpha, which the source cannot carry
      // without losing it, is offered nothing.
      registrations.own(
        vscode.languages.registerColorProvider([{ language: 'markdown' }, { language: 'plantuml' }], {
          provideDocumentColors: (document) => {
            const text = document.getText();
            const lines = splitLines(text);
            return diagramsOf(document, text).flatMap((block) => {
              const source = splitLines(block.source);
              return findColors(block.source).map((use) => {
                const line = documentLineOf(block.sourceLine, use.line);
                const documentLine = lines[line] ?? '';
                const { red, green, blue } = rgbOf(use.hex);
                return new vscode.ColorInformation(
                  new vscode.Range(
                    line,
                    documentColumnOf(documentLine, block.container, use.start, source[use.line]),
                    line,
                    documentColumnOf(documentLine, block.container, use.end, source[use.line])
                  ),
                  new vscode.Color(red, green, blue, 1)
                );
              });
            });
          },
          provideColorPresentations: (color) => (color.alpha === 1 ? [new vscode.ColorPresentation(hexOf(color))] : []),
        })
      );
      return undefined;
    },
  });

  module.raw.register({
    id: 'plantuml.codeLens',
    inject: { settings: Settings.token, l10n: Localization },
    bind: ({ registrations }, { settings, l10n }): undefined => {
      // Preview, Export SVG and Export PNG above the first line of each
      // diagram (src/language/code-lens.ts). VS Code asks no provider while
      // `editor.codeLens` is off; `plantumlLocal.codeLens.enabled` is the
      // extension's own switch, read for the document.
      const titles: Record<DiagramAction, string> = {
        preview: l10n.t('Preview'),
        svg: l10n.t('Export SVG'),
        png: l10n.t('Export PNG'),
      };
      const changed = registrations.own(new vscode.EventEmitter<void>());
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (event.affectsConfiguration(`${EXTENSION_ID}.${CONFIG.CODE_LENS_ENABLED}`)) {
            changed.fire();
          }
        })
      );
      registrations.own(
        vscode.languages.registerCodeLensProvider([{ language: 'markdown' }, { language: 'plantuml' }], {
          onDidChangeCodeLenses: changed.event,
          provideCodeLenses: (document) => {
            if (!isDiagramFile(document) || settings.read({ resource: document.uri }).values[CONFIG.CODE_LENS_ENABLED] === false) {
              return [];
            }
            const plantUml = document.languageId === 'plantuml';
            return diagramLenses(diagramsOf(document, document.getText()), plantUml).flatMap(({ block, actions }) =>
              actions.map((action) => {
                const target: DiagramTarget = {
                  action,
                  uri: document.uri.toString(),
                  version: document.version,
                  line: block.openLine,
                  name: block.name,
                };
                return new vscode.CodeLens(new vscode.Range(block.openLine, 0, block.openLine, 0), {
                  title: titles[action],
                  command: COMMANDS.DIAGRAM_ACTION,
                  arguments: [target],
                });
              })
            );
          },
        })
      );
      return undefined;
    },
  });
}

/** Declares the completion of the include folders in settings, folding, symbols, renaming and Insert Template. */
export function registerEditing(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.includePaths',
    inject: { settings: Settings.token, libraries: Declarations },
    bind: ({ registrations }, { settings, libraries }): undefined => {
      // Going to the file a local include reads, and the names its path can
      // go on with (src/includes/editor.ts), for files on disk.
      const host = { includePaths: (document: vscode.Uri): unknown => includePathsOf(settings, document) };
      const selector = [
        { language: 'markdown', scheme: 'file' },
        { language: 'plantuml', scheme: 'file' },
      ];
      registrations.own(vscode.languages.registerDefinitionProvider(selector, includeDefinitions(host)));
      registrations.own(
        vscode.languages.registerCompletionItemProvider(selector, includeCompletions(host), ' ', '/', '\\')
      );
      // The names the path of a bundled library can go on with, after the `<`
      // of an include: wherever a diagram is written, as the libraries come
      // with the extension.
      registrations.own(
        vscode.languages.registerCompletionItemProvider(
          [{ language: 'markdown' }, { language: 'plantuml' }],
          libraryPathCompletions(libraries),
          '<',
          '/'
        )
      );
      return undefined;
    },
  });

  module.raw.register({
    id: 'plantuml.folding',
    bind: ({ registrations }): undefined => {
      // Folding by syntax in PlantUML files (src/language/folding.ts). A
      // file in which none is found gets no list, which leaves it folding
      // by indentation. Markdown keeps its own folding.
      registrations.own(
        vscode.languages.registerFoldingRangeProvider(
          { language: 'plantuml' },
          {
            provideFoldingRanges: (document) => {
              const folds = foldingRanges(document.getText());
              if (folds.length === 0) {
                return undefined;
              }
              return folds.map(
                (fold) =>
                  new vscode.FoldingRange(
                    fold.start,
                    fold.end,
                    fold.comment ? vscode.FoldingRangeKind.Comment : undefined
                  )
              );
            },
          }
        )
      );
      return undefined;
    },
  });

  module.raw.register({
    id: 'plantuml.symbols',
    inject: { l10n: Localization },
    bind: ({ registrations }, { l10n }): undefined => {
      // The diagrams of a PlantUML file, what they declare and the
      // procedures, functions and macros the file defines, for the
      // Outline, the breadcrumbs and Go to Symbol (src/language/symbols.ts).
      // Markdown keeps its own outline of headings.
      const kinds: Readonly<Record<string, vscode.SymbolKind>> = {
        diagram: vscode.SymbolKind.Module,
        package: vscode.SymbolKind.Package,
        namespace: vscode.SymbolKind.Namespace,
        class: vscode.SymbolKind.Class,
        abstract: vscode.SymbolKind.Class,
        interface: vscode.SymbolKind.Interface,
        annotation: vscode.SymbolKind.Interface,
        enum: vscode.SymbolKind.Enum,
      };
      // A definition, as Go to Symbol in Workspace shows its kind.
      const definitions: Readonly<Record<string, vscode.SymbolKind>> = {
        procedure: vscode.SymbolKind.Method,
        function: vscode.SymbolKind.Function,
        define: vscode.SymbolKind.Function,
        definelong: vscode.SymbolKind.Function,
        constant: vscode.SymbolKind.Constant,
      };
      const symbolOf = (document: vscode.TextDocument, declared: Declaration): vscode.DocumentSymbol => {
        const line = document.lineAt(declared.start);
        const defined = definitions[declared.keyword];
        // Beside a definition: its parameters, and what the text alone cannot settle about it.
        const detail = [
          declared.detail,
          declared.conditional === true ? l10n.t('conditional') : '',
          declared.unclosed === true ? l10n.t('unclosed') : '',
        ]
          .filter((part) => part !== '')
          .join(' · ');
        const symbol = new vscode.DocumentSymbol(
          declared.name,
          detail,
          defined ?? kinds[declared.keyword] ?? vscode.SymbolKind.Object,
          new vscode.Range(line.range.start, document.lineAt(declared.end).range.end),
          // A definition is picked by its name; a diagram and an element by their line.
          defined !== undefined && declared.at !== undefined
            ? new vscode.Range(declared.start, declared.at.start, declared.start, declared.at.end)
            : new vscode.Range(declared.start, line.firstNonWhitespaceCharacterIndex, declared.start, line.range.end.character)
        );
        symbol.children = declared.children.map((child) => symbolOf(document, child));
        return symbol;
      };
      registrations.own(
        vscode.languages.registerDocumentSymbolProvider(
          { language: 'plantuml' },
          {
            provideDocumentSymbols: (document) => {
              const text = document.getText();
              // Past the limits of the analysis, the definitions are not read.
              const listed = pastAnalysisLimits(text) ? declarations(text) : outlineOf(text);
              return listed.map((declared) => symbolOf(document, declared));
            },
          }
        )
      );
      return undefined;
    },
  });

  module.raw.register({
    id: 'plantuml.workspaceSymbols',
    inject: { settings: Settings.token, l10n: Localization, notify: Notifications, commands: Commands },
    bind: ({ registrations, logger }, { settings, l10n, notify, commands }): undefined => {
      // Go to Symbol in Workspace over the diagrams and declarations of the
      // Markdown and PlantUML files in the workspace folders
      // (src/language/workspace-symbol-provider.ts): read when a query is
      // first typed, and again when the folders, the settings or the trust
      // change.
      const search = new WorkspaceSymbolSearch({
        l10n,
        log: (message: string): void => {
          logger.info(message);
        },
        warn: (message: string, buttons: readonly string[]): Promise<number | undefined> =>
          notify.warn(plainText(message), { actions: buttons.map((title, value) => ({ title, value })) }),
        openExcludeSetting: (): Promise<unknown> =>
          commands.execute('workbench.action.openSettings', `@id:${EXTENSION_ID}.${CONFIG.WORKSPACE_SYMBOLS_EXCLUDE}`),
        enabled: (folder: vscode.Uri): boolean =>
          settings.read({ resource: folder }).values[CONFIG.WORKSPACE_SYMBOLS_ENABLED] !== false,
        exclude: (folder: vscode.Uri): unknown => workspaceSymbolsExcludeOf(settings, folder),
      });
      registrations.own(search);
      registrations.own(vscode.languages.registerWorkspaceSymbolProvider(search));
      registrations.own(
        vscode.workspace.onDidChangeWorkspaceFolders(() => {
          search.reset();
        })
      );
      registrations.own(
        vscode.workspace.onDidGrantWorkspaceTrust(() => {
          search.reset();
        })
      );
      registrations.own(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (event.affectsConfiguration(`${EXTENSION_ID}.workspaceSymbols`)) {
            search.reset();
          }
        })
      );
      return undefined;
    },
  });

  module.raw.register({
    id: 'plantuml.rename',
    inject: { settings: Settings.token, l10n: Localization },
    bind: ({ registrations }, { settings, l10n }): undefined => {
      // Rename Symbol on the alias of a sequence diagram's participant in a
      // Markdown block (src/language/alias-rename-provider.ts), on disk or
      // untitled. Registered by language as the Markdown rename is, so that
      // VS Code asks this one first. PlantUML files are left out: another
      // file can include one, and use its names.
      registrations.own(
        vscode.languages.registerRenameProvider(
          [
            { language: 'markdown', scheme: 'file' },
            { language: 'markdown', scheme: 'untitled' },
          ],
          new AliasRename({
            l10n,
            enabled: (document: vscode.Uri): boolean =>
              settings.read({ resource: document }).values[CONFIG.RENAME_ENABLED] !== false,
          })
        )
      );
      return undefined;
    },
  });

  module.commands.handle(WrapMessages, async (context: OperationContext): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selections.length !== 1 || editor.selection.isEmpty || !isDiagramFile(editor.document)) {
      return;
    }
    const { document, selection } = editor;
    const version = document.version;
    const text = document.getText();
    const group = pastAnalysisLimits(text) ? null : selectedMessages(text, diagramsOf(document, text), selection.start, selection.end);
    if (!group) {
      void context.notify.warn(context.l10n.t('Select complete messages in one sequence diagram in a PlantUML file or a top-level Markdown block.'));
      return;
    }
    const choice = await context.ask.one([
      { label: 'alt', description: context.l10n.t('Run these messages when a condition holds') },
      { label: 'loop', description: context.l10n.t('Repeat these messages') },
    ], { title: context.l10n.t('Wrap Sequence Messages') });
    if (!choice) {
      return;
    }
    const { indent, first, last, lines } = group;
    const range = new vscode.Range(first, 0, last, lines.at(-1)?.length ?? 0);
    const step = editor.options.insertSpaces === false ? '\t' : '  ';
    const snippet = new vscode.SnippetString().appendText(indent + choice.label + ' ').appendPlaceholder('condition');
    for (const line of lines) {
      snippet.appendText('\n' + indent + step + line.slice(indent.length));
    }
    snippet.appendText('\n' + indent + 'end');
    if (editor !== vscode.window.activeTextEditor || document.version !== version || editor.selections.length !== 1 ||
        !selection.isEqual(editor.selection) ||
        !await editor.insertSnippet(snippet, range, { undoStopBefore: true, undoStopAfter: true, keepWhitespace: true })) {
      void context.notify.warn(context.l10n.t('The selection or document changed. Select the messages again.'));
    }
  });

  module.commands.handle(InsertTemplate, async (context: OperationContext): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    const languageId = editor?.document.languageId;
    if (editor === undefined || (languageId !== 'markdown' && languageId !== 'plantuml')) {
      void context.notify.warn(context.l10n.t('Open a Markdown or PlantUML file to insert a template.'));
      return;
    }
    const version = editor.document.version;
    const stale = (): boolean =>
      editor !== vscode.window.activeTextEditor || editor.document.isClosed || editor.document.version !== version;
    const names = templateNames(context.l10n);
    const details: Record<string, string> = {
      'c4-context': context.l10n.t('People, a system, and external services using the bundled C4 library.'),
      'c4-container': context.l10n.t('An application and database within a system boundary using the bundled C4 library.'),
      'azure-functions-storage': context.l10n.t('An Azure Functions processor and Blob Storage using bundled Azure icons.'),
    };
    const picked = await context.ask.one(
      TEMPLATES.map((template) => ({
        label: names[template.kind] ?? template.kind,
        description: `puml-${template.kind}`,
        detail: details[template.kind],
        template,
      })),
      { title: context.l10n.t('Insert Diagram Template'), matchOnDescription: true, matchOnDetail: true }
    );
    if (picked === undefined) {
      return;
    }
    if (stale()) {
      void context.notify.warn(context.l10n.t('The document has changed. Insert the template again.'));
      return;
    }
    const place = templatePlace(
      editor.document.getText(),
      editor.selection.active.line,
      languageId === 'plantuml',
      picked.template.kind,
      picked.template.diagram
    );
    if (place.kind === 'refused') {
      // Short enough for the one line a notification without a button shows.
      void context.notify.warn(
        plainText(
          place.reason === 'diagram'
            ? context.l10n.t('Templates cannot be inserted inside an existing diagram.')
            : context.l10n.t('Templates cannot be inserted in comments or other code blocks.')
        )
      );
      return;
    }
    if (place.kind === 'after') {
      const answer = await context.notify.info(
        context.l10n.t('This code block already contains a diagram. Insert the template in a new code block below it?'),
        { modal: true, actions: [{ title: context.l10n.t('Insert Below'), value: 'after' as const }] }
      );
      if (answer !== 'after') {
        return;
      }
    }
    // One edit, which one Undo takes back, with the lines as they are.
    const inserted = !stale() && await editor.insertSnippet(new vscode.SnippetString(place.text), new vscode.Position(place.line, place.character), {
      undoStopBefore: true,
      undoStopAfter: true,
      keepWhitespace: true,
    });
    if (!inserted) {
      // VS Code inserts nothing when the document changed after it was read above, as when
      // a key is typed while the picker closes, and says so only with this value.
      void context.notify.warn(context.l10n.t('The document has changed. Insert the template again.'));
    }
  });
}

/** Declares Go to Diagram and the quick fixes of a diagram, with their commands. */
export function registerDiagramCommands(module: ModuleBuilder): void {
  module.commands.handle(GoToDiagram, async (context: OperationContext): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    if (editor?.document.languageId !== 'markdown') {
      void context.notify.warn(context.l10n.t('Open a Markdown file to go to one of its diagrams.'));
      return;
    }
    const document = editor.document;
    const names = templateNames(context.l10n);
    // Each block as the list shows it: its name, its line and declared
    // kind, the heading above it and its title or first line, all of which
    // the filter reads. Nothing is drawn for it.
    const itemsOf = (): (vscode.QuickPickItem & { line: number })[] =>
      listDiagrams(document.getText()).map((entry) => ({
        label: entry.name ?? context.l10n.t('Diagram without a name'),
        description: [
          context.l10n.t('line {0}', String(entry.line + 1)),
          ...(entry.kind === null ? [] : [names[entry.kind] ?? entry.kind]),
        ].join(' · '),
        detail: [entry.heading, entry.title ?? entry.summary].filter((part): part is string => part !== null && part !== '').join(' › '),
        line: entry.line,
      }));
    let items = itemsOf();
    if (items.length === 0) {
      void context.notify.info(context.l10n.t('No diagrams found in this file.'));
      return;
    }

    const pick = vscode.window.createQuickPick<(typeof items)[number]>();
    pick.title = context.l10n.t('Go to Diagram in Document');
    pick.placeholder = context.l10n.t('Select a diagram to go to its source');
    pick.matchOnDescription = true;
    pick.matchOnDetail = true;
    pick.items = items;
    // The list is of the document as it was when it opened. Edited meanwhile,
    // the blocks may have moved: the list is read again, rather than a pick
    // from the old one taken to its old line.
    let version = document.version;
    const refresh = (): void => {
      items = itemsOf();
      version = document.version;
      pick.items = items;
    };
    const changes = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === document) {
        refresh();
      }
    });
    const chosen = await new Promise<{ line: number } | undefined>((resolve) => {
      pick.onDidAccept(() => {
        if (document.isClosed) {
          pick.hide();
          return;
        }
        if (document.version !== version) {
          refresh();
          return;
        }
        resolve(pick.selectedItems[0]);
        pick.hide();
      });
      pick.onDidHide(() => resolve(undefined));
      pick.show();
    });
    changes.dispose();
    pick.dispose();
    if (chosen === undefined || document.isClosed || document.version !== version) {
      return;
    }
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(chosen.line, 0, chosen.line, 0) });
  });

  module.commands.handle(AssignDiagramName, async (context: OperationContext, args): Promise<void> => {
    const [uri, line, version] = args;
    const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === uri);
    if (document === undefined || typeof line !== 'number') {
      return;
    }
    // Offered on the document as it was then: edited since, the line may
    // start another diagram, or none.
    const unchanged = (): boolean => !document.isClosed && document.version === version;
    const plantUml = document.languageId === 'plantuml';
    const stale = (): void => {
      void context.notify.warn(context.l10n.t('The file has changed. Name the diagram again.'));
    };
    const target = unchanged()
      ? unnamedAt(document.getText(), line, plantUml, withoutExtension(fileNameOf(document)))
      : undefined;
    if (target === undefined) {
      stale();
      return;
    }

    const name = await context.ask.text({
      prompt: plainText(
        target.current === null
          ? context.l10n.t('Diagram name (used as the exported file name)')
          : context.l10n.t('New diagram name (replaces {0} and is used as the exported file name)', target.current)
      ),
      placeHolder: 'my-diagram',
      validate: (value: string) =>
        isValidBlockName(value)
          ? undefined
          : context.l10n.t(
              'Use 1–128 letters (A–Z, a–z), digits, hyphens, or underscores. Reserved file names such as CON are not allowed.'
            ),
    });
    if (name === undefined) {
      return;
    }
    if (!unchanged()) {
      stale();
      return;
    }
    const written = document.lineAt(line);
    const named = withName(written.text, name, plantUml);
    if (named === null) {
      stale();
      return;
    }
    // One edit to the line, so one Undo takes the name away again.
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, written.range, named);
    if (!(await vscode.workspace.applyEdit(edit))) {
      void context.notify.warn(context.l10n.t('Could not apply the edit. Check the file and try again.'));
    }
  });

  module.commands.handle(AddMissingEnd, async (context: OperationContext, args): Promise<void> => {
    const [uri, line, version] = args;
    const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === uri);
    if (document === undefined || typeof line !== 'number') {
      return;
    }
    // Offered on the document as it was then: edited since, the diagram may
    // have its end line, or start on another line.
    const fix =
      !document.isClosed && document.version === version
        ? missingEndAt(document.getText(), line, document.languageId === 'plantuml', withoutExtension(fileNameOf(document)))
        : undefined;
    if (fix === undefined) {
      void context.notify.warn(context.l10n.t('The file has changed. Check the diagram again.'));
      return;
    }
    // One insertion after the diagram's last line, so one Undo takes it away.
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, document.lineAt(fix.afterLine).range.end, `${eol}${fix.prefix}${fix.end}`);
    if (!(await vscode.workspace.applyEdit(edit))) {
      void context.notify.warn(context.l10n.t('Could not apply the edit. Check the file and try again.'));
    }
  });

  module.raw.register({
    id: 'plantuml.codeActions',
    inject: { l10n: Localization },
    bind: ({ registrations }, { l10n }): undefined => {
      // Offers a name to a diagram without a usable one
      // (src/language/code-actions.ts), on the line the name goes on only:
      // anywhere in the block, every unnamed diagram would show a light bulb.
      // And the end line a diagram lacks, on the problem that reports it.
      registrations.own(
        vscode.languages.registerCodeActionsProvider(
          [{ language: 'markdown' }, { language: 'plantuml' }],
          {
            provideCodeActions: (document, range, context) => {
              const line = range.start.line;
              const plantUml = document.languageId === 'plantuml';
              const fileName = withoutExtension(fileNameOf(document));
              const text = document.getText();
              const actions: vscode.CodeAction[] = [];
              if (namesDiagram(document.lineAt(line).text, plantUml) && unnamedAt(text, line, plantUml, fileName) !== undefined) {
                const action = new vscode.CodeAction(l10n.t('Name this diagram for export…'), vscode.CodeActionKind.QuickFix);
                action.command = {
                  title: action.title,
                  command: COMMANDS.ASSIGN_DIAGRAM_NAME,
                  arguments: [document.uri.toString(), line, document.version],
                };
                actions.push(action);
              }
              // Added by a command that reads the document again when the fix
              // runs: the fix was offered on the document as it was when the
              // problem was found.
              const offered = new Set<number>();
              for (const diagnostic of context.diagnostics) {
                const at = diagnostic.range.start.line;
                if (diagnostic.source !== EXTENSION_NAME || diagnostic.code !== PROBLEM_CODES.DOC002 || offered.has(at)) {
                  continue;
                }
                const fix = missingEndAt(text, at, plantUml, fileName);
                if (fix === undefined) {
                  continue;
                }
                offered.add(at);
                const action = new vscode.CodeAction(l10n.t('Add the missing {0} line', fix.end), vscode.CodeActionKind.QuickFix);
                action.diagnostics = [diagnostic];
                action.isPreferred = true;
                action.command = {
                  title: action.title,
                  command: COMMANDS.ADD_MISSING_END,
                  arguments: [document.uri.toString(), at, document.version],
                };
                actions.push(action);
              }
              return actions.length > 0 ? actions : undefined;
            },
          },
          { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
        )
      );
      return undefined;
    },
  });
}
