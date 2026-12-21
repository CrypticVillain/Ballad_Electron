/**
 * release.ts — publishes a Ballad update: npm run release (npx tsx scripts/release.ts).
 *
 *   1. Builds the installer (npm run dist; --skip-build: the one already in
 *      apps/desktop/release/<version>/).
 *   2. Checks it: Windows' code signature from the publisher installed copies
 *      require, and latest.yml's SHA-512 against the file itself.
 *   3. Signs the release with the update key (apps/desktop/src/main/updateSignature.ts),
 *      which must be one installed copies trust (UPDATE_KEYS).
 *   4. Uploads the installer to the website's file storage (Vercel Blob),
 *      under updates/ballad/<version>/ (never over a version already out),
 *      then latest.yml, which points to it and carries the signature: that's
 *      what installed copies ask monospacelabs.dev for.
 *
 * The update key is kept outside every repository, at
 * %USERPROFILE%\.monospace\update-keys\ballad.pem (or BALLAD_UPDATE_KEY).
 * npx tsx scripts/release.ts --new-key makes it (once: it never replaces one)
 * and prints its public key, for UPDATE_KEYS. Keep a copy of it somewhere
 * safe: without it, no update can be published to computers that have
 * Ballad already (they'd need a new installer, by hand).
 *
 * Uploading is allowed by a short-lived token of the website's project
 * (VERCEL_OIDC_TOKEN, good for about twelve hours, with the store's id,
 * BLOB_STORE_ID): from the environment, or the website repo's .env.local
 * (vercel env pull writes both there; MONOSPACE_SITE_DIR if the website isn't
 * beside this repository). So no lasting key that could rewrite the download
 * needs to exist anywhere. Where there's none of those, the store's own
 * read-write token (BLOB_READ_WRITE_TOKEN) is used if it's set. Neither is
 * ever printed.
 *
 *   npx tsx scripts/release.ts --check-upload   uploads a few bytes beside the
 *                                               releases and deletes them: says
 *                                               whether uploading works, and how
 */
import { del, head, put } from '@vercel/blob';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { publicKeyFor, sha512Of, signatureHolds, signRelease, UPDATE_KEYS, type ReleaseFacts } from '../apps/desktop/src/main/updateSignature';

const ROOT = path.resolve(import.meta.dirname, '..');
const DESKTOP = path.join(ROOT, 'apps', 'desktop');
const APP = 'ballad';
const PUBLISHER = 'CN=Marcos Pou';
const KEY_FILE = process.env.BALLAD_UPDATE_KEY || path.join(os.homedir(), '.monospace', 'update-keys', `${APP}.pem`);
const fail = (message: string): never => {
  console.error(`\n✖ ${message}`);
  process.exit(1);
};

if (process.argv.includes('--new-key')) {
  if (existsSync(KEY_FILE)) fail(`There's an update key already, at ${KEY_FILE}. It's never replaced: a new key means old copies can't update.`);
  mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  writeFileSync(KEY_FILE, pem, { encoding: 'utf8', mode: 0o600 });
  console.log(`Update key made: ${KEY_FILE}\nKeep a copy of it somewhere safe.\nIts public key, for UPDATE_KEYS in apps/desktop/src/main/updateSignature.ts:\n  ${publicKeyFor(pem)}`);
  process.exit(0);
}

if (process.argv.includes('--check-upload')) {
  const how = uploadsWith();
  const where = `updates/${APP}/upload-check-${Date.now()}.txt`;
  const made = await put(where, 'Ballad release upload check', { access: 'public', ...how.options, addRandomSuffix: false, allowOverwrite: false, contentType: 'text/plain' }).catch((error: Error) => fail(`Uploading with ${how.name} didn’t work: ${error.message}`));
  await del(made.url, how.options).catch((error: Error) => fail(`The check file went up with ${how.name}, but couldn’t be deleted: ${error.message} (${where})`));
  console.log(`✔ Uploading works, with ${how.name}. (A check file went up and was deleted.)`);
  process.exit(0);
}

const version = (JSON.parse(readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')) as { version: string }).version;
const folder = path.join(DESKTOP, 'release', version);

// 1. The installer.
if (!process.argv.includes('--skip-build')) {
  const built = spawnSync('npm run dist', { cwd: ROOT, stdio: 'inherit', shell: true });
  if (built.status !== 0) fail('The build failed.');
}
const ymlFile = path.join(folder, 'latest.yml');
if (!existsSync(ymlFile)) fail(`No latest.yml in ${folder}: build it first (without --skip-build).`);
const info = yaml.load(readFileSync(ymlFile, 'utf8')) as { version: string; path: string; sha512: string; files: { url: string; sha512: string; size: number }[]; [key: string]: unknown };
const installer = path.join(folder, path.basename(info.path));
if (info.version !== version) fail(`latest.yml is for ${info.version}, not ${version}.`);

// 2. Checked: Windows' signature, and the file latest.yml describes.
if (process.platform !== 'win32') fail('Releases are made on Windows for now (updates are for Windows).');
const signer = execFileSync('powershell', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature -LiteralPath '${installer.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`], { encoding: 'utf8' }).trim();
if (!signer.startsWith('Valid|') || !signer.includes(PUBLISHER)) fail(`The installer isn't signed by ${PUBLISHER} (it says: ${signer}). Installed copies would refuse it.`);
const sha512 = await sha512Of(installer);
if (sha512 !== info.sha512 || sha512 !== info.files[0]?.sha512) fail('latest.yml doesn’t describe this installer.');

// 3. Signed with the update key, one installed copies trust.
if (!existsSync(KEY_FILE)) fail(`No update key at ${KEY_FILE}. Make one with --new-key (once), and put its public key in UPDATE_KEYS.`);
const pem = readFileSync(KEY_FILE, 'utf8');
if (!UPDATE_KEYS.includes(publicKeyFor(pem))) fail('This update key isn’t one installed copies trust: its public key isn’t in UPDATE_KEYS.');
const file = path.basename(info.path);
const facts: ReleaseFacts = { app: APP, version, file, sha512 };
const signature = signRelease(facts, pem);
if (!signatureHolds(facts, signature)) fail('The signature doesn’t hold up.');

// 4. Uploaded: the installer, then latest.yml pointing to it.
const how = uploadsWith();
const where = `updates/${APP}/${version}/${file}`;
console.log(`Uploading ${file} (${Math.round(info.files[0]!.size / 1_048_576)} MB) as ${where}…`);
const uploaded = await put(where, readFileSync(installer), { access: 'public', ...how.options, addRandomSuffix: false, allowOverwrite: false, multipart: true, contentType: 'application/octet-stream' }).catch(async (error: Error) => {
  // Up already from a run that stopped before latest.yml: that one, if it's this file's size; else this version is out already.
  if (!/exist/i.test(error.message)) return fail(`The installer couldn’t be uploaded: ${error.message}`);
  const there = await head(where, how.options).catch(() => null);
  return there && there.size === info.files[0]!.size ? there : fail(`${version} is out already, as another file: raise the version.`);
});
const out = { ...info, path: uploaded.url, files: [{ ...info.files[0]!, url: uploaded.url }], signature };
await put(`updates/${APP}/latest.yml`, yaml.dump(out, { lineWidth: -1 }), { access: 'public', ...how.options, addRandomSuffix: false, allowOverwrite: true, contentType: 'text/yaml', cacheControlMaxAge: 60 }).catch((error: Error) =>
  fail(`latest.yml couldn’t be uploaded: ${error.message}. The installer is up, but nothing points to it yet: run this again with --skip-build.`),
);
console.log(`\n✔ Ballad ${version} is out: monospacelabs.dev/updates/${APP}/latest.yml. Installed copies pick it up within six hours, or at Check For Updates.`);

/** A value of the website's, from the environment or its .env.local (never printed). */
function siteValue(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const site = process.env.MONOSPACE_SITE_DIR || path.join(ROOT, '..', 'MonospaceLabs.dev');
  try {
    const line = readFileSync(path.join(site, '.env.local'), 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).replace(/^"|"$/g, '') : '';
  } catch {
    return '';
  }
}

/** When a short-lived token runs out (its own `exp`, read without checking it: the store checks it), or 0 where it doesn't say. */
function runsOut(jwt: string): number {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof claims.exp === 'number' ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** What uploading is allowed by: the website's short-lived token and the store's id, else the store's read-write token. */
function uploadsWith(): { name: string; options: { oidcToken: string; storeId: string } | { token: string } } {
  const oidcToken = siteValue('VERCEL_OIDC_TOKEN');
  const storeId = siteValue('BLOB_STORE_ID');
  const fresh = oidcToken && runsOut(oidcToken) > Date.now() + 5 * 60_000;
  if (fresh && storeId) return { name: 'the website’s short-lived token', options: { oidcToken, storeId } };
  const token = siteValue('BLOB_READ_WRITE_TOKEN');
  if (token) {
    console.log(`(Uploading with the store’s read-write token: ${!oidcToken ? 'no VERCEL_OIDC_TOKEN' : !fresh ? 'VERCEL_OIDC_TOKEN has run out' : 'no BLOB_STORE_ID'}. vercel env pull in the website repo fetches them.)`);
    return { name: 'the store’s read-write token', options: { token } };
  }
  return fail(`Nothing to upload with: ${!oidcToken ? 'no VERCEL_OIDC_TOKEN' : !fresh ? 'VERCEL_OIDC_TOKEN has run out (it lasts about twelve hours)' : 'no BLOB_STORE_ID'}. Run vercel env pull in the website repo.`);
}
