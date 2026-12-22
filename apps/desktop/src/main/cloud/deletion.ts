/**
 * deletion.ts — Delete Monospace Account, through the suite's existing flow
 * (its supabase/migrations/0020_account_deletion.sql and
 * 0022_account_deletion_fresh_sign_in.sql): asked for, kept 30 days in case
 * it was a mistake (Cancel Deletion takes it back; signing in again is enough
 * to be asked), then deleted for good by the suite's nightly function, with
 * everything of it in every Monospace app (Ballad's tables cascade from it).
 * What's on this computer stays: Ballad's local accounts and their worlds
 * aren't the Monospace account's.
 *
 * request_account_deletion is answered only for a session signed in within
 * the last ten minutes, and this computer's own was signed in long ago. So
 * sendDeletionCode() emails the account a sign-in code from a client of its
 * own (in memory, never renewed, never saved: this computer's session is
 * never touched); requestDeletion() signs that client in with the code (or
 * the email's link already did), asks with it, and ends it whichever way
 * the asking went. Then every sign-in of the account ends, this one too.
 *
 * Copied from Nocturne (Nocturne_Electron, src/main/account/
 * accountDeletionRequest.ts, December 2026) and cut down: Ballad has no list
 * of computers to sign out one by one (signing out everywhere ends them all).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { BrowserWindow } from 'electron';
import type http from 'node:http';
import { signInCode, type CloudAnswer } from '../../shared/cloud/status';
import { showWindow } from '../window';
import { callbackPage, deletionAsked, no, stop, who, yes } from './account';
import { failure } from './failure';
import { client, cloudAvailable, inMemory } from './project';

type Deleting = { userId: string; email: string; client: SupabaseClient; server: http.Server; linked: boolean; waiter?: (linked: boolean) => void; timer: ReturnType<typeof setTimeout> };
let deleting: Deleting | null = null;

const LINK_GONE = { title: 'This link isn’t waited for any more', line: 'Go back to Ballad: to delete your Monospace account, choose Delete Monospace Account… and send yourself a new code.' };

/** Ends Delete Account's own sign-in (only `only`, when it's given). This computer's own is never touched. */
export function endDeletionCode(only?: Deleting): void {
  const was = deleting;
  if (!was || (only && only !== was)) return;
  deleting = null;
  clearTimeout(was.timer);
  setTimeout(() => stop(was.server), 2000).unref();
  was.waiter?.(false);
  void was.client.auth.signOut({ scope: 'local' }).catch(() => {});
}

/** Delete Account, first: emails the signed-in account a sign-in code. Answers the address it went to. */
export async function sendDeletionCode(): Promise<CloudAnswer<string>> {
  if (!cloudAvailable()) return no('not-ready');
  const me = who();
  if (!me) return no('signed-out');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(me.email)) return no('other', 'Your account has no email address to send a code to.');
  endDeletionCode();
  const asking = client(inMemory(), false, false);
  let waiting: Deleting | null = null;
  const { server, returnTo } = await callbackPage(
    (code) => (waiting ? deletionLink(waiting, code) : Promise.resolve(LINK_GONE)),
    (said) => ({ title: 'That link didn’t work', line: `${said} Go back to Ballad and send yourself a new code.` }),
  );
  waiting = { userId: me.userId, email: me.email.trim().toLowerCase(), client: asking, server, linked: false, timer: setTimeout(() => endDeletionCode(waiting ?? undefined), 60 * 60_000) };
  deleting = waiting;
  // No new account is made: it's the signed-in one's address.
  const { error } = await asking.auth.signInWithOtp({ email: waiting.email, options: { shouldCreateUser: false, emailRedirectTo: returnTo } });
  if (deleting !== waiting) return no('canceled');
  if (error) {
    endDeletionCode(waiting);
    return error.status === 429 ? no('too-many-emails') : no(failure(error).why, error.message);
  }
  return yes(waiting.email);
}

/** After sendDeletionCode(): true when the email's link has signed its client in (false: the code was used, or it ended). */
export function waitForDeletionLink(): Promise<boolean> {
  const waiting = deleting;
  if (!waiting) return Promise.resolve(false);
  if (waiting.linked) return Promise.resolve(true);
  waiting.waiter?.(false);
  return new Promise<boolean>((resolve) => (waiting.waiter = resolve));
}

async function deletionLink(waiting: Deleting, code: string): Promise<{ title: string; line: string }> {
  if (deleting !== waiting || waiting.linked) return LINK_GONE;
  const { data, error } = await waiting.client.auth.exchangeCodeForSession(code);
  if (deleting !== waiting) return LINK_GONE;
  if (error || !data.session) return { title: 'That link didn’t work', line: `${error?.message ?? ''} Go back to Ballad and send yourself a new code.`.trim() };
  if (data.session.user.id.toLowerCase() !== waiting.userId || who()?.userId !== waiting.userId) {
    endDeletionCode(waiting);
    return { title: 'That link is for another account', line: 'Nothing was deleted. Go back to Ballad.' };
  }
  waiting.linked = true;
  waiting.waiter?.(true);
  waiting.waiter = undefined;
  showWindow(BrowserWindow.getAllWindows()[0] ?? null);
  return { title: 'Go back to Ballad to finish', line: 'Choose Delete In 30 Days there to delete your Monospace account. Nothing is deleted until you do.' };
}

/** Delete Account, with the code emailed (or none, once its link was clicked). Answers when it'll be deleted (ms). */
export async function requestDeletion(typed: unknown): Promise<CloudAnswer<number>> {
  const me = who();
  const asking = deleting;
  if (!me) return no('signed-out');
  if (!asking || asking.userId !== me.userId) return no('other', 'Send yourself a code first.');
  // (A code mistyped can be typed again: only a sign-in that worked is used up.)
  if (!asking.linked) {
    const code = signInCode(typed);
    if (!code) return no('wrong-code');
    const { data, error } = await asking.client.auth.verifyOtp({ email: asking.email, token: code, type: 'email' });
    if (deleting !== asking) return no('other', 'Send yourself a code first.');
    if (error || !data.session) return error && failure(error).why === 'offline' ? no('offline') : no('wrong-code');
    if (data.session.user.id.toLowerCase() !== me.userId) {
      endDeletionCode(asking);
      return no('other', 'That code is for another account.');
    }
  }
  try {
    if (who()?.userId !== me.userId) return no('signed-out');
    const { data, error } = await asking.client.rpc('request_account_deletion', { p_from: 'Ballad' });
    if (error) return error.code === 'MS401' ? no('sign-in-again') : no(failure(error).why, error.message);
    const at = typeof data === 'string' && Number.isFinite(Date.parse(data)) ? Date.parse(data) : null;
    if (at === null) return no('other', 'Your account didn’t say when it’ll be deleted. Try again.');
    await deletionAsked(me.userId, at);
    return yes(at);
  } finally {
    endDeletionCode(asking);
  }
}
