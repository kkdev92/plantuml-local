/** The line ends of a document as VS Code has them, which its file need not. */

/**
 * `text`, read from a file, with the line ends VS Code gives it when it
 * opens the file: where there are several kinds, all of them the kind most
 * lines have, a CR on its own counting towards CRLF. A text with LF alone,
 * or CRLF alone, is as it was.
 */
export function withOneLineEnd(text: string): string {
  let cr = 0;
  let lf = 0;
  let crlf = 0;
  for (const [end] of text.matchAll(/\r\n?|\n/g)) {
    if (end === '\n') {
      lf += 1;
    } else if (end === '\r') {
      cr += 1;
    } else {
      crlf += 1;
    }
  }
  const [end, others] = cr + crlf > lf ? ['\r\n', cr + lf] : ['\n', cr + crlf];
  return others === 0 ? text : text.replace(/\r\n?|\n/g, end);
}
