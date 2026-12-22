/**
 * seal.ts — what's sealed before it goes to the cloud, and with which key
 * (docs/shared-table.md). No Electron in it: it's the web's own cryptography
 * (crypto.subtle), which the main process and the tests both have.
 *
 * Copied from Libretto (Libretto_Electron, src/shared/cloud/seal.ts,
 * December 2026), with its tests (seal.test.ts): the same sealing, bound to
 * Ballad's name instead of Libretto's, so nothing sealed by one app opens as
 * the other's. "Space" is a campaign's table here; "file", a campaign.
 * Phase 1 uses the account's part (the recovery key, the account key, the
 * two key pairs); the rest (a table's keys, hellos, links, live messages,
 * records) is for phases 2 and 3.
 *
 *   recovery key   20 random bytes, shown once as 32 letters and digits. The
 *                  account keeps the account key sealed with it.
 *   account key    32 random bytes, in each computer's keychain. It seals
 *                  the private halves of your two key pairs: the one your
 *                  copies of spaces' keys are sealed to, and the one you
 *                  sign with.
 *   signing key    ECDSA P-256, one pair an account. What says who somebody
 *                  is, or who's in a file, is signed: a hello by the person
 *                  it introduces, the list of who's in a file by its owner,
 *                  what's sent while editing together by whoever sends it.
 *                  Having a file's key shows you're in the file; a signature
 *                  shows which of the people in it you are.
 *   space key      32 random bytes for each space, and a new one each time
 *                  somebody's taken out (an epoch). It seals the records.
 *   link secret    20 random bytes, in the link after #. A token and a key
 *                  come from it: the server is told the token, and keeps
 *                  the space's keys sealed with the key.
 *
 * Sealing is AES-256-GCM with a new nonce each time; keys are worked out with
 * HKDF-SHA-256 (what goes in is always random, so it needs no stretching);
 * sealing to a person is ECDH P-256 with a key pair made for that one
 * message; signing is ECDSA P-256 over SHA-256. Everything is bound to its place: the server can't hand back one
 * thing as another. A wrong key, a changed byte and a wrong place all fail
 * the same way: opening answers null, and nothing is half-read.
 *
 * What's sealed starts with a byte saying how (1), so a later Ballad can
 * seal another way and still read this.
 */

/** Bytes of our own, never a view of memory shared with anything else (what crypto.subtle takes). */
export type Bytes = Uint8Array<ArrayBuffer>;

const VERSION = 1;
const NONCE = 12;
const TAG = 16;
export const KEY_BYTES = 32;
const SECRET_BYTES = 20;
/** A recovery key, or a link's secret, as it's written: this many letters and digits. */
export const SECRET_LENGTH = 32;
const PUBLIC_BYTES = 65;

export const randomBytes = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length));

const own = (view: Uint8Array): Bytes => {
  const copy = new Uint8Array(view.length);
  copy.set(view);
  return copy;
};
const utf8 = (text: string): Bytes => own(new TextEncoder().encode(text));
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const joined = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// ── Secrets people see: the recovery key, and a link's ───────────────────

/** Crockford's Base32: no I, L, O or U, so it reads back cleanly. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const secretText = (key: Bytes): string => {
  let bits = 0;
  let held = 0;
  let text = '';
  for (const byte of key) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(held >> bits) & 31];
    }
    held &= (1 << bits) - 1;
  }
  return text;
};

/** A new secret, as its 32 letters and digits. */
export const newSecret = (): string => secretText(randomBytes(SECRET_BYTES));

/** What's typed or pasted, as a secret's 32 characters, or null while it isn't one. Dashes, spaces and capitals don't matter; I and L are read as 1, O as 0. */
export function typedSecret(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 200) return null;
  const text = typed
    .toUpperCase()
    .replace(/[\s\-–—_.]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return text.length === SECRET_LENGTH && [...text].every((c) => ALPHABET.includes(c)) ? text : null;
}

/** In groups of four, as it's shown: "K7QF 2MXD 9TRA …". */
export const showSecret = (text: string): string => text.match(/.{1,4}/g)?.join(' ') ?? '';

function secretBytes(text: string): Bytes {
  if (typedSecret(text) !== text) throw new Error('Not a key');
  const key = new Uint8Array(SECRET_BYTES);
  let bits = 0;
  let held = 0;
  let at = 0;
  for (const letter of text) {
    held = (held << 5) | ALPHABET.indexOf(letter);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key[at++] = (held >> bits) & 255;
      held &= (1 << bits) - 1;
    }
  }
  return key;
}

// ── Keys worked out from a key, and sealing with them ────────────────────

type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** HKDF needs a salt; a fixed one is right when what goes in is already random. */
const NO_SALT = new Uint8Array(32);

async function derived(from: Bytes, purpose: string, as: 'seal' | 'sign'): Promise<Key> {
  const base = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: NO_SALT, info: utf8(`ballad/v${VERSION}/${purpose}`) };
  return as === 'seal'
    ? crypto.subtle.deriveKey(how, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : crypto.subtle.deriveKey(how, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
}

/** What something is bound to, written so no two places can read the same. */
const binding = (...parts: (string | number)[]): Bytes => utf8(JSON.stringify(['ballad', VERSION, ...parts]));

async function sealWith(key: Key, bound: Bytes, plain: Bytes): Promise<Bytes> {
  const nonce = randomBytes(NONCE);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound, tagLength: TAG * 8 }, key, plain));
  return joined(Uint8Array.of(VERSION), nonce, sealed);
}

async function openWith(key: Key, bound: Bytes, sealed: Uint8Array): Promise<Bytes | null> {
  if (sealed.length < 1 + NONCE + TAG || sealed[0] !== VERSION) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: own(sealed.subarray(1, 1 + NONCE)), additionalData: bound, tagLength: TAG * 8 }, key, own(sealed.subarray(1 + NONCE))));
  } catch {
    return null; // the wrong key, a changed byte, or bound to somewhere else
  }
}

// ── Your account: its key, and your key pair ─────────────────────────────

/** An account's signing key as the account keeps it: the public half as it is, the private half sealed with the account key. */
export type Signing = { signPublic: Bytes; sealedSign: Bytes };
/** What the account keeps (and can't open). `signing` null: an account from before there were signing keys, which gets one the next time a computer of its own starts. */
export type StoredAccount = { keyId: string; wrapped: Bytes; publicKey: Bytes; sealedPrivate: Bytes; signing: Signing | null };
/** What a computer of yours holds. */
export type Account = { userId: string; keyId: string; accountKey: Bytes; publicKey: Bytes; privateKey: Key; signPublic: Bytes; signKey: Key };

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const wrapBound = (userId: string, keyId: string) => binding('account-key', userId, keyId);
const privateBound = (userId: string, keyId: string) => binding('private-key', userId, keyId);
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNED = { name: 'ECDSA', hash: 'SHA-256' } as const;
const signBound = (userId: string, keyId: string) => binding('sign-key', userId, keyId);

/** A signing key pair for an account, its private half sealed with the account key. */
export async function newSigning(userId: string, keyId: string, accountKey: Bytes): Promise<Signing> {
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const signPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const exported = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { signPublic, sealedSign: await sealWith(await derived(accountKey, 'sign-private', 'seal'), signBound(userId, keyId), exported) };
}

/** A new account key and key pair, sealed with a recovery key to show once. */
export async function makeAccount(userId: string): Promise<{ account: Account; stored: StoredAccount; recoveryKey: string }> {
  const keyId = crypto.randomUUID();
  const accountKey = randomBytes(KEY_BYTES);
  const recoveryKey = newSecret();
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const exported = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const sealedPrivate = await sealWith(await derived(accountKey, 'private', 'seal'), privateBound(userId, keyId), exported);
  const wrapped = await wrapAccountKey(accountKey, recoveryKey, userId, keyId);
  const signing = await newSigning(userId, keyId, accountKey);
  const account = await heldAccount(userId, accountKey, { keyId, publicKey, sealedPrivate, signing });
  if (!account) throw new Error('The new key doesn’t open');
  return { account, stored: { keyId, wrapped, publicKey, sealedPrivate, signing }, recoveryKey };
}

/** The account key sealed with a recovery key (a new one, for Make A New Recovery Key). */
export async function wrapAccountKey(accountKey: Bytes, recoveryKey: string, userId: string, keyId: string): Promise<Bytes> {
  return sealWith(await derived(secretBytes(recoveryKey), 'wrap', 'seal'), wrapBound(userId, keyId), accountKey);
}

/** The account key, from what the account keeps and what was typed. Null: that isn't its recovery key. */
export async function unwrapAccountKey(stored: Pick<StoredAccount, 'keyId' | 'wrapped'>, recoveryKey: string, userId: string): Promise<Bytes | null> {
  const key = await openWith(await derived(secretBytes(recoveryKey), 'wrap', 'seal'), wrapBound(userId, stored.keyId), stored.wrapped);
  return key?.length === KEY_BYTES ? key : null;
}

/** Your account, opened with its key (from the keychain, or just unwrapped). Null: the key isn't this account's. */
export async function heldAccount(userId: string, accountKey: Bytes, stored: Pick<StoredAccount, 'keyId' | 'publicKey' | 'sealedPrivate' | 'signing'>): Promise<Account | null> {
  const exported = await openWith(await derived(accountKey, 'private', 'seal'), privateBound(userId, stored.keyId), stored.sealedPrivate);
  const signer = stored.signing && (await openWith(await derived(accountKey, 'sign-private', 'seal'), signBound(userId, stored.keyId), stored.signing.sealedSign));
  if (!exported || !signer || !stored.signing) return null;
  try {
    const privateKey = await crypto.subtle.importKey('pkcs8', exported, ECDH, false, ['deriveBits']);
    const signKey = await crypto.subtle.importKey('pkcs8', signer, ECDSA, false, ['sign']);
    return { userId, keyId: stored.keyId, accountKey, publicKey: own(stored.publicKey), privateKey, signPublic: own(stored.signing.signPublic), signKey };
  } catch {
    return null; // not keys
  }
}

// ── Signing ──────────────────────────────────────────────────────────────

export const SIGNATURE_BYTES = 64;
const sha256 = async (bytes: Uint8Array): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', own(bytes))));
/** What's signed: what it's for, what it's about, and a hash of its content, written so no two can read the same. */
const statement = async (purpose: string, about: (string | number)[], content: Uint8Array): Promise<Bytes> => binding('signed', purpose, ...about, await sha256(content));

/** Signed by you: `purpose` says what kind of statement it is, `about` what it's bound to, `content` what it says. */
export async function signAs(me: Pick<Account, 'signKey'>, purpose: string, about: (string | number)[], content: Uint8Array = new Uint8Array()): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.sign(SIGNED, me.signKey, await statement(purpose, about, content)));
}

/** (Public keys as crypto.subtle wants them, each made once.) */
const verifiers = new Map<string, Key>();
/** Whether `signature` is the holder of `signPublic` signing exactly that. Anything that isn't a key or a signature: no. */
export async function signedBy(signPublic: Uint8Array, signature: Uint8Array, purpose: string, about: (string | number)[], content: Uint8Array = new Uint8Array()): Promise<boolean> {
  if (signPublic.length !== PUBLIC_BYTES || signature.length !== SIGNATURE_BYTES) return false;
  try {
    const name = toBase64(signPublic);
    let key = verifiers.get(name);
    if (!key) {
      key = await crypto.subtle.importKey('raw', own(signPublic), ECDSA, false, ['verify']);
      if (verifiers.size > 500) verifiers.clear();
      verifiers.set(name, key);
    }
    return await crypto.subtle.verify(SIGNED, key, own(signature), await statement(purpose, about, content));
  } catch {
    return false;
  }
}

/** The public half and the private one are a pair (the account keeps both, and a public half of the server's own would be given out as yours). */
export async function isSigner(me: Account): Promise<boolean> {
  return signedBy(me.signPublic, await signAs(me, 'pair', [me.userId]), 'pair', [me.userId]);
}

/** A signing key's fingerprint, as 25 letters and digits: what a link says of its owner's key. */
export async function keyPrint(signPublic: Uint8Array): Promise<string> {
  return secretText(new Uint8Array(await crypto.subtle.digest('SHA-256', binding('key-print', toBase64(signPublic)))).subarray(0, 16)).slice(0, PRINT_LENGTH);
}
export const PRINT_LENGTH = 25;

/** A link for people, as typed or pasted: its secret, then its owner's key's fingerprint. Null while it isn't one (a link without the fingerprint isn't). */
export function typedLink(typed: unknown): { secret: string; print: string } | null {
  if (typeof typed !== 'string' || typed.length > 300) return null;
  const text = typed
    .toUpperCase()
    .replace(/[\s\-–—_.]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (text.length !== SECRET_LENGTH + PRINT_LENGTH || ![...text].every((c) => ALPHABET.includes(c))) return null;
  return { secret: text.slice(0, SECRET_LENGTH), print: text.slice(SECRET_LENGTH) };
}

// ── A space's keys ───────────────────────────────────────────────────────

/** A space's keys by epoch (the first is 1). */
export type SpaceKeys = ReadonlyMap<number, Bytes>;
export const newSpaceKey = (): Bytes => randomBytes(KEY_BYTES);
export const latestEpoch = (keys: SpaceKeys): number => Math.max(...keys.keys());

/** Both public halves are in what the key is worked out from, so neither can be swapped for another. */
async function sharedKey(privateKey: Key, publicKey: Bytes, once: Bytes, to: Bytes): Promise<Key> {
  const theirs = await crypto.subtle.importKey('raw', publicKey, ECDH, false, []);
  const agreed = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256));
  return derived(joined(agreed, once, to), 'to-person', 'seal');
}

const personBound = (space: string, epoch: number, userId: string) => binding('space-key', space, epoch, userId);

/** A space's key sealed to one person, with the public key they gave. */
export async function sealToPerson(spaceKey: Bytes, publicKey: Bytes, space: string, epoch: number, userId: string): Promise<Bytes> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const once = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return joined(once, await sealWith(await sharedKey(pair.privateKey, publicKey, once, publicKey), personBound(space, epoch, userId), spaceKey));
}

/** A space's key sealed to you, opened. */
export async function openToMe(me: Account, sealed: Uint8Array, space: string, epoch: number): Promise<Bytes | null> {
  if (sealed.length <= PUBLIC_BYTES) return null;
  try {
    const once = own(sealed.subarray(0, PUBLIC_BYTES));
    const key = await openWith(await sharedKey(me.privateKey, once, once, me.publicKey), personBound(space, epoch, me.userId), sealed.subarray(PUBLIC_BYTES));
    return key?.length === KEY_BYTES ? key : null;
  } catch {
    return null; // the first bytes aren't a public key
  }
}

/**
 * A space's key from its owner to somebody in it, sealed with a key only the two of them can work out (each one's
 * private key with the other's public one). sealToPerson() says nothing of who sealed: anybody, the server too, can
 * seal to a public key. This says it was the holder of the other key, which is what somebody who stays in a file needs
 * to know of its new key: that its owner made it, not somebody who was taken out.
 */
async function betweenKey(me: Account, theirs: Bytes): Promise<Key> {
  const other = await crypto.subtle.importKey('raw', theirs, ECDH, false, []);
  const agreed = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, me.privateKey, 256));
  // (Both public halves, in an order both sides get: neither can be swapped for another.)
  const [a, b] = toBase64(me.publicKey) < toBase64(theirs) ? [me.publicKey, theirs] : [theirs, me.publicKey];
  return derived(joined(agreed, a, b), 'between-two', 'seal');
}
const betweenBound = (space: string, epoch: number, to: string) => binding('space-key-from-owner', space, epoch, to);

/** A space's key sealed by you (its owner) to one person in it (`to`: their id), with the public key they gave. */
export async function sealFromOwner(owner: Account, spaceKey: Bytes, publicKey: Bytes, space: string, epoch: number, to: string): Promise<Bytes> {
  return sealWith(await betweenKey(owner, publicKey), betweenBound(space, epoch, to), spaceKey);
}

/** A space's key its owner sealed to you, opened. Null: it isn't from the holder of `ownerKey`, or isn't for you, this space and this key. */
export async function openFromOwner(me: Account, ownerKey: Bytes, sealed: Uint8Array, space: string, epoch: number): Promise<Bytes | null> {
  try {
    const key = await openWith(await betweenKey(me, ownerKey), betweenBound(space, epoch, me.userId), sealed);
    return key?.length === KEY_BYTES ? key : null;
  } catch {
    return null; // not a public key
  }
}

// ── Who's in a space ─────────────────────────────────────────────────────

/**
 * What a member tells the others: their name, the public key to seal new keys to, and the one they sign with, as of
 * the key numbered `epoch`. `link`, `proof`: the link they joined with, shown (helloShows).
 */
export type Hello = { name: string; publicKey: Bytes; signPublic: Bytes; epoch: number; link: string | null; proof: string | null };

const helloAbout = (space: string, userId: string, publicKey: Uint8Array, signPublic: Uint8Array, epoch: number) => [space, userId, toBase64(publicKey), toBase64(signPublic), epoch];
const shown = async (secret: string, space: string, userId: string, h: Pick<Hello, 'publicKey' | 'signPublic' | 'epoch' | 'link'>): Promise<string> =>
  hex(new Uint8Array(await crypto.subtle.sign('HMAC', await derived(secretBytes(secret), 'link-join', 'sign'), binding('joined', ...helloAbout(space, userId, h.publicKey, h.signPublic, h.epoch), h.link ?? ''))));

/**
 * Your hello in a space: signed by you over the space, who you are, both your public keys and the key's number, so
 * nobody else in the file can write one with your keys in it; and sealed with the space's key, so the server reads
 * none of it. `link`: the link you're joining with. What's worked out from its secret goes in too, so the file's
 * owner (who made the link) can tell this hello is from somebody who has it, and not from somebody else in the file.
 */
export async function sealHello(me: Account, name: string, keys: SpaceKeys, space: string, link: { id: string; secret: string } | null = null): Promise<Bytes> {
  const epoch = latestEpoch(keys);
  const said = name.slice(0, 200);
  const sig = await signAs(me, 'hello', helloAbout(space, me.userId, me.publicKey, me.signPublic, epoch), utf8(said));
  const proof = link ? await shown(link.secret, space, me.userId, { publicKey: me.publicKey, signPublic: me.signPublic, epoch, link: link.id }) : null;
  const text = utf8(JSON.stringify({ name: said, key: toBase64(me.publicKey), sign: toBase64(me.signPublic), epoch, sig: toBase64(sig), ...(link && proof ? { link: link.id, proof } : {}) }));
  return sealWith(await derived(keys.get(epoch)!, 'hello', 'seal'), binding('hello', space, me.userId), text);
}

/**
 * A member's hello (made with whichever key was in use then), or null when it isn't one: not sealed with a key of
 * the space's for that person, or not signed with the signing key it names. Whether those are that person's keys is
 * for whoever reads it to say (the keys they've pinned for them, or the link shown).
 */
export async function openHello(sealed: Uint8Array, keys: SpaceKeys, space: string, userId: string): Promise<Hello | null> {
  for (const epoch of [...keys.keys()].sort((a, b) => b - a)) {
    const plain = await openWith(await derived(keys.get(epoch)!, 'hello', 'seal'), binding('hello', space, userId), sealed);
    if (!plain) continue;
    try {
      const said = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      const [publicKey, signPublic, sig] = [said.key, said.sign, said.sig].map((v) => (typeof v === 'string' ? fromBase64(v) : null));
      if (typeof said.name !== 'string' || said.epoch !== epoch || publicKey?.length !== PUBLIC_BYTES || !signPublic || !sig) return null;
      if (!(await signedBy(signPublic, sig, 'hello', helloAbout(space, userId, publicKey, signPublic, epoch), utf8(said.name)))) return null;
      const linked = typeof said.link === 'string' && said.link.length <= 64 && typeof said.proof === 'string' && said.proof.length <= 128;
      return { name: said.name, publicKey, signPublic, epoch, link: linked ? (said.link as string) : null, proof: linked ? (said.proof as string) : null };
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether a hello shows the link with this secret: it was written by somebody who has that link, for these keys. */
export async function helloShows(hello: Hello, space: string, userId: string, secret: string): Promise<boolean> {
  if (!hello.link || !hello.proof) return false;
  try {
    return (await shown(secret, space, userId, hello)) === hello.proof;
  } catch {
    return false;
  }
}

// ── Editing together, live ───────────────────────────────────────────────

/** Where a live message belongs: its space, the part being edited there, and what it is (a change, a cursor, who's there…). */
export type LivePlace = { space: string; part: string; kind: string };
const liveBound = (p: LivePlace, epoch: number) => binding('live', p.space, p.part, p.kind, epoch);

/**
 * A message between people editing the same part at once (a change, a cursor, what each has), sealed with the key the
 * space has in use and bound to the space, the part, the kind of message and the key's number: the server passes it
 * on and can't read it, change it, or pass it off as another kind or as another part's. A key of its own, worked out
 * from the space's (not the one records are sealed with).
 */
export async function sealLive(plain: Uint8Array, keys: SpaceKeys, place: LivePlace): Promise<Bytes> {
  const epoch = latestEpoch(keys);
  return sealWith(await derived(keys.get(epoch)!, 'live', 'seal'), liveBound(place, epoch), own(plain));
}

/** A live message, opened with the key numbered `epoch` (the one in use: an older one's isn't taken). Null: not for here, or not sealed with it. */
export async function openLive(sealed: Uint8Array, keys: SpaceKeys, place: LivePlace, epoch: number): Promise<Bytes | null> {
  const key = keys.get(epoch);
  return key ? openWith(await derived(key, 'live', 'seal'), liveBound(place, epoch), sealed) : null;
}

// ── Records ──────────────────────────────────────────────────────────────

/** The id a part is kept under: a keyed hash of its own, 32 hex characters (the space's first key, so it never changes). */
export async function recordId(keys: SpaceKeys, space: string, part: string): Promise<string> {
  const signed = await crypto.subtle.sign('HMAC', await derived(keys.get(1)!, 'ids', 'sign'), binding('id', space, part));
  return hex(new Uint8Array(signed).subarray(0, 16));
}

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, most = Infinity): Promise<Bytes> {
  const reader = new Blob([own(bytes)]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return joined(...parts);
    size += value.length;
    if (size > most) {
      void reader.cancel().catch(() => {});
      throw new Error('Too big');
    }
    parts.push(value);
  }
}

/** The most a part opens to: a small sealed part can't be made to fill the memory. */
const MOST_OPENED = 256 * 1024 * 1024;

/** Where a record belongs: its space, its id there, and the key it's sealed with. */
export type RecordPlace = { space: string; id: string; epoch: number };
const recordBound = (p: RecordPlace) => binding('record', p.space, p.id, p.epoch);

/** Bytes sealed for their place, made smaller first. */
export async function sealRecord(plain: Uint8Array, keys: SpaceKeys, place: RecordPlace): Promise<Bytes> {
  const small = await through(plain, new CompressionStream('deflate-raw'));
  const packed = small.length < plain.length ? joined(Uint8Array.of(1), small) : joined(Uint8Array.of(0), plain);
  return sealWith(await derived(keys.get(place.epoch)!, 'records', 'seal'), recordBound(place), packed);
}

/** A sealed record, opened. Null: no such key here, or it was changed, or it belongs somewhere else. */
export async function openRecord(sealed: Uint8Array, keys: SpaceKeys, place: RecordPlace): Promise<Bytes | null> {
  const key = keys.get(place.epoch);
  const packed = key ? await openWith(await derived(key, 'records', 'seal'), recordBound(place), sealed) : null;
  if (!packed?.length) return null;
  try {
    return packed[0] === 1 ? await through(packed.subarray(1), new DecompressionStream('deflate-raw'), MOST_OPENED) : packed[0] === 0 ? own(packed.subarray(1)) : null;
  } catch {
    return null;
  }
}

// ── Links ────────────────────────────────────────────────────────────────

/** What the server is told to open a link: worked out from its secret, which it can't be turned back into. */
export async function linkToken(secret: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', await derived(secretBytes(secret), 'link-token', 'sign'), binding('link'))));
}
/** What the server keeps of a token. */
export const tokenHash = async (token: string): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(token))));

const linkBound = (space: string, linkId: string) => binding('link-keys', space, linkId);

const pageBound = (space: string, linkId: string) => binding('link-page', space, linkId);

/**
 * What a file looks like, for one link for anyone: sealed with a key that comes from that link's secret and nothing
 * else (made smaller first, as a record is). Such a link carries no key of the file's: whoever has it can open this
 * page, and nothing more.
 */
export async function sealPage(plain: Uint8Array, secret: string, space: string, linkId: string): Promise<Bytes> {
  const small = await through(plain, new CompressionStream('deflate-raw'));
  const packed = small.length < plain.length ? joined(Uint8Array.of(1), small) : joined(Uint8Array.of(0), plain);
  return sealWith(await derived(secretBytes(secret), 'link-page', 'seal'), pageBound(space, linkId), packed);
}

/** A published page, opened with its link's secret. Null: not this link's, or changed. */
export async function openPage(sealed: Uint8Array, secret: string, space: string, linkId: string): Promise<Bytes | null> {
  try {
    const packed = await openWith(await derived(secretBytes(secret), 'link-page', 'seal'), pageBound(space, linkId), sealed);
    if (!packed?.length) return null;
    return packed[0] === 1 ? await through(packed.subarray(1), new DecompressionStream('deflate-raw'), MOST_OPENED) : packed[0] === 0 ? own(packed.subarray(1)) : null;
  } catch {
    return null; // not a secret, or not what was sealed
  }
}

/** All a space's keys, sealed with a link's secret. */
export async function sealForLink(keys: SpaceKeys, secret: string, space: string, linkId: string): Promise<Bytes> {
  const list = [...keys].map(([epoch, key]) => [epoch, toBase64(key)]);
  return sealWith(await derived(secretBytes(secret), 'link-keys', 'seal'), linkBound(space, linkId), utf8(JSON.stringify(list)));
}

/** A space's keys, opened with a link's secret. */
export async function openFromLink(sealed: Uint8Array, secret: string, space: string, linkId: string): Promise<SpaceKeys | null> {
  const plain = await openWith(await derived(secretBytes(secret), 'link-keys', 'seal'), linkBound(space, linkId), sealed);
  if (!plain) return null;
  try {
    const keys = new Map<number, Bytes>();
    for (const [epoch, text] of JSON.parse(new TextDecoder().decode(plain)) as [unknown, unknown][]) {
      const key = typeof text === 'string' ? fromBase64(text) : null;
      if (typeof epoch !== 'number' || key?.length !== KEY_BYTES) return null;
      keys.set(epoch, key);
    }
    return keys.has(1) ? keys : null;
  } catch {
    return null;
  }
}

// ── Bytes, as the cloud's API carries them ───────────────────────────────

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export function fromBase64(text: string): Bytes | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
/** Bytes as Postgres writes a bytea in JSON ("\x" and hex), and back. */
export const toBytea = (bytes: Uint8Array): string => `\\x${hex(bytes)}`;
export function fromBytea(value: unknown): Bytes | null {
  if (typeof value !== 'string' || !/^\\x([0-9a-f]{2})*$/i.test(value)) return null;
  return Uint8Array.from({ length: (value.length - 2) / 2 }, (_, i) => parseInt(value.slice(2 + i * 2, 4 + i * 2), 16));
}
