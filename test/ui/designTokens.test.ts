import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import tokenNames from '@atlaskit/tokens/token-names';
import { describe, expect, test } from 'vitest';

// Styles use Atlassian design tokens only: every --ds-* variable must exist, and no colour is
// written as hex except the brand monogram in the logo (and the harness, which is not shipped).

const SRC = join(import.meta.dirname, '../../static/ui/src');
const KNOWN = new Set<string>(Object.values(tokenNames));
const HEX_ALLOWED = new Set(['ui/Logo.tsx']);

function files(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return files(join(dir, entry.name), path);
    return /\.(css|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const sources = files(SRC).map((path) => ({ path, text: readFileSync(join(SRC, path), 'utf8') }));

describe('design tokens', () => {
  test('every --ds-* variable is a real token', () => {
    const unknown = sources.flatMap(({ path, text }) =>
      [...text.matchAll(/var\((--ds-[a-z0-9-]+)/g)]
        .map((m) => m[1] ?? '')
        .filter((name) => !KNOWN.has(name))
        .map((name) => `${path}: ${name}`),
    );
    expect(unknown).toEqual([]);
  });

  test('no hard-coded hex colours outside the logo', () => {
    const hex = sources
      .filter(({ path }) => !HEX_ALLOWED.has(path))
      .flatMap(({ path, text }) => [...text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => `${path}: ${m[0]}`));
    expect(hex).toEqual([]);
  });
});
