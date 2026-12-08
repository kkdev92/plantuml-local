import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { BUNDLED_LIBRARIES } from '../../src/core/libraries';
import { libraryEntries, libraryPathAt } from '../../src/includes/library-paths';

const TAB = String.fromCharCode(9);

describe('libraryPathAt', () => {
  it('finds the path of a library being written after an include, from its < to the cursor', () => {
    expect(libraryPathAt('!include <', 10)).toEqual({ start: 10, end: 10, typed: '', closed: false });
    expect(libraryPathAt('!include <azure/Comp', 20)).toEqual({ start: 10, end: 20, typed: 'azure/Comp', closed: false });
    // The cursor inside what is written: the path goes on to its end.
    expect(libraryPathAt('!include <azure/Compute/AzureFunction', 16)).toEqual({
      start: 10,
      end: 37,
      typed: 'azure/',
      closed: false,
    });
  });

  it('says whether the path is closed, and ends it there', () => {
    expect(libraryPathAt('!include <C4/C4_Context>', 13)).toEqual({ start: 10, end: 23, typed: 'C4/', closed: true });
    expect(libraryPathAt('!include <>', 10)).toEqual({ start: 10, end: 10, typed: '', closed: true });
    // What follows the path stays out of it.
    expect(libraryPathAt("!include <C4/C4> /' the core '/", 13)).toEqual({ start: 10, end: 15, typed: 'C4/', closed: true });
    expect(libraryPathAt('!include <C4/ and more', 13)).toEqual({ start: 10, end: 13, typed: 'C4/', closed: false });
  });

  it('reads the directives that include a library, however they are spaced', () => {
    expect(libraryPathAt('!include_once <C4/', 18)?.typed).toBe('C4/');
    expect(libraryPathAt('!include_many <C4/', 18)?.typed).toBe('C4/');
    expect(libraryPathAt(`  !include${TAB} <az`, 15)).toEqual({ start: 13, end: 15, typed: 'az', closed: false });
  });

  it.each([
    ['before the <', '!include <C4/', 9],
    ['after the >', '!include <C4/C4>', 16],
    ['a local path', '!include common.puml', 12],
    ['a quoted path', '!include "<C4/', 14],
    ['!includesub, which reads no library', '!includesub <C4/', 16],
    ['another directive', '!includedef <C4/', 16],
    ['a theme', '!theme plain from <C4/', 22],
    ['no space after the directive', '!include<C4/', 12],
    ['a space in the path', '!include < C4/', 14],
    ['a variable in the path', '!include <$lib/', 15],
    ['a function in the path', '!include <%get()/', 17],
    ['a second <', '!include <C4/<', 14],
    ['a line of the diagram', 'A -> B : <C4/', 13],
    ['a comment', "' !include <C4/", 15],
  ])('finds nothing for %s', (_what, line, column) => {
    expect(libraryPathAt(line, column)).toBeNull();
  });
});

describe('libraryEntries', () => {
  const NAMES: Record<string, readonly string[]> = {
    azure: ['AzureCommon', 'all', 'Compute/all', 'Compute/AzureFunction', 'Databases/AzureCosmosDb', 'Compute/AzureBatch'],
    c4: ['C4', 'C4_Context'],
  };
  const asked: string[] = [];
  const fileNames = (library: string): Promise<readonly string[]> => {
    asked.push(library);
    return Promise.resolve(NAMES[library.toLowerCase()] ?? []);
  };
  const entries = async (typed: string): Promise<string[]> =>
    (await libraryEntries(typed, fileNames)).map(({ name, folder }) => (folder ? `${name}/` : name));

  it('offers the bundled libraries before the first slash, as diagrams write them, and reads none', async () => {
    asked.length = 0;
    await expect(entries('')).resolves.toEqual(BUNDLED_LIBRARIES.map(({ label }) => `${label}/`));
    await expect(entries('')).resolves.toEqual(['azure/', 'C4/']);
    expect(asked).toEqual([]);
  });

  it('offers the folders and the files of a library, each once, in the order they are named', async () => {
    await expect(entries('azure/')).resolves.toEqual(['AzureCommon', 'all', 'Compute/', 'Databases/']);
    await expect(entries('C4/')).resolves.toEqual(['C4', 'C4_Context']);
  });

  it('offers the files of a folder', async () => {
    await expect(entries('azure/Compute/')).resolves.toEqual(['all', 'AzureFunction', 'AzureBatch']);
    await expect(entries('azure/Databases/')).resolves.toEqual(['AzureCosmosDb']);
  });

  it('finds a library and a folder in any case, as the engine does', async () => {
    await expect(entries('AZURE/compute/')).resolves.toEqual(['all', 'AzureFunction', 'AzureBatch']);
    await expect(entries('c4/')).resolves.toEqual(['C4', 'C4_Context']);
  });

  it('offers nothing for a library that is not bundled, nor for a folder a library does not have', async () => {
    asked.length = 0;
    await expect(entries('awslib/')).resolves.toEqual([]);
    expect(asked).toEqual([]);
    await expect(entries('azure/Nothing/')).resolves.toEqual([]);
    await expect(entries('azure/Compute/AzureFunction/')).resolves.toEqual([]);
    // A file is no folder, though its name starts another's.
    await expect(entries('azure/Comp/')).resolves.toEqual([]);
  });
});

describe('the paths offered for the bundled libraries', () => {
  const root = join(__dirname, '../..');
  const filesOf = (library: string): Record<string, string> =>
    (JSON.parse(readFileSync(join(root, `assets/declarations/${library}.json`), 'utf8')) as { files: Record<string, string> })
      .files;
  const entriesOf = (library: string): Record<string, unknown> =>
    (JSON.parse(readFileSync(join(root, `assets/stdlib/${library}.json`), 'utf8')) as { entries: Record<string, unknown> })
      .entries;

  it.each(BUNDLED_LIBRARIES.map(({ name }) => name))('name the files the worker serves, and no other: %s', (library) => {
    const files = filesOf(library);
    expect(Object.keys(files).length).toBeGreaterThan(0);
    // The engine asks for a path in lower case; the worker has it under that key.
    expect(Object.keys(files).sort()).toEqual(Object.keys(entriesOf(library)).sort());
    for (const [key, name] of Object.entries(files)) {
      expect(name.toLowerCase()).toBe(key);
      // A name is offered as it is inserted: no space, quote, bracket or selector in it.
      expect(name).toMatch(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/);
    }
  });

  it('are the seven files of C4, and the files and folders of the Azure library', async () => {
    const fileNames = (library: string): Promise<readonly string[]> => Promise.resolve(Object.values(filesOf(library)));
    const c4 = await libraryEntries('C4/', fileNames);
    expect(c4.map(({ name }) => name).sort()).toEqual(
      ['C4', 'C4_Component', 'C4_Container', 'C4_Context', 'C4_Deployment', 'C4_Dynamic', 'C4_Sequence']
    );
    expect(c4.every(({ folder }) => !folder)).toBe(true);

    const azure = await libraryEntries('azure/', fileNames);
    expect(azure.filter(({ folder }) => !folder).map(({ name }) => name).sort()).toEqual(
      ['AzureC4Integration', 'AzureCommon', 'AzureRaw', 'AzureSimplified', 'all']
    );
    expect(azure.filter(({ folder }) => folder)).toHaveLength(22);
    const compute = await libraryEntries('azure/Compute/', fileNames);
    expect(compute.map(({ name }) => name)).toContain('AzureFunction');
    expect(compute.every(({ folder }) => !folder)).toBe(true);
  });
});
