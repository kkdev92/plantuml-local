import { describe, expect, it } from 'vitest';

import { asWritten, forEngine, isCutShort, pathAsWritten } from '../../src/render/no-break-spaces';

const NBSP = String.fromCharCode(0xa0);
const IDEOGRAPHIC_SPACE = String.fromCharCode(0x3000);

describe('forEngine', () => {
  it.each([
    '',
    '@startuml\r\nAlice -> Bob : two  spaces\r\n\r\n@enduml',
    'title 注文の流れ\n\tclass 明細\r利用者 --> 注文',
    `Alice -> Bob : ${IDEOGRAPHIC_SPACE}full${String.fromCharCode(0x202f)}width${String.fromCharCode(0x2007)}`,
    // Written as an escape: shown as it is in a <code> block or a regex diagram.
    'note right: one<U+00A0>two&#160;three%chr(160)four',
    '!include my part.puml\n!theme my theme from my folder',
  ])('gives the engine %j as it is, with no such space in it', (text) => {
    expect(forEngine(text)).toBe(text);
  });

  it.each([
    `Alice -> Bob : one${NBSP}two`,
    `${NBSP}${NBSP}Alice${NBSP}->${NBSP}Bob${NBSP}:${NBSP}${NBSP}indented${NBSP}`,
    `title 注文${NBSP}の流れ\r\nclass "明細${NBSP}行" as A\n\r\nA --> B : 😀${NBSP}x\rA --> C${NBSP}\r\n`,
    `note right\n${NBSP}\n${NBSP}* item\nend note`,
    `' a${NBSP}comment\n/' over${NBSP}two\nlines${NBSP}'/`,
    // Words like those of a line that names a file.
    `Alice -> Bob : !include my${NBSP}part.puml`,
    `!$file = "my${NBSP}part.puml"\n$include("my${NBSP}part.puml")\n' !include my${NBSP}part.puml`,
    `!includes my${NBSP}part.puml`,
  ])('gives a space for each in %j, on the same lines and columns', (text) => {
    expect(forEngine(text)).toBe(text.replaceAll(NBSP, ' '));
  });

  // `~` stands for a no-break space here, `_` for one the engine is to read as white space.
  it.each([
    '!include my~part.puml',
    '\t!include_once  my~~big part.puml',
    '!include_many my~part.puml!2',
    '_!include my~folder/my~part.puml_',
    '!includesub my~part.puml!PART',
    '!includeurl my~part.puml',
    '!include "my~part.puml"',
    // Read as part of the name.
    '!include~part.puml',
    '!theme my~theme from my~folder_',
    '!theme my~theme',
    // The engine takes these comments out, and white space before one that ends the line.
    "/' a_note '/ !include my~part.puml",
    "!include my~part.puml_/' a_note '/_",
    '!include $folder/my~part.puml',
    '!include_',
  ])('keeps the one in the name of a file apart from a space: %s', (written) => {
    const read = written.replace(/_(?!once|many)/g, ' ');
    const lines = (line: string): string => `Alice -> Bob : one two\r\n${line}\r\nBob -> Alice`;
    const spaces = (text: string): number[] => [...text].flatMap((char, at) => (char === ' ' ? [at] : []));

    const given = forEngine(lines(written.replace(/~|_(?!once|many)/g, NBSP)));

    expect(given).not.toContain(NBSP);
    // Not a space in the name, or the engine would ask for another file.
    expect(spaces(given)).toEqual(spaces(lines(read)));
    expect(asWritten(given)).toBe(lines(read.replaceAll('~', NBSP)));
  });
});

describe('pathAsWritten', () => {
  const asked = (line: string): string => forEngine(line).slice('!include '.length);

  it('gives the name an include line writes back its spaces, whatever the texts hold', () => {
    const texts = [`title my part.puml\n!include my${NBSP}part.puml`];
    expect(pathAsWritten(asked(`!include my${NBSP}part.puml`), texts)).toBe(`my${NBSP}part.puml`);
    expect(pathAsWritten('my part.puml', texts)).toBe('my part.puml');
    expect(pathAsWritten('part.puml', texts)).toBe('part.puml');
  });

  it.each([
    [[`!$file = "my${NBSP}part.puml"\n!include $file`], 'my part.puml', `my${NBSP}part.puml`],
    [[`!$folder = "my${NBSP}parts"\n!include $folder/x.puml`], 'my parts/x.puml', `my${NBSP}parts/x.puml`],
    [[`!define NAME a${NBSP}b c.puml`], 'a b c.puml', `a${NBSP}b c.puml`],
    // Of a file the diagram includes.
    [['!include defs.iuml', `$include("parts/my${NBSP}part.puml")`], 'parts/my part.puml', `parts/my${NBSP}part.puml`],
    // Written with a space too: that is the one asked for, as far as can be told.
    [[`title my${NBSP}parts\n!$folder = "my parts"`], 'my parts/x.puml', 'my parts/x.puml'],
    [[`Alice -> Bob : one${NBSP}two`], 'my parts/x.puml', 'my parts/x.puml'],
    [[], 'my parts/x.puml', 'my parts/x.puml'],
  ])('finds how the texts write a name put together from a value: %j', (texts, path, written) => {
    expect(pathAsWritten(path, texts)).toBe(written);
  });
});

describe('isCutShort', () => {
  it('tells the drawing the worker stopped reading from one that shows those words', () => {
    const error = '<parsererror xmlns="http://www.w3.org/1999/xhtml" style="display: block;">error on line 1</parsererror>';
    expect(isCutShort(`<svg xmlns="http://www.w3.org/2000/svg">${error}<text>one</text></svg>`)).toBe(true);
    expect(isCutShort('<svg xmlns="http://www.w3.org/2000/svg"><text>&lt;parsererror xmlns=&amp;nbsp;</text></svg>')).toBe(false);
    expect(isCutShort('')).toBe(false);
  });
});
