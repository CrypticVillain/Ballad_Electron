/**
 * The Monospace account in Account Settings (src/main/cloud/,
 * components/dialogs/MonospaceAccount.tsx). No real sign-in: without a cloud
 * in the build (every test's default: app.ts), nothing of it shows but a line
 * saying signing in isn't set up; with one named where nothing answers, the
 * sign-in can be opened and fails as it does offline, and nothing is linked.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { CloudStatus } from '../src/shared/cloud/status';
import { focusedWindows, launch, relaunch, userDataDir, type Launched } from './app';

describe('the Monospace account', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
  });
  after(async () => {
    delete process.env.BALLAD_E2E_SUPABASE_URL;
    delete process.env.BALLAD_E2E_SUPABASE_PUBLISHABLE_KEY;
    await t.close();
  });

  const menu = () => t.win.locator('[aria-label^="Account: "]').first();
  const settings = () => t.win.getByRole('dialog', { name: 'Account Settings' });
  const monospace = () => settings().getByRole('region', { name: 'Monospace Account' });
  const openSettings = async () => {
    await menu().click();
    await t.win.getByRole('menuitem', { name: /Account Settings/ }).click();
    await settings().waitFor();
  };
  const status = (): Promise<CloudStatus> => t.win.evaluate(() => (window as unknown as { api: { cloud: { status(): Promise<CloudStatus> } } }).api.cloud.status());

  test('without a cloud in this copy, Account Settings says signing in isn’t set up, and nothing else of it shows', async () => {
    assert.deepEqual(await status(), { available: false, email: null, name: '', linked: null, key: 'checking', rootKey: false, deletion: null, note: null });
    await menu().click();
    const shown = await t.win.getByRole('menu').innerText();
    assert.doesNotMatch(shown, /Monospace/, 'the account menu names no Monospace account');
    assert.equal(await t.win.getByRole('menu').getByLabel('Linked to your Monospace account').count(), 0);
    await t.win.getByRole('menuitem', { name: /Account Settings/ }).click();
    await settings().waitFor();
    assert.match(await monospace().innerText(), /isn’t set up in this copy of Ballad/);
    assert.equal(await settings().getByRole('button', { name: /Sign In With Your Monospace Account/ }).count(), 0);
    // The account's own settings work as they did.
    await settings().getByLabel('Name').fill('Ada');
    await settings().getByRole('button', { name: 'Save' }).click();
    await settings().waitFor({ state: 'detached' });
    assert.equal(existsSync(path.join(userDataDir(), 'cloud')), false, 'nothing of the cloud was kept on this computer');
    assert.deepEqual(await focusedWindows(t.app), []);
  });

  test('with a cloud named, a local account can open the sign-in; nothing answers, so it says so and nothing is linked', async () => {
    // An address on this computer where nothing listens: the sign-in shows, and nothing reaches any real service.
    process.env.BALLAD_E2E_SUPABASE_URL = 'http://127.0.0.1:9';
    process.env.BALLAD_E2E_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_e2e';
    t = await relaunch(t);
    assert.equal((await status()).available, true);
    await openSettings();
    assert.match(await monospace().innerText(), /Link this account to your Monospace account/);
    await monospace().getByRole('button', { name: /Sign In With Your Monospace Account/ }).click();
    const signIn = t.win.getByRole('dialog', { name: 'Sign In With Your Monospace Account' });
    await signIn.waitFor();
    assert.equal(await signIn.getByRole('button', { name: 'Continue With Google' }).isEnabled(), true);
    const send = signIn.getByRole('button', { name: /Email Me A Code/ });
    await signIn.getByLabel('Email').fill('not an address');
    assert.equal(await send.isEnabled(), false);
    await signIn.getByLabel('Email').fill('ada@example.com');
    await send.click();
    await signIn.getByRole('alert').waitFor({ timeout: 30_000 });
    assert.match(await signIn.getByRole('alert').innerText(), /couldn’t be reached/);
    await signIn.getByRole('button', { name: 'Cancel' }).click();
    await signIn.waitFor({ state: 'detached' });
    // Account Settings is still open, and still signed out: Cancel there closes only it. (Buttons show in capitals.)
    assert.match(await monospace().innerText(), /Sign In With Your Monospace Account/i);
    const now = await status();
    assert.equal(now.email, null);
    assert.equal(now.linked, null);
    await settings().getByRole('button', { name: 'Cancel' }).click();
    await settings().waitFor({ state: 'detached' });
    await menu().click();
    assert.doesNotMatch(await t.win.getByRole('menu').innerText(), /Monospace:/);
    await t.win.keyboard.press('Escape');
    assert.deepEqual(await focusedWindows(t.app), []);
  });
});
