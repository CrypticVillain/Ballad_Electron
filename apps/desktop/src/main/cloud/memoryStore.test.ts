// Copied from Libretto (Libretto_Electron, src/main/cloud/memoryStore.test.ts, December 2026).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { inMemory, tryCode } from './memoryStore';

test('a wrong code sent to the sign-in page doesn’t cost the sign-in its secret', async () => {
  const store = inMemory();
  // (An account service that takes the request for an email, and refuses every code.)
  const fetch = async (url: Parameters<typeof globalThis.fetch>[0]) =>
    String(url).includes('/otp') ? new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }) : new Response(JSON.stringify({ code: 400, error_code: 'flow_state_not_found', msg: 'invalid flow state' }), { status: 400, headers: { 'content-type': 'application/json' } });
  const client = createClient('http://127.0.0.1:1', 'k', { auth: { flowType: 'pkce', storage: store, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch } });
  await client.auth.signInWithOtp({ email: 'a@example.com', options: { emailRedirectTo: 'http://127.0.0.1:5/auth/callback' } });
  const before = store.copy();
  assert.ok([...before.keys()].some((k) => k.endsWith('-code-verifier')), 'the sign-in’s secret is kept');
  const answer = await tryCode(store, () => client.auth.exchangeCodeForSession('bogusbogus'), (a) => !!a.error || !a.data.session);
  assert.ok(answer.error);
  assert.deepEqual(store.copy(), before, 'and still is, after a code that wasn’t this sign-in’s');
  // One that throws leaves it as it was too.
  await assert.rejects(tryCode(store, async () => {
    await store.removeItem([...before.keys()][0]!);
    throw new Error('offline');
  }, () => false));
  assert.deepEqual(store.copy(), before);
});
