/**
 * updateSignature.ts — the signature every Ballad update carries, made
 * with a key only you hold (scripts/release.ts signs; main/appUpdates.ts
 * checks). No Electron in it, only Node's own cryptography (Ed25519).
 *
 * What's signed is the release itself: which app, its version, the
 * installer's name, and the installer's SHA-512 (as latest.yml gives it).
 * The signature goes in latest.yml beside them (`signature`). Ballad takes
 * an update only when the installer it downloaded has that SHA-512 and the
 * signature holds up under one of the public keys built into it
 * (UPDATE_KEYS), so whoever serves the files (the website, its file
 * storage) can't hand out an installer of their own, even with the files
 * and latest.yml in their hands. Windows' code signature is checked as well.
 *
 * More than one key can be trusted at once, so a new key can be brought in
 * (released with both) before the old one is retired.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** The public keys whose signatures Ballad takes, as 32 bytes in base64 (the private key is kept outside every repository). */
export const UPDATE_KEYS: readonly string[] = [
  // Made 2026-12-21 (scripts/release.ts --new-key): kept at %USERPROFILE%\.monospace\update-keys\ballad.pem on the releasing computer.
  'vKwnhljfKKnt2yORHJi4Z36Vsyfvh2BIZHHNQJd/2/g=',
];

/** What a release is, as it's signed. */
export type ReleaseFacts = { app: string; version: string; file: string; sha512: string };

/** The bytes that are signed: one line each, so no field can run into the next. */
export const signedText = (r: ReleaseFacts): Buffer => Buffer.from(['monospace-update/v1', r.app, r.version, r.file, r.sha512].join('\n'), 'utf8');

/** An Ed25519 public key's DER prefix (SubjectPublicKeyInfo), before its 32 bytes. */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyOf(raw: string): KeyObject | null {
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length !== 32) return null;
  try {
    return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, bytes]), format: 'der', type: 'spki' });
  } catch {
    return null;
  }
}

/** Whether a signature holds up for a release under any of the keys. */
export function signatureHolds(release: ReleaseFacts, signature: unknown, keys: readonly string[] = UPDATE_KEYS): boolean {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  const sig = Buffer.from(signature, 'base64');
  return keys.some((raw) => {
    const key = publicKeyOf(raw);
    try {
      return !!key && verify(null, signedText(release), key, sig);
    } catch {
      return false;
    }
  });
}

/** Signs a release with a private key (PEM, PKCS#8): what scripts/release.ts puts in latest.yml. */
export function signRelease(release: ReleaseFacts, privateKeyPem: string): string {
  return sign(null, signedText(release), createPrivateKey(privateKeyPem)).toString('base64');
}

/** The public key of a private key, as UPDATE_KEYS lists it. */
export function publicKeyFor(privateKeyPem: string): string {
  const der = createPublicKey(createPrivateKey(privateKeyPem)).export({ format: 'der', type: 'spki' });
  return Buffer.from(der.subarray(SPKI_PREFIX.length)).toString('base64');
}

/** A file's SHA-512 in base64, as latest.yml gives an installer's. */
export function sha512Of(path: string): Promise<string> {
  return new Promise((done, failed) => {
    const hash = createHash('sha512');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', failed)
      .on('end', () => done(hash.digest('base64')));
  });
}
