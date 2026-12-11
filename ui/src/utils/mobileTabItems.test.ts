import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickMobileTabItems, type MobileTabBarItem } from './mobileTabItems';

const Icon = () => null;
const item = (href: string): MobileTabBarItem => ({ name: href, href, icon: Icon });

test('staff: circulation, catalogue and readers win over patron links', () => {
  const picked = pickMobileTabItems(['/my-loans', '/users', '/biblios', '/loans', '/events'].map(item));
  assert.deepEqual(picked.map((i) => i.href), ['/loans', '/biblios', '/users']);
});

test('patron: catalogue, my loans, my holds with short labels', () => {
  const picked = pickMobileTabItems(['/catalog', '/my-loans', '/my-holds', '/events'].map(item), {
    '/my-loans': 'Loans',
  });
  assert.deepEqual(picked.map((i) => i.href), ['/catalog', '/my-loans', '/my-holds']);
  assert.equal(picked[1].name, 'Loans');
});
