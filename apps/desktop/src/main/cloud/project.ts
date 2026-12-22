/**
 * project.ts — the cloud this copy of Ballad talks to (config.ts says which),
 * and what's kept of it on this computer: userData/cloud, one folder for the
 * computer (a --profile copy has its own), whichever local account is open.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/project.ts,
 * December 2026): the keychain's files (Secret), the client, and requests
 * that give up when the cloud doesn't answer. Ballad has no safeWrite.ts, so
 * a whole write is a temporary file renamed (files.ts).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../files';
import { projectFrom } from './config';
import { TIMED_OUT } from './failure';

const PROJECT = projectFrom(process.env, { url: import.meta.env.MAIN_VITE_SUPABASE_URL, key: import.meta.env.MAIN_VITE_SUPABASE_PUBLISHABLE_KEY });

/** Whether there's a cloud to sign in to. Without one, nothing of it shows. */
export const cloudAvailable = (): boolean => PROJECT !== null;

// ── What's kept on this computer ────────────────────────────────────────

export const cloudFile = (name: string) => path.join(app.getPath('userData'), 'cloud', name);

/** Writes a file whole or not at all. */
export async function writeWhole(file: string, data: string | Buffer): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(`${file}.tmp`, data);
  await replaceFile(`${file}.tmp`, file);
}

/**
 * Something secret (the session, the account's key), in a file encrypted with
 * the system's keychain (safeStorage). Without a keychain it's kept in memory
 * only, so you'd sign in again after a restart rather than have it saved
 * unencrypted.
 */
export class Secret<T> {
  private value: Promise<T | null> | null = null;
  /** One write at a time, in order. */
  private writing: Promise<void> = Promise.resolve();
  constructor(private readonly name: string) {}

  read(): Promise<T | null> {
    return (this.value ??= (async () => {
      try {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
        const opened = await safeStorage.decryptStringAsync(await fs.promises.readFile(cloudFile(this.name)));
        const value = JSON.parse(opened.result) as T;
        // The system's key changed: saved again with the new one.
        if (opened.shouldReEncrypt) this.save(value);
        return value;
      } catch {
        return null; // none yet, or unreadable
      }
    })());
  }
  write(value: T | null): Promise<void> {
    this.value = Promise.resolve(value);
    this.save(value);
    return this.writing;
  }
  private save(value: T | null) {
    this.writing = this.writing
      .then(async () => {
        if (value === null) return void (await fs.promises.rm(cloudFile(this.name), { force: true }));
        if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
        await writeWhole(cloudFile(this.name), await safeStorage.encryptStringAsync(JSON.stringify(value)));
      })
      .catch((error: unknown) => console.error('Keeping a secret failed:', error));
  }
}

// ── Talking to it ───────────────────────────────────────────────────────

/**
 * Requests that give up if the cloud doesn't answer: a network that drops
 * things without saying so (bad Wi-Fi, a captive portal) would otherwise
 * leave one waiting for ever. The answer has 20 seconds, plus time to send
 * what's sent at a slow 32 KB/s; once it starts coming, 2 minutes to finish.
 * Files (Storage) get 10 minutes.
 */
export function patientFetch(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const files = url.includes('/storage/v1/');
  const sending = typeof init?.body === 'string' ? init.body.length : 0;
  const controller = new AbortController();
  const outer = init?.signal;
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener('abort', () => controller.abort(outer.reason), { once: true });
  const giveUp = (after: number) => {
    const timer = setTimeout(() => controller.abort(new Error(TIMED_OUT)), after);
    timer.unref?.();
    return timer;
  };
  const waiting = giveUp(files ? 10 * 60_000 : 20_000 + sending / 32);
  return fetch(input, { ...init, signal: controller.signal }).then(
    (response) => {
      clearTimeout(waiting);
      giveUp(files ? 10 * 60_000 : 2 * 60_000);
      return response;
    },
    (error: unknown) => {
      clearTimeout(waiting);
      throw error;
    },
  );
}

type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> };

export { inMemory } from './memoryStore';
/** The session, with the system's keychain. */
export function inKeychain(secret: Secret<Record<string, string>>): Storage {
  return {
    getItem: async (k) => (await secret.read())?.[k] ?? null,
    setItem: async (k, v) => secret.write({ ...((await secret.read()) ?? {}), [k]: v }),
    removeItem: async (k) => {
      const all = await secret.read();
      if (!all || !(k in all)) return;
      const { [k]: _gone, ...rest } = all;
      await secret.write(rest);
    },
  };
}

/** A client of the project (only when there's one: cloudAvailable()). `persist` false: a session that's never kept (Delete Account's own). */
export const client = (storage: Storage, refresh: boolean, persist = true): SupabaseClient => {
  if (!PROJECT) throw new Error('There’s no cloud in this copy of Ballad.');
  return createClient(PROJECT.url, PROJECT.key, { auth: { flowType: 'pkce', storage, persistSession: persist, autoRefreshToken: refresh, detectSessionInUrl: false }, global: { fetch: patientFetch } });
};
