// Copied from Libretto (Libretto_Electron, src/main/cloud/callback.test.ts, December 2026).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAMED, readCallback } from './callback';

test('the sign-in page: only its own address, only a real code ends a sign-in, and nothing throws', () => {
  const ok = (url: string | undefined, host: string | undefined = '127.0.0.1:5123', method = 'GET') => readCallback(method, url, host, 5123);
  assert.deepEqual(ok('/auth/callback?app=ballad&code=1f0e7c2a-93a4-4b6e-8f0d-2f6f1f6b2c11'), { code: '1f0e7c2a-93a4-4b6e-8f0d-2f6f1f6b2c11' });
  // Without a code (or with a made-up problem), it's something to show, not the end of the sign-in.
  assert.deepEqual(ok('/auth/callback'), { problem: '' });
  assert.deepEqual(ok('/auth/callback?error=access_denied&error_description=No+thanks'), { problem: 'No thanks' });
  assert.deepEqual(ok('/auth/callback?code=a b'), { problem: '' });
  assert.deepEqual(ok('/auth/callback?code=<script>'), { problem: '' });
  // Addresses that aren't the page (one of them isn't an address at all).
  for (const url of ['//', '/', '/auth/callbackx?code=12345678', '/other', 'http://[', undefined, '/auth/callback/../x?code=12345678', `/auth/callback?code=12345678&x=${'y'.repeat(5000)}`]) assert.equal(ok(url), null, String(url));
  // A website that points its own name at this computer, another port, another method.
  assert.equal(ok('/auth/callback?code=12345678', 'evil.example:5123'), null);
  assert.equal(ok('/auth/callback?code=12345678', 'localhost:5123'), null);
  assert.equal(ok('/auth/callback?code=12345678', '127.0.0.1:9'), null);
  assert.equal(readCallback('GET', '/auth/callback?code=12345678', undefined, 5123), null);
  assert.equal(ok('/auth/callback?code=12345678', '127.0.0.1:5123', 'POST'), null);
});

// (Ballad's own.)
test('the address the browser comes back to is long enough for the suite’s sign-in email to tell it’s Ballad’s', () => {
  // The email names the app by the address's length alone: Harmony's is 64 to 68 characters, Libretto's 85 to 89.
  const lengths = [1, 65535].map((port) => `http://127.0.0.1:${port}/auth/callback${NAMED}`.length);
  assert.deepEqual(lengths, [101, 105]);
  assert.ok(lengths[0]! > 96, 'over the rule docs/shared-table.md gives the template');
  assert.ok(readCallback('GET', `/auth/callback${NAMED}&code=1f0e7c2a-93a4-4b6e`, '127.0.0.1:5123', 5123), 'and the page still reads what comes back to it');
});
