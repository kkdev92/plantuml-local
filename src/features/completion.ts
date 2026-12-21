/**
 * Completion, parameter hints, Go to Definition, Find References and hovers in
 * a diagram: one registration, since they read the same declarations of the
 * document and of the files it includes.
 */

import { Localization, type ModuleBuilder } from '@kkdev92/vscode-ext-kit';
import { readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';

import { ANALYSIS_LIMITS, CONFIG, INCLUDE_LIMITS, remoteReferenceIn } from '../core/constants';
import { blockAtLine, cachedBlocks, findFileDiagrams, findPlantUmlBlocks, isProseLine, type PlantUmlBlock } from '../document/blocks';
import { maskLeadingComment, splitLines } from '../core/lines';
import { lineContext } from '../core/shape';
import { libraryNotBundled } from '../core/messages';
import {
  diagramAt,
  expandSnippet,
  mightSuggest,
  readCompletionData,
  suggest,
  suggestNames,
  suggestTemplates,
  type CompletionData,
  type Suggestions,
} from '../language/completion';
import { calledElements, startsCalls, type CalledElement } from '../language/called-elements';
import { callAt } from '../language/calls';
import {
  definitionsOf,
  describeEntry,
  diagramLinesAt,
  libraryFile,
  macroPlace,
  macroSuggestions,
  readDiagram,
  signaturesFor,
  type MacroDefinition,
  type MacroLabels,
  type MacroPlace,
} from '../language/macro-help';
import { macroSources, type LibraryDeclarations } from '../language/macro-sources';
import {
  diagramReading,
  macrosAt,
  pastAnalysisLimits,
  readingOf,
  type DiagramLines,
  type Macro,
  type MacroKind,
  type Macros,
  type MacroSources,
  type Origin,
  type Shortfall,
} from '../language/macros';
import {
  definitionsOfName,
  elementDescribed,
  elementsNamed,
  libraryIncludeAt,
  nameAt,
  parameterAt,
  showsText,
} from '../language/definitions';
import { goalOfName, referenceSubject, referencesTo, type ReferenceGoal } from '../language/find-references';
import {
  builtinAt,
  codeBlock,
  definitionSections,
  elementSections,
  escapeLines,
  escapeMarkdown,
  helpFor,
  helpMarkdown,
  inlineCode,
} from '../language/hover';
import { LIBRARY_SCHEME, libraryOfPath, libraryPath, libraryText } from '../includes/library-view';
import { settingAt, settingHelp, settingSuggestions, type StyleNames } from '../language/style';
import { describeIncludeFailure } from '../includes/describe';
import { asWritten, definedWords, includeDirectives } from '../includes/directives';
import { openSession } from '../includes/host';
import { INCLUDE_EXTENSIONS } from '../includes/path-policy';
import type { IncludeFailure } from '../includes/session';
import { Settings } from './contracts';
import { templateNames } from './editing';
import { Declarations } from './services';
import { includePathsOf, type L10n } from './settings';
import { includeLabels } from './words';

/** What each snippet of syntax is shown as, in the display language. */
function snippetNames(l10n: { t(message: string): string }): Record<string, string> {
  return {
    alt: l10n.t('Alternative paths'),
    opt: l10n.t('Optional path'),
    loop: l10n.t('Loop'),
    par: l10n.t('Parallel paths'),
    ref: l10n.t('Reference to another diagram'),
    note: l10n.t('Note'),
    if: l10n.t('Branch on a condition'),
    while: l10n.t('Loop that tests its condition first'),
    repeat: l10n.t('Loop that tests its condition last'),
    fork: l10n.t('Parallel actions'),
  };
}

/** What each snippet of syntax draws, in the display language, for the details of the list. */
function snippetTexts(l10n: { t(message: string): string }): Record<string, string> {
  return {
    alt: l10n.t('A box of messages for each case: those sent when the condition holds, then, after else, the others.'),
    opt: l10n.t('A box of messages that are sent only when the condition holds.'),
    loop: l10n.t('A box of messages that are sent again while the condition holds.'),
    par: l10n.t('A box of messages sent at the same time, each group after else.'),
    ref: l10n.t('A box over participants that stands for another diagram, named in it.'),
    note: l10n.t('A note of several lines over a participant, or on its left or right.'),
    if: l10n.t('The actions taken when the condition holds, then, after else, the others.'),
    while: l10n.t('Actions repeated while the condition holds, which is tested before each time.'),
    repeat: l10n.t('Actions repeated while the condition holds, which is tested after each time.'),
    fork: l10n.t('Actions that run at the same time, each group after fork again.'),
  };
}

/**
 * The words the completion and the parameter hints describe definitions in,
 * a local file shown from `root`, and a library's file by the name upstream
 * gives it, as `libraries` has read it.
 */
function macroLabels(l10n: L10n, root: string | undefined, libraries: LibraryDeclarations): MacroLabels {
  return {
    kinds: {
      procedure: l10n.t('procedure'),
      function: l10n.t('function'),
      define: l10n.t('macro'),
      definelong: l10n.t('multi-line macro'),
      constant: l10n.t('constant'),
      variable: l10n.t('variable'),
      parameter: l10n.t('parameter'),
    },
    diagram: l10n.t('this diagram'),
    file: (id) => (root === undefined ? basename(id) : relative(root, id).split(sep).join('/')),
    library: (library, key) => libraryFile(library, key, libraries.fileName(library, key)),
    conditional: l10n.t('conditional'),
    ambiguous: l10n.t('ambiguous'),
    unresolved: l10n.t('unresolved'),
    definitions: (count) => l10n.t('{0} definitions', String(count)),
    line: (place, line) => l10n.t('{0}, line {1}', place, String(line)),
  };
}

/**
 * Why what an include names was not read for the completion and the
 * parameter hints, for the output: for a local file the include session
 * could not deliver, its reason (`failures`), as the preview gives it.
 */
function shortfallReason(shortfall: Shortfall, failures: readonly IncludeFailure[], l10n: L10n): string {
  switch (shortfall.reason) {
    case 'dynamic':
      return l10n.t('Its path is put together when the diagram is drawn.');
    case 'pattern':
      return l10n.t('It picks a diagram of the file by a pattern, which is not followed.');
    case 'too-large':
      return l10n.t(
        'The file is larger than {0} MiB or longer than {1} lines, or the files read would hold more than {2} MiB.',
        String(ANALYSIS_LIMITS.fileBytes / (1024 * 1024)),
        String(ANALYSIS_LIMITS.fileLines),
        String(ANALYSIS_LIMITS.totalBytes / (1024 * 1024))
      );
    case 'index':
      return l10n.t('What the bundled library declares could not be read.');
    case 'unreadable': {
      const failure = failures.find(({ path }) => shortfall.path === path || shortfall.path.startsWith(`${path}!`));
      return failure === undefined
        ? l10n.t('A file of a bundled library cannot include a local file, and !includesub cannot read a bundled library.')
        : describeIncludeFailure(failure.reason, includeLabels(l10n), INCLUDE_EXTENSIONS, INCLUDE_LIMITS);
    }
    case 'not-bundled':
      return l10n.t('No bundled library has this file.');
    case 'no-part':
      return l10n.t('The file has no diagram or section of that number or name.');
    case 'once':
      return l10n.t('!include_once has read this file before.');
    case 'in-body':
      return l10n.t('It is read when the procedure or function it is written in runs.');
    case 'depth':
      return includeLabels(l10n).tooDeep(INCLUDE_LIMITS.depth);
  }
}

/** Declares the completion, the parameter hints, Go to Definition, Find References and the hovers. */
export function registerCompletion(module: ModuleBuilder): void {
  module.raw.register({
    id: 'plantuml.completion',
    inject: { l10n: Localization, settings: Settings.token, libraries: Declarations },
    bind: ({ registrations, logger }, { l10n, settings, libraries }): undefined => {
      // Suggestions in the diagrams of Markdown documents and PlantUML files
      // (src/language/completion.ts). Markdown turns quick suggestions off,
      // so there they open on the characters a suggestion starts after, and
      // on Ctrl+Space.
      let data: CompletionData | undefined;
      const blocksOf = cachedBlocks<vscode.TextDocument>((doc) => findPlantUmlBlocks(doc.getText()));
      const names = templateNames(l10n);
      const snippets = snippetNames(l10n);
      const snippetHelp = snippetTexts(l10n);

      /** The PlantUML block of a Markdown document that `position` lies in. */
      const blockAt = (document: vscode.TextDocument, position: vscode.Position): PlantUmlBlock | undefined => {
        return blocksOf(document).find(
          (candidate) =>
            position.line > candidate.openLine &&
            (position.line < candidate.closeLine ||
              (!candidate.closed && position.line === candidate.closeLine))
        );
      };

      /** What the list offers at `position`, from where on its line. */
      const find = (
        document: vscode.TextDocument,
        position: vscode.Position,
        text: string
      ): { found: Suggestions | null; offset: number } => {
        const after = text.slice(position.character);
        if (document.languageId === 'plantuml') {
          const where = lineContext(document.getText(), position.line);
          const before = text.slice(0, position.character);
          return { found: where === null ? null : inDiagram(before, after, where.open), offset: 0 };
        }

        const block = blockAt(document, position);
        if (block === undefined) {
          // The text of the document: a whole diagram block can start here.
          const fits = isProseLine(document.getText(), position.line);
          const before = text.slice(0, position.character);
          return { found: fits ? suggestTemplates(before, after, true, names) : null, offset: 0 };
        }

        // The block's lines up to the cursor, without its quote markers.
        const container = block.container;
        const lines: string[] = [];
        for (let at = block.openLine + 1; at <= position.line; at++) {
          const body = document.lineAt(at).text;
          lines.push(body.startsWith(container) ? body.slice(container.length) : body);
        }
        const where = lineContext(lines.join('\n'), lines.length - 1);
        const offset = text.startsWith(container) ? container.length : 0;
        const before = text.slice(offset, position.character);
        return { found: where === null ? null : inDiagram(before, after, where.open), offset };
      };

      /** The themes and icons the bundled engine ships, read when first asked for. */
      const completionData = (): CompletionData =>
        (data ??= readCompletionData(
          readFileSync(join(__dirname, 'engine', 'themes.cjs'), 'utf8'),
          readFileSync(join(__dirname, 'engine', 'openiconic.cjs'), 'utf8')
        ));

      let styleNames: StyleNames | undefined;
      /** The names of the style properties and selectors the bundled engine knows, as the build reads them, read when first asked for. */
      const styleNamesOf = (): StyleNames =>
        (styleNames ??= JSON.parse(readFileSync(join(__dirname, 'engine', 'style-names.json'), 'utf8')) as StyleNames);
      /** Whether the style items and skinparams are offered and explained in `document`: plantumlLocal.styleHelp.enabled. */
      const styleHelpIn = (document: vscode.TextDocument): boolean =>
        settings.read({ resource: document.uri }).values[CONFIG.STYLE_HELP_ENABLED] !== false;

      /** Suggestions on a diagram line: templates only where a diagram can start. */
      const inDiagram = (before: string, after: string, open: string | null): Suggestions | null =>
        suggest(before, after, open, completionData()) ??
        (open === null ? suggestTemplates(before, after, false, names) : null);

      /**
       * The diagram source the line at `position` is read in: the PlantUML
       * file, or the Markdown block the line lies in without its quote
       * markers, with the line's index in it and the width of the markers on
       * the line. Null in the text of a Markdown document. Either, with no
       * start line, is one diagram, as the preview draws it: a file that is
       * only included is read whole.
       */
      const sourceAt = (
        document: vscode.TextDocument,
        position: vscode.Position,
        text: string
      ): { source: string; line: number; offset: number; bare: boolean } | null => {
        if (document.languageId === 'plantuml') {
          return { source: document.getText(), line: position.line, offset: 0, bare: true };
        }
        const block = blockAt(document, position);
        if (block === undefined) {
          return null;
        }
        const container = block.container;
        const lines: string[] = [];
        for (let at = block.openLine + 1; at <= (block.closed ? block.closeLine - 1 : block.closeLine); at++) {
          const body = document.lineAt(at).text;
          lines.push(body.startsWith(container) ? body.slice(container.length) : body);
        }
        const offset = text.startsWith(container) ? container.length : 0;
        return { source: lines.join('\n'), line: position.line - block.openLine - 1, offset, bare: true };
      };

      // What the diagram and the files it includes define where the cursor is
      // (src/language/macros.ts), which the completion and the parameter hints
      // offer and Go to Definition goes to: read for each request from the
      // documents as they are then, and never by running anything. What the
      // bundled libraries declare is read once, when an include first names
      // one; the text of their files, each time one is opened.
      const stdlib = join(__dirname, 'stdlib');
      const kinds: Readonly<Record<MacroKind, vscode.CompletionItemKind>> = {
        procedure: vscode.CompletionItemKind.Method,
        function: vscode.CompletionItemKind.Function,
        define: vscode.CompletionItemKind.Function,
        definelong: vscode.CompletionItemKind.Function,
        constant: vscode.CompletionItemKind.Constant,
        variable: vscode.CompletionItemKind.Variable,
        parameter: vscode.CompletionItemKind.Variable,
      };

      // What was read, in the Language Status of the document in the editor,
      // and why something was not, in the output: once for each change, never
      // in a notification.
      const status = vscode.languages.createLanguageStatusItem('plantumlLocal.definitions', [
        { language: 'markdown' },
        { language: 'plantuml' },
      ]);
      registrations.own(status);
      status.name = l10n.t('PlantUML Definitions');
      /** What was last read for each document: nothing, as it is past the limits, or what was not read, as logged. */
      const reads = new Map<
        string,
        { tooLarge: true } | { partial: boolean; logged: string; cut: false | 'definitions' | 'references' }
      >();
      const showStatus = (document: vscode.TextDocument | undefined): void => {
        const read = document === undefined ? undefined : reads.get(document.uri.toString());
        if (read !== undefined && 'tooLarge' in read) {
          status.text = l10n.t('Definitions: not read');
          status.severity = vscode.LanguageStatusSeverity.Warning;
          status.detail = l10n.t(
            'The document is larger than {0} MiB or longer than {1} lines, so completion, parameter hints, hovers, Go to Definition and Find All References do not read its definitions.',
            String(ANALYSIS_LIMITS.fileBytes / (1024 * 1024)),
            String(ANALYSIS_LIMITS.fileLines)
          );
        } else if (read?.partial === true) {
          status.text = l10n.t('Definitions: diagram and includes (partial)');
          status.severity = vscode.LanguageStatusSeverity.Warning;
          status.detail =
            read.logged === '' && read.cut === 'references'
              ? l10n.t('Only the first {0} references are listed.', String(ANALYSIS_LIMITS.results))
              : l10n.t('Some definitions are missing. See the Output panel for the reasons.');
        } else {
          status.text = l10n.t('Definitions: diagram and includes');
          status.severity = vscode.LanguageStatusSeverity.Information;
          status.detail = l10n.t(
            'Completion, parameter hints, hovers, Go to Definition and Find All References read what this diagram and the files it includes define.'
          );
        }
      };
      showStatus(vscode.window.activeTextEditor?.document);
      registrations.own(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
          showStatus(editor?.document);
        })
      );
      registrations.own(
        vscode.workspace.onDidCloseTextDocument((document) => {
          reads.delete(document.uri.toString());
        })
      );

      /**
       * Keeps what was read for `document` and shows it; logs why something
       * was not, and which list stopped at the limit, when that changes.
       */
      const report = (
        document: vscode.TextDocument,
        read: { tooLarge: true } | { reasons: readonly string[]; cut: false | 'definitions' | 'references' }
      ): void => {
        const key = document.uri.toString();
        const before = reads.get(key);
        if ('tooLarge' in read) {
          reads.set(key, read);
        } else {
          const logged = read.reasons.join('\n');
          reads.set(key, { partial: read.reasons.length > 0 || read.cut !== false, logged, cut: read.cut });
          const known = before !== undefined && !('tooLarge' in before) && before.logged === logged;
          if ((logged !== '' && !known) || (read.cut !== false && (!known || before.cut !== read.cut))) {
            const limit = String(ANALYSIS_LIMITS.results);
            const cut =
              read.cut === 'definitions'
                ? [l10n.t('Only the first {0} definitions are offered.', limit)]
                : read.cut === 'references'
                  ? [l10n.t('Only the first {0} references are listed.', limit)]
                  : [];
            logger.info(
              [
                l10n.t(
                  'Completion, parameter hints, hovers, Go to Definition and Find All References in {0} did not read:',
                  vscode.workspace.asRelativePath(document.uri)
                ),
                ...read.reasons,
                ...cut,
              ].join('\n')
            );
          }
        }
        if (vscode.window.activeTextEditor?.document.uri.toString() === key) {
          showStatus(document);
        }
      };

      /**
       * What is defined at line `cursor` of `document`, in the diagram
       * `diagram`, read as the documents are now: undefined once the request
       * is cancelled or the document changes, null for a document larger than
       * what the background reads. With it, the path VS Code has each local
       * file it read under, by the id the include session gave it, and the
       * text read of each.
       */
      const definitionsAt = async (
        document: vscode.TextDocument,
        diagram: DiagramLines,
        cursor: number,
        token: vscode.CancellationToken | undefined
      ): Promise<
        | {
            macros: Macros;
            labels: MacroLabels;
            reasons: string[];
            opened: (id: string) => string;
            texts: ReadonlyMap<string, string>;
          }
        | null
        | undefined
      > => {
        const version = document.version;
        const stale = (): boolean => token?.isCancellationRequested === true || document.version !== version;
        if (pastAnalysisLimits(document.getText())) {
          report(document, { tooLarge: true });
          return null;
        }
        const reading = await readingFor(document, stale);
        const macros = await macrosAt(diagram, cursor, reading.sources);
        if (stale() || macros.status === 'cancelled') {
          return undefined;
        }
        const { labels, opened, texts } = reading;
        return { macros, labels, reasons: reading.reasonsOf(macros), opened, texts };
      };

      /**
       * Where the definitions of `document` are read from for one request:
       * its include session, as the documents are now, with each local file
       * asked of it once whatever reads it again, the text read of each and
       * the path VS Code has it under, by the id the session gives it; and
       * why each include was not read, as the output lists it.
       */
      const readingFor = async (
        document: vscode.TextDocument,
        stale: () => boolean
      ): Promise<{
        sources: MacroSources;
        labels: MacroLabels;
        opened: (id: string) => string;
        texts: ReadonlyMap<string, string>;
        reasonsOf: (macros: Macros) => string[];
      }> => {
        const { session, root, opened } = await openSession(document.uri, {
          includePaths: (uri) => includePathsOf(settings, uri),
        });
        const sources = macroSources(session, libraries, stale);
        const texts = new Map<string, string>();
        const asked = new Map<string, Promise<{ id: string; text: string } | null>>();
        const labels = macroLabels(l10n, root, libraries);
        const writtenIn = (at: Origin): string =>
          labels.line(
            at.source === 'document'
              ? vscode.workspace.asRelativePath(document.uri)
              : at.source === 'file'
                ? labels.file(at.id)
                : labels.library(at.library, at.key),
            at.line + 1
          );
        return {
          sources: {
            ...sources,
            // The session counts each file it gives, read before or not.
            file: (path, from, kind): Promise<{ id: string; text: string } | null> => {
              const key = `${from ?? ''}\n${kind}\n${path}`;
              let file = asked.get(key);
              if (file === undefined) {
                file = sources.file(path, from, kind).then((read) => {
                  if (read !== null) {
                    texts.set(read.id, read.text);
                  }
                  return read;
                });
                asked.set(key, file);
              }
              return file;
            },
          },
          labels,
          opened,
          texts,
          reasonsOf: (macros) =>
            macros.shortfalls.map((shortfall) =>
              l10n.t(
                '{0}: {1} was not read. {2}',
                writtenIn(shortfall.at),
                shortfall.path,
                shortfallReason(shortfall, session.failures, l10n)
              )
            ),
        };
      };

      /**
       * The elements the calls of a bundled library declare in `diagram`
       * (src/language/called-elements.ts), read as the documents are now:
       * none where no line starts with a call, for which nothing is read,
       * and none in a document larger than what the background reads.
       * Undefined once the request is `stale`.
       */
      const calledIn = async (
        document: vscode.TextDocument,
        diagram: DiagramLines,
        stale: () => boolean
      ): Promise<readonly CalledElement[] | undefined> => {
        const read = readDiagram(diagram);
        if (!startsCalls(read) || pastAnalysisLimits(document.getText())) {
          return [];
        }
        const reading = await readingFor(document, stale);
        const whole = await diagramReading(diagram, reading.sources);
        const called = stale() ? null : await calledElements(read, (line) => whole.at(line));
        return called === null || stale() ? undefined : called;
      };

      /**
       * Markdown for a hover, the details of a completion item or the
       * parameter hints: untrusted and without HTML, so that nothing in it
       * runs a command or loads anything.
       */
      const untrusted = (value: string): vscode.MarkdownString => {
        const markdown = new vscode.MarkdownString(value);
        markdown.isTrusted = false;
        markdown.supportHtml = false;
        return markdown;
      };

      /**
       * How each definition is declared, where, and the comment above it, as
       * written and wrapped to the details: VS Code 1.144.0 cuts a line of a
       * code block there that does not fit, and through appendText shows the
       * URLs in a comment as links and named character references such as
       * `&lt;` as the characters they stand for.
       */
      const documentationOf = (definitions: readonly MacroDefinition[]): vscode.MarkdownString =>
        untrusted(
          definitions
            .map((definition) =>
              [
                inlineCode(definition.declaration),
                escapeMarkdown(definition.where),
                ...(definition.comment === undefined ? [] : [escapeLines(definition.comment)]),
              ].join('\n\n')
            )
            .join('\n\n')
        );

      /** The definitions the completion offers at `place`, replacing the name there; undefined once the request is stale. */
      const definitionItems = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        offset: number,
        place: MacroPlace,
        token: vscode.CancellationToken | undefined
      ): Promise<vscode.CompletionItem[] | undefined> => {
        const read = await definitionsAt(document, place.diagram, place.cursor, token);
        if (read === null || read === undefined) {
          return read === null ? [] : undefined;
        }
        const { items, cut } = macroSuggestions(read.macros, place, read.labels);
        report(document, { reasons: read.reasons, cut: cut ? 'definitions' : false });
        const start = new vscode.Position(position.line, offset + place.start);
        const range = {
          inserting: new vscode.Range(start, position),
          replacing: new vscode.Range(start, new vscode.Position(position.line, offset + place.end)),
        };
        return items.map((suggestion) => {
          const item = new vscode.CompletionItem(
            {
              label: suggestion.name,
              ...(suggestion.parameters === undefined ? {} : { detail: suggestion.parameters }),
              description: suggestion.description,
            },
            kinds[suggestion.kind]
          );
          item.range = range;
          item.sortText = suggestion.sortText;
          item.insertText = new vscode.SnippetString(suggestion.snippet);
          item.documentation = documentationOf(suggestion.definitions);
          if (suggestion.call && !place.callOpen && suggestion.parameters !== '()') {
            // The parameter hints, in the brackets just inserted.
            item.command = { title: '', command: 'editor.action.triggerParameterHints' };
          }
          return item;
        });
      };

      /**
       * The aliases, words and snippets of the diagram at `position`, and what
       * the diagram and its includes define there. They take the place of VS
       * Code's word suggestions, which come from every open document, and
       * follow its setting for them: no words with `off`. By default VS Code
       * lists no words in a PlantUML file while inline suggestions are on
       * there, which an extension cannot tell; so a list of words alone is
       * left to VS Code in one. In a Markdown document it lists words by
       * default, and the list opens only when asked for. In a Markdown block,
       * VS Code reads the setting for PlantUML too. A name typed after `$`,
       * and `$` typed, ask for the names that start with `$` only.
       */
      const namesAt = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        text: string,
        token: vscode.CancellationToken | undefined
      ): Promise<vscode.CompletionItem[] | undefined> => {
        const where = sourceAt(document, position, text);
        if (where === null) {
          return undefined;
        }
        const version = document.version;
        const stale = (): boolean => token?.isCancellationRequested === true || document.version !== version;
        const column = position.character - where.offset;
        const place = macroPlace(where.source, where.line, column, {
          bare: where.bare,
          first: position.line - where.line,
        });
        const dollar = place !== null && text.charAt(where.offset + place.start) === '$';
        const defined =
          place === null
            ? []
            : await definitionItems(
                document,
                position,
                where.offset,
                { ...place, dollarOnly: place.dollarOnly || dollar },
                token
              );
        if (defined === undefined || dollar) {
          return defined === undefined || defined.length === 0 ? undefined : defined;
        }
        // The default of every VS Code the extension runs on.
        const setting =
          vscode.workspace
            .getConfiguration('editor', { uri: document.uri, languageId: 'plantuml' })
            .get<string>('wordBasedSuggestions') ?? 'offWithInlineSuggestions';
        // What the calls of a bundled library declare is offered with the aliases the lines declare.
        const lines = diagramLinesAt(where.source, where.line, { bare: where.bare, first: position.line - where.line });
        const called = lines === null ? [] : await calledIn(document, lines.diagram, stale);
        if (called === undefined) {
          return undefined;
        }
        const found = suggestNames(where.source, where.line, column, {
          bare: where.bare,
          called,
          words:
            setting === 'off'
              ? 'never'
              : setting === 'offWithInlineSuggestions' && document.languageId === 'plantuml' && defined.length === 0
                ? 'beside'
                : 'always',
        });
        if (found === null) {
          return defined.length === 0 ? undefined : defined;
        }

        const start = new vscode.Position(position.line, where.offset + found.start);
        const range = {
          inserting: new vscode.Range(start, position),
          replacing: new vscode.Range(start, new vscode.Position(position.line, where.offset + found.end)),
        };
        // The lines of a snippet after its first go on with the line's quote markers and indent.
        const lead = text.slice(0, where.offset) + found.lead;
        const item = (
          label: string | vscode.CompletionItemLabel,
          kind: vscode.CompletionItemKind,
          sortText: string
        ): vscode.CompletionItem => {
          const made = new vscode.CompletionItem(label, kind);
          made.range = range;
          made.sortText = sortText;
          return made;
        };
        // A word that names a definition is offered once, as the definition.
        const definedNames = new Set(defined.map(({ label }) => (typeof label === 'string' ? label : label.label)));
        // The aliases first, then the snippets, the definitions and the words.
        return [
          ...found.aliases.map(({ name, display }, index) => {
            const alias = item(
              { label: name, description: display },
              vscode.CompletionItemKind.Variable,
              `0${String(index).padStart(4, '0')}`
            );
            alias.detail = l10n.t('Alias in this diagram');
            return alias;
          }),
          ...found.snippets.map(({ label, body }, index) => {
            const snippet = item(
              { label, description: snippets[label] ?? label },
              vscode.CompletionItemKind.Snippet,
              `1${String(index).padStart(4, '0')}`
            );
            snippet.insertText = new vscode.SnippetString(body.replace(/\n/g, `\n${lead}`));
            snippet.keepWhitespace = true;
            const text = snippetHelp[label];
            if (text !== undefined) {
              snippet.documentation = untrusted(
                [escapeMarkdown(text), codeBlock(expandSnippet(body), 'plantuml')].join('\n\n')
              );
            }
            return snippet;
          }),
          ...defined,
          ...found.words
            .filter((word) => !definedNames.has(word))
            .map((word) => {
              const plain = item(word, vscode.CompletionItemKind.Text, `3${word}`);
              plain.detail = l10n.t('Word in this diagram');
              return plain;
            }),
        ];
      };

      /**
       * The properties a rule of a style sheet offers at `position`, or the
       * skinparams, or the values of one (src/language/style.ts), each
       * replacing the name or the value there only; undefined where none
       * is offered, or plantumlLocal.styleHelp.enabled is off.
       */
      const settingsAt = (
        document: vscode.TextDocument,
        position: vscode.Position,
        text: string
      ): vscode.CompletionItem[] | undefined => {
        const where = styleHelpIn(document) ? sourceAt(document, position, text) : null;
        if (where === null) {
          return undefined;
        }
        const column = position.character - where.offset;
        const place = settingAt(where.source, where.line, column, where.bare, styleNamesOf());
        if (place === null) {
          return undefined;
        }
        const start = new vscode.Position(position.line, where.offset + place.start);
        const range = {
          inserting: new vscode.Range(start, position),
          replacing: new vscode.Range(start, new vscode.Position(position.line, where.offset + place.end)),
        };
        const kinds = {
          property: vscode.CompletionItemKind.Property,
          skinparam: vscode.CompletionItemKind.Property,
          value: vscode.CompletionItemKind.Value,
          color: vscode.CompletionItemKind.Color,
        };
        const typed = text.slice(where.offset + place.start, position.character);
        return settingSuggestions(place, typed, styleNamesOf(), l10n).map((suggestion, index) => {
          const item = new vscode.CompletionItem(suggestion.label, kinds[suggestion.kind]);
          item.insertText = suggestion.insert;
          item.range = range;
          item.sortText = String(index).padStart(4, '0');
          if (suggestion.detail !== undefined) {
            // A colour's `#RRGGBB`, from which VS Code draws its swatch.
            item.detail = suggestion.detail;
          }
          if (suggestion.help !== undefined) {
            item.documentation = untrusted(helpMarkdown(suggestion.help, l10n));
          }
          return item;
        });
      };

      const provide = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        token?: vscode.CancellationToken,
        context?: vscode.CompletionContext
      ): Promise<vscode.CompletionItem[] | undefined> => {
        const text = document.lineAt(position.line).text;
        const { found, offset } = mightSuggest(text.slice(0, position.character))
          ? find(document, position, text)
          : { found: null, offset: 0 };
        if (found === null) {
          // A trigger character asks for what follows it only: `$` for a name
          // that starts with it. A space opens no list of style items.
          const trigger =
            context?.triggerKind === vscode.CompletionTriggerKind.TriggerCharacter ? context.triggerCharacter : undefined;
          const offered = trigger === undefined ? settingsAt(document, position, text) : undefined;
          if (offered !== undefined) {
            // A word of the diagram that is also a name or a value offered here is offered once, as that.
            const labelOf = ({ label }: vscode.CompletionItem): string =>
              (typeof label === 'string' ? label : label.label).toLowerCase();
            const taken = new Set(offered.map(labelOf));
            const names = (await namesAt(document, position, text, token)) ?? [];
            // VS Code sorts the list by sortText: what is offered here first,
            // then the diagram's names, each in its own order.
            for (const item of offered) {
              item.sortText = `0${item.sortText ?? ''}`;
            }
            return [
              ...offered,
              ...names
                .filter((item) => item.kind !== vscode.CompletionItemKind.Text || !taken.has(labelOf(item)))
                .map((item) => {
                  item.sortText = `1${item.sortText ?? labelOf(item)}`;
                  return item;
                }),
            ];
          }
          return trigger === undefined || trigger === '$'
            ? namesAt(document, position, text, token)
            : undefined;
        }

        if (found.kind === 'template') {
          const where = sourceAt(document, position, text);
          if (where !== null) {
            // Ignore the trigger being replaced, but check both sides of it.
            // A start line would hide a diagram with no explicit delimiters.
            const lines = splitLines(where.source);
            lines[where.line] = '';
            if (blockAtLine(findFileDiagrams(lines.join('\n'), ''), where.line) !== null) {
              return undefined;
            }
          }
        }
        const start = new vscode.Position(position.line, offset + found.start);
        const end = new vscode.Position(position.line, offset + found.end);
        const kind = {
          keyword: vscode.CompletionItemKind.Keyword,
          name: vscode.CompletionItemKind.Value,
          template: vscode.CompletionItemKind.Snippet,
        }[found.kind];
        return found.items.map((suggestion, index) => {
          const item = new vscode.CompletionItem(
            suggestion.detail === undefined
              ? suggestion.label
              : { label: suggestion.label, description: suggestion.detail },
            kind
          );
          if (found.kind === 'template') {
            // The template's lines carry their own quote markers and indent.
            item.insertText = new vscode.SnippetString(suggestion.insert);
            item.keepWhitespace = true;
          } else {
            item.insertText = suggestion.insert;
          }
          item.range = {
            inserting: new vscode.Range(start, position),
            replacing: new vscode.Range(start, end),
          };
          // In the order given: `@startuml` first, directives grouped.
          item.sortText = String(index).padStart(4, '0');
          return item;
        });
      };

      /**
       * The parameter hints for the call at `position`: each definition of the
       * name it calls, as declared, and the parameter the cursor is in. The
       * signature the user picked stays while it takes the arguments.
       */
      const hints = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.SignatureHelpContext
      ): Promise<vscode.SignatureHelp | undefined> => {
        const text = document.lineAt(position.line).text;
        const where = sourceAt(document, position, text);
        const found =
          where === null
            ? null
            : diagramLinesAt(where.source, where.line, { bare: where.bare, first: position.line - where.line });
        if (where === null || found === null) {
          return undefined;
        }
        const read = await definitionsAt(document, found.diagram, found.cursor, token);
        if (read === null || read === undefined) {
          return undefined;
        }
        report(document, { reasons: read.reasons, cut: false });
        const line = text.slice(where.offset);
        const call = callAt(line, position.character - where.offset, (name) => readingOf(read.macros, name));
        const chosen = context.isRetrigger ? context.activeSignatureHelp?.activeSignature : undefined;
        const shown = call === null ? null : signaturesFor(read.macros, call, line, read.labels, chosen);
        if (shown === null) {
          return undefined;
        }
        const help = new vscode.SignatureHelp();
        help.signatures = shown.signatures.map((signature) => {
          // Written as a hover writes them, so that the comment shows as written.
          const documentation = untrusted(
            [
              escapeMarkdown(signature.description),
              ...(signature.comment === undefined ? [] : [codeBlock(signature.comment, 'text')]),
            ].join('\n\n')
          );
          const information = new vscode.SignatureInformation(signature.label, documentation);
          information.parameters = signature.parameters.map(
            ([from, to]) => new vscode.ParameterInformation([from, to])
          );
          information.activeParameter = signature.activeParameter;
          return information;
        });
        help.activeSignature = shown.active;
        help.activeParameter = shown.signatures[shown.active]?.activeParameter ?? -1;
        return help;
      };

      /** The columns of line `at` of the document before the text of `diagram`: a Markdown block's quote markers. */
      const quoteWidth = (document: vscode.TextDocument, diagram: DiagramLines, at: number): number => {
        const written = document.lineAt(at).text;
        const index = diagram.numbers.indexOf(at);
        return written.length - (diagram.lines[index] ?? written).length;
      };

      /**
       * Where each definition is, as Go to Definition and Find All References
       * show it, for a request on `document` in `diagram`: the file, the
       * columns of its name on its line (of a parameter, in the line that
       * declares its procedure or function), and the last line of its body
       * with that line's length. Null for a file that cannot be read now.
       * The lines of each file of a bundled library are read once.
       */
      const placesIn = (
        document: vscode.TextDocument,
        diagram: DiagramLines,
        read: { texts: ReadonlyMap<string, string>; opened: (id: string) => string }
      ): ((
        macro: Macro
      ) => Promise<{ uri: vscode.Uri; line: number; start: number; end: number; last: number; length: number } | null>) => {
        const libraryLines = new Map<string, Promise<readonly string[] | null>>();
        const targetOf = async (
          at: Origin
        ): Promise<{ uri: vscode.Uri; lineOf: (line: number) => string; indent: number } | null> => {
          switch (at.source) {
            case 'document':
              return {
                uri: document.uri,
                lineOf: (index) => document.lineAt(index).text,
                indent: quoteWidth(document, diagram, at.line),
              };
            case 'file': {
              const written = read.texts.get(at.id);
              if (written === undefined) {
                return null;
              }
              const lines = splitLines(written);
              return { uri: vscode.Uri.file(read.opened(at.id)), lineOf: (index) => lines[index] ?? '', indent: 0 };
            }
            case 'library': {
              const key = `${at.library}/${at.key}`;
              let lines = libraryLines.get(key);
              if (lines === undefined) {
                lines = libraryText(stdlib, at.library, at.key).then(
                  (written) => (written === null ? null : splitLines(written)),
                  () => null
                );
                libraryLines.set(key, lines);
              }
              const known = await lines;
              return known === null
                ? null
                : { uri: libraryUri(at.library, at.key), lineOf: (index) => known[index] ?? '', indent: 0 };
            }
          }
        };
        return async (macro) => {
          const at = macro.origin;
          const target = await targetOf(at);
          if (target === null) {
            return null;
          }
          const { uri, lineOf, indent } = target;
          // A parameter is defined in the line that declares its procedure or function, after the name.
          const column = macro.kind === 'parameter' ? parameterAt(lineOf(at.line), indent + at.end, macro.name) : -1;
          const start = column === -1 ? indent + at.start : column;
          const end = column === -1 ? indent + at.end : column + macro.name.length;
          const last = macro.kind === 'parameter' ? at.line : at.last;
          return { uri, line: at.line, start, end, last, length: lineOf(last).length };
        };
      };

      /** The read-only view of file `key` of the bundled library `library` (src/includes/library-view.ts). */
      const libraryUri = (library: string, key: string): vscode.Uri =>
        vscode.Uri.from({ scheme: LIBRARY_SCHEME, path: libraryPath(library, key, libraries.fileName(library, key)) });

      /**
       * Go to Definition and Peek at `position` (src/language/definitions.ts):
       * on the path of an include of a bundled library, the start of its file;
       * on a call or a variable, where what it stands for is defined, each
       * definition it may stand for from its line to the end of its body,
       * its name selected; on a name that a line of the diagram declares,
       * with a keyword or by calling a bundled library, each such line.
       * Nothing where text that was not read may define the name again.
       */
      const definitionLinks = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
      ): Promise<vscode.LocationLink[] | undefined> => {
        const version = document.version;
        const stale = (): boolean => token.isCancellationRequested || document.version !== version;
        const text = document.lineAt(position.line).text;
        const where = sourceAt(document, position, text);
        if (where === null) {
          return undefined;
        }
        const line = text.slice(where.offset);
        const column = position.character - where.offset;
        const here = (start: number, end: number): vscode.Range =>
          new vscode.Range(position.line, where.offset + start, position.line, where.offset + end);

        const included = libraryIncludeAt(line, column);
        if (included !== null) {
          // A file no bundled library has is one the engine cannot include either.
          const declared = await libraries.declared(included.library, included.key).catch(() => null);
          return declared === null || declared === undefined || stale()
            ? undefined
            : [
                {
                  originSelectionRange: here(included.start, included.end),
                  targetUri: libraryUri(included.library, included.key),
                  targetRange: new vscode.Range(0, 0, 0, 0),
                },
              ];
        }

        const found = nameAt(where.source, where.line, column, { bare: where.bare, first: position.line - where.line });
        if (found === null) {
          return undefined;
        }
        const read = await definitionsAt(document, found.diagram, found.cursor, token);
        if (read === null || read === undefined) {
          return undefined;
        }
        report(document, { reasons: read.reasons, cut: false });

        const indentOf = (at: number): number => quoteWidth(document, found.diagram, at);
        const entry = definitionsOfName(read.macros, found, line);
        if (entry === null) {
          // No procedure, function, macro or variable has the name: an element the diagram declares may,
          // unless the line shows its words as text.
          const element = found.call || showsText(line) ? null : found.element;
          const called = element === null ? undefined : await calledIn(document, found.diagram, stale);
          if (element === null || called === undefined) {
            return undefined;
          }
          const links = elementsNamed(found.diagram, element.name, called).map((declared): vscode.LocationLink => {
            const indent = indentOf(declared.line);
            return {
              originSelectionRange: here(element.start, element.end),
              targetUri: document.uri,
              targetRange: new vscode.Range(declared.line, 0, declared.last, document.lineAt(declared.last).text.length),
              targetSelectionRange: new vscode.Range(
                declared.line,
                indent + declared.start,
                declared.line,
                indent + declared.end
              ),
            };
          });
          return links.length === 0 ? undefined : links;
        }
        if (entry.certainty === 'unresolved') {
          return undefined;
        }

        const placeOf = placesIn(document, found.diagram, read);
        const linkTo = async (macro: Macro): Promise<{ key: string; link: vscode.LocationLink } | null> => {
          const place = await placeOf(macro);
          return place === null
            ? null
            : {
                key: `${place.uri.toString()}#${String(place.line)}:${String(place.start)}`,
                link: {
                  originSelectionRange: here(found.start, found.end),
                  targetUri: place.uri,
                  targetRange: new vscode.Range(place.line, 0, place.last, place.length),
                  targetSelectionRange: new vscode.Range(place.line, place.start, place.line, place.end),
                },
              };
        };
        const linked = await Promise.all(entry.candidates.map(({ macro }) => linkTo(macro)));
        if (stale()) {
          return undefined;
        }
        // A definition read twice, as a file included again, is gone to once.
        const links = new Map<string, vscode.LocationLink>();
        for (const each of linked) {
          if (each !== null && !links.has(each.key)) {
            links.set(each.key, each.link);
          }
        }
        return links.size === 0 ? undefined : [...links.values()];
      };

      /**
       * Find All References, Go to References and Peek References at
       * `position` (src/language/find-references.ts): each place where Go to
       * Definition would go to what the name at the cursor stands for, or to
       * the definition whose name the cursor is on; with `includeDeclaration`,
       * that definition too. A procedure, function, macro or variable is
       * looked for in the diagram and in the local files its includes read,
       * each line of a file as the diagram first reads it; an element, which
       * a keyword or a call of a bundled library declares, in the diagram
       * alone. Other diagrams and the files of the bundled libraries
       * are not searched. A place where text that was not read may stand for
       * the name is not counted, which the Language Status and the output
       * tell, as they tell when the list stops at its limit.
       */
      const referenceLocations = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        context: vscode.ReferenceContext,
        token: vscode.CancellationToken
      ): Promise<vscode.Location[] | undefined> => {
        const version = document.version;
        const stale = (): boolean => token.isCancellationRequested || document.version !== version;
        const text = document.lineAt(position.line).text;
        const where = sourceAt(document, position, text);
        const found =
          where === null
            ? null
            : diagramLinesAt(where.source, where.line, { bare: where.bare, first: position.line - where.line });
        if (where === null || found === null) {
          return undefined;
        }
        if (pastAnalysisLimits(document.getText())) {
          report(document, { tooLarge: true });
          return undefined;
        }
        const { diagram } = found;
        const here = diagram.numbers.indexOf(found.cursor);
        const column = position.character - where.offset;
        const inDiagram = readDiagram(diagram);
        const subject = referenceSubject(inDiagram, here, column);
        if (subject === null) {
          return undefined;
        }
        const reading = await readingFor(document, stale);
        const whole = await diagramReading(diagram, reading.sources);
        if (stale() || whole.macros.status === 'cancelled') {
          return undefined;
        }
        const called = await calledElements(inDiagram, (line) => whole.at(line));
        if (called === null || stale()) {
          return undefined;
        }

        // What the cursor names: the definition whose name it is on, or what Go to Definition goes to from it.
        let goal: ReferenceGoal;
        if ('goal' in subject) {
          goal = subject.goal;
        } else {
          const macros = await whole.at(found.cursor);
          if (stale() || macros.status === 'cancelled') {
            return undefined;
          }
          const named = goalOfName(macros, subject.name, diagram, diagram.lines[here] ?? '', called);
          if (named === null) {
            // Nothing to look for, maybe as text that was not read defines it: why, as Go to Definition says.
            report(document, { reasons: reading.reasonsOf(whole.macros), cut: false });
            return undefined;
          }
          goal = named;
        }

        const locations = new Map<string, vscode.Location>();
        let cut = false;
        const add = (uri: vscode.Uri, line: number, start: number, end: number): void => {
          const key = `${uri.toString()}#${String(line)}:${String(start)}`;
          if (locations.has(key)) {
            return;
          }
          if (locations.size >= ANALYSIS_LIMITS.results) {
            cut = true;
            return;
          }
          locations.set(key, new vscode.Location(uri, new vscode.Range(line, start, line, end)));
        };
        const quote = (at: number): number => quoteWidth(document, diagram, at);
        // The definitions first, so that the limit leaves them in.
        if (context.includeDeclaration) {
          if ('element' in goal) {
            for (const { line, start, end } of elementsNamed(diagram, goal.element, called)) {
              const indent = quote(line);
              add(document.uri, line, indent + start, indent + end);
            }
          } else {
            const placeOf = placesIn(document, diagram, reading);
            for (const macro of goal.macros) {
              const place = await placeOf(macro);
              if (place !== null) {
                add(place.uri, place.line, place.start, place.end);
              }
            }
          }
        }

        // In the diagram, then in the local files its includes read (src/language/find-references.ts).
        const places = await referencesTo(goal, inDiagram, whole, reading.texts, stale, called);
        if (places === null) {
          return undefined;
        }
        const files = new Map<string, vscode.Uri>();
        for (const { file, line, start, end } of places) {
          if (file === null) {
            const indent = quote(line);
            add(document.uri, line, indent + start, indent + end);
            continue;
          }
          let uri = files.get(file);
          if (uri === undefined) {
            uri = vscode.Uri.file(reading.opened(file));
            files.set(file, uri);
          }
          add(uri, line, start, end);
        }
        if (stale()) {
          return undefined;
        }
        report(document, { reasons: reading.reasonsOf(whole.macros), cut: cut ? 'references' : false });
        return locations.size === 0 ? undefined : [...locations.values()];
      };

      /**
       * The hover at `position` (src/language/hover.ts): on a preprocessor
       * directive, the kind of a diagram after `@start`, a bundled theme or an
       * OpenIconic icon, built-in help; on the path of an include, the file
       * it reads, found as a drawing finds it, or why it reads none; on a
       * call or a variable, each definition it may stand for, with how sure
       * that is, as the completion describes it; on any other name that one
       * line of the diagram declares, with a keyword or by calling a bundled
       * library, that element: its keyword or the procedure called, the name
       * shown for an alias or the label the call gives, and the declaring
       * line; on a
       * style item or a skinparam the completion offers
       * (src/language/style.ts), its help. Nothing in a comment, on the
       * keywords of a diagram or the other skinparam and style names, nor on
       * a name nothing defines or more than one line declares, or on a word
       * of a line that shows its words as text.
       */
      const hoverAt = async (
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
      ): Promise<vscode.Hover | undefined> => {
        const version = document.version;
        const stale = (): boolean => token.isCancellationRequested || document.version !== version;
        const text = document.lineAt(position.line).text;
        const where = sourceAt(document, position, text);
        if (where === null || lineContext(where.source, where.line) === null) {
          return undefined;
        }
        const line = maskLeadingComment(text.slice(where.offset));
        const column = position.character - where.offset;
        const hover = (sections: readonly string[], start: number, end: number): vscode.Hover =>
          new vscode.Hover(
            sections.map(untrusted),
            new vscode.Range(position.line, where.offset + start, position.line, where.offset + end)
          );

        // The diagram the line lies in, which the preview draws alone: what
        // another diagram of the file defines does not reach it.
        const diagram = diagramAt(where.source, where.line, where.bare);
        const diagramText = (): string =>
          diagram === null ? '' : splitLines(where.source).slice(diagram.from, diagram.to).join('\n');

        let defined: ReadonlySet<string> | undefined;
        const builtin = builtinAt(line, column, completionData(), (name) =>
          asWritten(name, (defined ??= definedWords(diagramText())))
        );
        if (builtin !== null) {
          const help = helpFor(builtin, l10n);
          return help === null ? undefined : hover([helpMarkdown(help, l10n)], builtin.start, builtin.end);
        }

        // A diagram that reads a URL is not drawn at all.
        const remote = remoteReferenceIn(line);
        if (remote !== null && column >= remote.start && column <= remote.end) {
          const reason = l10n.t(
            'Loading files or themes from URLs (!include, !theme) is not supported. Use files in your workspace or bundled libraries and themes.'
          );
          return hover([escapeMarkdown(reason)], remote.start, remote.end);
        }

        const included = libraryIncludeAt(line, column);
        if (included !== null) {
          const declared = await libraries.declared(included.library, included.key).then(
            (read) => ({ read }),
            () => null
          );
          if (declared === null || stale()) {
            return undefined;
          }
          const written = line.slice(included.start, included.end);
          const said =
            declared.read === undefined
              ? l10n.t('{0} is not read. {1}', written, libraryNotBundled(written.slice(1, written.indexOf('/')), l10n))
              : declared.read === null
                ? l10n.t('{0} is not read. {1}', written, l10n.t('No bundled library has this file.'))
                : l10n.t(
                    'Reads {0}, bundled with this extension.',
                    libraryFile(included.library, included.key, libraries.fileName(included.library, included.key))
                  );
          return hover([escapeMarkdown(said)], included.start, included.end);
        }

        // A path taken as written is looked for as a drawing looks for it; any
        // other may hold a variable, whose definitions come first.
        const directive =
          diagram !== null && /^[ \t]*!(?:include|theme)/.test(line)
            ? includeDirectives(diagramText()).find(
                (found) => found.line === where.line - diagram.from && column >= found.start && column <= found.end
              )
            : undefined;
        if (directive?.literal === true) {
          const { session, root } = await openSession(document.uri, {
            includePaths: (uri) => includePathsOf(settings, uri),
          });
          const kind = /^[ \t]*!theme/.test(line) ? 'theme' : /^[ \t]*!includesub/.test(line) ? 'includesub' : 'include';
          const file = await session.load(directive.path, null, kind).catch(() => null);
          if (stale()) {
            return undefined;
          }
          const failure = session.failures.at(-1);
          const said =
            file !== null
              ? l10n.t('Reads {0}.', root === undefined ? basename(file.id) : relative(root, file.id).split(sep).join('/'))
              : l10n.t(
                  '{0} is not read. {1}',
                  directive.path,
                  failure === undefined
                    ? includeLabels(l10n).unreadable
                    : describeIncludeFailure(failure.reason, includeLabels(l10n), INCLUDE_EXTENSIONS, INCLUDE_LIMITS)
                );
          return hover([escapeMarkdown(said)], directive.start, directive.end);
        }

        const found = nameAt(where.source, where.line, column, { bare: where.bare, first: position.line - where.line });
        if (found !== null) {
          const read = await definitionsAt(document, found.diagram, found.cursor, token);
          if (read === undefined || stale()) {
            return undefined;
          }
          if (read !== null) {
            report(document, { reasons: read.reasons, cut: false });
            const entry = definitionsOfName(read.macros, found, line);
            if (entry !== null) {
              return hover(
                definitionSections(describeEntry(entry, read.labels), definitionsOf(entry, read.labels), l10n),
                found.start,
                found.end
              );
            }
            // No procedure, function, macro or variable has the name: the
            // element the diagram declares under it, where one line does,
            // unless the line shows its words as text, as a title does.
            const named = found.call || showsText(line) ? null : found.element;
            const called = named === null ? [] : await calledIn(document, found.diagram, stale);
            if (called === undefined) {
              return undefined;
            }
            const element = named === null ? null : elementDescribed(found.diagram, named.name, called);
            if (named !== null && element !== null) {
              return hover(
                elementSections(element, read.labels.line(read.labels.diagram, element.line + 1)),
                named.start,
                named.end
              );
            }
          }
        }

        // A style item or a skinparam the completion offers, where no definition is.
        const setting =
          directive === undefined && styleHelpIn(document)
            ? settingAt(where.source, where.line, column, where.bare, styleNamesOf())
            : null;
        const help = setting === null ? null : settingHelp(setting, line, styleNamesOf(), l10n);
        if (setting !== null && help !== null) {
          return hover([helpMarkdown(help, l10n)], setting.start, setting.end);
        }

        if (directive === undefined) {
          return undefined;
        }
        const reason = directive.inBody
          ? l10n.t('It is read when the procedure or function it is written in runs.')
          : l10n.t('Its path is put together when the diagram is drawn.');
        return hover(
          [escapeMarkdown(l10n.t('{0} is not looked up here. {1}', directive.path, reason))],
          directive.start,
          directive.end
        );
      };

      registrations.own(
        vscode.languages.registerCompletionItemProvider(
          [{ language: 'markdown' }, { language: 'plantuml' }],
          { provideCompletionItems: provide },
          '@',
          '!',
          '&',
          ' ',
          '$'
        )
      );
      registrations.own(
        vscode.languages.registerSignatureHelpProvider(
          [{ language: 'markdown' }, { language: 'plantuml' }],
          { provideSignatureHelp: hints },
          { triggerCharacters: ['(', ','], retriggerCharacters: [')'] }
        )
      );
      registrations.own(
        vscode.languages.registerDefinitionProvider([{ language: 'markdown' }, { language: 'plantuml' }], {
          provideDefinition: definitionLinks,
        })
      );
      registrations.own(
        vscode.languages.registerReferenceProvider([{ language: 'markdown' }, { language: 'plantuml' }], {
          provideReferences: referenceLocations,
        })
      );
      registrations.own(
        vscode.languages.registerHoverProvider([{ language: 'markdown' }, { language: 'plantuml' }], {
          provideHover: hoverAt,
        })
      );
      // The files of the bundled libraries, as Go to Definition opens them:
      // read-only, as the extension bundles them.
      registrations.own(
        vscode.workspace.registerTextDocumentContentProvider(LIBRARY_SCHEME, {
          provideTextDocumentContent: async (uri) => {
            const file = libraryOfPath(uri.path);
            return file === null ? undefined : ((await libraryText(stdlib, file.library, file.key)) ?? undefined);
          },
        })
      );
      return undefined;
    },
  });
}
