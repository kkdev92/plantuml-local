/**
 * What VS Code gives a page in a webview: the way to its extension, and a
 * state that outlasts the page. A page may take it once.
 */
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState<T>(state: T): T;
};
