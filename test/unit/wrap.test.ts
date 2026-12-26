import { describe, expect, it } from 'vitest';
import { findFileDiagrams, findPlantUmlBlocks } from '../../src/document/blocks';
import { selectedMessages } from '../../src/language/wrap';

const messages = ['  A -> B : pay $5', '  B --> A : done'];
const lines = ['@startuml', 'participant A', ...messages, '@enduml'];
const markdown = ['# Example', '```plantuml', ...lines, '```'];

function select(input: string[], first: number, end: number, inMarkdown = false, from = 0, to = 0): ReturnType<typeof selectedMessages> {
  const text = input.join('\r\n');
  const blocks = inMarkdown ? findPlantUmlBlocks(text) : findFileDiagrams(text, 'orders');
  return selectedMessages(text, blocks, { line: first, character: from }, { line: end, character: to });
}

describe('grouping sequence messages', () => {
  it.each([
    ['ref over "A:B", B', 'end ref'],
    ['note over A [[https://example.org]]', 'end note'],
    ['note over “A:B”, B', 'end note'],
  ])('never edits messages inside the text of %s', (header, close) => {
    const input = ['@startuml', 'participant A', header, ...messages, close, ...messages, '@enduml'];
    expect(select(input, 3, 5)).toBeNull();
    expect(select(input, 6, 8)?.lines).toEqual(messages);
  });

  it.each([
    ['caption', 'end caption'],
    ['note over A #pink;line:blue', 'end note'],
    ['participant B [', ']'],
  ])('leaves the text between %s and %s alone', (header, close) => {
    const input = ['@startuml', 'participant A', header, ...messages, close, ...messages, '@enduml'];
    expect(select(input, 3, 5)).toBeNull();
    expect(select(input, 6, 8)?.lines).toEqual(messages);
  });

  it('accepts a selection through the next line start or the end of the last message', () => {
    expect(select(lines, 2, 4)).toEqual({ first: 2, last: 3, indent: '  ', lines: messages });
    expect(select(markdown, 4, 5, true, 2, (messages[1] ?? '').length)).toEqual({ first: 4, last: 5, indent: '  ', lines: messages });
    expect(select([...lines, ...lines], 7, 9)?.lines).toEqual(messages);
    expect(select(['```plantuml', '', 'participant A', ...messages, '```'], 3, 5, true)?.lines).toEqual(messages);
  });

  it('keeps the comments of the messages, and reads the lines around them without theirs', () => {
    const commented = ["  A -> B /' first '/", "  B --> A : done /' then '/"];
    const input = ['@startuml', 'participant A', 'note over A', 'text', "end note /' x '/", ...commented, '@enduml'];
    expect(select(input, 5, 7)?.lines).toEqual(commented);
    // In a note that ends with one too.
    expect(select(['@startuml', 'participant A', "note over A /' x '/", ...messages, 'end note', '@enduml'], 3, 5)).toBeNull();
  });

  it('leaves partial messages and selections spanning two diagrams alone', () => {
    expect(select(lines, 2, 4, false, 3)).toBeNull();
    expect(select(lines, 2, 3, false, 0, 5)).toBeNull();
    expect(select([...lines, ...lines], 2, 9)).toBeNull();
    expect(select(lines.slice(0, -1), 2, 4)).toBeNull();
  });

  it('rejects quoted and list fences, other languages and ordinary prose', () => {
    expect(select(markdown.map(line => '> ' + line), 4, 6, true)).toBeNull();
    expect(select(markdown.map((line, i) => (i === 0 ? '- ' : '  ') + line), 4, 6, true)).toBeNull();
    expect(select(markdown.map(line => line.replace('plantuml', 'text')), 4, 6, true)).toBeNull();
    expect(select(lines, 2, 4, true)).toBeNull();
  });

  it('does not treat protected text, a declaration or another diagram type as a sequence', () => {
    expect(select(['@startuml', 'note over A', ...messages, 'end note', '@enduml'], 2, 4)).toBeNull();
    expect(select(['@startuml', 'class A', ...messages, '@enduml'], 2, 4)).toBeNull();
    expect(select(lines, 1, 3)).toBeNull();
    expect(select(['@startuml', 'participant A', 'opt retry', ...messages, 'end', '@enduml'], 2, 5)).toBeNull();
  });
});
