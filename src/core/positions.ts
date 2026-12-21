/**
 * Where a line of a diagram's source is in its document. A Markdown block's
 * source has the block's container — the quote markers and indentation of
 * the quote or list item it is in — taken off each line, so a column of the
 * source lies that much further right in the document. This can vary
 * between lines, even within a single block quote.
 * The diagnostics, the colours and anything else that points into a block
 * convert through here, so they agree.
 */

/** The document line of line `index` of a block's source, which starts on `sourceLine`. */
export function documentLineOf(sourceLine: number, index: number): number {
  return sourceLine + index;
}

/**
 * The document column of `column` of a source line whose document line is
 * `documentLine`, inside a block whose container is `container`. Align
 * the text from the right: Markdown strips indentation and optional
 * spaces after quote markers, and the renderer trims the block's edges.
 * A tab can also expand to several leading spaces in the parsed source.
 */
export function documentColumnOf(documentLine: string, container: string, column: number, sourceLine?: string): number {
  if (sourceLine !== undefined) {
    const written = documentLine.trimEnd();
    const source = sourceLine.trimEnd();
    const body = source.trimStart();
    if (body !== '' && written.endsWith(body)) {
      // An expanded tab can put the calculated start inside a quote
      // marker. Keep the start past all the markers on this line.
      const prefix = written.slice(0, written.length - body.length);
      return Math.max(prefix.trimEnd().length, written.length - source.length + column);
    }
  }
  return (documentLine.startsWith(container) ? container.length : 0) + column;
}
