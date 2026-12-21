/**
 * Splits text into lines the way the editor counts them: a line ends at
 * CR LF, at LF, or at a lone CR.
 *
 * Text that comes from an open document never holds a lone CR, as VS Code
 * settles on one line ending when it opens a file. Text read from disk can:
 * a file the folder export reads without opening it, a file an include
 * pulls in, a theme read from a folder. Splitting those the same way keeps
 * the extension's line numbers equal to the ones the editor would show for
 * the file, and keeps a diagram per start line where the engine, which also
 * reads a lone CR as a line break, would see one.
 */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** Blank a closed leading comment before a command without changing the
 * UTF-16 columns used by editor features. A whole comment stays intact
 * for readers that track multi-line comments. */
export function maskLeadingComment(line: string): string {
  if (!line.trimStart().startsWith("/'") || line.trimEnd().endsWith("'/")) {
    return line;
  }
  const close = line.indexOf("'/");
  return close < 0 ? line : ' '.repeat(close + 2) + line.slice(close + 2);
}

/** Visit only the lines the preprocessor reads, keeping original indices. */
export function* codeLines(source: string): IterableIterator<[number, string]> {
  let comment = false;
  for (const [index, raw] of splitLines(source).entries()) {
    const line: string = comment ? raw : maskLeadingComment(raw);
    const trimmed = line.trim();
    if (comment || trimmed.startsWith("/'")) {
      comment = !trimmed.endsWith("'/");
    } else if (!trimmed.startsWith("'")) {
      yield [index, line];
    }
  }
}

/**
 * The line break that ends each line of `text`, line by line as
 * {@link splitLines} splits it: CR LF, LF or CR, and none for the last.
 */
export function lineBreaks(text: string): string[] {
  return [...text.matchAll(/\r\n|\r|\n/g)].map(([found]) => found).concat('');
}
