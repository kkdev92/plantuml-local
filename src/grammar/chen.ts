import { BOL, SP, include, named, re, scope, type Rule } from './rules';

/** Chen entity-relationship diagrams. Attribute names can also open a group. */
export const chenRepository: Record<string, Rule> = {
  'diagram-chen': {
    patterns: [
      include('preprocessor'),
      include('common-commands'),
      {
        match: re`(?i)${BOL}\s*+(entity|relationship)${SP}++`,
        captures: { 1: named('storage.type') },
      },
      include('string'),
      include('stereotype'),
      include('color'),
      { match: re`[-=](?:[<>]|[\p{L}\p{N}]+|\([\p{L}\p{N}]+,\s*+[\p{L}\p{N}]+\))?[-=]`, name: scope('keyword.operator') },
      { match: re`[doU](?=\s*+\{\s*+[^\s}])`, name: scope('keyword.other') },
      { match: re`(?i)\bas\b`, name: scope('keyword.other') },
      {
        match: re`${BOL}\s*+([\p{L}\p{N}_.]+)(?=\s*+(?:$|:|<<))`,
        captures: { 1: named('variable.other') },
      },
      { match: re`[\p{L}\p{N}_.]+`, name: scope('entity.name.type') },
    ],
  },
};
