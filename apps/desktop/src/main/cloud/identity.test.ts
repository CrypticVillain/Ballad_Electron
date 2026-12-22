import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { IdentityFile, mayLink, readIdentity } from './identity';

const ADA = { userId: '11111111-1111-1111-1111-111111111111', email: 'ada@example.com', name: 'Ada', linked: 'default' };

test('linking a local account to the Monospace account, and unlinking it, is kept on this computer', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ballad-identity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cloud', 'account.json');
  const one = new IdentityFile(() => file);
  assert.equal(one.get(), null, 'nobody at first');
  assert.equal(mayLink(one.get(), 'default'), true, 'so any local account may sign in');
  assert.equal(mayLink(one.get(), '3f2a9c01'), true);

  one.link(ADA);
  assert.deepEqual(one.get(), ADA);
  assert.deepEqual(new IdentityFile(() => file).get(), ADA, 'and it’s there when Ballad starts again');
  assert.equal(mayLink(one.get(), 'default'), true, 'the linked account may sign in again');
  assert.equal(mayLink(one.get(), '3f2a9c01'), false, 'another local account can’t while it’s linked');

  one.unlink();
  assert.equal(one.get(), null);
  assert.equal(existsSync(file), false, 'signed out: nothing linked is kept');
  assert.equal(new IdentityFile(() => file).get(), null);
  assert.equal(mayLink(one.get(), '3f2a9c01'), true, 'and another local account may link it now');
  one.link({ ...ADA, linked: '3f2a9c01' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).linked, '3f2a9c01');
});

test('what isn’t an identity is nobody: a hand-edited or half-written file links nothing', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ballad-identity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'account.json');
  writeFileSync(file, '{"userId": "11111111-1111');
  assert.equal(new IdentityFile(() => file).get(), null);
  for (const bad of [null, 42, {}, { ...ADA, userId: 'ada' }, { ...ADA, linked: '' }, { ...ADA, linked: '../vault' }, { ...ADA, linked: undefined }, { ...ADA, email: 7 }]) assert.equal(readIdentity(bad), null, JSON.stringify(bad));
  assert.deepEqual(readIdentity({ ...ADA, userId: ADA.userId.toUpperCase(), name: undefined }), { ...ADA, name: '' });
  assert.throws(() => new IdentityFile(() => file).link({ ...ADA, linked: 'not a local account' }));
  for (const bad of [undefined, null, '', 'a b', 7]) assert.equal(mayLink(null, bad), false, String(bad));
});
