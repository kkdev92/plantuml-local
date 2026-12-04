/** Words more than one feature says, in the display language. */

import { errorMessage, libraryNotBundled } from '../core/messages';
import type { ProblemLabels } from '../diagnostics/problems';
import type { IncludeLabels } from '../includes/describe';
import type { L10n } from './settings';

/** Why a local include failed, in the user's language. */
export function includeLabels(l10n: L10n): IncludeLabels {
  return {
    untrusted: l10n.t('Local includes are unavailable in Restricted Mode. Trust this workspace to include files.'),
    untitled: l10n.t('Save this document before including local files so their paths can be resolved.'),
    notOnDisk: l10n.t('Local includes require a document saved on disk. Virtual documents are not supported.'),
    outsideWorkspace: l10n.t(
      "Open the folder containing this document as a workspace. Included files must be within that workspace folder."
    ),
    settingNotAList: l10n.t('Set plantumlLocal.includePaths to an array of folder paths, for example: ["includes", "styles"].'),
    settingTooMany: (count, most) =>
      l10n.t('plantumlLocal.includePaths has {0} entries. Reduce the list to {1} folders or fewer.', String(count), String(most)),
    settingRefused: (folder) =>
      l10n.t('Invalid include folder: {0}. In plantumlLocal.includePaths, use paths relative to the workspace folder that stay within it.', folder),
    notRelative: l10n.t(
      'Use a path relative to the file containing this directive. Absolute paths, drive letters, network shares, URLs, and ~ are not supported.'
    ),
    badName: l10n.t(
      'Invalid file name. Use a non-empty name without reserved device names, colons, control characters, or a trailing dot or space.'
    ),
    versionControl: l10n.t('Files inside .git, .hg, or .svn folders cannot be included.'),
    extension: (extensions) => l10n.t('Only files with these extensions can be included: {0}.', extensions),
    outside: l10n.t('The path is outside the document\'s workspace folder. Move the file into that folder or correct the path.'),
    missing: l10n.t('File not found. Check the path relative to the file containing this directive.'),
    missingAnywhere: l10n.t(
      'File not found relative to the file containing this directive or in the plantumlLocal.includePaths folders.'
    ),
    link: l10n.t('Files accessed through symbolic links or junctions cannot be included. Use a path within the workspace folder that does not pass through either.'),
    notAFile: l10n.t('The path does not point to a regular file.'),
    encoding: l10n.t('The file is not UTF-8 text. Save it with UTF-8 encoding.'),
    nul: l10n.t('The file contains a NUL character and cannot be included as text.'),
    unreadable: l10n.t('Could not read the file. Check that it exists and that you have permission to read it.'),
    tooDeep: (most) => l10n.t('Includes are nested more than {0} levels deep. Reduce the nesting or check for files that include each other.', String(most)),
    tooMany: (most) => l10n.t('This diagram includes more than {0} files. Reduce the number of included files.', String(most)),
    tooLarge: (mebibytes) => l10n.t('The included files exceed the {0} MiB total size limit. Reduce their size or include fewer files.', String(mebibytes)),
  };
}

/**
 * What is said of a diagram's source wherever it is checked: in the Markdown
 * preview, in the preview of a PlantUML file and in the Problems panel.
 */
export function sourceLabels(
  l10n: L10n
): Pick<ProblemLabels, 'errorMessage' | 'remoteReference' | 'emojiUnavailable' | 'formula' | 'embeddedDiagram' | 'image'> {
  return {
    errorMessage: (message) => errorMessage(message, l10n),
    remoteReference: l10n.t('Loading files or themes from URLs (!include, !theme) is not supported. Use files in your workspace or bundled libraries and themes.'),
    emojiUnavailable: l10n.t('Emoji syntax (<:name:>) is not supported because emoji images are not included with this extension.'),
    formula: (tag) => l10n.t('The bundled engine does not draw {0} formulas; the formula is left out of the diagram.', tag),
    embeddedDiagram: l10n.t('The bundled engine does not draw a diagram embedded with {{ … }}; it is left out of the diagram.'),
    image: l10n.t('The bundled engine draws only images written inline as PNG (data:image/png;base64,…); any other image is drawn as placeholder text.'),
  };
}

/** What is said of a code block that is not one whole diagram, in the Markdown preview and in the Problems panel. */
export function blockLabels(l10n: L10n): Pick<ProblemLabels, 'severalDiagrams' | 'pages' | 'missingEnd' | 'beforeStart'> {
  return {
    severalDiagrams: l10n.t(
      'Each PlantUML code block can contain only one diagram. Move each diagram into a separate code block.'
    ),
    pages: l10n.t(
      'Multi-page diagrams (newpage) are not supported. Split the pages into separate diagrams, each in its own code block.'
    ),
    missingEnd: (end) =>
      l10n.t('The closing {0} line is missing. It has been added for rendering; the source is unchanged.', end),
    beforeStart: (start) => l10n.t('Lines before {0} are ignored when rendering this diagram.', start),
  };
}

/** What the Problems panel says of the problems of a diagram, in the user's language. */
export function problemLabels(l10n: L10n): ProblemLabels {
  return {
    ...sourceLabels(l10n),
    ...blockLabels(l10n),
    themeFrom: l10n.t('Use a bundled theme or a theme file in your workspace.'),
    libraryNotBundled: (library) => libraryNotBundled(library, l10n),
  };
}

/** The reason given for a diagram the engine drew as an error. */
export function engineErrorMessage(
  l10n: L10n,
  message: string,
  line: number | null
): string {
  return line === null
    ? l10n.t('PlantUML error: {0}', errorMessage(message, l10n))
    : l10n.t('PlantUML error on line {0}: {1}', String(line), errorMessage(message, l10n));
}
