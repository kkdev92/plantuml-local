import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IncludeLoader, ReplayFinding } from '../../src/core/types';
import type { IncludeLabels } from '../../src/includes/describe';
import { drawInDocuments, type Renderer } from '../../src/includes/host';
import { ReadSnapshot } from '../../src/includes/snapshot';

/** The few parts of `vscode` that drawing with includes reads. */
const fake = vi.hoisted(() => {
  const state = {
    trusted: true,
    folder: '',
    open: [] as { uri: { scheme: string; fsPath: string }; isDirty?: boolean; getText(): string }[],
  };
  const file = (fsPath: string): { scheme: string; fsPath: string; toString(): string } => ({
    scheme: 'file',
    fsPath,
    toString: () => `file://${fsPath}`,
  });
  return { state, file, parse: (value: string) => file(value.replace(/^file:\/\//, '')) };
});

vi.mock('vscode', () => ({
  Uri: { file: fake.file, parse: fake.parse },
  workspace: {
    get isTrusted(): boolean {
      return fake.state.trusted;
    },
    getWorkspaceFolder: (uri: { fsPath: string }) =>
      uri.fsPath.startsWith(`${fake.state.folder}${sep}`) ? { uri: fake.file(fake.state.folder) } : undefined,
    get textDocuments() {
      return fake.state.open;
    },
  },
}));

const labels = new Proxy({} as IncludeLabels, {
  get: (_target, name) => (typeof name === 'string' && /^(setting|extension|too)/.test(name) ? () => name : name),
});

const hash = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** An engine that asks for `paths` in turn, from the diagram, and draws what it was given. */
const asking = (...paths: string[]): Renderer & { draw: ReturnType<typeof vi.fn> } => ({
  draw: vi.fn(async (_source: string, _dark: boolean, load?: IncludeLoader) => {
    const given: string[] = [];
    for (const path of paths) {
      try {
        given.push((await load?.(path, null, 'include'))?.text ?? 'no loader');
      } catch {
        given.push('failed');
      }
    }
    return { svg: `<svg>${given.join('|')}</svg>`, libraries: [] };
  }),
});

const nothing = (): ReplayFinding[] => [];

describe('drawInDocuments', () => {
  let temp: string;
  let root: string;
  let docs: string;
  let common: string;
  let document: string;
  const host = { includePaths: (): unknown => ['lib'], labels };
  const diagram = '@startuml\n!include common.puml\n@enduml';

  it('watches an included file as soon as the engine has it, even if drawing later fails', async () => {
    const remember = vi.fn();
    const renderer: Renderer = {
      draw: async (_source: string, _dark: boolean, load?: IncludeLoader) => {
        await load?.('common.puml', null, 'include');
        expect(remember).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([expect.stringContaining('common.puml')]));
        throw new Error('engine stopped');
      },
    };
    await expect(drawInDocuments(renderer, { ...host, remember })(diagram, false, document)).rejects.toThrow('engine stopped');
  });

  beforeEach(async () => {
    temp = await realpath(await mkdtemp(join(tmpdir(), 'plantuml-local-host-')));
    root = join(temp, 'ws');
    docs = join(root, 'docs');
    await mkdir(docs, { recursive: true });
    await mkdir(join(root, 'lib'), { recursive: true });
    common = join(docs, 'common.puml');
    await writeFile(common, 'Alice -> Bob\n');
    document = fake.file(join(docs, 'guide.md')).toString();
    fake.state.folder = root;
    fake.state.trusted = true;
    fake.state.open = [];
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  it('refuses the first page when a local fragment supplies a break or its definition', async () => {
    const draw = drawInDocuments(asking('common.puml'), host);
    const text = '@startuml\nA -> B : first\n!include common.puml\nB -> A : second\n@enduml';
    await writeFile(common, 'newpage\n');
    await expect(draw(text, false, document)).rejects.toThrow(/newpage/);
    await expect(draw(text.replace('@startuml', '@startuml\nignore newpage'), false, document)).resolves.toHaveProperty('svg');
    await writeFile(common, '!define BREAK newpage\n');
    await expect(draw(text, false, document)).resolves.toHaveProperty('svg');
    await expect(draw(text.replace('B -> A', 'BREAK\nB -> A'), false, document)).rejects.toThrow(/newpage/);
    await writeFile(common, 'note over A\nnewpage\nend note\n');
    await expect(draw(text, false, document)).resolves.toHaveProperty('svg');
  });

  it('checks a command defined in the parent and used only in an included file', async () => {
    const draw = drawInDocuments(asking('common.puml'), host);
    await writeFile(common, 'BREAK\n');
    const text = '@startuml\n!define BREAK newpage\nA -> B\n!include common.puml\nB -> A\n@enduml';
    await expect(draw(text, false, document)).rejects.toThrow(/newpage/);
    await expect(draw(text.replace('newpage', 'title Example'), false, document)).resolves.toHaveProperty('svg');
  });

  it('follows nested fragments by the requesting file and keeps the surrounding text', async () => {
    await writeFile(common, '!include inner.puml\n');
    await writeFile(join(docs, 'inner.puml'), 'newpage\n');
    const draw = drawInDocuments({
      async draw(_source, _dark, load) {
        const parent = await load?.('common.puml', null, 'include');
        await load?.('inner.puml', parent?.id ?? null, 'include');
        return { svg: '<svg/>', libraries: [] };
      },
    }, host);
    const text = '@startuml\nA -> B\n!include common.puml\nB -> A\n@enduml';
    await expect(draw(text, false, document)).rejects.toThrow(/newpage/);
    await expect(draw(text.replace('!include common.puml', 'note over A\n!include common.puml\nend note'), false, document))
      .resolves.toHaveProperty('svg');
    await writeFile(join(docs, 'inner.puml'), '!$head = "new"\n');
    await expect(draw(text.replace('B -> A', '!$cut = $head + "page"\n$cut\nB -> A'), false, document)).rejects.toThrow(/newpage/);
  });

  it('uses the correct parent for equal relative paths and bounds a cycle', async () => {
    for (const folder of ['left', 'right']) {
      await mkdir(join(docs, folder));
      await writeFile(join(docs, folder, 'outer.puml'), '!include inner.puml\n');
      await writeFile(join(docs, folder, 'inner.puml'), folder === 'left' ? 'newpage' : '!include outer.puml');
    }
    const draw = drawInDocuments({
      async draw(_source, _dark, load) {
        for (const folder of ['left', 'right']) {
          const parent = await load?.(folder + '/outer.puml', null, 'include');
          const child = await load?.('inner.puml', parent?.id ?? null, 'include');
          if (folder === 'right') {
            await load?.('outer.puml', child?.id ?? null, 'include');
          }
        }
        return { svg: '<svg/>', libraries: [] };
      },
    }, host);
    const text = '@startuml\nA -> B\n!include left/outer.puml\n!include right/outer.puml\nB -> A\n@enduml';
    await expect(draw(text, false, document)).rejects.toThrow(/newpage/);
    await writeFile(join(docs, 'left', 'inner.puml'), 'A -> B : newpage');
    await expect(draw(text, false, document)).resolves.toHaveProperty('svg');
  });

  it('says what a drawing for an export was drawn from: where it looked, what it asked for in order, and each file delivered once', async () => {
    const draw = drawInDocuments(asking('common.puml', 'gone.puml', 'common.puml'), host, new ReadSnapshot(nothing));

    const { inputs } = await draw('@startuml\n!include common.puml\n!include gone.puml\n@enduml', false, document);

    expect(inputs).toEqual({
      context: { root, folder: docs, searchFolders: [join(root, 'lib')] },
      requests: [
        { path: 'common.puml', from: null, kind: 'include', outcome: 'read', file: common, looked: [] },
        {
          path: 'gone.puml',
          from: null,
          kind: 'include',
          outcome: 'missing:searched',
          file: null,
          looked: [join(docs, 'gone.puml'), join(root, 'lib', 'gone.puml')],
        },
        { path: 'common.puml', from: null, kind: 'include', outcome: 'read', file: common, looked: [] },
      ],
      files: [{ file: common, sha256: hash('Alice -> Bob\n'), origin: 'disk', findings: [] }],
    });
  });

  it('says a diagram without a local include looked for nothing, and a drawing not for an export says nothing', async () => {
    const plain = '@startuml\nAlice -> Bob\n@enduml';

    expect((await drawInDocuments(asking(), host, new ReadSnapshot(nothing))(plain, false, document)).inputs).toEqual({
      context: null,
      requests: [],
      files: [],
    });
    expect(await drawInDocuments(asking('common.puml'), host)(diagram, false, document)).not.toHaveProperty('inputs');
  });

  it('draws again from what it read first, though the file changed in between, as an export draws a diagram in another palette', async () => {
    const renderer = asking('common.puml');
    const draw = drawInDocuments(renderer, host, new ReadSnapshot(nothing));

    const first = await draw(diagram, false, document);
    await writeFile(common, 'Carol -> Dave\n');
    const again = await draw(diagram, true, document);
    const afresh = await drawInDocuments(renderer, host, new ReadSnapshot(nothing))(diagram, false, document);

    expect(again.svg).toBe(first.svg);
    expect(again.inputs).toEqual(first.inputs);
    expect(afresh.svg).toBe('<svg>Carol -> Dave\n</svg>');
  });

  it('says a file was delivered as an editor holds it, and looks where the export first looked, though the workspace changed since', async () => {
    fake.state.open = [{ uri: fake.file(common), getText: () => 'Edited -> Text\n' }];
    const draw = drawInDocuments(asking('common.puml'), host, new ReadSnapshot(nothing));

    const first = await draw(diagram, false, document);
    fake.state.trusted = false;
    const again = await draw(diagram, false, document);

    expect(first.inputs?.files).toEqual([{ file: common, sha256: hash('Edited -> Text\n'), origin: 'editor', findings: [] }]);
    expect(again.inputs).toEqual(first.inputs);
  });

  it('says why nothing was read where none may be, in words that stay the same in every language', async () => {
    fake.state.trusted = false;
    const untrusted = await drawInDocuments(asking('common.puml'), host, new ReadSnapshot(nothing))(diagram, false, document);
    fake.state.trusted = true;
    const refused = await drawInDocuments(asking('/etc/common.puml', '../../outside.puml'), host, new ReadSnapshot(nothing))(
      '@startuml\n!include /etc/common.puml\n@enduml',
      false,
      document
    );

    expect(untrusted.inputs).toMatchObject({
      context: { unavailable: 'untrusted' },
      requests: [{ outcome: 'unavailable:untrusted', file: null, looked: [] }],
      files: [],
    });
    expect(refused.inputs?.requests.map(({ outcome }) => outcome)).toEqual(['path:absolute', 'outside']);
  });

  describe('drawn from saved files alone', () => {
    it('reads a file open with unsaved changes as saved, from disk, and notes it', async () => {
      fake.state.open = [{ uri: fake.file(common), isDirty: true, getText: () => 'Edited -> Text\n' }];
      const snapshot = new ReadSnapshot(nothing, { savedOnly: true });

      const drawn = await drawInDocuments(asking('common.puml'), host, snapshot)(diagram, false, document);

      expect(drawn.svg).toBe('<svg>Alice -> Bob\n</svg>');
      expect(drawn.inputs?.files).toEqual([{ file: common, sha256: hash('Alice -> Bob\n'), origin: 'disk', findings: [] }]);
      expect(snapshot.unsaved()).toEqual([common]);
    });

    it('reads a file open without unsaved changes as the editor has it, and notes nothing', async () => {
      fake.state.open = [{ uri: fake.file(common), isDirty: false, getText: () => 'Saved -> As opened\n' }];
      const snapshot = new ReadSnapshot(nothing, { savedOnly: true });

      const drawn = await drawInDocuments(asking('common.puml'), host, snapshot)(diagram, false, document);

      expect(drawn.inputs?.files).toEqual([{ file: common, sha256: hash('Saved -> As opened\n'), origin: 'editor', findings: [] }]);
      expect(snapshot.unsaved()).toEqual([]);
    });

    it('notes a place found empty that an editor has a file for, with unsaved changes', async () => {
      const gone = join(docs, 'gone.puml');
      fake.state.open = [{ uri: fake.file(gone), isDirty: true, getText: () => 'New -> File\n' }];
      const snapshot = new ReadSnapshot(nothing, { savedOnly: true });

      const drawn = await drawInDocuments(asking('gone.puml'), host, snapshot)('@startuml\n!include gone.puml\n@enduml', false, document);

      expect(drawn.inputs?.requests.map(({ outcome }) => outcome)).toEqual(['missing:searched']);
      expect(snapshot.unsaved()).toEqual([gone]);
    });

    it('notes a file it read that an editor changed before the drawing ended, though the drawing failed', async () => {
      const snapshot = new ReadSnapshot(nothing, { savedOnly: true });
      const renderer: Renderer = {
        draw: vi.fn(async (_source: string, _dark: boolean, load?: IncludeLoader) => {
          await load?.('common.puml', null, 'include');
          fake.state.open = [{ uri: fake.file(common), isDirty: true, getText: () => 'Edited -> Meanwhile\n' }];
          throw new Error('the engine stopped');
        }),
      };

      await expect(drawInDocuments(renderer, host, snapshot)(diagram, false, document)).rejects.toThrow('the engine stopped');
      expect(snapshot.unsaved()).toEqual([common]);
    });

    it('reads a file open with unsaved changes as the editor has it, and notes nothing, for an export asked for', async () => {
      fake.state.open = [{ uri: fake.file(common), isDirty: true, getText: () => 'Edited -> Text\n' }];
      const snapshot = new ReadSnapshot(nothing);

      const drawn = await drawInDocuments(asking('common.puml'), host, snapshot)(diagram, false, document);

      expect(drawn.inputs?.files).toEqual([{ file: common, sha256: hash('Edited -> Text\n'), origin: 'editor', findings: [] }]);
      expect(snapshot.unsaved()).toEqual([]);
    });
  });
});
