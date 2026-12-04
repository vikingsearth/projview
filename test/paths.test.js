import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRelative, movedPath, stemLength } from '../public/paths.js';

test('same-dir link', () => {
  assert.equal(resolveRelative('guides/installation.md', 'configuration.md'), 'guides/configuration.md');
});

test('parent + sibling link', () => {
  assert.equal(resolveRelative('guides/installation.md', '../reference/api.md'), 'reference/api.md');
});

test('root-relative link from a root file', () => {
  assert.equal(resolveRelative('README.md', 'guides/installation.md'), 'guides/installation.md');
});

test('leading ./ is ignored', () => {
  assert.equal(resolveRelative('a/b.md', './c.md'), 'a/c.md');
});

test('deep ../ chain resolves to root', () => {
  assert.equal(resolveRelative('edge-cases/deep/nested/buried.md', '../../../README.md'), 'README.md');
});

test('movedPath follows a renamed file or dir, and nothing that merely shares a prefix', () => {
  assert.equal(movedPath('a.md', 'a.md', 'z.md'), 'z.md');
  assert.equal(movedPath('dir/b.md', 'dir', 'new'), 'new/b.md');
  assert.equal(movedPath('dir', 'dir', 'new'), 'new');
  assert.equal(movedPath('dirx/c.md', 'dir', 'new'), null);
  assert.equal(movedPath('other.md', 'a.md', 'z.md'), null);
});

test('stemLength preselects the name without its extension', () => {
  assert.equal(stemLength('notes.md'), 5);
  assert.equal(stemLength('archive.tar.gz'), 11);
  assert.equal(stemLength('.gitignore'), 10);   // a dotfile: all of it
  assert.equal(stemLength('Makefile'), 8);
});
