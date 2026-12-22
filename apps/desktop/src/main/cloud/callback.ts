/**
 * callback.ts — reading what comes to the page the app serves on this
 * computer while you sign in (account.ts: callbackPage()). Anything on the
 * computer, and any web page open in a browser on it, can send a request
 * there, so:
 *
 *   only the page itself, asked for by the address the app gave out
 *   (http://127.0.0.1:<port>: a website that points its own name at this
 *   computer has that name in its request, and gets nothing)
 *
 *   a sign-in is only ended by a request that brings a code. One without,
 *   or with a problem in place of it, is answered with a page that says so,
 *   and the sign-in goes on waiting: nobody else can call it off
 *
 * Nothing here throws, whatever the request says.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/callback.ts, December 2026), with its test.
 */

/**
 * What the address the browser comes back to ends with. The suite's sign-in
 * email is one for every app, and names the one you're signing in to by how
 * long this address is (Supabase's templates can measure text and not look
 * in it): Harmony's is 64 to 68 characters, Libretto's 85 to 89, Ballad's
 * 101 to 105 (http://127.0.0.1:<port>/auth/callback is 32 to 36). The
 * suite's template needs a rule for it (docs/shared-table.md, Going live);
 * until then Ballad's emails name another app. (Measured in callback.test.ts.)
 */
export const NAMED = '?app=ballad&about=the-email-that-signs-you-in-to-ballad-and-its-table';

export type CallbackRequest = { code: string } | { problem: string } | null;

/** A code as the account service gives them (PKCE: letters, digits, dashes). */
const CODE = /^[\w-]{8,512}$/;

/** What a request to the sign-in page is: a code, a problem to show, or (null) nothing to answer. */
export function readCallback(method: string | undefined, url: string | undefined, host: string | undefined, port: number): CallbackRequest {
  try {
    if (method !== 'GET' || host !== `127.0.0.1:${port}` || typeof url !== 'string' || url.length > 4096 || !url.startsWith('/auth/callback')) return null;
    const asked = new URL(url, `http://127.0.0.1:${port}`);
    if (asked.host !== `127.0.0.1:${port}` || asked.pathname !== '/auth/callback') return null;
    const code = asked.searchParams.get('code');
    if (code && CODE.test(code)) return { code };
    return { problem: (asked.searchParams.get('error_description') ?? asked.searchParams.get('error') ?? '').slice(0, 300) };
  } catch {
    return null;
  }
}
