/**
 * status.ts — the Monospace account as the app's page is told of it
 * (main/cloud/account.ts holds it). Never a key, a token or a session: who's
 * signed in, which local account it's linked to, how the account's key
 * stands on this computer.
 *
 * Ballad's accounts (main/accounts.ts) are local profiles: test players, the
 * demo game, everyone at the one-computer table. One of them, on this
 * computer, can be linked to the Monospace account you sign in to: signing
 * in from its Account Settings links it, signing out of the Monospace
 * account unlinks it. Linking changes nothing else yet (docs/shared-table.md,
 * phase 1): nothing is synced.
 *
 * The types (KeyState, CloudWhy, CloudAnswer) are Libretto's
 * (Libretto_Electron, src/shared/cloud/share.ts, December 2026), cut to what
 * signing in needs.
 */

/** How this computer stands with the account's key: none yet to make ('new'), one to unlock ('locked'), held ('ready'); not known until the account's been asked ('checking'). */
export type KeyState = 'checking' | 'new' | 'locked' | 'ready';

export type CloudStatus = {
  /** There's a cloud to sign in to (the build names one: main/cloud/config.ts). False: nothing of it shows. */
  available: boolean;
  /** Who's signed in (null: nobody). */
  email: string | null;
  name: string;
  /** The local account (main/accounts.ts) the sign-in is linked to; null when nobody's signed in. */
  linked: string | null;
  key: KeyState;
  /** A new recovery key can be made here now: this computer holds the account's root key (suiteKey.ts). False on one unlocked before there was a root key, until the recovery key is typed into it once. */
  rootKey: boolean;
  /** When the account is to be deleted (ms), as it last said; null: it isn't. */
  deletion: number | null;
  /** Why you're signed out, when it wasn't you who signed out here. */
  note: 'ended' | 'deleted' | 'deleting' | null;
};
export const NO_CLOUD: CloudStatus = { available: false, email: null, name: '', linked: null, key: 'checking', rootKey: false, deletion: null, note: null };

/** Why something asked for wasn't done, for the page to say in its words (cloudWhy). */
export type CloudWhy =
  | 'offline'
  | 'signed-out'
  | 'denied'
  | 'gone'
  | 'canceled'
  | 'declined'
  | 'bad-email'
  | 'too-many-emails'
  | 'wrong-code'
  | 'wrong-key'
  | 'wrong-letters'
  | 'has-key'
  | 'expired'
  | 'not-ready'
  | 'linked-elsewhere'
  | 'sign-in-again'
  | 'other';
export type CloudAnswer<T = null> = { ok: true; value: T } | { ok: false; why: CloudWhy; message: string };

/**
 * What a local account's Account Settings shows of the Monospace account:
 *
 *   unavailable   nothing but a line saying signing in isn't set up in this copy
 *   signed-out    Sign In With Your Monospace Account
 *   linked        this account is the linked one: who, the key, Sign Out Of It
 *   elsewhere     another local account here is linked: its name, and nothing to do here
 */
export type CloudPlace = 'unavailable' | 'signed-out' | 'linked' | 'elsewhere';

export function cloudFor(status: CloudStatus, accountId: string | null | undefined): CloudPlace {
  if (!status.available) return 'unavailable';
  if (!status.email || !status.linked) return 'signed-out';
  return status.linked === accountId ? 'linked' : 'elsewhere';
}

/** What the account menu says under a local account that's linked ("Monospace: ada@example.com"); null for any other, and always without a cloud. */
export const linkedLabel = (status: CloudStatus, accountId: string | null | undefined): string | null => (cloudFor(status, accountId) === 'linked' ? `Monospace: ${status.email}` : null);

/** What the page says for each CloudWhy. */
export function cloudWhy(why: CloudWhy, message = ''): string {
  switch (why) {
    case 'offline':
      return 'The cloud couldn’t be reached. Check your connection and try again.';
    case 'signed-out':
      return 'You’re signed out of your Monospace account. Sign in again.';
    case 'denied':
      return 'Your Monospace account isn’t allowed to do that.';
    case 'gone':
      return 'That isn’t there any more.';
    case 'canceled':
      return 'Signing in was canceled.';
    case 'declined':
      return 'Nothing was changed.';
    case 'bad-email':
      return 'That isn’t an email address.';
    case 'too-many-emails':
      return 'Too many emails asked for: wait a few minutes, then try again.';
    case 'wrong-code':
      return 'That code isn’t right, or it’s expired. Send a new one.';
    case 'wrong-key':
      return 'That isn’t your recovery key.';
    case 'wrong-letters':
      return 'Those aren’t the last four characters of the recovery key.';
    case 'has-key':
      return 'Another computer of yours made the account’s key first: type its recovery key instead.';
    case 'expired':
      return 'Signing in took too long. Try again.';
    case 'not-ready':
      return 'Signing in isn’t set up in this copy of Ballad.';
    case 'linked-elsewhere':
      return 'Your Monospace account is linked to another account on this computer. Sign out of it there first.';
    case 'sign-in-again':
      return 'Sign in again to delete your account: send yourself a new code.';
    default:
      return message || 'Something went wrong. Try again.';
  }
}

/** How long a deleted account is kept, in case it was a mistake (the suite's supabase/migrations/0020_account_deletion.sql). */
export const DELETION_GRACE_DAYS = 30;

/** The sign-in code as typed (anything that isn't a digit dropped), or null while it isn't six digits. (Nocturne's shared/account/account.ts: signInCode.) */
export function signInCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 40) return null;
  const digits = typed.replace(/\D/g, '');
  return digits.length === 6 ? digits : null;
}
