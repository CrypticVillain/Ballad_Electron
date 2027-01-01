/**
 * vault.ts — the local vault: everything the open account makes in Ballad,
 * in one JSON file in its folder (accounts.ts: userData/vault for the first
 * account). No server is involved.
 *
 * Saves are atomic (write a temp file, then rename over the old one) and the
 * previous version is kept as vault.backup.json, so a crash mid-save can't
 * lose your notes. The renderer owns the data (stores/vault.ts) and sends the
 * whole vault here a moment after each change.
 */
import fs from 'node:fs';
import path from 'node:path';
import { activeDir } from './accounts';
import { replaceFile, replaceFileSync } from './files';

export function vaultDir(): string {
  return activeDir();
}

const file = () => path.join(vaultDir(), 'vault.json');
const backup = () => path.join(vaultDir(), 'vault.backup.json');
const temp = () => path.join(vaultDir(), 'vault.tmp.json');

/** The version each vault file was when it was read, by its path: one of a newer Ballad's is never saved over. */
const opened = new Map<string, number>();
const versionOf = (json: string) => Number(/^\s*\{\s*"version"\s*:\s*(\d+)/.exec(json)?.[1] ?? 0);

function refuseOlder(f: string, json: string) {
  const was = opened.get(f) ?? 0;
  if (versionOf(json) < was) throw new Error(`This vault is a newer Ballad's (version ${was}): it's left as it is.`);
}

export function loadVault(): string | null {
  for (const candidate of [file(), backup()]) {
    try {
      const text = fs.readFileSync(candidate, 'utf8');
      const vault = JSON.parse(text) as { version?: unknown }; // a half-written file falls through to the backup
      opened.set(file(), typeof vault?.version === 'number' ? vault.version : 0);
      return text;
    } catch {
      // missing or unreadable: try the next one
    }
  }
  opened.delete(file());
  // Neither can be read: what's there is kept aside before a new vault is written over it.
  for (const damaged of [file(), backup()]) {
    try {
      if (fs.existsSync(damaged)) fs.copyFileSync(damaged, path.join(vaultDir(), `vault-damaged-${stamp()}${damaged === file() ? '' : ' (backup)'}.json`), fs.constants.COPYFILE_EXCL);
    } catch (error) {
      console.error('Could not keep the damaged vault aside.', error);
    }
  }
  return null;
}

/** The date and time, for a file's name. */
function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function prepare() {
  fs.mkdirSync(vaultDir(), { recursive: true });
}

/** The saves being written, one after another (two at once would write the same temp file). */
let writing: Promise<void> = Promise.resolve();

/**
 * Writes the open account's vault, after any save still being written. Its
 * folder is the one open when the save arrived, so switching accounts mid-save
 * can't put it in the other account's.
 */
export function saveVault(json: string): Promise<void> {
  const [f, b, t] = [file(), backup(), temp()];
  const write = async () => {
    refuseOlder(f, json);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    await fs.promises.writeFile(t, json, 'utf8');
    if (fs.existsSync(f)) await fs.promises.copyFile(f, b);
    await replaceFile(t, f);
  };
  const done = writing.then(write);
  writing = done.catch(() => {});
  return done;
}

/** Once every save sent so far is on disk (table.ts reads the file for a Play window). */
export const vaultWritten = (): Promise<void> => writing;

/**
 * Before something replaces much of the vault (Import A Backup; the first
 * sync of a project, main/sync): what's here now, written beside the vault as
 * vault-before-<import or sync>-<date and time>.json (never over another).
 * Its path.
 */
export async function saveSafetyCopy(json: string, before: 'import' | 'sync' = 'import'): Promise<string> {
  await writing;
  prepare();
  const when = stamp();
  for (let n = 1; ; n++) {
    const target = path.join(vaultDir(), `vault-before-${before}-${when}${n > 1 ? ` (${n})` : ''}.json`);
    try {
      await fs.promises.writeFile(target, json, { encoding: 'utf8', flag: 'wx' });
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw error;
    }
  }
}

export function saveVaultSync(json: string): void {
  prepare();
  refuseOlder(file(), json);
  fs.writeFileSync(temp(), json, 'utf8');
  if (fs.existsSync(file())) fs.copyFileSync(file(), backup());
  replaceFileSync(temp(), file());
}
