import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudFor, cloudWhy, linkedLabel, NO_CLOUD, signInCode, type CloudStatus } from './status';

const SIGNED_IN: CloudStatus = { ...NO_CLOUD, available: true, email: 'ada@example.com', name: 'Ada', linked: 'default', key: 'ready' };

test('without a cloud in this copy nothing of it shows: no link, no label, whatever the account', () => {
  assert.equal(NO_CLOUD.available, false);
  for (const id of ['default', '3f2a9c01', null, undefined]) {
    assert.equal(cloudFor(NO_CLOUD, id), 'unavailable');
    assert.equal(linkedLabel(NO_CLOUD, id), null);
  }
  // Even a status that somehow names somebody, if there's no cloud.
  assert.equal(cloudFor({ ...SIGNED_IN, available: false }, 'default'), 'unavailable');
  assert.equal(linkedLabel({ ...SIGNED_IN, available: false }, 'default'), null);
  assert.equal(cloudWhy('not-ready'), 'Signing in isn’t set up in this copy of Ballad.');
});

test('one local account is linked; the others see it’s linked elsewhere; signed out, any can sign in', () => {
  assert.equal(cloudFor(SIGNED_IN, 'default'), 'linked');
  assert.equal(linkedLabel(SIGNED_IN, 'default'), 'Monospace: ada@example.com');
  assert.equal(cloudFor(SIGNED_IN, '3f2a9c01'), 'elsewhere');
  assert.equal(linkedLabel(SIGNED_IN, '3f2a9c01'), null);
  const out: CloudStatus = { ...NO_CLOUD, available: true };
  assert.equal(cloudFor(out, 'default'), 'signed-out');
  assert.equal(cloudFor(out, '3f2a9c01'), 'signed-out');
  assert.equal(linkedLabel(out, 'default'), null);
});

test('a sign-in code as typed', () => {
  assert.equal(signInCode(' 482 913 '), '482913');
  assert.equal(signInCode('482-913'), '482913');
  for (const typed of ['', '48291', '4829134', 482913, null, '4'.repeat(60)]) assert.equal(signInCode(typed), null, String(typed));
});
