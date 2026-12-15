import { uml, type GrammarCase } from './types';

export const documentCases: GrammarCase[] = [
  {
    name: 'Chen entities, attributes, relationships and subclasses',
    covers: [
      'command:CommandCreateEntity', 'command:CommandCreateAttribute', 'command:CommandEndGroup',
      'command:CommandAssociate', 'command:CommandSimpleSubclass', 'command:CommandMultiSubclass',
    ],
    source: uml`
      @startchen
      entity Person {
        Id <<key>>
      }
      entity Reader {
      }
      entity Writer {
      }
      relationship Knows {
      }
      Knows -N- Person
      Person ->- Reader
      Person ->- d { Reader, Writer }
      @endchen
    `,
    expect: [
      ['chen', 'keyword.control.diagram'],
      ['entity', 'storage.type'],
      ['Person', 'entity.name.type'],
      ['Id', 'variable.other'],
      ['<<key>>', 'entity.name.tag.stereotype'],
      ['relationship', 'storage.type'],
      ['-N-', 'keyword.operator'],
      ['->-', 'keyword.operator'],
      ['Reader', 'entity.name.type'],
      ['d', 'keyword.other'],
    ],
  },
  {
    name: 'an ASCII formula',
    covers: ['factory:PSystemMathFactory'],
    source: uml`
      @startmath
      x^2
      @endmath
    `,
    expect: [['math', 'keyword.control.diagram']],
  },
  {
    name: 'a LaTeX formula',
    covers: ['factory:PSystemLatexFactory'],
    source: uml`
      @startlatex
      \frac{1}{2}
      @endlatex
    `,
    expect: [['latex', 'keyword.control.diagram']],
  },
  {
    name: 'creole documents: every line is creole text',
    covers: ['factory:PSystemCreoleFactory'],
    source: uml`
      @startcreole
      = Heading
      This is **bold**, //italic// and ""mono"".
      * item
      ** nested
      |= Name |= Value |
      | a | 1 |
      @endcreole
    `,
    expect: [
      ['=', 'punctuation.definition.heading'],
      ['Heading', 'markup.heading'],
      ['bold', 'markup.bold'],
      ['italic', 'markup.italic'],
      ['mono', 'markup.inline.raw'],
      ['*', 'punctuation.definition.list.begin'],
      ['**', 'punctuation.definition.list.begin'],
      ['|=', 'punctuation.separator.table'],
    ],
  },
  {
    name: 'creole documents: horizontal lines (not available in the browser engine)',
    covers: [],
    source: uml`
      @startcreole
      Above
      ----
      Below
      @endcreole
    `,
    expect: [['----', 'punctuation.separator']],
    render: /UHorizontalLine/,
  },
  {
    name: 'the version diagram',
    covers: ['factory:PSystemVersionFactory'],
    source: uml`
      @startuml
      version
      @enduml
    `,
    expect: [['version', 'keyword.other']],
  },
  {
    name: 'the authors diagram',
    covers: [],
    source: uml`
      @startuml
      authors
      @enduml
    `,
    expect: [['authors', 'keyword.other']],
  },
];
