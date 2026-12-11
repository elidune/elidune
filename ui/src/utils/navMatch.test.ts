import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findNavMatch } from './navMatch';

const sections = [
  { id: 'circulation', label: 'Service', items: [{ href: '/loans' }, { href: '/users' }] },
  { id: 'admin', label: 'Admin', items: [{ href: '/settings?tab=library' }, { href: '/settings' }] },
];

test('detail pages match their list entry', () => {
  assert.equal(findNavMatch(sections, '/users/3')?.item.href, '/users');
  assert.equal(findNavMatch(sections, '/users')?.section.id, 'circulation');
});

test('query entries win only on exact match', () => {
  assert.equal(findNavMatch(sections, '/settings', '?tab=library')?.item.href, '/settings?tab=library');
  assert.equal(findNavMatch(sections, '/settings', '?tab=sites')?.item.href, '/settings');
});

test('unknown paths have no match', () => {
  assert.equal(findNavMatch(sections, '/home'), null);
});
