import { existsSync } from 'node:fs';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, expect } from 'vitest';

import { createContextStub, type ContextStub } from './context-stub';
import { createVscodeStub, fsPathOf, type TextEditorStub, type VscodeStub } from './vscode-stub';
import type { ArtifactRecord } from '../../../src/export/history';

/**
 * What the tests of the built extension share (extension*.test.ts): it loads
 * dist/extension.js with a stubbed `vscode` module and activates it, once
 * for each test file that imports this, so that the tests exercise the whole
 * pipeline: fence dispatch → worker render → cache → preview refresh.
 * Requires `npm run bundle`.
 */

const extensionPath = join(__dirname, '../../../dist/extension.js');
export const require = createRequire(import.meta.url);

/**
 * `activate` is asynchronous: the framework builds what it resolves to last,
 * once everything else is registered. VS Code awaits it before
 * reading `extendMarkdownIt` off the resolved value — `getContributedMarkdownItPlugins`
 * in markdown-language-features stores the thenable and awaits it — so this
 * mirrors what the editor does.
 */
interface ExtensionModule {
  activate(context: unknown): Promise<{
    extendMarkdownIt(md: unknown): { renderer: { rules: Record<string, unknown> } };
  }>;
  deactivate(): Promise<void>;
}

export let vscodeStub: VscodeStub;
let extension: ExtensionModule;

export let context: ContextStub;
export let api: Awaited<ReturnType<ExtensionModule['activate']>>;
let restoreLoad: (() => void) | null = null;

type FenceRule = (
  tokens: { type: string; info: string; content: string }[],
  index: number,
  options: unknown,
  env: unknown,
  self: { renderToken: () => string }
) => string;

export function makeMd(fallback?: () => string): { renderer: { rules: { fence?: FenceRule } } } {
  return { renderer: { rules: fallback !== undefined ? { fence: fallback } : {} } };
}

export function callFence(md: { renderer: { rules: { fence?: FenceRule } } }, info: string, content: string): string {
  const rule = md.renderer.rules.fence;
  if (rule === undefined) {
    throw new Error('fence rule missing');
  }
  return rule([{ type: 'fence', info, content }], 0, {}, {}, {
    renderToken: () => '<pre data-fallback="renderToken"></pre>',
  });
}

export async function waitFor(predicate: () => boolean, timeoutMs = 60_000): Promise<boolean> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

export async function waitForRender(
  md: { renderer: { rules: { fence?: FenceRule } } },
  info: string,
  content: string
): Promise<string> {
  let html = '';
  const done = await waitFor(() => {
    html = callFence(md, info, content);
    return !html.includes('plantuml-loading');
  });
  expect(done, 'render did not settle in time').toBe(true);
  return html;
}

beforeAll(async () => {
  expect(existsSync(extensionPath), 'dist/extension.js missing — run `npm run bundle` first').toBe(true);

  vscodeStub = createVscodeStub();

  // dist/extension.js is CJS; intercept its require('vscode').
  const moduleAny = Module as unknown as {
    _load: (request: string, ...rest: unknown[]) => unknown;
  };
  const originalLoad = moduleAny._load.bind(Module);
  moduleAny._load = (request: string, ...rest: unknown[]): unknown => {
    if (request === 'vscode') {
      return vscodeStub;
    }
    return originalLoad(request, ...rest);
  };
  restoreLoad = () => {
    moduleAny._load = originalLoad;
  };

  extension = require(extensionPath) as ExtensionModule;
  context = createContextStub();
  api = await extension.activate(context);
});

afterAll(async () => {
  // `deactivate` is the single cleanup path — it stops the worker thread and
  // cancels the pending refresh. Disposing the subscriptions afterwards only
  // fires the framework's synchronous failsafe, which is idempotent.
  await extension.deactivate();
  for (const subscription of context.subscriptions) {
    subscription.dispose();
  }
  restoreLoad?.();
});

export function makeEditor(
  path: string,
  text: string,
  line: number,
  options?: { languageId?: string; isUntitled?: boolean }
): TextEditorStub {
  // Mutable so the stub's workspace.applyEdit can write reference lines back.
  let current = text;
  // Split once for each text, as VS Code keeps a document's lines.
  let lines = text.split('\n');
  const inserted: { value: string; line: number; character: number; options: unknown }[] = [];
  return {
    document: {
      languageId: options?.languageId ?? 'markdown',
      version: 1,
      isUntitled: options?.isUntitled ?? false,
      isDirty: false,
      uri: {
        toString: () => path,
        scheme: path.slice(0, path.indexOf(':')),
        path: path.replace(/^[a-z][\w+.-]*:(\/\/[^/]*)?/i, ''),
        // As the stub gives it for the same URI: an open document and a file
        // found on disk are then the same file.
        fsPath: fsPathOf(path),
      },
      getText: () => current,
      get lineCount(): number {
        return lines.length;
      },
      lineAt: (at: number) => {
        const lineText = lines[at] ?? '';
        return {
          text: lineText,
          range: new vscodeStub.Range(at, 0, at, lineText.length),
          firstNonWhitespaceCharacterIndex: lineText.length - lineText.trimStart().length,
        };
      },
      setText: (next: string) => {
        current = next;
        lines = next.split('\n');
      },
    },
    selection: { active: { line } },
    inserted,
    insertSnippet: (snippet, location, options) => {
      inserted.push({ value: snippet.value, line: location.line, character: location.character, options });
      return Promise.resolve(true);
    },
  };
}

export const NAMED_BLOCK = ['```plantuml orders', '@startuml', 'Alice -> Bob : hi', '@enduml', '```'].join(
  '\n'
);

/** The record the export history holds of the file at `output`. */
export function recordOf(output: string): ArtifactRecord | undefined {
  const stored = context.workspaceState.get('exportHistory') as { value: { artifacts: ArtifactRecord[] } } | undefined;
  return stored?.value.artifacts.find((record) => record.output === output);
}
