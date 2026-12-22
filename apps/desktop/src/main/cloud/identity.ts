/**
 * identity.ts — who's signed in to the Monospace account on this computer,
 * and which of Ballad's local accounts it's linked to: userData/cloud/
 * account.json. Nothing secret (the session and the key are in the
 * keychain's files: project.ts, Secret), so it's known as Ballad starts. No
 * Electron in it (identity.test.ts).
 *
 * One Monospace account at a time on a computer, linked to one local
 * account: signing in from a local account's Account Settings links that
 * one; signing out of the Monospace account (or its session ending) unlinks
 * it. Another local account can't sign in while one is linked; it says
 * which one is. Linking changes nothing else yet (no syncing in phase 1).
 *
 * Libretto keeps the same file (Libretto_Electron, src/main/cloud/account.ts:
 * load, keepIdentity); `linked` is Ballad's.
 */
import fs from 'node:fs';
import path from 'node:path';

export type Identity = { userId: string; email: string; name: string; /** The local account (main/accounts.ts) it's linked to. */ linked: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** A local account's id (main/accounts.ts: "default", or 8 hex characters; anything of that kind). */
const LOCAL = /^[\w-]{1,40}$/;

/** What's in the file, if it's an identity; anything else is nobody. */
export function readIdentity(raw: unknown): Identity | null {
  const r = (raw ?? {}) as Partial<Record<keyof Identity, unknown>>;
  if (typeof r.userId !== 'string' || !UUID.test(r.userId) || typeof r.email !== 'string' || r.email.length > 320 || typeof r.linked !== 'string' || !LOCAL.test(r.linked)) return null;
  return { userId: r.userId.toLowerCase(), email: r.email, name: typeof r.name === 'string' ? r.name.slice(0, 200) : '', linked: r.linked };
}

/** Whether a local account may sign in (and so be linked): nobody's signed in here, or it's the one already linked. */
export const mayLink = (current: Identity | null, localId: unknown): boolean => typeof localId === 'string' && LOCAL.test(localId) && (!current || current.linked === localId);

/** The file, read once and then kept in memory; written whole or not at all. */
export class IdentityFile {
  private value: Identity | null | undefined;
  constructor(private readonly file: () => string) {}

  get(): Identity | null {
    if (this.value !== undefined) return this.value;
    try {
      this.value = readIdentity(JSON.parse(fs.readFileSync(this.file(), 'utf8')));
    } catch {
      this.value = null; // nobody yet
    }
    return this.value;
  }

  /** Signed in, linked to `next.linked`. */
  link(next: Identity): void {
    const clean = readIdentity(next);
    if (!clean) throw new Error('Not an identity');
    this.value = clean;
    const file = this.file();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(clean), 'utf8');
    fs.renameSync(`${file}.tmp`, file);
  }

  /** Signed out: nothing's linked. */
  unlink(): void {
    this.value = null;
    fs.rmSync(this.file(), { force: true });
  }
}
