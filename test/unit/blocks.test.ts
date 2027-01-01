import { describe, expect, it } from 'vitest';

import { blockAtLine, findFileDiagrams, findPlantUmlBlocks, isValidBlockName, opensBlockAt } from '../../src/document/blocks';

const md = (...lines: string[]): string => lines.join('\n');

/** How long a text takes to read, in milliseconds, with a diagram after it that has to be found. */
const readingTime = (text: string): number => {
  const started = performance.now();
  const blocks = findPlantUmlBlocks(md(text, '', '```plantuml after', '@startuml', '@enduml', '```'));
  expect(blocks.map((b) => b.name)).toEqual(['after']);
  return performance.now() - started;
};

/** 40,500 references, named by a letter and a number: 180 numbers counting up, then a gap of 920, over and over. */
const references = (letter: string): string =>
  md(...Array.from({ length: 225 * 180 }, (_, i) => `[${letter}${1100 * Math.ceil((i + 1) / 180) - (i % 180)}]: a`));

/**
 * The time of plain work: references named by words, which every version of
 * the parser reads in a straight line. The limits on crafted documents are so
 * many times this, not milliseconds: the same runner takes five times as long
 * on one day as on another.
 */
const plainTime = (): number => readingTime(references('a'));

describe('findPlantUmlBlocks', () => {
  it('finds a plain block and strips the fences', () => {
    const blocks = findPlantUmlBlocks(
      md('# Title', '', '```plantuml', '@startuml', 'A -> B', '@enduml', '```', '', 'after')
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.source).toBe('@startuml\nA -> B\n@enduml');
    expect(blocks[0]?.name).toBeNull();
    expect(blocks[0]?.openLine).toBe(2);
    expect(blocks[0]?.closeLine).toBe(6);
  });

  it('reads the name from the info string', () => {
    const blocks = findPlantUmlBlocks(md('```plantuml orders-api', '@startuml', '@enduml', '```'));
    expect(blocks[0]?.name).toBe('orders-api');
  });

  it('ignores anything after the name', () => {
    const blocks = findPlantUmlBlocks(md('```plantuml orders  extra stuff', 'x', '```'));
    expect(blocks[0]?.name).toBe('orders');
  });

  it('skips fences in other languages', () => {
    const blocks = findPlantUmlBlocks(
      md('```js', 'const a = 1;', '```', '', '```plantuml', 'x', '```')
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.source).toBe('x');
  });

  it('does not mistake a plantuml example inside another fence for a diagram', () => {
    // A README showing the syntax must not export the example.
    const blocks = findPlantUmlBlocks(
      md('````markdown', '```plantuml', '@startuml', '@enduml', '```', '````')
    );
    expect(blocks).toHaveLength(0);
  });

  it('handles a longer fence closing only on an equal or longer one', () => {
    const blocks = findPlantUmlBlocks(md('````plantuml', '```', 'still inside', '````'));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.source).toBe('```\nstill inside');
  });

  it('handles tilde fences', () => {
    const blocks = findPlantUmlBlocks(md('~~~plantuml', '@startuml', '~~~'));
    expect(blocks[0]?.source).toBe('@startuml');
  });

  it('does not close a tilde fence on backticks', () => {
    const blocks = findPlantUmlBlocks(md('~~~plantuml', '```', 'inside', '~~~'));
    expect(blocks[0]?.source).toBe('```\ninside');
  });

  it('accepts an indented fence and de-indents the content', () => {
    // Fences inside a list item are indented.
    const blocks = findPlantUmlBlocks(md('  ```plantuml', '  @startuml', '  A -> B', '  ```'));
    expect(blocks[0]?.source).toBe('@startuml\nA -> B');
  });

  it.each(['    ~~~', '\t~~~', '> ~~~'])('keeps %s as content when the parser has not closed the fence', (last) => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = ['~~~plantuml open', 'A -> B', last].join(eol);
      expect(findPlantUmlBlocks(text)[0]).toMatchObject({ closed: false, closeLine: 2 });
      expect(findPlantUmlBlocks(text + eol + '~~~')[0]).toMatchObject({ closed: true, closeLine: 3 });
    }
  });

  it.each([
    ['a quote', ['> ~~~plantuml open', '> A -> B', '>']],
    ['a quote', ['> ~~~plantuml open', '> A -> B', '> ']],
    ['a list item', ['- ~~~plantuml open', '  A -> B', '  ']],
  ])('keeps a fence open in %s that ends with an empty line, the last of the document', (_container, lines) => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = lines.join(eol);
      expect(findPlantUmlBlocks(text)[0]).toMatchObject({ source: 'A -> B', closed: false });
      expect(findPlantUmlBlocks(text + eol)[0]).toMatchObject({ source: 'A -> B', closed: false });
      expect(findPlantUmlBlocks([...lines.slice(0, 2), `${lines[1]?.slice(0, 2) ?? ''}~~~`].join(eol))[0]).toMatchObject({ closed: true, closeLine: 2 });
    }
  });

  it('runs an unclosed fence to the end of the document', () => {
    const blocks = findPlantUmlBlocks(md('```plantuml', '@startuml', 'A -> B'));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.source).toBe('@startuml\nA -> B');
  });

  it('finds several blocks in order', () => {
    const blocks = findPlantUmlBlocks(
      md('```plantuml one', 'a', '```', '', '```plantuml two', 'b', '```')
    );
    expect(blocks.map((b) => b.name)).toEqual(['one', 'two']);
  });

  it('handles CRLF line endings', () => {
    const blocks = findPlantUmlBlocks('```plantuml\r\n@startuml\r\nA -> B\r\n```\r\n');
    expect(blocks[0]?.source).toBe('@startuml\nA -> B');
  });

  it('records the document line the source begins on', () => {
    const blocks = findPlantUmlBlocks(md('# Title', '```plantuml', '@startuml', '@enduml', '```'));
    expect(blocks[0]?.sourceLine).toBe(2);
  });

  it('accounts for blank lines trimmed from the start of the source', () => {
    // Line n of `source` must map back to its own document line, so the
    // engine's line numbers can be reported against the document.
    const blocks = findPlantUmlBlocks(md('```plantuml', '', '  ', '@startuml', 'A -> B', '@enduml', '```'));
    expect(blocks[0]?.source.split('\n')[0]).toBe('@startuml');
    expect(blocks[0]?.sourceLine).toBe(3);
  });

  it('puts the source line right after the fence when the block is blank', () => {
    const blocks = findPlantUmlBlocks(md('intro', '```plantuml', '', '```'));
    expect(blocks[0]?.source).toBe('');
    expect(blocks[0]?.sourceLine).toBe(2);
  });

  it('returns nothing for a document without diagrams', () => {
    expect(findPlantUmlBlocks(md('# Title', '', 'Just prose.'))).toEqual([]);
  });

  it('finds the blocks the preview draws, in quotes and lists too, and only those', () => {
    const blocks = findPlantUmlBlocks(
      md(
        '```plantuml top', '@startuml', 'A -> B', '@enduml', '```',
        '',
        '> quoted', '>', '> ```plantuml quoted', '> @startuml', '> A -> B', '> @enduml', '> ```',
        '',
        '- item', '', '  ```plantuml listed', '  @startuml', '  A -> B', '  @enduml', '  ```',
        '',
        '1. ordered', '', '    ```plantuml deeplisted', '    @startuml', '    A -> B', '    @enduml', '    ```',
        '',
        '```puml alias', '@startuml', 'A -> B', '@enduml', '```',
        '',
        '~~~plantuml tilde', '@startuml', 'A -> B', '@enduml', '~~~',
        '',
        '````markdown', '```plantuml inside-other-fence', '@startuml', '@enduml', '```', '````',
        '',
        '<!--', '```plantuml in-html-comment', '@startuml', 'A -> B', '@enduml', '```', '-->'
      )
    );

    expect(blocks.map((b) => [b.name, b.container, b.closed])).toEqual([
      ['top', '', true],
      ['quoted', '> ', true],
      ['listed', '  ', true],
      ['deeplisted', '    ', true],
      ['alias', '', true],
      ['tilde', '', true],
    ]);
    for (const block of blocks) {
      expect(block.source, String(block.name)).toBe('@startuml\nA -> B\n@enduml');
    }
    expect(blocks[1]?.openLine).toBe(8);
    expect(blocks[1]?.sourceLine).toBe(9);
    expect(blocks[1]?.closeLine).toBe(12);
  });

  it('turns list markers into spaces in the container, and tells an unclosed fence', () => {
    const blocks = findPlantUmlBlocks(
      md('- ```plantuml marker', '  @startuml', '  ```', '', '> 1. ```plantuml both', '>    @startuml', '>    ```', '', '```plantuml open', '@startuml')
    );
    expect(blocks.map((b) => [b.name, b.container, b.closed])).toEqual([
      ['marker', '  ', true],
      ['both', '>    ', true],
      ['open', '', false],
    ]);
  });

  it('takes only plantuml and puml, exactly', () => {
    for (const info of ['PlantUML', 'uml', 'plantuml-x', 'pumlx']) {
      expect(findPlantUmlBlocks(md(`\`\`\`${info}`, '@startuml', '@enduml', '```')), info).toEqual([]);
    }
  });

  it('skips front matter as the preview does, keeping line numbers', () => {
    const blocks = findPlantUmlBlocks(
      md('---', 'title: x', '```plantuml in-front-matter', '---', '', '```plantuml body', '@startuml', '@enduml', '```')
    );
    expect(blocks.map((b) => b.name)).toEqual(['body']);
    expect(blocks[0]?.openLine).toBe(5);
  });

  it('reads past an HTML tag with no-break spaces between its attributes without going back over it', () => {
    // The tag is not one HTML accepts, and each of these attributes doubles
    // the ways a pattern that takes the no-break space as whitespace can
    // split it before giving up.
    const tag = `<b${' a=x\u00a0y'.repeat(24)} zz=foo=bar>`;
    const started = performance.now();
    const blocks = findPlantUmlBlocks(md(`text ${tag}`, '', '```plantuml after', '@startuml', '@enduml', '```'));
    expect(blocks.map((b) => b.name)).toEqual(['after']);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('reads the text inside nested images without starting again for each image around it', () => {
    // 64 KB of text in 49 brackets, in 50 images, each in the description of
    // the one before. A parser that reads a description again for each image
    // around it, and its text again for each open bracket, takes seconds. With
    // a definition in the document, what each bracket holds is looked up as a
    // label as well.
    const text = `${'['.repeat(49)}${'a\n'.repeat(32_000)}${']'.repeat(49)}`;
    const images = `${'!['.repeat(50)}${text}${'](b)'.repeat(50)}`;
    const started = performance.now();
    const blocks = findPlantUmlBlocks(md(images, '', '[a]: /', '', '```plantuml after', '@startuml', '@enduml', '```'));
    expect(blocks.map((b) => b.name)).toEqual(['after']);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('reads a long run of unclosed images in time that grows with its length', () => {
    // The parser remembers where each bracket ends. When it does so under the
    // sparse keys of an object, the runtime copies all of them again and
    // again, and this run takes 50 times the plain time or more. Without
    // that it takes less than 10 times.
    const plain = plainTime();
    expect(readingTime(':![[^a][^a]'.repeat(60_000))).toBeLessThan(20 * plain);
  });

  it('reads nested brackets with long text between them in time that grows with their length', () => {
    // Each run opens one bracket more than the parser follows, so it skips
    // to the next run and remembers where it went. Positions that far apart
    // as the keys of an object make the runtime copy all of them again and
    // again: with twice the runs, four times the time.
    const plain = plainTime();
    expect(readingTime(`${'['.repeat(101)}${'a'.repeat(1030)}`.repeat(450))).toBeLessThan(4 * plain);
  });

  it('reads references named by numbers in time that grows with how many there are', () => {
    // The same, for the names of the references: numbers far apart. The plain
    // time is that of the same references with a letter before each number.
    const plain = plainTime();
    expect(readingTime(references(''))).toBeLessThan(4 * plain);
  });
});

describe('blockAtLine', () => {
  const blocks = findPlantUmlBlocks(
    md('intro', '```plantuml a', 'x', '```', 'between', '```plantuml b', 'y', '```')
  );

  it('finds the block containing the cursor', () => {
    expect(blockAtLine(blocks, 2)?.name).toBe('a');
    expect(blockAtLine(blocks, 6)?.name).toBe('b');
  });

  it('counts the fence lines as inside the block', () => {
    expect(blockAtLine(blocks, 1)?.name).toBe('a');
    expect(blockAtLine(blocks, 3)?.name).toBe('a');
  });

  it('returns null outside every block', () => {
    expect(blockAtLine(blocks, 0)).toBeNull();
    expect(blockAtLine(blocks, 4)).toBeNull();
  });
});

describe('opensBlockAt', () => {
  const doc = md(
    '---', // 0
    'title: x', // 1
    '---', // 2
    'text', // 3
    '```js', // 4
    'code', // 5
    '```', // 6
    '<!--', // 7
    'comment', // 8
    '-->', // 9
    '> quoted', // 10
    '```plantuml', // 11
    '@startuml', // 12
    '```', // 13
    '- item', // 14
    '  more', // 15
    '' // 16
  );

  it('is true in the text the preview shows, in a quote and a list item included', () => {
    for (const [line, lead] of [[3, ''], [3, '   '], [10, '> '], [15, '  '], [15, '     '], [16, '']] as const) {
      expect(opensBlockAt(doc, line, lead), `${String(line)} ${lead}|`).toBe(true);
    }
  });

  it('is false in front matter, code blocks and HTML blocks', () => {
    for (const line of [1, 5, 8, 12]) {
      expect(opensBlockAt(doc, line, ''), String(line)).toBe(false);
    }
  });

  it('is false so far in that the fence is code, or text of the paragraph above it', () => {
    for (const [line, lead] of [[10, '    '], [10, '>     '], [15, '      '], [16, '      ']] as const) {
      expect(opensBlockAt(doc, line, lead), `${String(line)} ${lead}|`).toBe(false);
    }
  });
});

describe('isValidBlockName', () => {
  it('accepts letters, digits, hyphens and underscores', () => {
    for (const name of ['a', 'orders-api', 'Order_2', 'A1']) {
      expect(isValidBlockName(name), name).toBe(true);
    }
  });

  it('rejects anything that could escape the export directory', () => {
    // These become file names, so a separator or a traversal must not pass.
    for (const name of ['', '..', 'a/b', 'a\\b', 'a.svg', 'a b', 'C:', '日本語']) {
      expect(isValidBlockName(name), name).toBe(false);
    }
  });

  it('accepts up to 128 characters', () => {
    // A file name has room for 255 on most file systems; the export writes
    // a temporary file whose name is longer than the final one.
    expect(isValidBlockName('a'.repeat(128))).toBe(true);
    expect(isValidBlockName('a'.repeat(129))).toBe(false);
  });

  it('rejects Windows device names, whatever their case', () => {
    // `nul.svg` opens the null device: the export would claim success and
    // leave no file behind.
    for (const name of ['nul', 'NUL', 'Con', 'prn', 'aux', 'com1', 'LPT9']) {
      expect(isValidBlockName(name), name).toBe(false);
    }
  });

  it('still accepts names that merely start like a device name', () => {
    for (const name of ['console', 'nullable', 'com10', 'aux-service']) {
      expect(isValidBlockName(name), name).toBe(true);
    }
  });
});

describe('nameBasis', () => {
  it('says where the name of each diagram comes from', () => {
    const fenced = findPlantUmlBlocks(md('```plantuml orders', 'A -> B', '```', '', '```plantuml', 'C -> D', '```'));
    const declared = findFileDiagrams(md('@startuml(id=orders)', 'A -> B', '@enduml', '@startuml', 'C -> D', '@enduml'), 'flows');
    const single = findFileDiagrams(md('@startuml', 'A -> B', '@enduml'), 'flows');

    expect(fenced.map((b) => [b.name, b.nameBasis])).toEqual([
      ['orders', 'fence'],
      [null, null],
    ]);
    expect(declared.map((d) => [d.name, d.nameBasis])).toEqual([
      ['orders', 'explicit-id'],
      [null, null],
    ]);
    expect(single.map((d) => [d.name, d.nameBasis])).toEqual([['flows', 'single-file-name']]);
  });
});

describe('findFileDiagrams', () => {
  it('takes a file with one diagram as one block, named after the file', () => {
    const diagrams = findFileDiagrams(md("' a comment", '@startuml', 'A -> B', '@enduml', ''), 'orders');

    expect(diagrams).toEqual([
      {
        name: 'orders',
        hasOpeningLine: true,
        nameBasis: 'single-file-name',
        source: '@startuml\nA -> B\n@enduml',
        raw: '@startuml\nA -> B\n@enduml\n',
        sourceLine: 1,
        openLine: 1,
        closeLine: 3,
        container: '',
        closed: true,
      },
    ]);
  });

  it('names each diagram of a longer file by its id, and leaves the rest unnamed', () => {
    const diagrams = findFileDiagrams(
      md(
        '@startuml(id=orders)',
        'A -> B',
        '@enduml',
        'text between diagrams is not read',
        '@startuml',
        'C -> D',
        '@enduml',
        '@startmindmap(id=map)',
        '* root',
        '@endmindmap'
      ),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine])).toEqual([
      ['orders', 0, 2],
      [null, 4, 6],
      ['map', 7, 9],
    ]);
    expect(diagrams[2]?.source).toBe('@startmindmap(id=map)\n* root\n@endmindmap');
  });

  it('reads an id only right after the start, and keeps one that cannot be a file name', () => {
    const diagrams = findFileDiagrams(
      md('@startuml (id=spaced)', '@enduml', '@startuml(id=a b)', '@enduml'),
      'flows'
    );

    // The exporter refuses the second rather than finding it unnamed.
    expect(diagrams.map((d) => d.name)).toEqual([null, 'a b']);
  });

  it('skips start lines in comments, as the engine does', () => {
    const diagrams = findFileDiagrams(
      md("' @startuml(id=commented)", "/'", '@startuml(id=hidden)', "'/", '@startuml', 'A -> B', '@enduml'),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine])).toEqual([['flows', 4]]);
  });

  it('reads start and end lines in a multi-line note or legend as its text, as the engine does', () => {
    const diagrams = findFileDiagrams(
      md(
        '@startuml(id=noted)',
        'Alice -> Bob',
        'note over Alice',
        'Write a diagram as',
        '  @startuml',
        '  A -> B',
        '  @enduml',
        'end note',
        'legend',
        '@enduml',
        'endlegend',
        'Bob -> Alice',
        '@enduml',
        '@startuml(id=next)',
        'C -> D',
        '@enduml'
      ),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine, d.closed])).toEqual([
      ['noted', 0, 12, true],
      ['next', 13, 15, true],
    ]);
  });

  it('ends no diagram at an end line in a block comment or within a line', () => {
    const diagrams = findFileDiagrams(
      md('@startuml(id=one)', "/'", '@enduml', "'/", 'Alice -> Bob : "@enduml"', '@enduml', '@startuml(id=two)', '@enduml'),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine])).toEqual([
      ['one', 0, 5],
      ['two', 6, 7],
    ]);
  });

  it('reads a note left open as any other line, so that it does not take in the diagram after it', () => {
    const diagrams = findFileDiagrams(
      md(
        '@startuml(id=open)',
        'Alice -> Bob',
        'note over Alice',
        'unfinished',
        '@enduml',
        '',
        '@startuml(id=next)',
        'Bob -> Alice',
        'note over Bob',
        'done',
        'end note',
        '@enduml'
      ),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine, d.closed])).toEqual([
      ['open', 0, 4, true],
      ['next', 6, 11, true],
    ]);
  });

  it('runs a diagram without an end line up to the next start, or the end of the file', () => {
    const diagrams = findFileDiagrams(
      md('@startuml(id=one)', 'A -> B', '@startuml(id=two)', 'C -> D'),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine, d.closed])).toEqual([
      ['one', 0, 1, false],
      ['two', 2, 3, false],
    ]);
  });

  it('ends a line at a lone CR too, as the editor does when it opens the file', () => {
    // A file saved with the classic Mac OS line ending, read from disk by the
    // folder export without being opened.
    const cr = String.fromCharCode(13);
    const diagrams = findFileDiagrams(
      ['@startuml(id=one)', 'A -> B', '@enduml', '@startuml(id=two)', 'C -> D', '@enduml', ''].join(cr),
      'flows'
    );

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine, d.source])).toEqual([
      ['one', 0, 2, '@startuml(id=one)\nA -> B\n@enduml'],
      ['two', 3, 5, '@startuml(id=two)\nC -> D\n@enduml'],
    ]);
  });

  it('ends a line at CR LF, giving the same diagrams as LF', () => {
    const crlf = String.fromCharCode(13, 10);
    const diagrams = findFileDiagrams(['@startuml(id=one)', 'A -> B', '@enduml', '@startuml(id=two)', 'C -> D', '@enduml'].join(crlf), 'flows');

    expect(diagrams.map((d) => [d.name, d.openLine, d.closeLine])).toEqual([
      ['one', 0, 2],
      ['two', 3, 5],
    ]);
    expect(diagrams[1]?.source).toBe('@startuml(id=two)\nC -> D\n@enduml');
  });

  it('takes a file without a start line as one diagram, and an empty one as none', () => {
    expect(findFileDiagrams(md('Alice -> Bob', ''), 'loose').map((d) => [d.name, d.source])).toEqual([
      ['loose', 'Alice -> Bob\n'],
    ]);
    expect(findFileDiagrams(md('', "' only a comment", ''), 'empty')).toEqual([]);
  });
});

describe('the diagram as the document holds it (raw)', () => {
  it('keeps the lines between the fences with their own line breaks, blank lines and spaces', () => {
    const [block] = findPlantUmlBlocks('# Title\r\n\r\n```plantuml a\r\n\r\n  @startuml\r\nA -> B  \r\n@enduml\r\n\r\n```\r\n');

    expect(block?.raw).toBe('\r\n  @startuml\r\nA -> B  \r\n@enduml\r\n\r\n');
    // What is drawn leaves out the blank lines and spaces around the diagram, and its CRs.
    expect(block?.source).toBe('@startuml\nA -> B  \n@enduml');
  });

  it('leaves out the block quotes and list items that hold the block, and only those', () => {
    const [quoted] = findPlantUmlBlocks(md('> ```plantuml q', '>   A -> B', '>', '> ```', ''));
    const [listed] = findPlantUmlBlocks(md('- item', '', '  ```plantuml l', '  A -> B', '    C -> D', '  ```', ''));

    expect(quoted?.raw).toBe('  A -> B\n\n');
    expect(listed?.raw).toBe('A -> B\n  C -> D\n');
  });

  it('runs to the end of a block left open, which may end without a line break, and is empty for an empty block', () => {
    expect(findPlantUmlBlocks('```plantuml open\nA -> B')[0]?.raw).toBe('A -> B');
    expect(findPlantUmlBlocks('```plantuml open\nA -> B\n')[0]?.raw).toBe('A -> B\n');
    expect(findPlantUmlBlocks('```plantuml empty\n```\n')[0]?.raw).toBe('');
    expect(findPlantUmlBlocks('```plantuml cr\rA -> B\r```\r')[0]?.raw).toBe('A -> B\r');
  });

  it('is the same with text added above the block, or around it', () => {
    const block = md('```plantuml a', 'A -> B', '```');

    expect(findPlantUmlBlocks(md('# Added', '', 'Some prose.', '', block, '', 'More.'))[0]?.raw).toBe(findPlantUmlBlocks(block)[0]?.raw);
  });

  it('takes each diagram of a PlantUML file from its start line to its end line, as the file holds them', () => {
    const diagrams = findFileDiagrams("' header\r\n@startuml(id=a)\r\nA -> B\r\n@enduml\r\n\r\n@startuml(id=b)\nC -> D\n@enduml", 'flows');

    expect(diagrams.map((diagram) => diagram.raw)).toEqual(['@startuml(id=a)\r\nA -> B\r\n@enduml\r\n', '@startuml(id=b)\nC -> D\n@enduml']);
    expect(findFileDiagrams('A -> B\r\n', 'loose')[0]?.raw).toBe('A -> B\r\n');
  });
});
