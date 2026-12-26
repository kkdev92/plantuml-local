import { describe, expect, it } from 'vitest';
import { ViewerSelection, type TextChange } from '../../src/viewer/selection';

const block = (label: string, id = '') => ['@startuml' + (id && '(id=' + id + ')'), 'A -> B : ' + label, '@enduml'].join('\r\n');
const before = block('前😀') + '\r\n';
const second = block('本文');
const uriName = 'flows';

describe('tracking a viewer selection', () => {
  it('replays sequential UTF-16 changes and preserves the visited opening line and view', () => {
    const s = new ViewerSelection(uriName);
    s.read(before + second);
    s.choose(1);
    const key = s.current?.key;
    const prefix = "' コメント😀\r\n";
    s.read(prefix + second, [
      { rangeOffset: 0, rangeLength: before.length, text: '' },
      { rangeOffset: 0, rangeLength: 0, text: prefix },
    ]);
    expect(s.current).toMatchObject({ key, index: 0 });
    const end = s.text.indexOf('@enduml');
    s.read(s.text.slice(0, end), [{ rangeOffset: end, rangeLength: 7, text: '' }]);
    expect(s.current?.key).toBe(key);
    expect(s.diagrams[0]?.closed).toBe(false);
  });

  it('knows a diagram by its text after replacement, missed changes, or a new document', () => {
    for (const kind of ['replace', 'missed', 'reopen', 'invalid']) {
      const s = new ViewerSelection(uriName);
      s.read(before + second);
      s.choose(1);
      const key = s.current?.key;
      switch (kind) {
        case 'replace': s.read(s.text, [{ rangeOffset: before.length, rangeLength: 9, text: '@startuml' }]); break;
        case 'missed': s.read(second); break;
        case 'reopen': s.read(s.text, undefined, true); break;
        case 'invalid': s.read(second, [{ rangeOffset: -1, rangeLength: 0, text: '' }]); break;
      }
      expect(s.current, kind).toMatchObject({ key, index: s.diagrams.length - 1 });
      // Followed from there as before.
      const at = s.text.lastIndexOf('@startuml');
      s.read(s.text.slice(0, at) + '\r\n' + s.text.slice(at), [{ rangeOffset: at, rangeLength: 0, text: '\r\n' }]);
      expect(s.current?.key, kind).toBe(key);
    }
  });

  it.each<[string, string, string]>([
    ['the only diagram of a file, whatever became of it', second, block('別の図', 'other')],
    ['a file with no opening line, once it has one', 'A -> B', second],
    ['one edited between two that are as they were', before + second + '\r\n' + before, before + block('直した') + '\r\n' + before],
  ])('knows %s in a file opened again', (_kind, from, to) => {
    const s = new ViewerSelection(uriName);
    s.read(from);
    s.choose(s.diagrams.length === 3 ? 1 : 0);
    const { key, index } = s.current!;
    s.read(to, undefined, true);
    expect(s.current).toMatchObject({ key, index });
  });

  it('gives a diagram up that cannot be told from the others, rather than take one for it', () => {
    for (const to of [
      // It is gone, and the other one is as it was.
      before,
      // Both were edited, and one more was written.
      block('一') + '\r\n' + block('二') + '\r\n' + block('三'),
      // The other one was moved above, and this one edited.
      second + '\r\n' + block('直した') + '\r\n' + block('足した'),
    ]) {
      const s = new ViewerSelection(uriName);
      s.read(before + second);
      s.choose(to === before ? 1 : 0);
      const key = s.current?.key;
      s.read(to, undefined, true);
      expect(s.current).toBeUndefined();
      expect(s.waiting).toBe(false);
      s.choose(0);
      expect(s.current?.key).not.toBe(key);
    }
  });

  it('shows a diagram again that was nowhere in the file for a moment', () => {
    const s = new ViewerSelection(uriName);
    s.read(before + second);
    s.choose(1);
    const key = s.current?.key;
    // A letter before the opening line, and taken away again.
    s.read(before + 'X' + second, [{ rangeOffset: before.length, rangeLength: 0, text: 'X' }]);
    expect(s.current).toBeUndefined();
    s.read(before + second, [{ rangeOffset: before.length, rangeLength: 1, text: '' }]);
    expect(s.current).toMatchObject({ key, index: 1 });
    // Everything deleted, and put back by an undo.
    s.read('', [{ rangeOffset: 0, rangeLength: s.text.length, text: '' }]);
    expect(s.current).toBeUndefined();
    s.read(before + second, [{ rangeOffset: 0, rangeLength: 0, text: before + second }]);
    expect(s.current).toMatchObject({ key, index: 1 });

    // Chosen by the reader meanwhile, another one stays.
    s.read(before, undefined, true);
    s.choose(0);
    const other = s.current?.key;
    s.read(before + second, undefined, true);
    expect(s.current).toMatchObject({ key: other, index: 0 });
  });

  // Where the second diagram's opening line ends and its line break starts.
  const end = before.length + '@startuml'.length;
  const blank = before + second.replace('\r\n', '\r\n\r\n');

  it.each<[string, string, string, TextChange]>([
    ['Enter at its end', before + second, blank, { rangeOffset: end, rangeLength: 0, text: '\r\n' }],
    ['Enter at its end with an indent', before + second, before + second.replace('\r\n', '\r\n  \r\n'), { rangeOffset: end, rangeLength: 0, text: '\r\n  ' }],
    ['removing the empty line below it', blank, before + second, { rangeOffset: end, rangeLength: 2, text: '' }],
  ])('keeps an opening line through %s', (_kind, from, to, change) => {
    const s = new ViewerSelection(uriName);
    s.read(from);
    s.choose(1);
    const key = s.current?.key;
    s.read(to, [change]);
    expect(s.current).toMatchObject({ key, index: 1 });
  });

  it('keeps an opening line while a line is added below it and written', () => {
    const s = new ViewerSelection(uriName);
    s.read(before + second);
    s.choose(1);
    const key = s.current?.key;
    s.read(blank, [{ rangeOffset: end, rangeLength: 0, text: '\r\n' }]);
    s.read(before + second.replace('\r\n', '\r\nignore newpage\r\n'), [{ rangeOffset: end + 2, rangeLength: 0, text: 'ignore newpage' }]);
    expect(s.current).toMatchObject({ key, index: 1 });
    expect(s.diagrams[1]?.openLine).toBe(3);
  });

  it.each<[string, string, TextChange]>([
    ['text typed at its end', before + second.replace('@startuml', '@startuml x'), { rangeOffset: end, rangeLength: 0, text: ' x' }],
    ['the next line joined to it', before + second.replace('\r\n', ''), { rangeOffset: end, rangeLength: 2, text: '' }],
  ])('keeps a diagram through %s, an edit of its opening line', (_kind, to, change) => {
    const s = new ViewerSelection(uriName);
    s.read(before + second);
    s.choose(1);
    const key = s.current?.key;
    s.read(to, [change]);
    expect(s.current).toMatchObject({ key, index: 1 });
  });

  it('keeps a diagram as its ID is typed, through one another diagram has', () => {
    const s = new ViewerSelection(uriName);
    const other = block('A', 'order') + '\r\n';
    s.read(other + block('B', 'orde'));
    s.choose(1);
    const key = s.current?.key;
    for (const id of ['order', 'orders', 'orders2']) {
      s.read(other + block('B', id), [{ rangeOffset: other.length + '@startuml(id='.length + id.length - 1, rangeLength: 0, text: id.slice(-1) }]);
      expect(s.current, id).toMatchObject({ key, index: 1 });
    }
    // By that ID again, wherever it goes.
    s.read(block('B', 'orders2') + '\r\n' + block('C') + '\r\n' + block('D'), undefined, true);
    expect(s.current).toMatchObject({ key, index: 0 });
  });

  it('tracks unique explicit IDs through reordering, and a duplicated one by its text', () => {
    const s = new ViewerSelection(uriName);
    const a = block('A', 'orders'), b = block('B', 'orders');
    s.read(before + a);
    s.choose(1);
    const key = s.current?.key;
    s.read(a + '\r\n' + before);
    expect(s.current).toMatchObject({ index: 0, key });
    s.read(a + '\r\n' + b);
    expect(s.current).toMatchObject({ index: 0, key });
    // The ID names neither: after a restart it would not say which.
    expect(s.saved()).toEqual({ name: null, nameBasis: null });
    s.choose(1);
    expect(s.current?.key).not.toBe(key);
    expect(s.saved()).toEqual({ name: null, nameBasis: null });
    s.choose(0);
    expect(s.current?.key).toBe(key);
  });

  it('keeps a file-named opening line distinct from a newly declared ID of the same name', () => {
    const s = new ViewerSelection(uriName);
    s.read(second);
    const key = s.current?.key;
    const prefix = block('another', uriName) + '\r\n';
    s.read(prefix + second, [{ rangeOffset: 0, rangeLength: 0, text: prefix }]);
    expect(s.current).toMatchObject({ key, index: 1 });
    expect(s.saved().name).toBeNull();
  });

  it('follows the only diagram of a file from the first line written, through none at all', () => {
    const s = new ViewerSelection(uriName);
    s.read("' still empty");
    expect(s.waiting).toBe(true);
    s.read('A -> B');
    const key = s.current?.key;
    s.read('A -> B : changed');
    expect(s.current?.key).toBe(key);
    s.read(second);
    expect(s.current?.key).toBe(key);
    s.read('');
    expect(s.current).toBeUndefined();
    s.read(block('another'));
    expect(s.current).toMatchObject({ key, index: 0 });
  });

  it('only restores a name with an unambiguous origin', () => {
    const s = new ViewerSelection(uriName);
    s.read(block('A', uriName) + '\n' + block('B', 'orders'));
    for (const state of [{ name: uriName }, { stateVersion: 9, name: 'orders' }, { name: 'orders', nameBasis: 'explicit-id' },
      { stateVersion: 2, name: 'orders', nameBasis: 'other' }, { name: 3 }]) {
      s.restore(state);
      expect(s.current).toBeUndefined();
    }
    s.restore({ stateVersion: 2, name: uriName, nameBasis: 'explicit-id' });
    expect(s.current?.index).toBe(0);
    s.restore({ name: 'orders' });
    expect(s.current?.index).toBe(1);
    s.read(second);
    s.restore({ name: uriName });
    expect(s.current?.index).toBe(0);
  });
});
