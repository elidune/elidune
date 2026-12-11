import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countActiveFilters } from './activeFilters';

test('countActiveFilters ignores defaults and pagination keys', () => {
  const defaults = { q: '', status: 'all', tags: [] as string[], page: 1 };
  assert.equal(countActiveFilters(defaults, defaults, ['page']), 0);
  assert.equal(
    countActiveFilters({ q: 'x', status: 'all', tags: ['a', 'b'], page: 4 }, defaults, ['page']),
    3,
  );
});
