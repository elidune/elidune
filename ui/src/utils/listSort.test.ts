import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ariaSortFor, nextSort } from './listSort';

test('nextSort flips the direction on the same column', () => {
  assert.deepEqual(nextSort({ column: 'name', direction: 'asc' }, 'name'), { column: 'name', direction: 'desc' });
});

test('nextSort starts a new column with its first direction', () => {
  assert.deepEqual(nextSort({ column: 'name', direction: 'desc' }, 'loans', 'desc'), { column: 'loans', direction: 'desc' });
  assert.deepEqual(nextSort({ column: 'loans', direction: 'desc' }, 'name'), { column: 'name', direction: 'asc' });
});

test('ariaSortFor maps state to aria-sort', () => {
  assert.equal(ariaSortFor(false, 'asc'), 'none');
  assert.equal(ariaSortFor(true, 'desc'), 'descending');
});
