/**
 * The PlantUML standard libraries bundled with the extension, which
 * scripts/generate-stdlib.mjs writes to assets/stdlib/. The worker serves
 * these and no other; what the Problems panel and the preview say about a
 * library comes from the same table.
 */
export interface BundledLibrary {
  /** The name the engine looks the library up by: lower-cased. */
  readonly name: string;
  /** The name as diagrams and messages write it. */
  readonly label: string;
  /**
   * The files bundled, as an include names them, when only some of the
   * library's files are; absent when all of them are.
   */
  readonly files?: readonly string[];
  /**
   * Whether its colours are made for a white page, the same in either
   * palette: a diagram that includes it is then drawn in the light palette
   * unless it picks a theme made for a dark page (src/render/palette.ts).
   * Measured for each library, in the dark palette.
   */
  readonly forWhitePage: boolean;
}

export const BUNDLED_LIBRARIES: readonly BundledLibrary[] = [
  { name: 'azure', label: 'azure', forWhitePage: true },
  {
    name: 'c4',
    label: 'C4',
    files: ['C4', 'C4_Context', 'C4_Container', 'C4_Component', 'C4_Dynamic', 'C4_Deployment', 'C4_Sequence'],
    forWhitePage: true,
  },
];

/** The bundled library an include names, in whatever case; undefined for one that is not bundled. */
export function bundledLibrary(name: string): BundledLibrary | undefined {
  const lowered = name.toLowerCase();
  return BUNDLED_LIBRARIES.find((library) => library.name === lowered);
}

/**
 * How file `key` of `library` is named: the library as diagrams write it,
 * and the file by `name`, its path as upstream writes it, when that is
 * known; else as the library lists it, or by its key.
 */
export function libraryFileName(library: string, key: string, name?: string): { label: string; file: string } {
  const bundled = bundledLibrary(library);
  return {
    label: bundled?.label ?? library,
    file: name ?? bundled?.files?.find((listed) => listed.toLowerCase() === key) ?? key,
  };
}
