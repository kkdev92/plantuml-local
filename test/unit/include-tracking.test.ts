import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

import { changeTo, DependencyFolders, folderKey, foldersAbove, pathKey } from '../../src/includes/tracking';

describe('pathKey', () => {
  it('compares paths without case on Windows and macOS, as their file events are', () => {
    expect(pathKey('C:\\Work\\Docs\\Common.puml', 'win32')).toBe('c:\\work\\docs\\common.puml');
    expect(pathKey('/Users/me/Docs/Common.puml', 'darwin')).toBe('/users/me/docs/common.puml');
    expect(pathKey('/home/me/Docs/Common.puml', 'linux')).toBe('/home/me/Docs/Common.puml');
  });
});

describe('DependencyFolders', () => {
  const a = join('/ws', 'docs', 'a.puml');
  const b = join('/ws', 'docs', 'b.puml');
  const style = join('/ws', 'styles', 'skin.iuml');

  const docs = join('/ws', 'docs');
  const styles = join('/ws', 'styles');

  it('watches the folders of what a render depends on, once each', () => {
    const folders = new DependencyFolders();
    expect(folders.remember([a, b, style])).toBe(true);
    expect([...folders.folders]).toEqual([docs, styles]);
    expect(folders.remember([a])).toBe(false);
    expect(folders.remember([])).toBe(false);
    expect(folders.has(docs)).toBe(true);
    expect(folders.has('/ws')).toBe(false);
  });

  it('keeps the folders of one diagram however often another is drawn as it is edited', () => {
    const folders = new DependencyFolders(2);
    folders.remember([style]);
    for (let edit = 0; edit < 10; edit++) {
      folders.remember([a, b]);
    }
    expect(folders.has(styles)).toBe(true);
  });

  it('forgets the folder looked in longest ago beyond the most it remembers', () => {
    const folders = new DependencyFolders(2);
    folders.remember([style]);
    folders.remember([a]);
    folders.remember([style]);
    expect(folders.remember([join('/other', 'c.puml')])).toBe(true);
    expect([...folders.folders]).toEqual([styles, '/other'].map((folder) => join(folder)));
  });

  it('knows a folder that holds one of them, itself included, and no other', () => {
    const folders = new DependencyFolders();
    folders.remember([a]);
    expect(folders.holds(docs)).toBe(true);
    expect(folders.holds(join('/ws'))).toBe(true);
    expect(folders.holds(join('/ws', 'doc'))).toBe(false);
    expect(folders.holds(a)).toBe(false);
  });

  it('forgets everything at once', () => {
    const folders = new DependencyFolders();
    folders.remember([a, style]);
    folders.clear();
    expect(folders.folders.size).toBe(0);
  });
});

describe('foldersAbove', () => {
  const root = join('/ws');

  it('gives each folder up to the workspace folder it is in', () => {
    expect(foldersAbove(join('/ws', 'a', 'b'), [join('/other'), root])).toEqual([join('/ws', 'a'), root]);
    expect(foldersAbove(join('/ws', 'a'), [root])).toEqual([root]);
  });

  it('gives none for the workspace folder, or outside every one', () => {
    expect(foldersAbove(root, [root])).toEqual([]);
    expect(foldersAbove(join('/wsx', 'a'), [root])).toEqual([]);
    expect(foldersAbove(join('/ws', 'a'), [])).toEqual([]);
  });

  it('goes up to a workspace folder that is a root', () => {
    expect(foldersAbove(join('/ws', 'a'), [sep])).toEqual([root, sep]);
  });
});

describe('changeTo', () => {
  const changes = new Map([
    ['/ws/a.puml', false],
    ['/ws/b.puml', true],
  ]);

  it('tells whether the paths were untouched, only edited, or saved or changed on disk', () => {
    expect(changeTo(['/ws/c.puml'], changes)).toBe('none');
    expect(changeTo(['/ws/a.puml', '/ws/c.puml'], changes)).toBe('edited');
    expect(changeTo(['/ws/a.puml', '/ws/b.puml'], changes)).toBe('saved');
  });

  it('takes a folder created or deleted for a change to everything in it', () => {
    const moved = new Map([[folderKey(join('/ws', 'docs')), true]]);
    expect(changeTo([join('/ws', 'docs', 'parts', 'a.puml')], moved)).toBe('saved');
    expect(changeTo([join('/ws', 'docs')], moved)).toBe('none');
    expect(changeTo([join('/ws', 'docs2', 'a.puml')], moved)).toBe('none');
  });
});
