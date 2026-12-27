// One recovery key for the account (suiteKey.ts): the root key, the apps' keys under it, and what's done with them
// against a server that keeps what the suite's does (0046_account_key.sql).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAccount, newSecret, randomBytes, unwrapAccountKey, wrapAccountKey } from './seal';
import { beginRootKey, hexOf, keepAppKey, openAppKey, openOwnCopy, ownCopy, readSuiteState, rootProof, rootProofHash, rootWithRecoveryKey, sealAppKey, setRecoveryKey, unwrapRootKey, wrapRootKey, newRootKey, type SuiteApp, type SuiteServer, type SuiteState } from './suiteKey';

const USER = '11111111-1111-4111-8111-111111111111';
type Bytes = Uint8Array<ArrayBuffer>;

/** What the suite's server keeps for one person, and its four functions. */
function fakeSuite(own: Partial<Record<SuiteApp, { keyId: string; own: Bytes }>> = {}) {
  let root: { rootId: string; wrapped: Bytes; proofHash: string } | null = null;
  const under = new Map<SuiteApp, { keyId: string; rootId: string; wrapped: Bytes }>();
  const proved = async (rootId: string, proof: Bytes) => !!root && root.rootId === rootId && hexOf(await rootProofHash(proof)) === root.proofHash;
  const keep = (rootId: string, app: SuiteApp, keyId: string, wrapped: Bytes) => {
    if (own[app]?.keyId !== keyId) return false;
    under.set(app, { keyId, rootId, wrapped });
    return true;
  };
  const server: SuiteServer = {
    state: async (): Promise<SuiteState> => ({
      root: root && { rootId: root.rootId, wrapped: root.wrapped },
      apps: (Object.keys(own) as SuiteApp[]).sort().map((app) => {
        const kept = under.get(app);
        return { app, keyId: own[app]!.keyId, own: own[app]!.own, underRoot: kept && root && kept.rootId === root.rootId && kept.keyId === own[app]!.keyId ? kept.wrapped : null };
      }),
    }),
    begin: async (rootId, wrappedRoot, proofHash, apps) => {
      if (root && Object.keys(own).length) return 'exists';
      root = { rootId, wrapped: wrappedRoot, proofHash: hexOf(proofHash) };
      under.clear();
      for (const app of apps) keep(rootId, app.app, app.keyId, app.wrapped);
      return 'ok';
    },
    keepApp: async (rootId, proof, app, keyId, wrapped) => (await proved(rootId, proof)) && keep(rootId, app, keyId, wrapped),
    setRecovery: async (rootId, proof, wrappedRoot, copies) => {
      if (!(await proved(rootId, proof)) || !root) return false;
      root = { ...root, wrapped: wrappedRoot };
      for (const copy of copies) if (under.get(copy.app)?.keyId === copy.keyId && own[copy.app]) own[copy.app] = { keyId: copy.keyId, own: copy.wrapped };
      return true;
    },
  };
  return { server, own, hasRoot: () => !!root };
}

test('the root key opens with its recovery key, for its account and no other', async () => {
  const [root, recovery, place] = [newRootKey(), newSecret(), { userId: USER, rootId: crypto.randomUUID() }];
  const wrapped = await wrapRootKey(root, recovery, place);
  assert.deepEqual(await unwrapRootKey(wrapped, recovery, place), root);
  assert.equal(await unwrapRootKey(wrapped, newSecret(), place), null);
  assert.equal(await unwrapRootKey(wrapped, recovery, { ...place, rootId: crypto.randomUUID() }), null);
  assert.equal(await unwrapRootKey(wrapped, recovery, { ...place, userId: crypto.randomUUID() }), null);
  assert.equal(await unwrapRootKey(wrapped, 'not a key', place), null);
});

test('an app’s key under the root key opens as that app’s key, and no other’s', async () => {
  const [root, place, key, keyId] = [newRootKey(), { userId: USER, rootId: crypto.randomUUID() }, randomBytes(32), crypto.randomUUID()];
  const sealed = await sealAppKey(root, place, 'libretto', keyId, key);
  assert.deepEqual(await openAppKey(root, place, 'libretto', keyId, sealed), key);
  assert.equal(await openAppKey(root, place, 'nocturne', keyId, sealed), null);
  assert.equal(await openAppKey(root, place, 'libretto', crypto.randomUUID(), sealed), null);
  assert.equal(await openAppKey(newRootKey(), place, 'libretto', keyId, sealed), null);
});

test('an app’s own copy is sealed as Ballad seals its own', async () => {
  const [recovery, key, keyId] = [newSecret(), randomBytes(32), crypto.randomUUID()];
  // Ballad's seal.ts opens what this seals, and this opens what Ballad's seals.
  assert.deepEqual(await unwrapAccountKey({ keyId, wrapped: await ownCopy('ballad', key, recovery, USER, keyId) }, recovery, USER), key);
  assert.deepEqual(await openOwnCopy('ballad', await wrapAccountKey(key, recovery, USER, keyId), recovery, USER, keyId), key);
  // Another app's copy is another app's: the same recovery key, sealed under that app's name.
  assert.equal(await openOwnCopy('nocturne', await wrapAccountKey(key, recovery, USER, keyId), recovery, USER, keyId), null);
  assert.equal(await openOwnCopy('ballad', await wrapAccountKey(key, recovery, USER, keyId), newSecret(), USER, keyId), null);
});

test('the proof is the root key’s, for that account', async () => {
  const [root, place] = [newRootKey(), { userId: USER, rootId: crypto.randomUUID() }];
  assert.equal((await rootProof(root, place)).length, 32);
  assert.deepEqual(await rootProof(root, place), await rootProof(root, place));
  assert.notDeepEqual(await rootProof(root, place), await rootProof(newRootKey(), place));
  assert.notDeepEqual(await rootProof(root, place), await rootProof(root, { ...place, rootId: crypto.randomUUID() }));
});

test('an account with Nocturne’s key and no root key: its recovery key makes the root key, with Nocturne’s key under it', async () => {
  const [recovery, key, keyId] = [newSecret(), randomBytes(32), crypto.randomUUID()];
  const suite = fakeSuite({ nocturne: { keyId, own: await ownCopy('nocturne', key, recovery, USER, keyId) } });
  assert.equal(await rootWithRecoveryKey(suite.server, USER, newSecret()), 'wrong');
  assert.equal(suite.hasRoot(), false, 'a wrong key makes nothing');
  const opened = await rootWithRecoveryKey(suite.server, USER, recovery);
  assert.ok(typeof opened === 'object');
  assert.deepEqual(opened.keys.nocturne, { keyId, key });
  const state = await suite.server.state();
  assert.equal(state.root?.rootId, opened.held.rootId);
  assert.deepEqual(await openAppKey(opened.held.root, { userId: USER, rootId: opened.held.rootId }, 'nocturne', keyId, state.apps[0]!.underRoot!), key);

  // Ballad, which had no key, makes one and puts it under the same root key.
  const ballad = await makeAccount(USER);
  suite.own.ballad = { keyId: ballad.stored.keyId, own: await ownCopy('ballad', ballad.account.accountKey, recovery, USER, ballad.stored.keyId) };
  assert.equal(await keepAppKey(suite.server, USER, opened.held, 'ballad', ballad.stored.keyId, ballad.account.accountKey), true);

  // Another computer: the same recovery key opens the root key, and both apps' keys.
  const again = await rootWithRecoveryKey(suite.server, USER, recovery);
  assert.ok(typeof again === 'object');
  assert.deepEqual(again.held.root, opened.held.root);
  assert.deepEqual(again.keys.ballad?.key, ballad.account.accountKey);
  assert.deepEqual(again.keys.nocturne?.key, key);
  assert.equal(await rootWithRecoveryKey(suite.server, USER, newSecret()), 'wrong');
});

test('an account with nothing: there’s no recovery key to type, and the first one begins the root key', async () => {
  const suite = fakeSuite();
  assert.equal(await rootWithRecoveryKey(suite.server, USER, newSecret()), 'nothing');
  const recovery = newSecret();
  const held = await beginRootKey(suite.server, USER, recovery);
  assert.ok(held);
  const ballad = await makeAccount(USER);
  suite.own.ballad = { keyId: ballad.stored.keyId, own: ballad.stored.wrapped };
  assert.equal(await keepAppKey(suite.server, USER, held, 'ballad', ballad.stored.keyId, ballad.account.accountKey), true);
  assert.equal(await beginRootKey(suite.server, USER, newSecret()), false, 'a second isn’t begun over it');
});

test('a new recovery key opens the root key and every app’s own copy; the old one opens neither', async () => {
  const [old, key, keyId] = [newSecret(), randomBytes(32), crypto.randomUUID()];
  const suite = fakeSuite({ nocturne: { keyId, own: await ownCopy('nocturne', key, old, USER, keyId) } });
  const opened = await rootWithRecoveryKey(suite.server, USER, old);
  assert.ok(typeof opened === 'object');
  const next = newSecret();
  assert.equal(await setRecoveryKey(suite.server, USER, { rootId: opened.held.rootId, root: newRootKey() }, next), false, 'not with another root key');
  assert.equal(await setRecoveryKey(suite.server, USER, opened.held, next), true);
  assert.equal(await rootWithRecoveryKey(suite.server, USER, old), 'wrong');
  const now = await rootWithRecoveryKey(suite.server, USER, next);
  assert.ok(typeof now === 'object');
  assert.deepEqual(now.keys.nocturne?.key, key);
  // (A Nocturne that reads only its own copy.)
  assert.deepEqual(await openOwnCopy('nocturne', suite.own.nocturne!.own, next, USER, keyId), key);
  assert.equal(await openOwnCopy('nocturne', suite.own.nocturne!.own, old, USER, keyId), null);
});

test('an app whose key was sealed with another recovery key stays apart, and is left as it is', async () => {
  const [recovery, other] = [newSecret(), newSecret()];
  const [nocturne, ballad] = [{ keyId: crypto.randomUUID(), key: randomBytes(32) }, { keyId: crypto.randomUUID(), key: randomBytes(32) }];
  const suite = fakeSuite({ nocturne: { keyId: nocturne.keyId, own: await ownCopy('nocturne', nocturne.key, recovery, USER, nocturne.keyId) }, ballad: { keyId: ballad.keyId, own: await ownCopy('ballad', ballad.key, other, USER, ballad.keyId) } });
  const opened = await rootWithRecoveryKey(suite.server, USER, recovery);
  assert.ok(typeof opened === 'object');
  assert.equal(opened.keys.ballad, undefined);
  assert.equal((await suite.server.state()).apps.find((app) => app.app === 'ballad')?.underRoot, null);
  assert.equal(await setRecoveryKey(suite.server, USER, opened.held, newSecret()), true);
  assert.deepEqual(await openOwnCopy('ballad', suite.own.ballad!.own, other, USER, ballad.keyId), ballad.key, 'Ballad’s still opens with its own');
});

test('the server’s answer is read, and what isn’t one is refused', () => {
  const state = readSuiteState({ root: { root_id: 'r', wrapped_root: 'a1b2' }, apps: [{ app: 'libretto', key_id: 'k', wrapped_key: '00ff', under_root: null }, { app: 'another', key_id: 'x', wrapped_key: '00' }] });
  assert.deepEqual(state, { root: { rootId: 'r', wrapped: Uint8Array.of(0xa1, 0xb2) }, apps: [{ app: 'libretto', keyId: 'k', own: Uint8Array.of(0, 255), underRoot: null }] });
  assert.deepEqual(readSuiteState({ root: null, apps: [] }), { root: null, apps: [] });
  assert.equal(readSuiteState({ root: { root_id: 'r', wrapped_root: 'zz' }, apps: [] }), null);
  assert.equal(readSuiteState({ root: null }), null);
  assert.equal(readSuiteState(null), null);
});
