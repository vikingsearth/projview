import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unchangedEnds } from '../public/linediff.js';

test('an edit inside one line leaves every other line unchanged', () => {
  assert.deepEqual(unchangedEnds(['a', 'b', 'c'], ['a', 'bx', 'c']), { head: 1, tail: 1 });
});

test('a new line between others is the only changed line', () => {
  assert.deepEqual(unchangedEnds(['a', 'c'], ['a', 'b', 'c']), { head: 1, tail: 1 });
});

test('a deleted line leaves nothing to measure', () => {
  const { head, tail } = unchangedEnds(['a', 'b', 'c'], ['a', 'c']);
  assert.equal(2 - head - tail, 0);
});

test('repeated lines are not counted at both ends', () => {
  // without the head + tail limit, tail would also match the head's 'x'
  assert.deepEqual(unchangedEnds(['x', 'x'], ['x', 'x', 'x']), { head: 2, tail: 0 });
  assert.deepEqual(unchangedEnds(['x', 'x', 'x'], ['x']), { head: 1, tail: 0 });
});

test('the same text is all head, and a new text is all changed', () => {
  assert.deepEqual(unchangedEnds(['a', 'b'], ['a', 'b']), { head: 2, tail: 0 });
  assert.deepEqual(unchangedEnds(['a'], ['b']), { head: 0, tail: 0 });
  assert.deepEqual(unchangedEnds([], ['a']), { head: 0, tail: 0 });
});
