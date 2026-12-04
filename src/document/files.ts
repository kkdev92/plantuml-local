/**
 * Which files hold diagrams, told by name, and which folders a search for
 * them skips. The export of a folder (src/export/folder.ts) and Go to
 * Symbol in Workspace (src/language/workspace-symbols.ts) walk a folder by
 * the same names.
 */

/** The folders a walk skips. */
export const SKIPPED = new Set(['.git', '.hg', '.svn', 'node_modules', 'dist', 'build']);
/** The extensions VS Code opens as Markdown. */
export const MARKDOWN = /\.(?:md|mkd|mkdn|mdwn|mdown|markdown|markdn|mdtxt|mdtext|litcoffee|ron|ronn|workbook)$/i;
/** The extensions this extension opens as PlantUML. */
export const PLANTUML = /\.(?:puml|plantuml|pu|iuml|wsd)$/i;
