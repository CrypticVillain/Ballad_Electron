/**
 * account.ts — your Monospace account as this computer holds it: signing in,
 * and the account's key. The suite's one account (Google, or a code by
 * email), the same as Overture, Nocturne, Harmony and Libretto sign in to.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/account.ts,
 * December 2026) and adapted: Ballad's own schema ('ballad', drafted in
 * the suite's supabase/migrations/0038_ballad_shared_table.sql), and the sign-in linked to one of Ballad's local
 * accounts (identity.ts). Libretto's way for accounts from before there
 * were signing keys isn't here: every Ballad account has both key pairs
 * from the start.
 *
 *   Google   your browser opens Google's sign-in (Google doesn't allow it
 *            inside an app's window); afterwards it sends you to a page the
 *            app serves on this computer (callbackPage()), and the app swaps
 *            the one-time code it brings for a session (PKCE: no secret in
 *            the app).
 *   Email    an email with a sign-in link, which comes back to that same
 *            page, and a 6-digit code to type in instead.
 *
 * What the table will put in the cloud (phases 2 and 3) is sealed with keys
 * that come from the account key (shared/cloud/seal.ts). The account itself
 * keeps it only sealed with your recovery key, which it never sees:
 *
 *   the first computer   makes both (beginKey()), shows you the recovery key
 *                        once, and they're the account's when you've typed
 *                        its last four characters back (finishKey())
 *   another computer     opens it with the recovery key you type (unlock())
 *   a new recovery key   seals the same account key again: the old recovery
 *                        key stops working, and your computers go on as they
 *                        are
 *
 * The recovery key is the account's, one for every Monospace app
 * (shared/cloud/suiteKey.ts; the suite's 0046_account_key.sql): it seals the
 * account's root key, which seals Ballad's account key, Nocturne's and
 * Libretto's. So a computer of an account that has a recovery key from any
 * of them is unlocked with that one, and Ballad's own key, if it has none
 * yet, is made then with nothing new to write down. A new recovery key is
 * every app's at once. (Where the cloud keeps no root key, an older one,
 * Ballad's key is sealed with a recovery key of its own, as it was.)
 *
 * With the account key come the account's two key pairs, their private
 * halves sealed with it: one that keys are sealed to (a player's own view
 * of the table is sealed to them), and one to sign with (who sent what).
 *
 * Everything here stays in the main process: the page is told only what
 * shared/cloud/status.ts says. The session and the account key are each in
 * a file encrypted with the system's keychain (project.ts: Secret). Signing
 * out forgets both.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { BrowserWindow, shell } from 'electron';
import http from 'node:http';
import os from 'node:os';
import { fromBase64, heldAccount, isSigner, makeAccount, newSecret, openToMe, randomBytes, sealToPerson, showSecret, toBase64, typedSecret, unwrapAccountKey, wrapAccountKey, fromBytea, toBytea, KEY_BYTES, type Account, type Bytes, type StoredAccount } from '../../shared/cloud/seal';
import type { CloudAnswer, CloudStatus, CloudWhy, KeyState } from '../../shared/cloud/status';
import { beginRootKey, hexOf, keepAppKey, readSuiteState, rootWithRecoveryKey, setRecoveryKey, type HeldRoot, type SuiteServer, type SuiteState } from '../../shared/cloud/suiteKey';
import { iconImage } from '../appIcon';
import { showWindow } from '../window';
import { sure } from './ask';
import { NAMED, readCallback } from './callback';
import { failure } from './failure';
import { IdentityFile, mayLink, type Identity } from './identity';
import { tryCode, type MemoryStore } from './memoryStore';
import { client, cloudAvailable, cloudFile, inKeychain, inMemory, Secret } from './project';
import { whereAmI } from './where';

export const no = (why: CloudWhy, message = ''): { ok: false; why: CloudWhy; message: string } => ({ ok: false, why, message });
export const yes = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

// ── Who's signed in ──────────────────────────────────────────────────────

type HeldKey = { userId: string; keyId: string; key: string; publicKey: string; sealedPrivate: string; signPublic: string; sealedSign: string; rootId?: string; root?: string };

const session = new Secret<Record<string, string>>('session');
const heldKey = new Secret<HeldKey>('key');
const identity = new IdentityFile(() => cloudFile('account.json'));
let signedIn: SupabaseClient | null = null;
let account: Account | null = null;
let key: KeyState = 'checking';
/** The account's root key, which seals every Monospace app's key (suiteKey.ts). Null: this computer was unlocked without it. */
let heldRoot: HeldRoot | null = null;
/** Whether the cloud keeps a root key for accounts (an older one doesn't: Ballad's key is then sealed with a recovery key of its own). Null: not asked yet. */
let suiteThere: boolean | null = null;
let note: CloudStatus['note'] = null;
/** When the account is to be deleted, as it last said, and whose account that is. */
let deletion: { userId: string; at: number | null } | null = null;
const listeners = new Set<() => void>();
/** Tells `listener` whenever who's signed in, the link, or how the key stands, changes. */
export const onAccount = (listener: () => void) => void listeners.add(listener);
const changed = () => listeners.forEach((listener) => listener());

/** Who's signed in (null: nobody, or there's no cloud in this copy). */
export const who = (): Identity | null => (cloudAvailable() ? identity.get() : null);

export function cloudStatus(): CloudStatus {
  const me = who();
  return {
    available: cloudAvailable(),
    email: me?.email ?? null,
    name: me?.name ?? '',
    linked: me?.linked ?? null,
    key: me ? key : 'checking',
    rootKey: !!me && (!!heldRoot || suiteThere === false),
    deletion: deletion && (!me || deletion.userId === me.userId) ? deletion.at : null,
    note,
  };
}

/** The signed-in account's client, or null. */
export function signedInClient(): SupabaseClient | null {
  if (!who()) return null;
  if (!signedIn) {
    const mine = client(inKeychain(session), true);
    signedIn = mine;
    mine.auth.onAuthStateChange((event) => {
      // The session ended without being asked to here (signed out everywhere, or it couldn't be renewed).
      if (event === 'SIGNED_OUT' && signedIn === mine) void forget('ended');
    });
  }
  return signedIn;
}

/** What the table will need (phase 2): the client, and the account with its keys. Null unless this computer holds them. */
export const readyAccount = (): { client: SupabaseClient; account: Account; name: string; linked: string } | null => {
  const mine = signedInClient();
  const me = who();
  return mine && me && account && key === 'ready' ? { client: mine, account, name: me.name || me.email.split('@')[0]!, linked: me.linked } : null;
};

/** Nobody's signed in here any more, nothing's linked, and this computer has no key. */
async function forget(why: CloudStatus['note']): Promise<void> {
  const was = signedIn;
  signedIn = null;
  account = null;
  heldRoot = null;
  key = 'checking';
  note = why;
  making = null;
  identity.unlink();
  changed();
  void was?.auth.stopAutoRefresh();
  await Promise.all([session.write(null), heldKey.write(null)]);
}

/** Signs out of the Monospace account here, which unlinks the local account (your other computers stay signed in). `everywhere`: every sign-in of the account ends (Delete Account). */
export async function signOut(why: CloudStatus['note'] = null, everywhere = false): Promise<void> {
  cancelSignIn();
  const was = signedInClient();
  signedIn = null;
  try {
    await was?.auth.signOut({ scope: everywhere ? 'global' : 'local' });
  } catch {
    // offline: it's forgotten here anyway
  }
  await forget(why);
}

// ── The account's key ────────────────────────────────────────────────────

const db = (mine: SupabaseClient) => mine.schema('ballad' as 'public');

/** The public key and the private one are a pair: the server keeps both, and a public key of its own would have others seal to it. */
async function isPair(mine: Account): Promise<boolean> {
  const test = randomBytes(32);
  const sealed = await sealToPerson(test, mine.publicKey, 'pair', 1, mine.userId).catch(() => null);
  const back = sealed && (await openToMe(mine, sealed, 'pair', 1));
  return !!back && toBase64(back) === toBase64(test);
}

/** This computer has the account's key from now on (and its root key, where it was opened with the recovery key). */
async function hold(mine: Account, stored: StoredAccount, root: HeldRoot | null = heldRoot): Promise<void> {
  account = mine;
  key = 'ready';
  heldRoot = root;
  await heldKey.write({ userId: mine.userId, keyId: mine.keyId, key: toBase64(mine.accountKey), publicKey: toBase64(stored.publicKey), sealedPrivate: toBase64(stored.sealedPrivate), signPublic: toBase64(stored.signing!.signPublic), sealedSign: toBase64(stored.signing!.sealedSign), ...(root ? { rootId: root.rootId, root: toBase64(root.root) } : {}) });
}
/** The root key this computer held isn't the account's any more: it's forgotten here. */
async function dropRoot(): Promise<void> {
  heldRoot = null;
  const held = await heldKey.read();
  if (!held?.root) return;
  const rest = { ...held };
  delete rest.root;
  delete rest.rootId;
  await heldKey.write(rest);
}

/** The suite's functions for the account's one recovery key (its supabase/migrations/0046_account_key.sql), asked as this account. */
function suiteServer(mine: SupabaseClient): SuiteServer {
  const ask = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await mine.rpc(name as never, args as never);
    if (error) throw failure(error);
    return data;
  };
  const listed = (keys: { app: string; keyId: string; wrapped: Bytes }[]) => keys.map((one) => ({ app: one.app, key_id: one.keyId, wrapped: hexOf(one.wrapped) }));
  return {
    state: async () => {
      const state = readSuiteState(await ask('account_key_state', {}));
      if (!state) throw failure({ message: 'The account’s key isn’t as it should be.' });
      return state;
    },
    begin: async (rootId, wrappedRoot, proofHash, apps) => ((await ask('begin_account_key', { p_root_id: rootId, p_wrapped_root: toBytea(wrappedRoot), p_proof_hash: toBytea(proofHash), p_apps: listed(apps) })) === 'ok' ? 'ok' : 'exists'),
    keepApp: async (rootId, proof, app, keyId, wrapped) => (await ask('keep_app_key', { p_root_id: rootId, p_proof: toBytea(proof), p_app: app, p_key_id: keyId, p_wrapped: toBytea(wrapped) })) === true,
    setRecovery: async (rootId, proof, wrappedRoot, copies) => (await ask('set_recovery_key', { p_root_id: rootId, p_proof: toBytea(proof), p_wrapped_root: toBytea(wrappedRoot), p_copies: listed(copies) })) === true,
  };
}
/** How the account's key stands for the suite. Null: this cloud keeps no root key (an older one), and Ballad's key is its own. */
async function suiteState(mine: SupabaseClient): Promise<SuiteState | null> {
  const { data, error } = await mine.rpc('account_key_state' as never);
  if (error) {
    // (PGRST202: the cloud has no such function.)
    if ((error as { code?: string }).code !== 'PGRST202') throw failure(error);
    suiteThere = false;
    return null;
  }
  const state = readSuiteState(data);
  if (!state) throw failure({ message: 'The account’s key isn’t as it should be.' });
  suiteThere = true;
  return state;
}
/** Why something here failed, as the page is told it. */
const whyOf = (error: unknown): { ok: false; why: CloudWhy; message: string } => no(error instanceof Error && 'why' in error ? (error.why as CloudWhy) : 'other', (error as Error).message);

async function storedAccount(mine: SupabaseClient, userId: string): Promise<StoredAccount | 'none'> {
  const { data, error } = await db(mine).from('accounts').select('key_id, wrapped_key, public_key, sealed_private, sign_public, sealed_sign').eq('user_id', userId).maybeSingle();
  if (error) throw failure(error);
  const row = data as Record<string, unknown> | null;
  if (!row) return 'none';
  const [wrapped, publicKey, sealedPrivate, signPublic, sealedSign] = [row.wrapped_key, row.public_key, row.sealed_private, row.sign_public, row.sealed_sign].map(fromBytea);
  if (typeof row.key_id !== 'string' || !wrapped || !publicKey || !sealedPrivate || !signPublic || !sealedSign) throw failure({ message: 'The account’s key isn’t as it should be.' });
  return { keyId: row.key_id, wrapped, publicKey, sealedPrivate, signing: { signPublic, sealedSign } };
}

const keyFrom = (text: unknown): Bytes | null => {
  const k = typeof text === 'string' ? fromBase64(text) : null;
  return k?.length === KEY_BYTES ? k : null;
};

/** Takes the key this computer holds, if it's this account's, then asks the account how it stands (as Ballad starts, online or not). */
export async function startAccount(): Promise<void> {
  const me = who();
  const held = me && (await heldKey.read());
  if (me && held && held.userId === me.userId) {
    const [k, publicKey, sealedPrivate, signPublic, sealedSign] = [keyFrom(held.key), fromBase64(held.publicKey), fromBase64(held.sealedPrivate), fromBase64(held.signPublic), fromBase64(held.sealedSign)];
    account = k && publicKey && sealedPrivate && signPublic && sealedSign ? await heldAccount(me.userId, k, { keyId: held.keyId, publicKey, sealedPrivate, signing: { signPublic, sealedSign } }) : null;
    const root = account && held.rootId && held.root ? keyFrom(held.root) : null;
    heldRoot = root && held.rootId ? { rootId: held.rootId, root } : null;
    if (account) key = 'ready';
  }
  changed();
  if (!me) return;
  void labelSignIn();
  await Promise.all([checkKey(), checkDeletion()]).catch(() => {});
}

/**
 * Says what this sign-in is, for the account's list of where it's signed in (the website's, and every app's): Ballad, on
 * this computer, and about where. As Ballad starts, and after signing in. Offline, it says so the next time.
 */
async function labelSignIn(): Promise<void> {
  const mine = signedInClient();
  if (!mine) return;
  const place = await whereAmI();
  await Promise.resolve(mine.rpc('label_sign_in' as never, { p_app: 'Ballad', p_platform: process.platform, p_device_name: os.hostname(), ...place } as never)).catch(() => {});
}

/** Asks the account how its key stands: there's none yet, this computer has it, or it needs the recovery key. Throws when it can't be asked. */
export async function checkKey(): Promise<void> {
  const mine = signedInClient();
  const me = who();
  if (!mine || !me) return;
  const stored = await storedAccount(mine, me.userId);
  const suite = await suiteState(mine);
  if (who()?.userId !== me.userId) return;
  if (stored !== 'none' && account?.keyId === stored.keyId) key = 'ready';
  else if (account) {
    // The account's key was deleted on another computer of yours: nothing's sent again without being asked.
    return signOut('deleted');
  }
  // Ballad has no key here, but another of the account's apps has: its recovery key is the account's, and is asked for.
  else key = stored !== 'none' || suite?.apps.length ? 'locked' : 'new';
  // (Another root key is the account's now: the one this computer held opens nothing more.)
  if (heldRoot && suite && suite.root?.rootId !== heldRoot.rootId) await dropRoot();
  changed();
}

/** A recovery key made and shown, and not yet kept: the first computer's (with the account's key), or a new one in place of the old. */
let making: { secret: string; first: Awaited<ReturnType<typeof makeAccount>> | null } | null = null;

export async function beginKey(): Promise<CloudAnswer<string>> {
  const me = who();
  if (!signedInClient() || !me) return no('signed-out');
  if (key !== 'new' && key !== 'ready') return no(key === 'locked' ? 'has-key' : 'not-ready');
  // (A new one is sealed around the root key, which this computer has once the recovery key's been typed here: unlock().)
  if (key === 'ready' && suiteThere !== false && !heldRoot) return no('not-ready');
  // In place of the one they have: asked by the system, not only by the page (ask.ts).
  if (key === 'ready' && !(await sure('Make a new recovery key?', 'The recovery key you have now stops working, in every Monospace app, once you’ve kept the new one. Your computers that are already unlocked go on as they are.', 'Make A New Key'))) return no('declined');
  const first = key === 'new' ? await makeAccount(me.userId) : null;
  making = { first, secret: first?.recoveryKey ?? newSecret() };
  return yes(showSecret(making.secret));
}
export const cancelKey = () => void (making = null);

/** The last four characters typed back: the key was kept, so now it's the account's. */
export async function finishKey(lastFour: unknown): Promise<CloudAnswer> {
  const mine = signedInClient();
  const me = who();
  if (!mine || !me || !making) return no('not-ready');
  const typed = typeof lastFour === 'string' ? lastFour.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0') : '';
  if (typed !== making.secret.slice(-4)) return no('wrong-letters');
  const { first, secret } = making;
  if (first) {
    const { stored } = first;
    // The account's root key first, sealed with this recovery key: if another computer of yours began one just now, its recovery key is the one.
    let root: HeldRoot | null = null;
    const suite = suiteThere === false ? null : suiteServer(mine);
    if (suite) {
      try {
        root = (await beginRootKey(suite, me.userId, secret)) || null;
      } catch (error) {
        return whyOf(error);
      }
      if (!root) {
        making = null;
        key = 'locked';
        changed();
        return no('has-key');
      }
    }
    const { data, error } = await db(mine).rpc('create_account' as never, { p_key_id: stored.keyId, p_wrapped: toBytea(stored.wrapped), p_public: toBytea(stored.publicKey), p_sealed_private: toBytea(stored.sealedPrivate), p_sign_public: toBytea(stored.signing!.signPublic), p_sealed_sign: toBytea(stored.signing!.sealedSign) } as never);
    if (error) return no(failure(error).why, error.message);
    making = null;
    if ((data as unknown) !== 'ok') {
      // Another computer of yours made one first: its recovery key is the one.
      key = 'locked';
      changed();
      return no('has-key');
    }
    // (Not kept just now, it's put under the root key the next time the recovery key is typed anywhere: it's sealed with the same one.)
    if (suite && root) await keepAppKey(suite, me.userId, root, 'ballad', stored.keyId, first.account.accountKey).catch(() => false);
    await hold(first.account, stored, root);
  } else {
    if (!account) return no('not-ready');
    if (heldRoot) {
      // The account's: the root key is sealed with it, and each app's own copy of its key.
      let set: boolean;
      try {
        set = await setRecoveryKey(suiteServer(mine), me.userId, heldRoot, secret);
      } catch (error) {
        return whyOf(error);
      }
      making = null;
      if (!set) return no('gone');
    } else {
      const wrapped = await wrapAccountKey(account.accountKey, secret, me.userId, account.keyId);
      const { data, error } = await db(mine).rpc('rewrap_account' as never, { p_key_id: account.keyId, p_wrapped: toBytea(wrapped) } as never);
      if (error) return no(failure(error).why, error.message);
      making = null;
      if ((data as unknown) !== true) return no('gone');
    }
  }
  changed();
  return yes(null);
}

/**
 * Opens the account's key with the recovery key typed: the account's root key, and with it Ballad's key. An account
 * that has a recovery key from another Monospace app and no key of Ballad's yet gets Ballad's now, under the same
 * root key. (Also asked of a computer that's unlocked already and hasn't the root key, before a new recovery key is made.)
 */
export async function unlock(typed: unknown): Promise<CloudAnswer> {
  const mine = signedInClient();
  const me = who();
  if (!mine || !me) return no('signed-out');
  const secret = typedSecret(typed);
  if (!secret) return no('wrong-key');
  try {
    let stored = await storedAccount(mine, me.userId);
    const suite = (await suiteState(mine)) ? suiteServer(mine) : null;
    const opened = suite ? await rootWithRecoveryKey(suite, me.userId, secret) : 'nothing';
    const root = typeof opened === 'object' ? opened.held : null;
    if (suite && root && stored === 'none') {
      // Ballad has no key on this account yet: one is made now, under the account's root key, with nothing new to write down.
      const first = await makeAccount(me.userId);
      // (Its own copy is sealed with the account's recovery key, not the new one makeAccount() made for it.)
      first.stored.wrapped = await wrapAccountKey(first.account.accountKey, secret, me.userId, first.stored.keyId);
      const { data, error } = await db(mine).rpc('create_account' as never, { p_key_id: first.stored.keyId, p_wrapped: toBytea(first.stored.wrapped), p_public: toBytea(first.stored.publicKey), p_sealed_private: toBytea(first.stored.sealedPrivate), p_sign_public: toBytea(first.stored.signing!.signPublic), p_sealed_sign: toBytea(first.stored.signing!.sealedSign) } as never);
      if (error) throw failure(error);
      if ((data as unknown) === 'ok') {
        await keepAppKey(suite, me.userId, root, 'ballad', first.stored.keyId, first.account.accountKey);
        await hold(first.account, first.stored, root);
        changed();
        return yes(null);
      }
      // (Another computer of yours made it just then: that one is opened.)
      stored = await storedAccount(mine, me.userId);
    }
    if (stored === 'none') {
      if (opened === 'wrong') return no('wrong-key');
      key = 'new';
      changed();
      return no('gone');
    }
    // Ballad's key: from under the root key; or from its own copy, sealed with a recovery key (an older cloud's, or
    // one Ballad made for itself before the account had one); or, on a computer that's unlocked, the one it holds.
    const under = typeof opened === 'object' && opened.keys.ballad?.keyId === stored.keyId ? opened.keys.ballad.key : null;
    const own = under ?? (await unwrapAccountKey(stored, secret, me.userId));
    const mineKey = own ?? (root && account?.keyId === stored.keyId ? account.accountKey : null);
    const found = mineKey && (await heldAccount(me.userId, mineKey, stored));
    if (!mineKey || !found) return no('wrong-key');
    if (!(await isPair(found)) || !(await isSigner(found))) return no('other', 'The account’s keys don’t belong together.');
    if (suite && root && !under) {
      // Ballad's key had a recovery key of its own: it goes under the root key, and its own copy is sealed with the account's.
      await keepAppKey(suite, me.userId, root, 'ballad', stored.keyId, mineKey);
      if (!own) {
        const { error } = await db(mine).rpc('rewrap_account' as never, { p_key_id: stored.keyId, p_wrapped: toBytea(await wrapAccountKey(mineKey, secret, me.userId, stored.keyId)) } as never);
        if (error) throw failure(error);
      }
    }
    await hold(found, stored, root ?? heldRoot);
    changed();
    return yes(null);
  } catch (error) {
    return whyOf(error);
  }
}

// ── Deleting the account (deletion.ts asks; this is what the account says) ──

export function deletionSaid(userId: string, due: unknown): number | null {
  const at = typeof due === 'string' && Number.isFinite(Date.parse(due)) ? Date.parse(due) : null;
  deletion = { userId, at };
  changed();
  return at;
}

/** Asks the account whether it's to be deleted. Offline, or a project without the suite's part for it, says nothing. */
async function checkDeletion(): Promise<void> {
  const mine = signedInClient();
  const me = who();
  if (!mine || !me) return;
  const { data, error } = await mine.rpc('account_deletion');
  if (who()?.userId !== me.userId) return;
  if (!error) deletionSaid(me.userId, data);
}

/** Cancel Deletion: the account isn't deleted after all. */
export async function cancelDeletion(): Promise<CloudAnswer> {
  const mine = signedInClient();
  const me = who();
  if (!mine || !me) return no('signed-out');
  const { error } = await mine.rpc('cancel_account_deletion');
  if (error) return no(failure(error).why, error.message);
  deletionSaid(me.userId, null);
  return yes(null);
}

/** Delete Account asked, and the account said when: every sign-in ends, this one too, and the page says when it goes. */
export async function deletionAsked(userId: string, at: number): Promise<void> {
  await signOut('deleting', true);
  deletion = { userId, at };
  changed();
}

// ── Signing in ───────────────────────────────────────────────────────────

/** The page the browser shows afterwards. */
export function page(title: string, line: string): string {
  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const icon = iconImage().resize({ width: 128, quality: 'best' }).toDataURL();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>
:root{--page:#efefec;--card:#ffffff;--edge:#dcdcd8;--text:#151515;--soft:#3d3d3a}
@media (prefers-color-scheme:dark){:root{--page:#0b0b0b;--card:#1a1a1a;--edge:#333331;--text:#f5f5f2;--soft:#cfcfca}}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--page);color:var(--text)}
.card{max-width:420px;margin:24px;padding:36px 32px;border:1px solid var(--edge);border-radius:18px;background:var(--card);text-align:center;box-shadow:0 1px 2px rgb(0 0 0/.06)}
.icon{display:block;width:64px;height:64px;margin:0 auto 18px}
h1{margin:0 0 10px;font-size:21px;font-weight:650}
p{margin:0;color:var(--soft)}
</style></head>
<body><main class="card"><img class="icon" src="${icon}" alt="Ballad"><h1>${escape(title)}</h1><p>${escape(line)}</p></main></body></html>`;
}

/**
 * A page served by the app itself, on this computer only (127.0.0.1, on a
 * port of its own each time; RFC 8252's way for desktop apps), where the
 * browser comes back to after Google or from an email's link. `onCode`
 * answers a request that brings a code with the page to show; one without
 * a code is answered with `problem`, and the sign-in goes on waiting.
 */
export function callbackPage(onCode: (code: string) => Promise<{ title: string; line: string }>, problem: (said: string) => { title: string; line: string } | null): Promise<{ server: http.Server; returnTo: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      // (Whatever's asked, by whatever: callback.ts. Nothing that goes wrong here is the app's to fall over.)
      const address = server.address();
      const asked = readCallback(request.method, request.url, request.headers.host, typeof address === 'object' && address ? address.port : 0);
      const answer = (shown: { title: string; line: string }) => {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'" });
        response.end(page(shown.title, shown.line));
      };
      try {
        if (!asked) return void response.writeHead(404).end();
        if ('problem' in asked) return answer(problem(asked.problem) ?? USED);
        onCode(asked.code).then(answer, () => answer({ title: 'Signing in didn’t finish', line: 'Go back to Ballad and try again.' }));
      } catch {
        response.destroy();
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, returnTo: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/auth/callback${NAMED}` });
    });
  });
}
const USED = { title: 'This sign-in link has already been used', line: 'Go back to Ballad: if you’re not signed in, ask for a new email or sign in again.' };

export function stop(server: http.Server) {
  server.close();
  server.closeAllConnections();
}

/** The sign-in under way: Google's waiting for the browser to come back; email's for its link, or the code typed in. `local`: the local account it'll be linked to. */
type Pending = { client: SupabaseClient; /** What the sign-in keeps while it's under way (memoryStore.ts). */ store: MemoryStore; server: http.Server; local: string; finish?: (result: CloudAnswer) => void; timer?: ReturnType<typeof setTimeout> };
let pending: Pending | null = null;

/** Ends the sign-in under way (whoever's waiting for it is told). */
export function cancelSignIn(why: CloudWhy = 'canceled') {
  const was = pending;
  pending = null;
  if (!was) return;
  clearTimeout(was.timer);
  stop(was.server);
  was.finish?.(no(why));
}
function finishWith(waiting: Pending, result: CloudAnswer) {
  clearTimeout(waiting.timer);
  if (pending === waiting) pending = null;
  // A moment later: the page saying so is still on its way to the browser.
  setTimeout(() => stop(waiting.server), 2000).unref();
  waiting.finish?.(result);
}

/** A sign-in page for a sign-in that's linking `local`. */
const signInPage = (local: string) =>
  callbackPage(
    async (code) => {
      const result = await signInFrom(code);
      if (result?.ok) showWindow(BrowserWindow.getAllWindows()[0] ?? null);
      return result?.ok
        ? { title: 'You’re signed in to Ballad', line: 'You can close this tab and go back to Ballad. It’s your Monospace account: one sign-in for every Monospace app.' }
        : result
          ? { title: 'Signing in didn’t finish', line: `${result.message} Go back to Ballad and try again.` }
          : USED;
    },
    (said) => (pending?.finish && pending.local === local ? { title: 'Signing in didn’t finish', line: `${said} Go back to Ballad and try again.` } : null),
  );

/** The code the browser came back with, swapped for a session (null: no sign-in was waiting for it). */
async function signInFrom(code: string): Promise<CloudAnswer | null> {
  const waiting = pending;
  if (!waiting?.finish) return null;
  let result: CloudAnswer;
  try {
    // (A code that isn't this sign-in's: it goes on waiting for its own, with everything it had. memoryStore.ts)
    const { data, error } = await tryCode(waiting.store, () => waiting.client.auth.exchangeCodeForSession(code), (a) => !!a.error || !a.data.session);
    if (error || !data.session) return no('other', error?.message);
    result = await complete(data.session, waiting.local);
  } catch (error) {
    return no('other', error instanceof Error ? error.message : '');
  }
  finishWith(waiting, result);
  return result;
}

/** Whether `local` may sign in: there's a cloud, and no other local account here is linked. */
function mayStart(local: unknown): CloudAnswer | null {
  if (!cloudAvailable()) return no('not-ready');
  if (!mayLink(who(), local)) return no('linked-elsewhere');
  return null;
}

/** Signs in with Google, linking the local account `local`. Resolves when the browser comes back (or it's canceled, or ten minutes pass). */
export async function signInWithGoogle(local: unknown): Promise<CloudAnswer> {
  const refused = mayStart(local);
  if (refused) return refused;
  cancelSignIn();
  const store = inMemory();
  const started = client(store, false);
  const { server, returnTo } = await signInPage(local as string);
  const { data, error } = await started.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } } });
  if (error || !data.url) {
    stop(server);
    return error ? no(failure(error).why, error.message) : no('other');
  }
  return new Promise((resolve) => {
    pending = { client: started, store, server, local: local as string, finish: resolve, timer: setTimeout(() => cancelSignIn('expired'), 10 * 60_000) };
    void shell.openExternal(data.url);
  });
}

/** Emails a sign-in link and a code, for linking the local account `local`; waitForLink() then waits for the link. */
export async function sendCode(email: unknown, local: unknown): Promise<CloudAnswer> {
  const refused = mayStart(local);
  if (refused) return refused;
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (address.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return no('bad-email');
  cancelSignIn();
  const store = inMemory();
  const started = client(store, false);
  const { server, returnTo } = await signInPage(local as string);
  const { error } = await started.auth.signInWithOtp({ email: address, options: { shouldCreateUser: true, emailRedirectTo: returnTo } });
  if (error) {
    stop(server);
    return error.status === 429 ? no('too-many-emails') : no(failure(error).why, error.message);
  }
  pending = { client: started, store, server, local: local as string };
  return yes(null);
}

/** After sendCode(): resolves when the email's link brings you back (or a code's typed in, or it's canceled). */
export function waitForLink(): Promise<CloudAnswer> {
  const waiting = pending;
  if (!waiting || waiting.finish) return Promise.resolve(no('canceled'));
  return new Promise((resolve) => {
    waiting.finish = resolve;
    // The link works for an hour.
    waiting.timer = setTimeout(() => cancelSignIn('expired'), 60 * 60_000);
  });
}

export async function verifyCode(email: unknown, code: unknown): Promise<CloudAnswer> {
  if (!cloudAvailable() || typeof email !== 'string' || typeof code !== 'string') return no('not-ready');
  const waiting = pending;
  if (!waiting) return no('canceled');
  const { data, error } = await waiting.client.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\s/g, '').slice(0, 20), type: 'email' });
  if (error || !data.session) return error && failure(error).why === 'offline' ? no('offline') : no('wrong-code');
  const result = await complete(data.session, waiting.local);
  if (pending === waiting) finishWith(waiting, result);
  return result;
}

/** A sign-in that worked: its session goes in the keychain's file, the local account is linked, and how the key stands is asked. */
async function complete(from: Session, local: string): Promise<CloudAnswer> {
  if (!mayLink(who(), local)) return no('linked-elsewhere');
  const meta = (from.user.user_metadata ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '');
  const was = signedIn;
  signedIn = null;
  void was?.auth.stopAutoRefresh();
  account = null;
  key = 'checking';
  note = null;
  deletion = null;
  await Promise.all([session.write(null), heldKey.write(null)]);
  identity.link({ userId: from.user.id, email: from.user.email ?? '', name: text(meta.full_name) || text(meta.name), linked: local });
  const mine = signedInClient();
  if (!mine) return no('not-ready');
  const { error } = await mine.auth.setSession({ access_token: from.access_token, refresh_token: from.refresh_token });
  if (error) {
    await forget(null);
    return no(failure(error).why, error.message);
  }
  changed();
  void labelSignIn();
  await Promise.all([checkKey(), checkDeletion()]).catch(() => {});
  return yes(null);
}
