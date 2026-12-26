import { dirname, sep } from 'node:path';

/**
 * Which folders to watch for the files that diagrams with local includes
 * read, so that such a diagram can be drawn again when one of them changes.
 *
 * Each render with a local include leaves the paths it looked at: the files
 * it read, and the places it looked first and found nothing, where a file
 * created later would be read instead. Their folders are watched one level
 * deep, the {@link MAX_REMEMBERED} a render looked in last. Folders are
 * counted, not renders: a diagram being edited is a new one at each pause,
 * and would have the folders of the others forgotten.
 */

/** How many folders are watched for what includes read, and how many drawings are kept (src/includes/drawings.ts). */
export const MAX_REMEMBERED = 256;

/**
 * A path as it is compared with the paths of file events. Windows and macOS
 * compare paths without regard to case, and so does VS Code when it matches
 * their events, so their paths are compared in lower case. On a volume that
 * does tell case apart, that can only draw a diagram once too often.
 */
export function pathKey(path: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' || platform === 'darwin' ? path.toLowerCase() : path;
}

/** `folder` as what everything in it starts with. */
const inside = (folder: string): string => (folder.endsWith(sep) ? folder : folder + sep);

export class DependencyFolders {
  /** The folders to watch, the one a render looked in longest ago first. */
  private readonly recent = new Set<string>();

  constructor(private readonly most: number = MAX_REMEMBERED) {}

  /** The folders to watch now. */
  get folders(): ReadonlySet<string> {
    return this.recent;
  }

  /** Whether a render looked for a file in `folder`. */
  has(folder: string): boolean {
    return this.recent.has(folder);
  }

  /** Whether `path` is a folder a render looked in, or one above it: with it, the files it read come and go. */
  holds(path: string): boolean {
    const within = inside(path);
    return this.recent.has(path) || [...this.recent].some((folder) => folder.startsWith(within));
  }

  /** Remembers that a render looked at `paths` (path keys): whether the folders to watch are others now. */
  remember(paths: Iterable<string>): boolean {
    const before = this.recent.size;
    let changed = false;
    for (const folder of new Set([...paths].map((path) => dirname(path)))) {
      changed = !this.recent.delete(folder) || changed;
      this.recent.add(folder);
    }
    for (const folder of this.recent) {
      if (this.recent.size <= this.most) {
        break;
      }
      this.recent.delete(folder);
    }
    return changed || this.recent.size !== before;
  }

  /** Forgets every folder. */
  clear(): void {
    this.recent.clear();
  }
}

/**
 * The folders above `folder`, up to the one of `roots` it is in, that one
 * included: the workspace folders, as path keys. None for a folder in none
 * of them.
 */
export function foldersAbove(folder: string, roots: readonly string[]): string[] {
  const root = roots.find((candidate) => folder.startsWith(inside(candidate)));
  const above: string[] = [];
  let at = folder;
  while (root !== undefined && at.length > root.length && dirname(at) !== at) {
    at = dirname(at);
    above.push(at);
  }
  return above;
}

/** The key, among changes, of a folder that was created or deleted: it stands for everything in it. */
export function folderKey(folder: string): string {
  return inside(folder);
}

/**
 * Whether `changes` (path key → saved) touch `paths`: 'saved' if one of them
 * was saved or changed on disk, or is in a folder that was
 * ({@link folderKey}).
 */
export function changeTo(
  paths: Iterable<string>,
  changes: ReadonlyMap<string, boolean>
): 'none' | 'edited' | 'saved' {
  const folders = [...changes.keys()].filter((path) => path.endsWith(sep));
  let found: 'none' | 'edited' | 'saved' = 'none';
  for (const path of paths) {
    const saved = changes.get(path);
    if (saved === true || folders.some((folder) => path.startsWith(folder))) {
      return 'saved';
    }
    if (saved === false) {
      found = 'edited';
    }
  }
  return found;
}
