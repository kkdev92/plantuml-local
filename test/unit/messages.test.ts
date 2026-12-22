import { describe, expect, it } from 'vitest';

import { plainText } from '../../src/core/messages';

/** The links VS Code finds in a notification or a prompt (src/vs/base/common/linkedText.ts). */
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;

describe('plainText', () => {
  it.each([
    'Assertion error: [here](command:workbench.action.quickOpen?%5B%22seen%22%5D)',
    '[docs](https://example.test/ "title") changed',
    'Could not include [a](file:///etc/hosts), [b](http://example.test).',
    '[x](COMMAND:one)',
  ])('leaves no link in %s, and every character it shows', (message) => {
    expect(message).toMatch(LINK);
    const plain = plainText(message);
    expect(plain).not.toMatch(LINK);
    expect(plain.replaceAll('\u200B', '')).toBe(message);
  });

  it.each(['images/orders.svg already exists.', 'use a[0] (the first) or [b] (c)', ''])('leaves %j as it is', (message) => {
    expect(plainText(message)).toBe(message);
  });
});
