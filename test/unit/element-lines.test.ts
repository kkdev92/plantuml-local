import { describe, expect, it } from 'vitest';

import type { DiagramCalls, DrawnElement, DrawnElements, LinkCall } from '../../src/core/types';
import { elementLines } from '../../src/viewer/element-lines';

let nextBox = 0;
/** An element drawn, with a rectangle of its own to tell it by. */
function drawn(line: number, kind: string, rest: Partial<DrawnElement> = {}): DrawnElement {
  nextBox += 1;
  return { line, kind, name: null, uid: null, ends: null, texts: [], boxes: [nextBox, 0, 1, 1], ...rest };
}
const entity = (line: number, name: string, uid: string, texts: string[] = [name], kind = 'entity'): DrawnElement =>
  drawn(line, kind, { name, uid, texts });
const link = (line: number, from: string, to: string, texts: string[] = [], kind = 'link'): DrawnElement =>
  drawn(line, kind, { ends: [from, to], uid: `lnk${String(line)}`, texts });

const drawing = (...elements: DrawnElement[]): DrawnElements => ({ width: 100, height: 50, elements });

/** The lines the elements of `elements` lead to, by the element: null for one that leads nowhere. */
function taken(source: string, ...elements: DrawnElement[]): (number | null)[] {
  return takenWith(source, null, ...elements);
}

/** As {@link taken}, with what the calls of the source declare and make. */
function takenWith(source: string, calls: DiagramCalls | null, ...elements: DrawnElement[]): (number | null)[] {
  const found = elementLines(drawing(...elements), source, calls);
  return elements.map((element) => {
    const at = found === null ? -1 : found.boxes.findIndex((value, index) => index % 4 === 0 && value === element.boxes[0]);
    return at === -1 ? null : (found?.lines[at / 4] ?? null);
  });
}

describe('elementLines', () => {
  it('gives the rectangles of what is written on its line, and the line of each', () => {
    const source = ['@startuml', 'class Order', 'class Line', 'Order --> Line : has', '@enduml'].join('\n');
    const order = entity(1, 'Order', 'ent1', ['C', 'Order']);
    const line = entity(2, 'Line', 'ent2', ['C', 'Line']);
    const has: DrawnElement = { ...link(3, 'ent1', 'ent2', ['has']), boxes: [10, 10, 5, 5, 20, 20, 5, 5] };

    expect(elementLines(drawing(order, line, has), source)).toEqual({
      width: 100,
      height: 50,
      boxes: [...order.boxes, ...line.boxes, 10, 10, 5, 5, 20, 20, 5, 5],
      lines: [1, 2, 3, 3],
    });
  });

  it('is null for a drawing that names no line, or none of the source', () => {
    expect(elementLines(undefined, 'class Order')).toBeNull();
    expect(elementLines(drawing(), 'class Order')).toBeNull();
    expect(elementLines(drawing(entity(0, 'Other', 'ent1')), 'class Order')).toBeNull();
    expect(elementLines(drawing(entity(7, 'Order', 'ent1')), 'class Order')).toBeNull();
  });

  it('takes an element by the name its line gives it, in whatever it is written', () => {
    expect(
      taken(
        [
          'class Order<T> <<entity>>',
          'class "Line Item" as Line',
          '[Web App] --> [Order API] : calls',
          '(Check Stock) <-- :Main Admin:',
          'participant web',
          'A->B: go',
          'state "Long name" as s2',
          'Order ||--o{ Line',
        ].join('\n'),
        entity(0, 'Order', 'e1'),
        entity(1, 'Line', 'e2', ['C', 'Line Item']),
        entity(2, 'Web App', 'e3'),
        entity(2, 'Order API', 'e4'),
        entity(3, 'Check Stock', 'e5'),
        entity(3, 'Main Admin', 'e6'),
        entity(4, 'web', 'p1', ['web'], 'participant participant-head'),
        entity(5, 'A', 'p2', ['A'], 'participant participant-head'),
        entity(5, 'B', 'p3', ['B'], 'participant participant-head'),
        entity(6, 's2', 'e7', ['Long name']),
        // Not the line it is said to be on.
        entity(7, 'Stock', 'e8')
      )
    ).toEqual([0, 1, 2, 2, 3, 3, 4, 5, 5, 6, null]);
  });

  it('takes an element inside another by the last part of its name', () => {
    expect(
      taken(
        ['node web {', '  artifact app', '}', 'package 注文 {', '  class Order', '}'].join('\n'),
        entity(0, 'web', 'e1', ['web'], 'cluster'),
        entity(1, 'web.app', 'e2', ['app']),
        entity(3, '..', 'e3', ['注文'], 'cluster'),
        entity(4, '...Order', 'e4', ['C', 'Order']),
        // The whole of a name is not a part of another.
        entity(1, 'webapp', 'e5', ['webapp'])
      )
    ).toEqual([0, 1, 3, 4, null]);
  });

  it('takes a name the engine gives only the shape of when the line shows what is drawn', () => {
    const source = ['class 在庫', 'class "明細" as 行', 'participant "Order Service" as 注文', 'class 倉庫', '(在庫を見る)'].join('\n');

    expect(
      taken(
        source,
        entity(0, '..', 'e1', ['C', '在庫']),
        // Drawn by its label, named by its alias.
        entity(1, '.', 'e2', ['C', '明細']),
        entity(2, '..', 'p1', ['Order Service'], 'participant participant-head'),
        entity(4, '.....', 'e4', ['在庫を見る'])
      )
    ).toEqual([0, 1, 2, 4]);

    // An element of an included file: its line counts that file's lines, and
    // the diagram's line of that number names something else as long.
    expect(taken(source, entity(3, '..', 'e9', ['C', '注文']))).toEqual([null]);
    // A class is drawn with a C, which a line has without naming it.
    expect(taken('class 倉庫 C', entity(0, '..', 'e9', ['C', '注文']))).toEqual([null]);
    // Nothing drawn to tell it by.
    expect(taken(source, entity(3, '..', 'e9', []))).toEqual([null]);
  });

  it('takes the parts of a participant together, its line by its head', () => {
    const head = entity(1, '..', 'part1', ['窓口'], 'participant participant-head');
    const life = entity(1, '..', 'part1', [], 'participant-lifeline');
    const foot = entity(1, '..', 'part1', ['窓口'], 'participant participant-tail');

    expect(taken('@startuml\nparticipant 窓口\n@enduml', life, head, foot)).toEqual([1, 1, 1]);
    expect(taken('@startuml\nparticipant 受付\n@enduml', life, head, foot)).toEqual([null, null, null]);
  });

  it('takes a link or a message when its line names both ends', () => {
    const source = ['class A', 'class B', 'A --> B : one', 'B --> A', 'A --> A', 'A --> C', 'B -> B', '[-> A : in'].join('\n');
    const a = entity(0, 'A', 'e1', ['C', 'A']);
    const b = entity(1, 'B', 'e2', ['C', 'B']);

    expect(
      taken(
        source,
        a,
        b,
        link(2, 'e1', 'e2', ['one']),
        link(3, 'e2', 'e1'),
        link(4, 'e1', 'e1'),
        // One end only.
        link(5, 'e1', 'e2'),
        link(6, 'e1', 'e2'),
        // A message from outside names its one participant twice.
        link(7, 'e1', 'e1', ['in'], 'message'),
        // An end that is not drawn with a name.
        link(2, 'e1', 'e9')
      )
    ).toEqual([0, 1, 2, 3, 4, null, null, 7, null]);
  });

  it.each(['message', 'link'])('distinguishes a local %s from one at the same line of an include', (kind) => {
    const source = 'participant A\nparticipant B\nA -> B : Send order\n!include more.iuml';
    const a = entity(0, 'A', 'p1');
    const b = entity(1, 'B', 'p2');
    const local = link(2, 'p1', 'p2', ['Send', 'order'], kind);
    const other = link(2, 'p2', 'p1', ['order'], kind);
    const same = link(2, 'p1', 'p2', ['Send order'], kind);
    expect(taken(source, a, b, other, local)).toEqual([0, 1, null, 2]);
    expect(taken(source, a, b, other)).toEqual([0, 1, null]);
    expect(taken(source, a, b, local, same)).toEqual([0, 1, null, null]);
    expect(taken(source, a, b, local, link(2, 'p1', 'p2', [], kind))).toEqual([0, 1, 2, null]);
    expect(taken(source.replace(' : Send order', ''), a, b, link(2, 'p1', 'p2', [], kind), other)).toEqual([0, 1, 2, null]);
  });

    it('compares the whole label after a quoted name, in both directions', () => {
      for (const [from, to] of [['"A:B"', 'B'], ['B', '"A:B"']] as const) {
        const source = [
          'participant "A:B"', 'participant B', `${from} -> ${to} : call: done`, '!include events.iuml',
        ].join('\n');
        const ends: [string, string] = from === 'B' ? ['p2', 'p1'] : ['p1', 'p2'];
        expect(taken(
          source,
          entity(0, 'A.B', 'p1', ['A:B']),
          entity(1, 'B', 'p2'),
          link(2, ...ends, ['call: done'], 'message'),
          link(2, ...ends, ['done'], 'message'),
        )).toEqual([0, 1, 2, null]);
      }
    });

  it('allows the local message number and formatting without matching part of a label', () => {
    const source = 'participant A\nparticipant B\nautonumber\nA -> B : **Send** order\n!include events.iuml\nB -> A';
    expect(taken(
      source,
      entity(0, 'A', 'p1'),
      entity(1, 'B', 'p2'),
      link(3, 'p1', 'p2', ['1', 'Send', 'order'], 'message'),
      link(3, 'p1', 'p2', ['2', 'order'], 'message'),
      link(5, 'p2', 'p1', ['3'], 'message'),
      link(5, 'p2', 'p1', ['4', 'extra'], 'message')
    )).toEqual([0, 1, 3, null, 5, null]);
  });

  it('does not count a participant mentioned only in a label or comment as a local end', () => {
    const source = "participant A\nparticipant B\nA -> A : B\n!include events.iuml\n' A -> B : skip";
    expect(taken(
      source, entity(0, 'A', 'p1'), entity(1, 'B', 'p2'),
      link(2, 'p1', 'p2', ['B'], 'message'), link(4, 'p1', 'p2', ['skip'], 'message')
    )).toEqual([0, 1, null, null]);
  });

  it('takes an end named in other characters as the line of that element spells it', () => {
    const source = [
      'participant "受注サービス" as 注文',
      'participant 在庫',
      '注文 -> 在庫 : 確認',
      '顧客 -> 倉庫 : 確認',
      '客先 -> 注文 : 頼む',
    ].join('\n');
    const order = entity(0, '..', 'p1', ['受注サービス'], 'participant participant-head');
    const stock = entity(1, '..', 'p2', ['在庫'], 'participant participant-head');
    // First named by the message it sends.
    const customer = entity(4, '..', 'p3', ['客先'], 'participant participant-head');

    expect(
      taken(
        source,
        order,
        stock,
        customer,
        link(2, 'p1', 'p2', ['確認'], 'message'),
        // A message of an included file: the line of that number names two others as long.
        link(3, 'p1', 'p2', ['確認'], 'message'),
        link(4, 'p3', 'p1', ['頼む'], 'message')
      )
    ).toEqual([0, 1, 4, 2, null, 4]);

    // An element that is not seen on its own line is not known by its spelling.
    expect(taken(source, entity(1, '..', 'p1', ['受注サービス']), stock, link(2, 'p1', 'p2', [], 'message'))).toEqual([null, 1, null]);
    // Named in ASCII, an end is known without it: an element of an included file, linked in the diagram.
    expect(taken('class Here\nCircle --> Here', entity(0, 'Here', 'e1'), entity(0, 'Circle', 'e2'), link(1, 'e2', 'e1'))).toEqual([0, null, 1]);
  });

  it('takes two elements that share what links name them by for neither', () => {
    expect(taken('class A\nclass B\nA --> B', entity(0, 'A', 'e1'), entity(1, 'B', 'e1'), link(2, 'e1', 'e1'))).toEqual([0, 1, null]);
  });

  it('takes a return by its word and its label', () => {
    const source = ['A -> B : ask', 'return answer', 'return', 'return other'].join('\n');
    const a = entity(0, 'A', 'p1', ['A'], 'participant participant-head');
    const b = entity(0, 'B', 'p2', ['B'], 'participant participant-head');

    expect(
      taken(source, a, b, link(1, 'p2', 'p1', ['answer'], 'message'), link(2, 'p2', 'p1', [], 'message'), link(3, 'p2', 'p1', ['answer'], 'message'))
    ).toEqual([0, 0, 1, 2, null]);
  });

  it('takes the start and the end of a state diagram by their mark', () => {
    const source = ['[*] --> Idle', 'Idle --> [*] : stop', 'Idle --> Busy'].join('\n');
    const start = entity(0, '.start.', 'e1', [], 'start_entity');
    const idle = entity(0, 'Idle', 'e2');
    const end = entity(1, '.end.', 'e3', [], 'end_entity');

    expect(
      taken(source, start, idle, end, link(0, 'e1', 'e2'), link(1, 'e2', 'e3', ['stop']), entity(2, '.start.', 'e4', [], 'start_entity'), link(2, 'e1', 'e2'))
    ).toEqual([0, 0, 1, 0, 1, null, null]);
  });

  it('takes a note of one line the engine named by the text its line shows', () => {
    const source = ['note right of A : check here', 'class Other', 'note left of A : another', 'note right of A : x', 'note "words" as N1'].join('\n');

    expect(
      taken(
        source,
        entity(0, 'GMN3', 'e1', ['check here']),
        // Not a note's line.
        entity(1, 'GMN7', 'e3', ['Other']),
        // Another note's line.
        entity(2, 'GMN9', 'e4', ['check here']),
        // One character tells nothing.
        entity(3, 'GMN11', 'e5', ['x']),
        // A note with a name of its own on its line is an element like any other.
        entity(4, 'N1', 'e6', ['words'])
      )
    ).toEqual([0, null, null, null, 4]);
  });

  it('takes a note of several lines, which the engine names by the line after its start, and leads to its start', () => {
    const source = [
      'note right of A',
      '  two lines',
      '  of note',
      'end note',
      'note top of A',
      '',
      '  after a blank',
      'end note',
      'note as N2',
      '  named',
      'end note',
      'note as メモ',
      '  shaped',
      'end note',
      'note bottom of A',
      '  note: it matters',
      'end note',
      'class Other',
      '  later text',
    ].join('\n');

    expect(
      taken(
        source,
        entity(1, 'GMN3', 'e1', ['two lines', 'of note']),
        // The text starts further down.
        entity(5, 'GMN5', 'e2', ['after a blank']),
        // With a name, which its first line gives it.
        entity(9, 'N2', 'e3', ['named']),
        // And one the engine tells only the shape of.
        entity(12, '..', 'e4', ['shaped']),
        // Its text reads as a note of one line: it is still the note above.
        entity(15, 'GMN9', 'e5', ['note: it matters'])
      )
    ).toEqual([0, 4, 8, 11, 14]);

    expect(
      taken(
        source,
        // Another note's text.
        entity(1, 'GMN3', 'e1', ['named']),
        // Past the end of the note above.
        entity(5, 'GMN5', 'e2', ['named']),
        // Another name than the one the line above gives.
        entity(9, 'N3', 'e3', ['named']),
        // A name of another length; one longer could be that name inside something.
        entity(12, '.', 'e4', ['shaped']),
        // The line above starts no note.
        entity(18, 'GMN11', 'e6', ['later text']),
        // The line above ends one.
        entity(4, 'GMN13', 'e7', ['note top of A']),
        // On the line that starts it, as the engine does not name one.
        entity(0, 'GMN15', 'e8', ['two lines'])
      )
    ).toEqual([null, null, null, null, null, null, null]);
  });

  it('takes a note of several lines whose colours are written with colons', () => {
    const source = ['class A', 'note right of A #pink;line:blue', '  body text', 'end note', 'note left of A #pink;line:blue : one line'].join('\n');

    expect(taken(source, entity(2, 'GMN3', 'e1', ['body text']), entity(4, 'GMN5', 'e2', ['one line']))).toEqual([1, 4]);
  });

  it('looks for the text of a note of several lines no further than fifty lines down', () => {
    const body = (lines: number): string => ['note right of A', ...Array.from({ length: lines }, () => '  filler'), '  far text', 'end note'].join('\n');

    expect(taken(body(49), entity(1, 'GMN3', 'e1', ['far text']))).toEqual([0]);
    expect(taken(body(50), entity(1, 'GMN3', 'e1', ['far text']))).toEqual([null]);
  });

  it('names an end of a link by a note of several lines only where the line spells it', () => {
    const source = ['class A', 'note as N2', '  named', 'end note', 'A .. N2', 'note right of A', '  joined', 'end note'].join('\n');

    expect(
      taken(
        source,
        entity(0, 'A', 'e1'),
        entity(2, 'N2', 'e2', ['named']),
        link(4, 'e1', 'e2'),
        entity(6, 'GMN5', 'e3', ['joined']),
        // The line that joins a note to what it is of is drawn from the note's text, which names neither.
        link(6, 'e3', 'e1')
      )
    ).toEqual([0, 1, 4, 5, null]);
  });

  it('takes a title, a header, a footer, a caption and a legend by the word their line starts with', () => {
    const source = ['title Orders', 'left header Draft', 'center footer Page', 'caption Figure 1', 'legend right', '  words', 'end legend', 'class title'].join('\n');

    expect(
      taken(
        source,
        drawn(0, 'title', { texts: ['Orders'] }),
        drawn(1, 'header', { texts: ['Draft'] }),
        drawn(2, 'footer', { texts: ['Page'] }),
        drawn(3, 'caption', { texts: ['Figure 1'] }),
        drawn(4, 'legend', { texts: ['words'] }),
        // The word is not what the line starts with.
        drawn(7, 'title', { texts: ['Orders'] }),
        drawn(0, 'header', { texts: ['Orders'] }),
        // Nothing known is drawn from a line by this word.
        drawn(0, 'frame', { texts: ['Orders'] })
      )
    ).toEqual([0, 1, 2, 3, 4, null, null, null]);
  });

  it('leaves out what a procedure made where the calls were not read: the line is the one that makes it', () => {
    const source = ['!procedure $svc($alias, $label)', 'participant "$label" as $alias', '!endprocedure', '$svc(api, "Orders API")', '$svc(db, "Orders DB")', 'api -> db : save'].join('\n');
    const api = entity(1, 'api', 'p1', ['Orders API'], 'participant participant-head');
    const db = entity(1, 'db', 'p2', ['Orders DB'], 'participant participant-head');

    // The message is written in the diagram, and names both.
    expect(taken(source, api, db, link(5, 'p1', 'p2', ['save'], 'message'))).toEqual([null, null, 5]);
  });
});

describe('elementLines with the calls of the diagram', () => {
  /** What the engine names for a diagram of C4: lines of the library, which here are other lines. */
  const C4 = [
    '@startuml',
    '!include <C4/C4_Container>',
    'Person(user, "User")',
    'System_Boundary(b, "Shop") {',
    '  Container(web, "Web", "Vue")',
    '}',
    'Rel(user, web, "uses")',
    '@enduml',
  ].join('\n');
  const declared = (...names: [string, number][]): DiagramCalls => ({
    declared: names.map(([name, line]) => ({ name, line })),
    linked: [],
    procedures: [],
  });

  it('leads what a call of a bundled library declares to that call, before a line of the number the engine names', () => {
    const user = entity(377, 'user', 'ent1', ['«person»', 'User']);
    const boundary = entity(1690, 'b', 'ent2', ['Shop'], 'cluster');
    // Line 6 of this diagram is the Rel, which names it.
    const web = entity(6, 'b.web', 'ent3', ['«container»', 'Web']);
    const uses = link(1803, 'ent1', 'ent3', ['uses']);
    const calls = declared(['user', 2], ['b', 3], ['web', 4]);

    expect(takenWith(C4, calls, user, boundary, web, uses)).toEqual([2, 3, 4, null]);
    // Without the calls, the Rel takes the container, and the rest leads nowhere.
    expect(taken(C4, user, boundary, web, uses)).toEqual([null, null, 6, null]);
  });

  it('takes the shape of a name a call declares where the call shows what is drawn, and a link between such by their calls', () => {
    const source = ['@startuml', '!include <C4/C4_Context>', 'Person(注文, "Orders")', 'System(在庫表, "Stock")', '注文 --> 在庫表', '@enduml'].join('\n');
    // To the engine, a name of two characters and one of three, the second
    // ending as the first does.
    const orders = entity(377, '..', 'ent1', ['«person»', 'Orders']);
    const stock = entity(399, '...', 'ent2', ['«system»', 'Stock']);
    const between = link(4, 'ent1', 'ent2');
    const calls = declared(['注文', 2], ['在庫表', 3]);

    expect(takenWith(source, calls, orders, stock, between)).toEqual([2, 3, 4]);
    expect(taken(source, orders, stock, between)).toEqual([null, null, null]);
    // A line that does not show what is drawn tells nothing of which it is.
    const unlabelled = source.replace('"Orders"', '"Buyer"');
    expect(takenWith(unlabelled, calls, orders, stock, between)).toEqual([null, 3, null]);
  });

  it('takes nothing for a name that two calls declare, that names two elements, or for an element two names name', () => {
    const user = entity(377, 'user', 'ent1', ['User']);
    expect(takenWith(C4, declared(['user', 2], ['user', 3]), user)).toEqual([null]);
    const first = entity(71, 'b.web', 'ent2', ['Web']);
    const second = entity(71, 'c.web', 'ent3', ['Web']);
    expect(takenWith(C4, declared(['web', 4]), first, second)).toEqual([null, null]);
    expect(takenWith(C4, declared(['web', 4], ['b.web', 5]), first)).toEqual([null]);
    // The parts of one element share what links name it by.
    const head = entity(377, 'user', 'p1', ['User'], 'participant participant-head');
    const tail = entity(378, 'user', 'p1', ['User'], 'participant participant-tail');
    expect(takenWith(C4, declared(['user', 2]), head, tail)).toEqual([2, 2]);
  });

  /** A procedure with a body of one line, at line 2. */
  const SERVICES = [
    '@startuml',
    '!procedure $svc($alias, $label="Service")',
    'participant "$label" as $alias',
    '!endprocedure',
    '$svc(web, "Web")',
    '$svc($label = "Orders API", $alias = api)',
    '$svc(db)',
    'web -> api : asks',
    '@enduml',
  ].join('\n');
  const call = (line: number, from: number, last: number, values: Record<string, string>) => ({
    line,
    from,
    last,
    values: new Map(Object.entries(values)),
  });
  const services: DiagramCalls = {
    declared: [],
    linked: [],
    procedures: [
      call(4, 2, 2, { $alias: 'web', $label: 'Web' }),
      call(5, 2, 2, { $alias: 'api', $label: 'Orders API' }),
      call(6, 2, 2, { $alias: 'db', $label: 'Service' }),
    ],
  };

  it('leads what a procedure of the diagram makes to the call, by the line of its body with the texts of the call in place', () => {
    const web = entity(2, 'web', 'p1', ['Web'], 'participant participant-head');
    const api = entity(2, 'api', 'p2', ['Orders API'], 'participant participant-head');
    const db = entity(2, 'db', 'p3', ['Service'], 'participant participant-head');
    const lifeline = entity(2, 'web', 'p1', [], 'participant-lifeline');

    expect(takenWith(SERVICES, services, web, api, db, lifeline, link(7, 'p1', 'p2', ['asks'], 'message'))).toEqual([4, 5, 6, 4, 7]);
  });

  it('takes the shape of a name a procedure gives only where the line, with the call in place, shows what is drawn', () => {
    const source = ['!procedure $svc($alias, $label)', 'participant "$label" as $alias', '!endprocedure', '$svc("注文", "受注")', '$svc("在庫", "倉庫")'].join('\n');
    const calls: DiagramCalls = {
      declared: [],
      linked: [],
      procedures: [call(3, 1, 1, { $alias: '注文', $label: '受注' }), call(4, 1, 1, { $alias: '在庫', $label: '倉庫' })],
    };
    expect(takenWith(source, calls, entity(1, '..', 'p1', ['受注']), entity(1, '..', 'p2', ['倉庫']), entity(1, '..', 'p3', ['他']))).toEqual([
      3,
      4,
      null,
    ]);
  });

  it('takes nothing that more than one call, or none, makes', () => {
    const web = entity(2, 'web', 'p1', ['Web']);
    // Two calls give the same.
    const twice: DiagramCalls = { declared: [], linked: [], procedures: [call(4, 2, 2, { $alias: 'web' }), call(5, 2, 2, { $alias: 'web' })] };
    expect(takenWith(SERVICES, twice, web)).toEqual([null]);
    // The line is not in the body the call runs, as for what a procedure makes in the body of another.
    expect(takenWith(SERVICES, { declared: [], linked: [], procedures: [call(4, 3, 3, { $alias: 'web' })] }, web)).toEqual([null]);
    // The call gives the alias no text the line could name it by.
    expect(takenWith(SERVICES, { declared: [], linked: [], procedures: [call(4, 2, 2, { $label: 'Web' })] }, web)).toEqual([null]);
    // A body that names it as it is: its line.
    const fixed = ['!procedure $fixed()', 'class Fixed', '!endprocedure', '$fixed()'].join('\n');
    expect(takenWith(fixed, { declared: [], linked: [], procedures: [call(3, 1, 1, {})] }, entity(1, 'Fixed', 'e1', ['C', 'Fixed']))).toEqual([1]);
  });

  /** A diagram of C4 whose calls draw links: the engine names lines of the library for them, past the end of this text. */
  const LINKS = [
    '@startuml',
    '!include <C4/C4_Container>',
    'Person(user, "User")',
    'System_Boundary(b, "Shop") {',
    '  Container(web, "Web", "Vue")',
    '}',
    'Rel(user, web, "Uses", "HTTPS")',
    'Rel_U(web, user, "Sends the\\nbill")',
    'Rel(user, web, "Uses it again")',
    'Rel(user, b, $text)',
    '@enduml',
  ].join('\n');
  const rel = (line: number, from: string, to: string, label: string | null): LinkCall => ({ line, from, to, label });
  const linking = (...linked: LinkCall[]): DiagramCalls => ({
    declared: [
      { name: 'user', line: 2 },
      { name: 'b', line: 3 },
      { name: 'web', line: 4 },
    ],
    linked,
    procedures: [],
  });
  /** Where `links` lead, drawn between the three elements of {@link LINKS}: `ent1`, the user, `ent2`, the shop, and `ent3`, the web. */
  const led = (calls: DiagramCalls, ...links: DrawnElement[]): (number | null)[] =>
    takenWith(
      LINKS,
      calls,
      entity(377, 'user', 'ent1', ['«person»', 'User']),
      entity(1690, 'b', 'ent2', ['Shop'], 'cluster'),
      entity(71, 'b.web', 'ent3', ['«container»', 'Web']),
      ...links
    ).slice(3);

  it('leads a link a call of a bundled library draws to the call that names its two ends and whose label it spells', () => {
    const calls = linking(
      rel(6, 'user', 'web', 'Uses'),
      rel(7, 'web', 'user', 'Sends the\\nbill'),
      rel(8, 'user', 'web', 'Uses it again'),
      rel(9, 'user', 'b', null)
    );
    const uses = link(1803, 'ent1', 'ent3', ['Uses', '[HTTPS]']);
    // The engine turns around a link that goes up, and draws a text in pieces.
    const bill = link(1841, 'ent1', 'ent3', ['Sends', 'the', 'bill']);
    // Two labels are spelt here: the longer is the one drawn.
    const again = link(1803, 'ent1', 'ent3', ['Uses', 'it', 'again']);

    expect(led(calls, uses, bill, again)).toEqual([6, 7, 8]);
    // As a message, with the number C4 writes before the label of a step.
    expect(led(calls, link(404, 'ent3', 'ent1', ['3:', 'Sends', 'the', 'bill'], 'message'))).toEqual([7]);
    // A label put together when the text runs is not at hand: the call counts as the one that names those two ends.
    expect(led(calls, link(1803, 'ent1', 'ent2', ['Pays']))).toEqual([9]);
    // Without what the calls link, none.
    expect(led(linking(), uses, bill, again)).toEqual([null, null, null]);
    expect(taken(LINKS, uses)).toEqual([null]);
  });

  it('takes an end the engine gives only the shape of by how the call that declares it spells it', () => {
    const source = [
      '@startuml',
      '!include <C4/C4_Context>',
      'Person(顧客, "お客")',
      'System(店舗, "店")',
      'System(倉庫, "倉")',
      'Rel(顧客, 店舗, "注文する")',
      'Rel(店舗, 倉庫, "出荷する")',
      '@enduml',
    ].join('\n');
    // To the engine, three names of two characters.
    const customer = entity(377, '..', 'ent1', ['«person»', 'お', '客']);
    const store = entity(399, '..', 'ent2', ['«system»', '店']);
    const depot = entity(399, '..', 'ent3', ['«system»', '倉']);
    const orders = link(1803, 'ent1', 'ent2', ['注', '文', 'す', 'る']);
    const ships = link(1803, 'ent2', 'ent3', ['出', '荷', 'す', 'る']);
    const calls: DiagramCalls = {
      declared: [
        { name: '顧客', line: 2 },
        { name: '店舗', line: 3 },
        { name: '倉庫', line: 4 },
      ],
      linked: [rel(5, '顧客', '店舗', '注文する'), rel(6, '店舗', '倉庫', '出荷する')],
      procedures: [],
    };

    expect(takenWith(source, calls, customer, store, depot, orders, ships)).toEqual([2, 3, 4, 5, 6]);
    // An element no call is seen to declare is spelt nowhere, and no call names it.
    expect(takenWith(source, { ...calls, declared: calls.declared.slice(1) }, customer, store, depot, orders, ships)).toEqual([null, 3, 4, null, 6]);
  });

  it('takes no call for a link where the calls are not told apart, nor one call for two links', () => {
    const uses = (): DrawnElement => link(1803, 'ent1', 'ent3', ['Uses']);
    // Two calls give the same.
    const same = linking(rel(6, 'user', 'web', 'Uses'), rel(8, 'web', 'user', 'Uses'));
    expect(led(same, uses())).toEqual([null]);
    expect(led(same, uses(), uses())).toEqual([null, null]);
    // The label does not spell what is drawn: the link of a call in a body or in an included file, or a label with markup.
    expect(led(linking(rel(6, 'user', 'web', 'direct')), link(1803, 'ent1', 'ent3', ['goes']))).toEqual([null]);
    expect(led(linking(rel(6, 'user', 'web', 'Sends **mail**')), link(1803, 'ent1', 'ent3', ['Sends', 'mail****']))).toEqual([null]);
    expect(led(linking(rel(6, 'user', 'web', '')), link(1803, 'ent1', 'ent3', ['.']))).toEqual([null]);
    // One call draws one link: two that spell its label are not told apart.
    expect(led(linking(rel(6, 'user', 'web', 'Uses')), uses(), link(1803, 'ent1', 'ent3', ['Uses', 'more']))).toEqual([null, null]);
    expect(led(linking(rel(6, 'user', 'web', null)), uses(), link(1803, 'ent1', 'ent3', ['Pays']))).toEqual([null, null]);
    // A label that is not at hand, next to another call that names the two ends: either may draw it.
    const untold = linking(rel(6, 'user', 'web', null), rel(8, 'web', 'user', 'Refunds'));
    expect(led(untold, link(1803, 'ent1', 'ent3', ['Pays']), link(1803, 'ent3', 'ent1', ['Refunds']))).toEqual([null, 8]);
    // The call names other ends, or an element the drawing does not have.
    expect(led(linking(rel(6, 'user', 'b', 'Uses')), uses())).toEqual([null]);
    expect(led(linking(rel(6, 'user', 'other', 'Uses')), uses())).toEqual([null]);
    expect(led(linking(rel(6, 'user', 'web', 'Uses')), link(1803, 'ent1', 'ent9', ['Uses']))).toEqual([null]);
  });

  /** A procedure with a body of two lines, at lines 2 and 3, each of which draws a message. */
  const ASKS = [
    '@startuml',
    '!procedure $ask($from, $to, $text)',
    '$from -> $to : $text',
    '$to --> $from : done',
    '!endprocedure',
    'participant Web',
    'participant Api',
    'participant Stock',
    '$ask(Web, Api, "price?")',
    '$ask(Api, Stock, "how many?")',
    '$ask(Web, Api, "again?")',
    '@enduml',
  ].join('\n');
  const asks: DiagramCalls = {
    declared: [],
    linked: [],
    procedures: [
      call(8, 2, 3, { $from: 'Web', $to: 'Api', $text: 'price?' }),
      call(9, 2, 3, { $from: 'Api', $to: 'Stock', $text: 'how many?' }),
      call(10, 2, 3, { $from: 'Web', $to: 'Api', $text: 'again?' }),
    ],
  };
  const message = (line: number, from: string, to: string, text: string): DrawnElement => link(line, from, to, [text], 'message');
  /** Where `messages` lead, drawn between the three participants of {@link ASKS}: `p1`, `p2` and `p3`. */
  const asked = (calls: DiagramCalls | null, ...messages: DrawnElement[]): (number | null)[] =>
    takenWith(
      ASKS,
      calls,
      entity(5, 'Web', 'p1', ['Web'], 'participant participant-head'),
      entity(6, 'Api', 'p2', ['Api'], 'participant participant-head'),
      entity(7, 'Stock', 'p3', ['Stock'], 'participant participant-head'),
      ...messages
    ).slice(3);

  it('leads a link or a message a procedure of the diagram makes to the call that names its two ends, and of several to the one that shows its text', () => {
    expect(
      asked(
        asks,
        message(2, 'p1', 'p2', 'price?'),
        message(3, 'p2', 'p1', 'done'),
        message(2, 'p2', 'p3', 'how many?'),
        message(3, 'p3', 'p2', 'done'),
        message(2, 'p1', 'p2', 'again?'),
        message(3, 'p2', 'p1', 'done')
      )
      // Two calls answer the first with the same words: neither is told from the other.
    ).toEqual([8, null, 9, 9, 10, null]);
    // Without the calls, the lines of the body name no end.
    expect(asked(null, message(2, 'p1', 'p2', 'price?'), message(3, 'p3', 'p2', 'done'))).toEqual([null, null]);
  });

  it('takes no call for what a procedure draws twice from one line, or from a line no call runs', () => {
    // One call runs a line once: what a loop there draws twice is not told apart.
    expect(asked(asks, message(2, 'p2', 'p3', 'how many?'), message(2, 'p2', 'p3', 'how many?'))).toEqual([null, null]);
    // The line is not in the body the call runs, or the call gives an end no text.
    const outside = { ...asks, procedures: [call(9, 3, 3, { $from: 'Api', $to: 'Stock' })] };
    expect(asked(outside, message(2, 'p2', 'p3', 'how many?'))).toEqual([null]);
    expect(asked({ ...asks, procedures: [call(9, 2, 3, { $from: 'Api' })] }, message(2, 'p2', 'p3', 'how many?'))).toEqual([null]);
    // A line of a body that names both ends as it is: that line.
    const fixed = ['!procedure $ping()', 'Web -> Api : ping', '!endprocedure', 'participant Web', 'participant Api', '$ping()'].join('\n');
    expect(
      takenWith(
        fixed,
        { declared: [], linked: [], procedures: [call(5, 1, 1, {})] },
        entity(3, 'Web', 'p1', ['Web']),
        entity(4, 'Api', 'p2', ['Api']),
        message(1, 'p1', 'p2', 'ping')
      )
    ).toEqual([3, 4, 1]);
  });
});

describe('elementLines with the files the diagram includes', () => {
  const including = (files: string[][], given: [text: string, line: number][] = [], above: [name: string, line: number][] = []): DiagramCalls => ({
    declared: [],
    linked: [],
    procedures: [],
    included: { files, given: new Map(given), above: new Map(above) },
  });

  it('leads nowhere from an element that the line of that number in a file names as well', () => {
    const source = ['@startuml', '!include parts.puml', 'shop -> 注文 : order', '注文 -> db : save', 'db -> web : ask', '@enduml'].join('\n');
    const shop = entity(1, 'shop', 'p1');
    const orders = entity(2, '..', 'p2', ['注文']);
    const db = entity(3, 'db', 'p3');
    const web = entity(4, 'web', 'p4');
    const messages = [link(2, 'p1', 'p2', ['order'], 'message'), link(3, 'p2', 'p3', ['save'], 'message'), link(4, 'p3', 'p4', ['ask'], 'message')];
    const parts = ["' shared", 'participant shop', 'participant 注文', 'participant db', 'participant other'];

    // The messages are the diagram's: their lines name both ends as before.
    expect(takenWith(source, including([[], parts]), shop, orders, db, web, ...messages)).toEqual([null, null, null, 4, 2, 3, 4]);
    // Not read, or the lines of a file that name others.
    expect(taken(source, shop, orders, db, web, ...messages)).toEqual([null, 2, 3, 4, 2, 3, 4]);
    expect(takenWith(source, including([['', '', 'shop', 'participant 在庫', 'db']]), shop, orders, db, web)).toEqual([null, 2, 3, 4]);
    // The diagram declared them before it read the file: on this line, not on another.
    expect(takenWith(source, including([[], parts], [['db', 1]], [['注文', 2], ['db', 1]]), orders, db)).toEqual([2, null]);
  });

  it('leads nowhere from a mark, a note or a title that the line of that number in a file may be', () => {
    const source = ['title Orders', 'state Idle', '[*] --> Idle', 'note right of Idle : check here', 'note left of Idle', '  two lines', 'end note'].join('\n');
    const drawing = [
      drawn(0, 'title', { texts: ['Orders'] }),
      entity(2, '.start.', 'e1', [], 'start_entity'),
      entity(3, 'GMN3', 'e2', ['check here']),
      entity(5, 'GMN5', 'e3', ['two', 'lines']),
    ];
    const file = ['title Shared', '', 'Busy --> [*]', 'note right of Busy : check here', 'note top of Busy', 'other lines', 'end note'];

    expect(takenWith(source, including([file]), ...drawing)).toEqual([null, null, null, null]);
    expect(takenWith(source, including([['state Busy', '[*] --> Busy', 'Busy --> Done', 'title Shared', '', 'other lines']]), ...drawing)).toEqual([0, 2, 3, 4]);
  });

  it('leads nowhere from an element whose name a call or a value gives above the line that names it', () => {
    const source = ['@startuml', '!include parts.puml', '$service(shop)', 'web -> shop : ask', 'shop -> 注文 : order', '注文 -> db : save', '@enduml'].join('\n');
    const elements = [entity(3, 'shop', 'p1'), entity(3, 'web', 'p2'), entity(4, '..', 'p3', ['注文']), entity(5, 'db', 'p4')];
    const files = [['!procedure $service($name)', '', '', 'participant $name', '!endprocedure']];

    expect(takenWith(source, including(files, [['shop', 2], ['注文', 1], ['在庫', 1]]), ...elements)).toEqual([null, 3, null, 5]);
    // Given on the line, or below it, the name was there already; one of another text as long is another.
    expect(takenWith(source, including(files, [['shop', 3], ['db', 6], ['在庫', 1]]), ...elements)).toEqual([3, 3, 4, 5]);
    // The part after what holds it is given.
    expect(takenWith('\nclass Order', including(files, [['Order', 0]]), entity(1, 'shop.Order', 'e1', ['C', 'Order']))).toEqual([null]);
  });

  it('leads what a procedure of the diagram makes to its call, unless the line of a file names that too', () => {
    const source = ['!procedure $svc($alias)', 'participant $alias', '!endprocedure', '!include parts.puml', '$svc(web)'].join('\n');
    const calls = (file: string[]): DiagramCalls => ({
      ...including([file], [['web', 0]]),
      procedures: [{ line: 4, from: 1, last: 1, values: new Map([['$alias', 'web']]) }],
    });
    expect(takenWith(source, calls(['', 'participant other']), entity(1, 'web', 'p1'))).toEqual([4]);
    expect(takenWith(source, calls(['', 'participant web']), entity(1, 'web', 'p1'))).toEqual([null]);
  });
});
