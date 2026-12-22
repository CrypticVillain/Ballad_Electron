// Copied from Libretto (Libretto_Electron, src/shared/cloud/seal.test.ts, December 2026), with seal.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as S from './seal';

const ANN = '11111111-1111-1111-1111-111111111111';
const BO = '22222222-2222-2222-2222-222222222222';
const SPACE = 'aaaaaaaa-0000-0000-0000-000000000001';
const OTHER = 'aaaaaaaa-0000-0000-0000-000000000002';
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);

test('a new computer opens the account with the recovery key, and with nothing else', async () => {
  const { account, stored, recoveryKey } = await S.makeAccount(ANN);
  assert.match(recoveryKey, /^[0-9A-HJKMNP-TV-Z]{32}$/);
  // (Typed back in small letters with dashes, an O for a 0.)
  const typed = S.typedSecret(S.showSecret(recoveryKey).toLowerCase().replaceAll(' ', '-').replaceAll('0', 'o'))!;
  assert.equal(typed, recoveryKey);
  const key = (await S.unwrapAccountKey(stored, typed, ANN))!;
  assert.deepEqual(key, account.accountKey);
  assert.equal((await S.heldAccount(ANN, key, stored))?.keyId, stored.keyId);
  assert.equal(await S.unwrapAccountKey(stored, S.newSecret(), ANN), null, 'another recovery key');
  assert.equal(await S.unwrapAccountKey(stored, recoveryKey, BO), null, 'someone else’s account');
  assert.equal(await S.heldAccount(ANN, S.randomBytes(32), stored), null, 'another account key');
  // A new recovery key opens the same account.
  const next = S.newSecret();
  assert.deepEqual(await S.unwrapAccountKey({ keyId: stored.keyId, wrapped: await S.wrapAccountKey(key, next, ANN, stored.keyId) }, next, ANN), key);
  for (const bad of ['', 'hello', recoveryKey.slice(1), `${recoveryKey}0`, recoveryKey.replace(/.$/, 'U'), 5, null]) assert.equal(S.typedSecret(bad), null);
});

test('a record opens with its key in its place, and nowhere else', async () => {
  const keys = new Map([[1, S.newSpaceKey()], [2, S.newSpaceKey()]]);
  const id = await S.recordId(keys, SPACE, 'file:abc');
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(id, await S.recordId(new Map([[1, keys.get(1)!]]), SPACE, 'file:abc'), 'the same id whichever key is in use');
  assert.notEqual(id, await S.recordId(keys, OTHER, 'file:abc'));
  const place = { space: SPACE, id, epoch: 2 };
  const plain = bytes('A letter. '.repeat(2000));
  const sealed = await S.sealRecord(plain, keys, place);
  assert.ok(sealed.length < plain.length / 10, 'made smaller first');
  assert.equal(text(await S.openRecord(sealed, keys, place)), text(plain));
  assert.notDeepEqual(sealed, await S.sealRecord(plain, keys, place), 'never the same bytes twice');
  for (const wrong of [{ ...place, space: OTHER }, { ...place, id: id.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, { ...place, epoch: 1 }, { ...place, epoch: 3 }]) assert.equal(await S.openRecord(sealed, keys, wrong), null);
  const changed = sealed.slice();
  changed[40]! ^= 1;
  assert.equal(await S.openRecord(changed, keys, place), null);
  const noise = S.randomBytes(5000);
  assert.deepEqual(await S.openRecord(await S.sealRecord(noise, keys, place), keys, place), noise, 'what can’t be made smaller, as it is');
});

test('a space’s key goes to the person it’s sealed to, and to nobody else', async () => {
  const ann = (await S.makeAccount(ANN)).account;
  const bo = (await S.makeAccount(BO)).account;
  const key = S.newSpaceKey();
  const sealed = await S.sealToPerson(key, bo.publicKey, SPACE, 2, BO);
  assert.deepEqual(await S.openToMe(bo, sealed, SPACE, 2), key);
  assert.equal(await S.openToMe(ann, sealed, SPACE, 2), null);
  assert.equal(await S.openToMe(bo, sealed, SPACE, 1), null);
  assert.equal(await S.openToMe(bo, sealed, OTHER, 2), null);
  assert.equal(await S.openToMe(bo, S.randomBytes(130), SPACE, 2), null);
});

test('a hello can only come from someone with the space’s key, for themselves', async () => {
  const bo = (await S.makeAccount(BO)).account;
  const keys = new Map([[1, S.newSpaceKey()]]);
  const sealed = await S.sealHello(bo, 'Bo', keys, SPACE);
  const later = new Map([...keys, [2, S.newSpaceKey()]] as const);
  assert.deepEqual(await S.openHello(sealed, later, SPACE, BO), { name: 'Bo', publicKey: bo.publicKey, signPublic: bo.signPublic, epoch: 1, link: null, proof: null }, 'still read after a new key');
  assert.equal(await S.openHello(sealed, keys, SPACE, ANN), null, 'put on someone else by the server');
  assert.equal(await S.openHello(sealed, new Map([[1, S.newSpaceKey()]]), SPACE, BO), null);
});

test('a link’s secret opens the space’s keys; what the server has doesn’t', async () => {
  const keys = new Map([[1, S.newSpaceKey()], [2, S.newSpaceKey()]]);
  const secret = S.newSecret();
  const link = crypto.randomUUID();
  const sealed = await S.sealForLink(keys, secret, SPACE, link);
  assert.deepEqual(await S.openFromLink(sealed, secret, SPACE, link), keys);
  assert.equal(await S.openFromLink(sealed, S.newSecret(), SPACE, link), null);
  assert.equal(await S.openFromLink(sealed, secret, SPACE, crypto.randomUUID()), null);
  const token = await S.linkToken(secret);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(token, await S.linkToken(secret));
  assert.ok(!token.toUpperCase().includes(secret.slice(0, 8)));
  assert.match(await S.tokenHash(token), /^[0-9a-f]{64}$/);
});

test('bytes as the API carries them, there and back', () => {
  const b = S.randomBytes(60_000);
  assert.deepEqual(S.fromBase64(S.toBase64(b)), b);
  assert.deepEqual(S.fromBytea(S.toBytea(b.subarray(0, 99))), b.slice(0, 99));
  for (const bad of ['\\x1', 'x00', 5, null]) assert.equal(S.fromBytea(bad), null);
});

test('a key from a space’s owner opens only for who it’s for, and only if the owner sealed it', async () => {
  const S = await import('./seal');
  const [ann, bo, xa] = await Promise.all(['ann', 'bo', 'xavier'].map(async (id) => (await S.makeAccount(id)).account));
  const key = S.newSpaceKey();
  const sealed = await S.sealFromOwner(ann!, key, bo!.publicKey, 'space', 2, 'bo');
  assert.deepEqual(await S.openFromOwner(bo!, ann!.publicKey, sealed, 'space', 2), key);
  // Another space, another key number, another person, another owner: none opens.
  assert.equal(await S.openFromOwner(bo!, ann!.publicKey, sealed, 'other', 2), null);
  assert.equal(await S.openFromOwner(bo!, ann!.publicKey, sealed, 'space', 3), null);
  assert.equal(await S.openFromOwner(xa!, ann!.publicKey, sealed, 'space', 2), null);
  assert.equal(await S.openFromOwner({ ...xa!, userId: 'bo' }, ann!.publicKey, sealed, 'space', 2), null);
  assert.equal(await S.openFromOwner(bo!, xa!.publicKey, sealed, 'space', 2), null);
  // Somebody else sealing to Bo's public key, as anybody can, isn't the owner.
  assert.equal(await S.openFromOwner(bo!, ann!.publicKey, await S.sealFromOwner(xa!, key, bo!.publicKey, 'space', 2, 'bo'), 'space', 2), null);
  assert.equal(await S.openFromOwner(bo!, ann!.publicKey, await S.sealToPerson(key, bo!.publicKey, 'space', 2, 'bo'), 'space', 2), null);
  assert.equal(await S.openFromOwner(bo!, new Uint8Array(65), sealed, 'space', 2), null);
  const changed = sealed.slice();
  changed[changed.length - 1]! ^= 1;
  assert.equal(await S.openFromOwner(bo!, ann!.publicKey, changed, 'space', 2), null);
  // (Never the same bytes twice.)
  assert.notDeepEqual(await S.sealFromOwner(ann!, key, bo!.publicKey, 'space', 2, 'bo'), sealed);
});

test('a live message opens only where it belongs: its space, its part, its kind, the key in use', async () => {
  const S = await import('./seal');
  const keys = new Map([[1, S.newSpaceKey()], [2, S.newSpaceKey()]]);
  const place = { space: 'space', part: 'doc', kind: 'y' };
  const plain = new Uint8Array([1, 2, 3, 4]);
  const sealed = await S.sealLive(plain, keys, place);
  assert.deepEqual(await S.openLive(sealed, keys, place, 2), plain);
  assert.equal(await S.openLive(sealed, keys, place, 1), null, 'sealed with the newest key, not an older one');
  assert.equal(await S.openLive(sealed, keys, { ...place, space: 'other' }, 2), null);
  assert.equal(await S.openLive(sealed, keys, { ...place, part: 'another' }, 2), null);
  assert.equal(await S.openLive(sealed, keys, { ...place, kind: 'aw' }, 2), null);
  assert.equal(await S.openLive(sealed, new Map([[2, S.newSpaceKey()]]), place, 2), null);
  assert.equal(await S.openLive(sealed, keys, place, 3), null);
  const changed = sealed.slice();
  changed[changed.length - 1]! ^= 1;
  assert.equal(await S.openLive(changed, keys, place, 2), null);
  // Not what a record is sealed with: neither opens as the other.
  assert.equal(await S.openRecord(sealed, keys, { space: 'space', id: 'doc', epoch: 2 }), null);
  assert.equal(await S.openLive(await S.sealRecord(plain, keys, { space: 'space', id: 'doc', epoch: 2 }), keys, place, 2), null);
  assert.notDeepEqual(await S.sealLive(plain, keys, place), sealed);
});

test('a page for a link for anyone opens with that link’s secret, for that link, and with nothing else', async () => {
  const S = await import('./seal');
  const [secret, other] = [S.newSecret(), S.newSecret()];
  const page = new TextEncoder().encode('<p>' + 'What it looks like. '.repeat(200) + '</p>');
  const sealed = await S.sealPage(page, secret, 'space', 'link-1');
  assert.deepEqual(await S.openPage(sealed, secret, 'space', 'link-1'), page);
  assert.ok(sealed.length < page.length, 'made smaller first');
  assert.equal(await S.openPage(sealed, other, 'space', 'link-1'), null);
  assert.equal(await S.openPage(sealed, secret, 'space', 'link-2'), null);
  assert.equal(await S.openPage(sealed, secret, 'other', 'link-1'), null);
  assert.equal(await S.openPage(sealed, 'not a secret', 'space', 'link-1'), null);
  // The space's keys have nothing to do with it, and the link's other key (for people's links) doesn't open it.
  const keys = new Map([[1, S.newSpaceKey()]]);
  assert.equal(await S.openRecord(sealed, keys, { space: 'space', id: 'link-1', epoch: 1 }), null);
  assert.equal(await S.openFromLink(sealed, secret, 'space', 'link-1'), null);
  const changed = sealed.slice();
  changed[changed.length - 1]! ^= 1;
  assert.equal(await S.openPage(changed, secret, 'space', 'link-1'), null);
});

// ── Signing keys ────────────────────────────────────────────────────────────

test('an account has a signing key of its own: what it signs is its own, for that purpose and those words only', async () => {
  const { account: ann, stored } = await S.makeAccount(ANN);
  const bo = (await S.makeAccount(BO)).account;
  assert.equal(ann.signPublic.length, 65);
  assert.notDeepEqual(ann.signPublic, ann.publicKey);
  const words = new TextEncoder().encode('what is signed');
  const sig = await S.signAs(ann, 'test', [SPACE, 7], words);
  assert.equal(sig.length, S.SIGNATURE_BYTES);
  assert.equal(await S.signedBy(ann.signPublic, sig, 'test', [SPACE, 7], words), true);
  assert.equal(await S.signedBy(bo.signPublic, sig, 'test', [SPACE, 7], words), false, 'not somebody else’s');
  assert.equal(await S.signedBy(ann.signPublic, sig, 'other', [SPACE, 7], words), false, 'not for another purpose');
  assert.equal(await S.signedBy(ann.signPublic, sig, 'test', [SPACE, 8], words), false, 'not about something else');
  assert.equal(await S.signedBy(ann.signPublic, sig, 'test', [SPACE, 7], new TextEncoder().encode('what is signed.')), false, 'not other words');
  const changed = sig.slice();
  changed[5]! ^= 1;
  assert.equal(await S.signedBy(ann.signPublic, changed, 'test', [SPACE, 7], words), false);
  assert.equal(await S.signedBy(ann.publicKey.subarray(0, 20), sig, 'test', [SPACE, 7], words), false, 'not a key: no, quietly');
  assert.equal(await S.signedBy(ann.signPublic, new Uint8Array(3), 'test', [SPACE, 7], words), false);
  // The private half comes back only with the account key, on any computer of the account's.
  const key = (await S.unwrapAccountKey(stored, (await S.makeAccount(ANN)).recoveryKey, ANN)) ?? ann.accountKey;
  const again = (await S.heldAccount(ANN, key, stored))!;
  assert.equal(await S.signedBy(ann.signPublic, await S.signAs(again, 'test', [1]), 'test', [1]), true);
  assert.equal(await S.heldAccount(ANN, S.randomBytes(32), stored), null);
  // An account from before there were signing keys gets one, sealed with its account key and bound to it.
  const made = await S.newSigning(ANN, stored.keyId, ann.accountKey);
  const upgraded = (await S.heldAccount(ANN, ann.accountKey, { ...stored, signing: made }))!;
  assert.deepEqual(upgraded.signPublic, made.signPublic);
  assert.equal(await S.heldAccount(BO, ann.accountKey, { ...stored, signing: made }), null, 'not another person’s');
  assert.equal(await S.heldAccount(ANN, ann.accountKey, { ...stored, signing: null as never }), null, 'none: not an account that can be used yet');
  // (A public half that isn't the private one's: said, so it's never given out.)
  assert.equal(await S.isSigner(upgraded), true);
  assert.equal(await S.isSigner({ ...upgraded, signPublic: bo.signPublic }), false);
});

test('a hello is signed by whoever it introduces, with both their keys in it; a link’s holder can show the link', async () => {
  const [ann, bo, mal] = await Promise.all([ANN, BO, 'mal'].map(async (id) => (await S.makeAccount(id)).account));
  const keys = new Map([[1, S.newSpaceKey()], [2, S.newSpaceKey()]]);
  const secret = S.newSecret();
  const sealed = await S.sealHello(bo!, 'Bo', keys, SPACE, { id: 'link-1', secret });
  const hello = (await S.openHello(sealed, keys, SPACE, BO))!;
  assert.deepEqual([hello.name, hello.epoch, hello.link], ['Bo', 2, 'link-1']);
  assert.deepEqual([hello.publicKey, hello.signPublic], [bo!.publicKey, bo!.signPublic]);
  assert.equal(await S.helloShows(hello, SPACE, BO, secret), true);
  assert.equal(await S.helloShows(hello, SPACE, BO, S.newSecret()), false, 'another link');
  assert.equal(await S.helloShows(hello, 'other', BO, secret), false);
  assert.equal(await S.helloShows((await S.openHello(await S.sealHello(bo!, 'Bo', keys, SPACE), keys, SPACE, BO))!, SPACE, BO, secret), false, 'no link shown');
  // Somebody in the file (who has its key) writes one in Bo's name, with keys of their own: it's signed by those,
  // so it reads; but it can't show Bo's link, and it isn't Bo's keys.
  const forged = (await S.openHello(await S.sealHello({ ...mal!, userId: BO }, 'Bo', keys, SPACE), keys, SPACE, BO))!;
  assert.notDeepEqual(forged.signPublic, bo!.signPublic);
  assert.equal(await S.helloShows(forged, SPACE, BO, secret), false);
  // Bo's own keys in it, signed by somebody else's: not a hello.
  const mixed = await S.sealHello({ ...mal!, userId: BO, publicKey: bo!.publicKey, signPublic: bo!.signPublic }, 'Bo', keys, SPACE);
  assert.equal(await S.openHello(mixed, keys, SPACE, BO), null);
  // Somebody's real hello under another's name, or in another file: not a hello.
  assert.equal(await S.openHello(sealed, keys, SPACE, ANN), null);
  void ann;
  // The proof goes with the keys it was made for: it can't be moved to another hello.
  assert.equal(await S.helloShows({ ...forged, link: hello.link, proof: hello.proof }, SPACE, BO, secret), false);
});

test('a link for people says whose signing key its owner’s is, in the part the server never sees', async () => {
  const ann = (await S.makeAccount(ANN)).account;
  const bo = (await S.makeAccount(BO)).account;
  const print = await S.keyPrint(ann.signPublic);
  assert.match(print, /^[0-9A-HJKMNP-TV-Z]{25}$/);
  assert.notEqual(print, await S.keyPrint(bo.signPublic));
  const secret = S.newSecret();
  assert.deepEqual(S.typedLink(secret + print), { secret, print });
  assert.deepEqual(S.typedLink(`${secret.toLowerCase().slice(0, 16)}-${secret.slice(16)} ${print}`), { secret, print }, 'as typed or pasted');
  assert.equal(S.typedLink(secret), null, 'a link from before: not one');
  assert.equal(S.typedLink(secret + print + 'A'), null);
  assert.equal(S.typedLink(42), null);
});
