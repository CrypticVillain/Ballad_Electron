import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectFrom } from './config';

const BUILT = { url: 'https://abcdefghijklmnop.supabase.co', key: 'sb_publishable_abc123' };

test('without a project in the build or the environment there’s no cloud, and nothing of it shows', () => {
  assert.equal(projectFrom({}, {}), null);
  assert.equal(projectFrom({}, { url: '', key: '' }), null);
  assert.equal(projectFrom({}, { url: BUILT.url }), null, 'an address without a key');
  assert.equal(projectFrom({}, { key: BUILT.key }), null, 'a key without an address');
  // Set empty in the environment (the end-to-end tests): none, whatever the build says.
  assert.equal(projectFrom({ BALLAD_SUPABASE_URL: '', BALLAD_SUPABASE_PUBLISHABLE_KEY: '' }, BUILT), null);
  assert.equal(projectFrom({ BALLAD_SUPABASE_URL: '' }, BUILT), null);
});

test('a project is the build’s, or the environment’s in its place; never one a sign-in could be read on the way to, never a secret key', () => {
  assert.deepEqual(projectFrom({}, BUILT), BUILT);
  assert.deepEqual(projectFrom({}, { url: `${BUILT.url}/`, key: ` ${BUILT.key} ` }), BUILT, 'trimmed');
  assert.deepEqual(projectFrom({ BALLAD_SUPABASE_URL: 'http://127.0.0.1:54321', BALLAD_SUPABASE_PUBLISHABLE_KEY: 'local' }, BUILT), { url: 'http://127.0.0.1:54321', key: 'local' }, 'a local Supabase');
  assert.equal(projectFrom({}, { ...BUILT, url: 'http://abcdefghijklmnop.supabase.co' }), null, 'plain http, not on this computer');
  assert.equal(projectFrom({}, { ...BUILT, url: 'not an address' }), null);
  assert.equal(projectFrom({}, { ...BUILT, key: 'sb_secret_abc' }), null, 'a secret key would be in every copy of the app');
});
