import { describe, expect, it } from 'vitest';

import { CheckedRenders, type CheckedRender } from '../../src/diagnostics/checked-renders';

const drawn = (svg: string): CheckedRender => ({ outcome: { svg }, read: [] });
const DOCUMENT = 'file:///doc.md';

describe('CheckedRenders', () => {
  it('gives the next check of a document what its last check drew', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    expect(first.get('A', false)).toBeUndefined();
    first.put('A', false, drawn('<svg>A</svg>'));
    first.finish(0);

    const next = checked.start(DOCUMENT, 0);
    expect(next.get('A', false)).toEqual(drawn('<svg>A</svg>'));
    // By palette too: the other palette is another drawing.
    expect(next.get('A', true)).toBeUndefined();
  });

  it('keeps only what the last check used, so a diagram edited away is let go', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, drawn('<svg>A</svg>'));
    first.put('B', false, drawn('<svg>B</svg>'));
    first.finish(0);

    // B was edited into C.
    const second = checked.start(DOCUMENT, 0);
    expect(second.get('A', false)).toBeDefined();
    second.put('C', false, drawn('<svg>C</svg>'));
    second.finish(0);

    const third = checked.start(DOCUMENT, 0);
    expect(third.get('A', false)).toBeDefined();
    expect(third.get('C', false)).toBeDefined();
    expect(third.get('B', false)).toBeUndefined();
  });

  it('answers a diagram written twice in a document from the first', () => {
    const checked = new CheckedRenders();
    const check = checked.start(DOCUMENT, 0);
    check.put('A', false, drawn('<svg>A</svg>'));
    expect(check.get('A', false)).toEqual(drawn('<svg>A</svg>'));
  });

  it('does not keep a failure or a diagram with a local include', () => {
    const checked = new CheckedRenders();
    const local = '@startuml\n!include parts/common.puml\nA -> B\n@enduml';
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, { outcome: { error: 'Rendering timed out' }, read: [] });
    first.put(local, false, { outcome: { svg: '<svg/>' }, read: ['/w/parts/common.puml'] });
    first.finish(0);

    const next = checked.start(DOCUMENT, 0);
    expect(next.get('A', false)).toBeUndefined();
    expect(next.get(local, false)).toBeUndefined();
  });

  it('keeps nothing from before the shared renders were cleared', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, drawn('<svg>A</svg>'));
    first.finish(0);

    expect(checked.start(DOCUMENT, 1).get('A', false)).toBeUndefined();
  });

  it('keeps nothing from a check during which the shared renders were cleared', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, drawn('<svg>A</svg>'));
    first.finish(1);

    expect(checked.start(DOCUMENT, 1).get('A', false)).toBeUndefined();
  });

  it('starts from the last finished check when a check is left unfinished', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, drawn('<svg>A</svg>'));
    first.finish(0);

    // The text moved on before this check saw every diagram.
    const left = checked.start(DOCUMENT, 0);
    left.put('B', false, drawn('<svg>B</svg>'));

    const next = checked.start(DOCUMENT, 0);
    expect(next.get('A', false)).toBeDefined();
    expect(next.get('B', false)).toBeUndefined();
  });

  it('keeps each document apart, and forgets one', () => {
    const checked = new CheckedRenders();
    const first = checked.start(DOCUMENT, 0);
    first.put('A', false, drawn('<svg>A</svg>'));
    first.finish(0);

    expect(checked.start('file:///other.md', 0).get('A', false)).toBeUndefined();
    checked.forget(DOCUMENT);
    expect(checked.start(DOCUMENT, 0).get('A', false)).toBeUndefined();
  });
});
