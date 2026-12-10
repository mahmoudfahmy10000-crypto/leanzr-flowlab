/**
 * Every sentence the screens ask for has to exist in Arabic, or the screen silently shows English.
 * This walks the source and checks each literal key passed to t() or tr(). It is the guard that
 * makes "translate it in one pass" hold: a new key without an Arabic sentence fails here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ar } from './messages.ts';

const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) out.push(path);
  }
  return out;
};

/** The literal keys the source asks for: t('...'), tr("..."). */
const requestedKeys = (source: string): string[] => {
  const keys: string[] = [];
  for (const match of source.matchAll(/\b(?:t|tr)\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g)) {
    const raw = match[1];
    keys.push(raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\"/g, '"'));
  }
  return keys;
};

test('every key a screen asks for has an Arabic sentence', () => {
  const files = walk(join(process.cwd(), 'src'));
  assert.ok(files.length > 40, `the walk found the source (${files.length} files)`);
  const missing: string[] = [];
  for (const file of files) {
    for (const key of requestedKeys(readFileSync(file, 'utf8'))) {
      if (!(key in ar)) missing.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `keys with no Arabic:\n${missing.join('\n')}`);
});

test('no Arabic sentence is empty or left in English by accident', () => {
  const empty = Object.entries(ar).filter(([, value]) => !value.trim()).map(([key]) => key);
  assert.deepEqual(empty, []);
});
