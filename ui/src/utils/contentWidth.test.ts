import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWideContentRoute } from './contentWidth';

test('lists are wide, records and forms are capped', () => {
  assert.equal(isWideContentRoute('/users'), true);
  assert.equal(isWideContentRoute('/users/'), true);
  assert.equal(isWideContentRoute('/users/3'), false);
  assert.equal(isWideContentRoute('/loans'), false);
  assert.equal(isWideContentRoute('/settings'), false);
});
