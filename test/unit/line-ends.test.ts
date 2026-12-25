import { describe, expect, it } from 'vitest';

import { withOneLineEnd } from '../../src/document/line-ends';

describe('withOneLineEnd', () => {
  it.each(['', 'one line', 'a\nb\n', '\n\n', 'a\r\nb\r\n', '\r\n'])('leaves a text with one kind of line end as it is: %j', (text) => {
    expect(withOneLineEnd(text)).toBe(text);
  });

  it('gives a text with several kinds the one most of its lines have, as VS Code does when it opens a file', () => {
    expect(withOneLineEnd('a\r\nb\nc\r\nd')).toBe('a\r\nb\r\nc\r\nd');
    expect(withOneLineEnd('a\nb\r\nc\nd')).toBe('a\nb\nc\nd');
    // As many of each: LF.
    expect(withOneLineEnd('a\r\nb\nc')).toBe('a\nb\nc');
  });

  it('takes a CR on its own for an end that counts towards CRLF', () => {
    expect(withOneLineEnd('a\rb\rc')).toBe('a\r\nb\r\nc');
    expect(withOneLineEnd('a\rb\r\nc\nd')).toBe('a\r\nb\r\nc\r\nd');
    expect(withOneLineEnd('a\rb\nc\nd')).toBe('a\nb\nc\nd');
  });
});
