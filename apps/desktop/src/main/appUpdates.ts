/**
 * appUpdates.ts — keeping Ballad up to date, with electron-updater.
 *
 *   Asking    monospacelabs.dev/updates/ballad/latest.yml (the website
 *             serves it from its file storage), a minute after Ballad
 *             starts and every six hours, and at Check For Updates
 *   Fetching  the newer installer, in the background (unless Download
 *             Updates Automatically is off: then it waits to be asked)
 *   Checking  before anything is installed, the installer must be the one
 *             released: its SHA-512 as latest.yml says, latest.yml's
 *             signature good under a key built into Ballad (the update
 *             key only you hold: main/updateSignature.ts), and Windows' code
 *             signature from the publisher named in electron-builder.yml.
 *             Whoever serves the files can't hand out one of their own.
 *   Putting   Restart To Update, or, if you don't, when Ballad next
 *   it in     closes. Nothing that didn't hold up is ever installed: until
 *             the check passes, installing on close stays off.
 *
 * Only an installed copy on Windows is updated for now; one run from
 * source, or on another system, says so (state 'off'). So does one built
 * before Ballad had an update key (UPDATE_KEYS is empty): it could never
 * take an update, so it doesn't ask.
 */
import { app, BrowserWindow } from 'electron';
import { autoUpdater, type NsisUpdater, type UpdateInfo } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import { IPC } from '../shared/ipc';
import { NO_APP_UPDATE, UPDATE_FEED, type AppUpdateStatus } from '../shared/updates';
import { sha512Of, signatureHolds, UPDATE_KEYS, type ReleaseFacts } from './updateSignature';

const FIRST_CHECK = 60_000;
const EVERY = 6 * 3_600_000;
const settingFile = () => path.join(app.getPath('userData'), 'updates.json');

let status: AppUpdateStatus = { ...NO_APP_UPDATE };
let windowOf: () => BrowserWindow | null = () => null;
/** The release latest.yml named, as it came (what's checked against the installer). */
let offered: UpdateInfo | null = null;

function say(next: Partial<AppUpdateStatus>): void {
  status = { ...status, ...next };
  const win = windowOf();
  if (win && !win.isDestroyed()) win.webContents.send(IPC.appUpdateChanged, status);
}
export const appUpdateNow = (): AppUpdateStatus => status;

function readAuto(): boolean {
  try {
    return (JSON.parse(fs.readFileSync(settingFile(), 'utf8')) as { auto?: unknown }).auto !== false;
  } catch {
    return true;
  }
}

/** Why an installer can't be put in (null: it holds up): not the file released, or not signed with the update key. */
async function heldUp(file: string): Promise<string | null> {
  const info = offered;
  const released = info?.files?.[0];
  if (!info || !released || typeof info.path !== 'string') return 'There was no release to check it against. Nothing was installed.';
  const facts: ReleaseFacts = { app: 'ballad', version: info.version, file: path.basename(info.path), sha512: released.sha512 };
  if ((await sha512Of(file)) !== facts.sha512) return 'The file fetched isn’t the one released. Nothing was installed.';
  if (!signatureHolds(facts, (info as UpdateInfo & { signature?: unknown }).signature)) return 'It isn’t signed with Ballad’s update key. Nothing was installed.';
  return null;
}

/** Starts: Ballad's window (it's told how updating stands), and the checks, where this copy is updated. */
export function startAppUpdates(main: () => BrowserWindow | null): void {
  windowOf = main;
  status = { ...NO_APP_UPDATE, version: app.getVersion(), auto: readAuto() };
  if (!app.isPackaged || process.platform !== 'win32' || UPDATE_KEYS.length === 0) return;
  say({ state: 'idle' });
  autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED });
  autoUpdater.autoDownload = status.auto;
  // Installing on close is switched on only once the installer holds up (update-downloaded, below).
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableWebInstaller = true;
  // The whole installer each time (its blocks are compared with the old one's only where both sit side by side, which they don't).
  autoUpdater.disableDifferentialDownload = true;
  // Checked as it's fetched: the update key first, then Windows' own signature (the publisher electron-builder.yml names).
  const nsis = autoUpdater as NsisUpdater;
  const windowsCheck = nsis.verifyUpdateCodeSignature;
  nsis.verifyUpdateCodeSignature = async (publishers, file) => (await heldUp(file)) ?? (await windowsCheck(publishers, file));

  autoUpdater.on('checking-for-update', () => say({ state: 'checking', message: '' }));
  autoUpdater.on('update-not-available', () => say({ state: 'current', checkedAt: Date.now() }));
  autoUpdater.on('update-available', (info: UpdateInfo) => {
    offered = info;
    say({ state: autoUpdater.autoDownload ? 'downloading' : 'available', newVersion: info.version, percent: 0, checkedAt: Date.now() });
  });
  autoUpdater.on('download-progress', (progress: { percent: number }) => say({ state: 'downloading', percent: Math.round(progress.percent) }));
  autoUpdater.on('update-downloaded', (event: { downloadedFile: string }) => {
    // Checked again here, so nothing that slipped by is installed on close.
    void heldUp(event.downloadedFile).then((why) => {
      if (why) {
        autoUpdater.autoInstallOnAppQuit = false;
        return say({ state: 'failed', message: why });
      }
      autoUpdater.autoInstallOnAppQuit = true;
      say({ state: 'ready', percent: 100 });
    });
  });
  autoUpdater.on('error', (error: Error) => {
    autoUpdater.autoInstallOnAppQuit = false;
    say({ state: 'failed', message: problemOf(error) });
  });

  const check = () => void autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, FIRST_CHECK).unref();
  setInterval(check, EVERY).unref();
}

/** What went wrong, in a line (electron-updater's own messages are for developers). Each a whole sentence, so the page can show it in its language. */
function problemOf(error: Error & { code?: string }): string {
  if (error.code === 'ERR_UPDATER_INVALID_SIGNATURE') return 'The update didn’t hold up (it isn’t signed as Ballad’s updates are). Nothing was installed.';
  if (/net::|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(error.message)) return 'Couldn’t reach monospacelabs.dev. It tries again later.';
  return 'Updating didn’t work this time. It tries again later.';
}

/** Check For Updates. */
export async function checkForAppUpdate(): Promise<void> {
  if (status.state === 'off' || status.state === 'checking' || status.state === 'downloading' || status.state === 'ready') return;
  await autoUpdater.checkForUpdates().catch(() => {});
}

/** Download, where Download Updates Automatically is off and a newer version is out. */
export async function downloadAppUpdate(): Promise<void> {
  if (status.state !== 'available') return;
  say({ state: 'downloading', percent: 0 });
  await autoUpdater.downloadUpdate().catch(() => {});
}

/** Restart To Update: only once it's fetched and held up. */
export function restartToUpdate(): void {
  if (status.state !== 'ready' || !autoUpdater.autoInstallOnAppQuit) return;
  autoUpdater.quitAndInstall(true, true);
}

/** Download Updates Automatically. */
export async function setAutoUpdate(on: unknown): Promise<void> {
  if (typeof on !== 'boolean') return;
  if (status.state !== 'off') autoUpdater.autoDownload = on;
  say({ auto: on });
  try {
    await fs.promises.mkdir(path.dirname(settingFile()), { recursive: true });
    await fs.promises.writeFile(settingFile(), JSON.stringify({ auto: on }), 'utf8');
  } catch {
    // kept for this run
  }
}
