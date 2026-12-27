/**
 * suiteKey.ts — one recovery key for the account, every Monospace app's (the suite's
 * supabase/migrations/0046_account_key.sql).
 *
 * Nocturne, Ballad and Libretto each seal what they keep in the cloud with an account key of
 * their own. Each kept that key sealed with a recovery key of its own; now the account has one:
 *
 *   recovery key   20 random bytes, shown once as 32 letters and digits: the account's, in
 *                  every app. It seals the root key.
 *   root key       32 random bytes, made on the first computer to set the account up and
 *                  kept in the keychain of each one that's been unlocked. It seals each
 *                  app's account key, and a proof comes from it: 32 bytes the server keeps
 *                  only a hash of, shown to it by whoever changes what the account keeps.
 *   app's key      as it was: that app's own, sealing what the app keeps.
 *
 * Each app also still keeps its key sealed with the recovery key, its own way (`ownCopy`): a
 * version of the app that hasn't learned of the root key reads that, with the same recovery
 * key. The three seal alike but for their name, which is how one app can tell that a recovery
 * key typed into it is the one another app's key was sealed with.
 *
 * This file is the same in every app that has it: it's the web's own cryptography and nothing
 * of any one app's. Sealing is AES-256-GCM with a new nonce each time; keys are worked out
 * with HKDF-SHA-256; everything is bound to its place. Opening answers null for a wrong key, a
 * changed byte and a wrong place alike.
 */

type Bytes = Uint8Array<ArrayBuffer>;
type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

const VERSION = 1;
const NONCE = 12;
const TAG = 16;
const KEY_BYTES = 32;
const SECRET_BYTES = 20;
const SECRET_LENGTH = 32;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const NO_SALT = new Uint8Array(32);

/** The apps whose account key goes under the root key. */
export const SUITE_APPS = ['nocturne', 'ballad', 'libretto'] as const;
export type SuiteApp = (typeof SUITE_APPS)[number];
export const isSuiteApp = (value: unknown): value is SuiteApp => (SUITE_APPS as readonly unknown[]).includes(value);

const own = (view: Uint8Array): Bytes => {
  const copy = new Uint8Array(view.length);
  copy.set(view);
  return copy;
};
const utf8 = (text: string): Bytes => own(new TextEncoder().encode(text));

/** A recovery key's 20 bytes, from its 32 letters and digits as they're kept (capitals, no spaces). Null: it isn't one. */
function secretBytes(text: string): Bytes | null {
  if (text.length !== SECRET_LENGTH || ![...text].every((c) => ALPHABET.includes(c))) return null;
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

/** A key worked out from another, in `name`'s own words (an app's, or the suite's: "monospace"). */
async function derived(from: Bytes, name: string, purpose: string): Promise<Key> {
  const base = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveKey', 'deriveBits']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: NO_SALT, info: utf8(`${name}/v${VERSION}/${purpose}`) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const binding = (name: string, ...parts: string[]): Bytes => utf8(JSON.stringify([name, VERSION, ...parts]));

async function sealWith(key: Key, bound: Bytes, plain: Bytes): Promise<Bytes> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound, tagLength: TAG * 8 }, key, plain));
  const out = new Uint8Array(1 + NONCE + sealed.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(sealed, 1 + NONCE);
  return out;
}
async function openWith(key: Key, bound: Bytes, sealed: Uint8Array): Promise<Bytes | null> {
  if (sealed.length < 1 + NONCE + TAG || sealed[0] !== VERSION) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: own(sealed.subarray(1, 1 + NONCE)), additionalData: bound, tagLength: TAG * 8 }, key, own(sealed.subarray(1 + NONCE))));
  } catch {
    return null;
  }
}
const aKey = (bytes: Bytes | null): Bytes | null => (bytes?.length === KEY_BYTES ? bytes : null);

// ── The root key ─────────────────────────────────────────────────────────

/** Whose root key, and which of theirs. */
export type RootPlace = { userId: string; rootId: string };
const lower = (place: RootPlace) => [place.userId.toLowerCase(), place.rootId.toLowerCase()] as const;

export const newRootKey = (): Bytes => crypto.getRandomValues(new Uint8Array(KEY_BYTES));

/** The root key sealed with the recovery key: what the account keeps, and can't open. */
export async function wrapRootKey(root: Bytes, recoveryKey: string, place: RootPlace): Promise<Bytes> {
  const secret = secretBytes(recoveryKey);
  if (!secret || root.length !== KEY_BYTES) throw new Error('Not a key');
  return sealWith(await derived(secret, 'monospace', 'wrap'), binding('monospace', 'root-key', ...lower(place)), root);
}
/** The root key, from what the account keeps and the recovery key typed. Null: that isn't its recovery key. */
export async function unwrapRootKey(wrapped: Uint8Array, recoveryKey: string, place: RootPlace): Promise<Bytes | null> {
  const secret = secretBytes(recoveryKey);
  return secret ? aKey(await openWith(await derived(secret, 'monospace', 'wrap'), binding('monospace', 'root-key', ...lower(place)), wrapped)) : null;
}

/** What shows the server that its sender holds the root key. (The server keeps `rootProofHash` of it.) */
export async function rootProof(root: Bytes, place: RootPlace): Promise<Bytes> {
  const base = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: NO_SALT, info: utf8(`monospace/v${VERSION}/proof/${lower(place).join('/')}`) }, base, 256));
}
export const rootProofHash = async (proof: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', proof));

// ── An app's key, under the root key ─────────────────────────────────────

const appBound = (place: RootPlace, app: SuiteApp, keyId: string) => binding('monospace', 'app-key', ...lower(place), app, keyId.toLowerCase());

export async function sealAppKey(root: Bytes, place: RootPlace, app: SuiteApp, keyId: string, appKey: Bytes): Promise<Bytes> {
  if (root.length !== KEY_BYTES || appKey.length !== KEY_BYTES) throw new Error('Not a key');
  return sealWith(await derived(root, 'monospace', `app-key/${app}`), appBound(place, app, keyId), appKey);
}
export async function openAppKey(root: Bytes, place: RootPlace, app: SuiteApp, keyId: string, sealed: Uint8Array): Promise<Bytes | null> {
  return root.length === KEY_BYTES ? aKey(await openWith(await derived(root, 'monospace', `app-key/${app}`), appBound(place, app, keyId), sealed)) : null;
}

// ── An app's own copy of its key, sealed with the recovery key ───────────

/** (Each app's seal.ts: wrapAccountKey. Nocturne writes the ids in small letters; they're kept that way everywhere.) */
const ownBound = (app: SuiteApp, userId: string, keyId: string) => binding(app, 'account-key', userId.toLowerCase(), keyId.toLowerCase());

/** An app's key sealed with a recovery key, as that app seals it. */
export async function ownCopy(app: SuiteApp, appKey: Bytes, recoveryKey: string, userId: string, keyId: string): Promise<Bytes> {
  const secret = secretBytes(recoveryKey);
  if (!secret || appKey.length !== KEY_BYTES) throw new Error('Not a key');
  return sealWith(await derived(secret, app, 'wrap'), ownBound(app, userId, keyId), appKey);
}
/** An app's key, from its own copy and a recovery key. Null: that copy wasn't sealed with this recovery key. */
export async function openOwnCopy(app: SuiteApp, wrapped: Uint8Array, recoveryKey: string, userId: string, keyId: string): Promise<Bytes | null> {
  const secret = secretBytes(recoveryKey);
  return secret ? aKey(await openWith(await derived(secret, app, 'wrap'), ownBound(app, userId, keyId), wrapped)) : null;
}

// ── What the account keeps, and what's done with it ──────────────────────

/** How the account's key stands (account_key_state()). */
export type SuiteState = {
  root: { rootId: string; wrapped: Bytes } | null;
  /** Each app that has a key: its own copy (sealed with a recovery key), and the one under the root key, if it's there. */
  apps: { app: SuiteApp; keyId: string; own: Bytes; underRoot: Bytes | null }[];
};
/** What's asked of the server: the suite's four functions. */
export type SuiteServer = {
  state(): Promise<SuiteState>;
  begin(rootId: string, wrappedRoot: Bytes, proofHash: Bytes, apps: { app: SuiteApp; keyId: string; wrapped: Bytes }[]): Promise<'ok' | 'exists'>;
  keepApp(rootId: string, proof: Bytes, app: SuiteApp, keyId: string, wrapped: Bytes): Promise<boolean>;
  setRecovery(rootId: string, proof: Bytes, wrappedRoot: Bytes, copies: { app: SuiteApp; keyId: string; wrapped: Bytes }[]): Promise<boolean>;
};
/** The root key as a computer holds it. */
export type HeldRoot = { rootId: string; root: Bytes };

const fromHex = (text: unknown): Bytes | null => {
  if (typeof text !== 'string' || text.length % 2 || /[^0-9a-f]/i.test(text)) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return out;
};
export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** account_key_state()'s answer, read. Null: it isn't one. */
export function readSuiteState(value: unknown): SuiteState | null {
  if (typeof value !== 'object' || value === null) return null;
  const { root, apps } = value as { root?: unknown; apps?: unknown };
  let held: SuiteState['root'] = null;
  if (root !== null && root !== undefined) {
    const { root_id: rootId, wrapped_root: wrapped } = root as { root_id?: unknown; wrapped_root?: unknown };
    const bytes = fromHex(wrapped);
    if (typeof rootId !== 'string' || !bytes) return null;
    held = { rootId, wrapped: bytes };
  }
  if (!Array.isArray(apps)) return null;
  const list: SuiteState['apps'] = [];
  for (const one of apps as Record<string, unknown>[]) {
    const mine = fromHex(one?.wrapped_key);
    // (An app this version doesn't know of: left alone.)
    if (!isSuiteApp(one?.app)) continue;
    if (typeof one.key_id !== 'string' || !mine) return null;
    list.push({ app: one.app, keyId: one.key_id, own: mine, underRoot: one.under_root === null || one.under_root === undefined ? null : fromHex(one.under_root) });
  }
  return { root: held, apps: list };
}

/**
 * The root key, with the recovery key typed: opened, or (an account that has apps' keys and no
 * root key yet) made now, with every app's key that this recovery key opens put under it.
 *
 *   'wrong'     that isn't the account's recovery key
 *   'nothing'   the account has no root key and no app's key: there's no recovery key yet
 *
 * `keys` are the apps' keys it could open, for the app that's asking to take its own from.
 */
export async function rootWithRecoveryKey(server: SuiteServer, userId: string, recoveryKey: string): Promise<{ held: HeldRoot; keys: Partial<Record<SuiteApp, { keyId: string; key: Bytes }>> } | 'wrong' | 'nothing'> {
  for (let again = 0; again < 2; again += 1) {
    const state = await server.state();
    const keys: Partial<Record<SuiteApp, { keyId: string; key: Bytes }>> = {};
    if (state.root) {
      const place = { userId, rootId: state.root.rootId };
      const root = await unwrapRootKey(state.root.wrapped, recoveryKey, place);
      if (!root) return 'wrong';
      const proof = await rootProof(root, place);
      for (const app of state.apps) {
        const under = app.underRoot && (await openAppKey(root, place, app.app, app.keyId, app.underRoot));
        // (Not under the root key yet, and sealed with this same recovery key: it's put there now.)
        const key = under || (await openOwnCopy(app.app, app.own, recoveryKey, userId, app.keyId));
        if (!key) continue;
        if (!under) await server.keepApp(place.rootId, proof, app.app, app.keyId, await sealAppKey(root, place, app.app, app.keyId, key));
        keys[app.app] = { keyId: app.keyId, key };
      }
      return { held: { rootId: place.rootId, root }, keys };
    }
    if (!state.apps.length) return 'nothing';
    for (const app of state.apps) {
      const key = await openOwnCopy(app.app, app.own, recoveryKey, userId, app.keyId);
      if (key) keys[app.app] = { keyId: app.keyId, key };
    }
    if (!Object.keys(keys).length) return 'wrong';
    const place = { userId, rootId: crypto.randomUUID() };
    const root = newRootKey();
    const under = await Promise.all(SUITE_APPS.filter((app) => keys[app]).map(async (app) => ({ app, keyId: keys[app]!.keyId, wrapped: await sealAppKey(root, place, app, keys[app]!.keyId, keys[app]!.key) })));
    const made = await server.begin(place.rootId, await wrapRootKey(root, recoveryKey, place), await rootProofHash(await rootProof(root, place)), under);
    if (made === 'ok') return { held: { rootId: place.rootId, root }, keys };
    // Another computer of theirs began one just then: that one is opened instead.
  }
  return 'wrong';
}

/** The account's first root key, with a recovery key just made and no app's key yet. False: the account has one already. */
export async function beginRootKey(server: SuiteServer, userId: string, recoveryKey: string): Promise<HeldRoot | false> {
  const place = { userId, rootId: crypto.randomUUID() };
  const root = newRootKey();
  const made = await server.begin(place.rootId, await wrapRootKey(root, recoveryKey, place), await rootProofHash(await rootProof(root, place)), []);
  return made === 'ok' ? { rootId: place.rootId, root } : false;
}

/** An app's key, just made or just opened, put under the root key. */
export async function keepAppKey(server: SuiteServer, userId: string, held: HeldRoot, app: SuiteApp, keyId: string, appKey: Bytes): Promise<boolean> {
  const place = { userId, rootId: held.rootId };
  return server.keepApp(held.rootId, await rootProof(held.root, place), app, keyId, await sealAppKey(held.root, place, app, keyId, appKey));
}

/** A new recovery key in place of the old, for every app. False: this isn't the account's root key any more. */
export async function setRecoveryKey(server: SuiteServer, userId: string, held: HeldRoot, recoveryKey: string): Promise<boolean> {
  const place = { userId, rootId: held.rootId };
  const state = await server.state();
  if (state.root?.rootId !== held.rootId) return false;
  const copies: { app: SuiteApp; keyId: string; wrapped: Bytes }[] = [];
  for (const app of state.apps) {
    const key = app.underRoot && (await openAppKey(held.root, place, app.app, app.keyId, app.underRoot));
    if (key) copies.push({ app: app.app, keyId: app.keyId, wrapped: await ownCopy(app.app, key, recoveryKey, userId, app.keyId) });
  }
  return server.setRecovery(held.rootId, await rootProof(held.root, place), await wrapRootKey(held.root, recoveryKey, place), copies);
}
