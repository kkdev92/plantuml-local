/** The Diagram Dependencies view: the files each diagram of the active document includes. */

import {
  Localization,
  serviceToken,
  type ModuleBuilder,
  type OperationContext,
  type ServiceToken,
} from '@kkdev92/vscode-ext-kit';
import * as vscode from 'vscode';

import { CONFIG } from '../core/constants';
import { plainText } from '../core/messages';
import { hasStartLine } from '../core/shape';
import { checkSource, type ProblemLabels } from '../diagnostics/problems';
import { DependencyView, type ViewDiagram } from '../includes/dependency-view';
import { GoToIncludeLine, OpenDependency, Settings, ShowDependencies } from './contracts';
import { diagramsOf, isDiagramFile } from './documents';
import { Declarations, Drawings, IncludeWatch, Palettes, Renders, Viewers, type ViewerSet } from './services';
import { includePathsOf, isDark, type L10n } from './settings';
import { problemLabels } from './words';

/** The Diagram Dependencies view. An object with `dispose`, so the container removes it. */
const Dependencies: ServiceToken<DependencyView> = serviceToken<DependencyView>('plantuml.dependencies');

/**
 * The diagrams of `document` as the Problems panel checks them, for the
 * Diagram Dependencies view: none in a document it does not check, and in a
 * PlantUML file none without a start line unless `viewers` shows the file.
 */
function viewDiagrams(document: vscode.TextDocument, labels: ProblemLabels, viewers: ViewerSet, l10n: L10n): ViewDiagram[] {
  if (!isDiagramFile(document)) {
    return [];
  }
  return diagramsOf(document, document.getText())
    .filter((block) => document.languageId !== 'plantuml' || viewers.shows(document.uri) || hasStartLine(block.source))
    .map((block): ViewDiagram => {
      const check = checkSource(block, labels);
      const refused = check.problems.find((problem) => problem.severity === 'error')?.message;
      return {
        name: block.name,
        text: block.source,
        sourceLine: block.sourceLine,
        openLine: block.openLine,
        closeLine: block.closeLine,
        startLine: check.startLine,
        render: check.render ?? { notDrawn: refused ?? l10n.t('There is no PlantUML code to render.') },
      };
    });
}

/** Declares the view, what keeps it current, and its commands. */
export function registerDependencies(module: ModuleBuilder): void {
  module.services.singleton(Dependencies, {
    inject: {
      drawings: Drawings,
      renders: Renders,
      palettes: Palettes,
      settings: Settings.token,
      l10n: Localization,
      viewers: Viewers,
      libraries: Declarations,
    },
    create: ({ drawings, renders, palettes, settings, l10n, viewers, libraries }) => {
      const labels = problemLabels(l10n);
      return new DependencyView({
        records: drawings,
        includePaths: (document: vscode.Uri): unknown => includePathsOf(settings, document),
        diagrams: (document: vscode.TextDocument): ViewDiagram[] => viewDiagrams(document, labels, viewers, l10n),
        // As the Problems panel draws it, so that the drawing can be shared.
        draw: async (source: string, document: vscode.Uri): Promise<unknown> =>
          renders(source, await palettes.resolve(source, isDark(settings.read().values[CONFIG.THEME])), document.toString()),
        // Named as Go to Definition names the files it opens.
        libraryFile: (library: string, key: string): string | undefined => libraries.fileName(library, key),
        readLibrary: (library: string): Promise<unknown> => libraries.readNames(library),
        l10n,
      });
    },
  });

  module.raw.register({
    id: 'plantuml.dependencies',
    inject: { drawings: Drawings, watch: IncludeWatch, view: Dependencies },
    bind: ({ registrations }, { drawings, watch }): undefined => {
      // The view is made as the extension starts, so that VS Code finds it
      // whenever it is shown. What it lists goes out of date as the files
      // drawn change, and away as their documents close.
      registrations.own(
        watch.onDidChange((changes) => {
          drawings.changed(changes);
        })
      );
      registrations.own(
        vscode.workspace.onDidCloseTextDocument((document) => {
          drawings.forget(document.uri.toString());
        })
      );
      return undefined;
    },
  });

  module.commands.handle(ShowDependencies, {
    inject: { view: Dependencies },
    execute: async (_context: OperationContext, _args, { view }): Promise<void> => {
      await view.show();
    },
  });

  module.commands.handle(OpenDependency, {
    inject: { view: Dependencies },
    execute: async (context: OperationContext, args, { view }): Promise<void> => {
      const said = await view.open(args[0]);
      if (said !== undefined) {
        void context.notify.info(plainText(said));
      }
    },
  });

  module.commands.handle(GoToIncludeLine, {
    inject: { view: Dependencies },
    execute: async (context: OperationContext, args, { view }): Promise<void> => {
      const said = await view.goToInclude(args[0]);
      if (said !== undefined) {
        void context.notify.info(plainText(said));
      }
    },
  });
}
