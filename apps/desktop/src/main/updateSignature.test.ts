import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { publicKeyFor, sha512Of, signatureHolds, signRelease, type ReleaseFacts } from './updateSignature';

const keyPair = () => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const release: ReleaseFacts = { app: 'ballad', version: '0.2.0', file: 'Ballad_Setup.exe', sha512: 'a'.repeat(86) + '==' };

test('a release signed with your key holds up; anything changed in it, or another key, doesn’t', () => {
  const mine = keyPair();
  const signature = signRelease(release, mine);
  const keys = [publicKeyFor(mine)];
  assert.equal(signatureHolds(release, signature, keys), true);
  for (const changed of [{ version: '0.2.1' }, { file: 'Other.exe' }, { sha512: 'b'.repeat(86) + '==' }, { app: 'nocturne' }])
    assert.equal(signatureHolds({ ...release, ...changed }, signature, keys), false, JSON.stringify(changed));
  assert.equal(signatureHolds(release, signRelease(release, keyPair()), keys), false, 'another key');
  assert.equal(signatureHolds(release, signature, []), false, 'no key trusted, nothing holds up');
  assert.equal(signatureHolds(release, undefined, keys), false);
  assert.equal(signatureHolds(release, 'not a signature', keys), false);
});

test('a new key can be trusted beside the old one', () => {
  const old = keyPair();
  const next = keyPair();
  const keys = [publicKeyFor(old), publicKeyFor(next)];
  assert.equal(signatureHolds(release, signRelease(release, old), keys), true);
  assert.equal(signatureHolds(release, signRelease(release, next), keys), true);
});

test('a file’s SHA-512 is as latest.yml gives it (base64)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ballad-update-'));
  const file = path.join(dir, 'x.exe');
  writeFileSync(file, 'hello');
  assert.equal(await sha512Of(file), 'm3HSJL1i83hdltRq0+o9czGb+8KJDKra4t/3JRlnPKcjI8PZm6XBHXx6zG4UuMXaDEZjR1wuXDre9G9zvN7AQw==');
});

test('the key releases are signed with is trusted, and only well-formed keys are listed', async () => {
  const { UPDATE_KEYS, publicKeyOf } = await import('./updateSignature');
  assert.ok(UPDATE_KEYS.length >= 1, 'at least one key, or no update could ever be taken');
  for (const key of UPDATE_KEYS) assert.ok(publicKeyOf(key), key);
});
