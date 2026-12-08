import { BUNDLED_LIBRARIES, bundledLibrary } from '../core/libraries';
import { libraryPathOf } from './directives';

/**
 * The path of an include of a bundled library, as it is being written, and
 * the names it can go on with: `<`, then a library, then the folders and
 * files of that library, as upstream names them.
 *
 * The engine reads a library's file after `!include`, `!include_once` and
 * `!include_many`, not after `!includesub`, by the path between `<` and
 * `>`: the library, a slash, and the file without its extension, in any
 * case. A space in the path, or the extension, names no file. A path
 * holding `$` or `%` is put together when the diagram is drawn, and is not
 * read here.
 *
 * Columns count from 0. Like the completion, this has no dependency on the
 * `vscode` module.
 */

/** The path of a library on an include line, around a column of it. */
export interface LibraryPath {
  /** Columns of the path in its line: from after the `<` up to the `>`, or to where what is written of it ends. */
  start: number;
  end: number;
  /** The path from its start up to the column. */
  typed: string;
  /** Whether a `>` closes the path. */
  closed: boolean;
}

/**
 * The path of a library the include on `line` names, when `column` is in
 * it; null on any other line, at any other column, and for a path the
 * engine works out.
 */
export function libraryPathAt(line: string, column: number): LibraryPath | null {
  const found = libraryPathOf(line);
  if (found === null || column < found.start || column > found.end || /[$%]/.test(found.path)) {
    return null;
  }
  return { start: found.start, end: found.end, typed: found.path.slice(0, column - found.start), closed: found.closed };
}

/** A name a library's path can go on with. */
export interface LibraryEntry {
  name: string;
  /** Whether more of the path follows it: a library, or a folder of one. */
  folder: boolean;
}

/**
 * What the path of a library can go on with after `typed`, which is empty
 * or ends with a slash: the bundled libraries, as diagrams write them, or
 * the folders and files of the one named, each once and in the order
 * `fileNames` lists the files, by the paths upstream gives them, without
 * their extension. A library and a folder are found in any case, as the
 * engine finds them. Nothing for a library that is not bundled, or a folder
 * it does not have.
 */
export async function libraryEntries(
  typed: string,
  fileNames: (library: string) => Promise<readonly string[]>
): Promise<LibraryEntry[]> {
  const slash = typed.indexOf('/');
  if (slash === -1) {
    return BUNDLED_LIBRARIES.map(({ label }) => ({ name: label, folder: true }));
  }
  const library = bundledLibrary(typed.slice(0, slash));
  if (library === undefined) {
    return [];
  }
  const folder = typed.slice(slash + 1).toLowerCase();
  const entries = new Map<string, LibraryEntry>();
  for (const file of await fileNames(library.name)) {
    if (!file.toLowerCase().startsWith(folder)) {
      continue;
    }
    const rest = file.slice(folder.length);
    const next = rest.indexOf('/');
    const name = next === -1 ? rest : rest.slice(0, next);
    const key = `${name}${next === -1 ? '' : '/'}`;
    if (name !== '' && !entries.has(key)) {
      entries.set(key, { name, folder: next !== -1 });
    }
  }
  return [...entries.values()];
}
