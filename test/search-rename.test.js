import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { buildIndex, search, renameInIndex, reindex, indexedSource } from '../src/search.js';

// its own file: the index is module-global, so these get their own root
function makeRoot(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'projview-idx-'));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), body);
  }
  return root;
}

test('renameInIndex re-keys a file and everything under a dir', async () => {
  const root = makeRoot({ 'a.md': 'alpha words', 'dir/b.md': 'bravo words', 'dirx/c.md': 'charlie words' });
  try {
    await buildIndex(root);
    renameInIndex('a.md', 'z.md');
    renameInIndex('dir', 'new');
    assert.equal(indexedSource('a.md'), null);
    assert.equal(indexedSource('z.md').content, 'alpha words');
    assert.equal(indexedSource('new/b.md').content, 'bravo words');
    assert.ok(indexedSource('dirx/c.md'), 'a dir sharing the prefix is untouched');
    assert.ok(search('bravo').content.some((r) => r.path === 'new/b.md'));
    assert.ok(search('z.md').files.some((f) => f.path === 'z.md' && f.name === 'z.md'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('reindex re-reads changed files and drops gone ones, only under its prefix', async () => {
  const root = makeRoot({ 'keep/a.md': 'old text', 'keep/b.md': 'bee', 'other/c.md': 'sea' });
  try {
    await buildIndex(root);
    writeFileSync(path.join(root, 'keep/a.md'), 'new text');
    rmSync(path.join(root, 'keep/b.md'));
    renameSync(path.join(root, 'other/c.md'), path.join(root, 'other/d.md'));

    const kept = [];
    const r = await reindex('keep', null, undefined, { keep: async (rel, before) => { kept.push([rel, before.content]); } });
    assert.deepEqual(r, { total: 1, removed: 1 });
    // what the watcher missed still becomes history: the delete, then the change
    assert.deepEqual(kept, [['keep/b.md', 'bee'], ['keep/a.md', 'old text']]);
    assert.equal(indexedSource('keep/a.md').content, 'new text');
    assert.equal(indexedSource('keep/b.md'), null);
    assert.ok(indexedSource('other/c.md'), 'outside the prefix: left alone');

    const queued = [];
    await reindex('', null, undefined, { queue: (rel, fn) => { queued.push(rel); return fn(); } });
    assert.deepEqual(queued.sort(), ['keep/a.md', 'other/c.md', 'other/d.md'], 'each file waits its turn in the queue');
    assert.equal(indexedSource('other/c.md'), null);
    assert.equal(indexedSource('other/d.md').content, 'sea');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
