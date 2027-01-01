/**
 * app.ts — launching the built app for the end-to-end tests (npm run test:e2e).
 *
 * Each test file (its own process) launches under --profile=e2e-<its pid>, so
 * it has its own data folder, never touches your vault, and test files can
 * run side by side (scripts/e2e.mjs runs several at once). The folder is
 * wiped before and after; ones left by a run that was cut short are cleared
 * away an hour later. BALLAD_E2E_PROFILE changes the "e2e" part. Pass a
 * vault to start from it instead of the first-run sample worlds.
 *
 * `saved()` waits until nothing is waiting to be written (window.__balladIdle:
 * a manuscript editor's pause in typing, the vault's debounce), not for a
 * fixed time. Windows behind others aren't slowed down (Chromium's background
 * throttling is off), since the test windows open on top of each other.
 *
 * The window opens on your fourth monitor (--display=4), out of the way of
 * what you're doing on the main one. Set BALLAD_E2E_DISPLAY to pick
 * another: a number (1 is the main one, then left to right) or part of a
 * monitor's name ("ASUS"); 0 leaves it where the app puts it. A monitor that
 * isn't there (one monitor, say) leaves it on the main one.
 *
 * The tests never take the focus from what you're doing. That's the app's own
 * default for any run an automation tool starts (main/focus.ts: its windows,
 * Play's included, open without being activated, can't be, and nothing
 * brings them forward; on Windows they also open at the bottom of the pile,
 * main/behind.ts, so they never come up over your windows); --no-focus is
 * passed here as well, so it holds
 * whatever starts the app. No test calls bringToFront() or focuses a window:
 * a test acts on a window in the background as it would on one in front
 * (Playwright's clicks and keys go to the page, not through the desktop).
 * BALLAD_E2E_FOCUS=1 lets the windows take the focus, to watch a run or type
 * into a window yourself.
 */
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright-core';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(DESKTOP, '../..');
/** The electron package's path to its binary (found up the folders, so a worktree inside the repo uses the repo's). */
const ELECTRON = createRequire(import.meta.url)('electron') as string;
const BASE = (process.env.BALLAD_E2E_PROFILE ?? 'e2e').replace(/[^A-Za-z0-9_-]/g, '') || 'e2e';
const PROFILE = `${BASE}-${process.pid}`;
const DISPLAY = (process.env.BALLAD_E2E_DISPLAY ?? '4').trim();
/** Out of the focus unless you ask to watch (BALLAD_E2E_FOCUS=1). */
const FOCUS = process.env.BALLAD_E2E_FOCUS === '1' ? '--focus' : '--no-focus';

const appData = () =>
  process.platform === 'win32'
    ? process.env.APPDATA!
    : process.platform === 'darwin'
      ? path.join(process.env.HOME!, 'Library/Application Support')
      : (process.env.XDG_CONFIG_HOME ?? path.join(process.env.HOME!, '.config'));

/** Where --profile=<PROFILE> keeps its data (userData + "-e2e-<pid>"); a second copy's (`second`: launch's `profile`) beside it. */
export function userDataDir(second?: string): string {
  return path.join(appData(), `Ballad-${PROFILE}${second ? `-${second}` : ''}`);
}

// Data folders left by runs that were cut short (a crash, a stopped run): gone after an hour.
try {
  for (const name of readdirSync(appData())) {
    if (!name.startsWith(`Ballad-${BASE}`) || name === `Ballad-${PROFILE}`) continue;
    const dir = path.join(appData(), name);
    if (Date.now() - statSync(dir).mtimeMs > 60 * 60_000) rmSync(dir, { recursive: true, force: true });
  }
} catch {
  // nothing to clear
}

/** Chromium slows down windows that are hidden behind others; the test windows open on top of each other, so it mustn't. */
const NO_THROTTLING = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'];

/**
 * The app's %APPDATA%, as it sees it: an empty folder of this test process's own, so it
 * finds no suite look (%APPDATA%\Monospace\appearance.json, which "Apply to all Monospace
 * apps" or Monospace Setup may have saved on this computer) and opens in the default one,
 * and Apply to all in a test never changes yours. Electron's data folder doesn't move with
 * it (Electron doesn't read the variable), so the profile above is where it was.
 */
const SUITE_APPDATA = mkdtempSync(path.join(tmpdir(), 'ballad-e2e-appdata-'));
process.on('exit', () => rmSync(SUITE_APPDATA, { recursive: true, force: true }));

/**
 * The Monospace account's cloud, as the app sees it (src/main/cloud/config.ts): none, whatever a
 * developer's apps/desktop/.env.local names, so no test ever reaches a real project.
 * BALLAD_E2E_SUPABASE_URL and BALLAD_E2E_SUPABASE_PUBLISHABLE_KEY name one for a test that sets
 * them (account.e2e.ts: an address where nothing answers, so the sign-in shows and nothing's sent).
 */
const cloudEnv = () => ({ BALLAD_SUPABASE_URL: process.env.BALLAD_E2E_SUPABASE_URL ?? '', BALLAD_SUPABASE_PUBLISHABLE_KEY: process.env.BALLAD_E2E_SUPABASE_PUBLISHABLE_KEY ?? '' });

/** The first account's vault (src/main/accounts.ts: userData/vault). */
const vaultFile = (second?: string) => path.join(userDataDir(second), 'vault', 'vault.json');

/**
 * The app's windows that hold the focus now, or could take it, by title:
 * none, for a test (main/focus.ts: it never takes the focus from what you're
 * doing). One there means the app brought a window forward or made one that
 * can be activated. (With BALLAD_E2E_FOCUS=1 you asked for that: none
 * reported.)
 */
export const focusedWindows = (app: ElectronApplication): Promise<string[]> =>
  FOCUS === '--focus'
    ? Promise.resolve([])
    : app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter((w) => w.isFocused() || w.isFocusable())
          .map((w) => `${w.getTitle()}${w.isFocused() ? ' (focused)' : ' (focusable)'}`),
      );

export type Launched = {
  app: ElectronApplication;
  win: Page;
  /** The vault file as last saved. */
  vault: () => any;
  /** Waits until everything is written to the vault file (nothing waiting in an editor or the vault's debounce). */
  saved: () => Promise<void>;
  /** Errors the page threw or logged, for a test to say there were none. */
  errors: string[];
  close: () => Promise<void>;
};

/**
 * `o.profile`: a second copy of the app beside the first, with its own data (two computers at one table:
 * online.e2e.ts); `o.env`: what else its environment has (BALLAD_TABLE_SERVER: the test's own server in memory);
 * `o.shows`: what's on the screen once it's up, where that isn't the app itself.
 */
export async function launch(vault?: object, keep = false, o: { profile?: string; env?: Record<string, string>; shows?: string } = {}): Promise<Launched> {
  const second = o.profile?.replace(/[^A-Za-z0-9_-]/g, '') || undefined;
  if (!keep) rmSync(userDataDir(second), { recursive: true, force: true });
  if (vault) {
    mkdirSync(path.dirname(vaultFile(second)), { recursive: true });
    writeFileSync(vaultFile(second), JSON.stringify(vault));
  }
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [DESKTOP, `--profile=${PROFILE}${second ? `-${second}` : ''}`, FOCUS, ...(DISPLAY && DISPLAY !== '0' ? [`--display=${DISPLAY}`] : []), ...NO_THROTTLING],
    cwd: ROOT,
    env: { ...process.env, APPDATA: SUITE_APPDATA, ...cloudEnv(), ...o.env } as Record<string, string>,
  });
  const win = await app.firstWindow();
  // A step that can't happen fails in 10 s, not 30.
  win.setDefaultTimeout(10_000);
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await win.waitForSelector(o.shows ?? 'nav[aria-label="Modules"]', { timeout: 30_000 });
  // The first run's sample worlds are written before a test reads the vault.
  await idle(win);
  return {
    app,
    win,
    vault: () => JSON.parse(readFileSync(vaultFile(second), 'utf8')),
    saved: () => idle(win),
    errors,
    close: async () => {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
      await app.close().catch(() => {});
      rmSync(userDataDir(second), { recursive: true, force: true });
    },
  };
}

/** Quits the app and starts it again on the same data (a new session, as the next day). */
export async function relaunch(t: Launched): Promise<Launched> {
  await t.saved();
  await t.app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  await t.app.close().catch(() => {});
  return launch(undefined, true);
}

/**
 * Waits until the app has nothing left to write: what was just done gets a
 * moment to start its save (an effect, the editor's pause), then the app
 * must say it's idle twice in a row, a moment apart.
 */
async function idle(win: Page): Promise<void> {
  const check = () => win.waitForFunction(() => (window as unknown as { __balladIdle?: () => boolean }).__balladIdle?.() ?? true, null, { polling: 30, timeout: 20_000 });
  await win.waitForTimeout(100);
  await check();
  await win.waitForTimeout(60);
  await check();
}

/**
 * A window the app just opened (Play's): the first one that isn't the main
 * window or `previous`. Playwright has it within a second or so; it fails
 * after 10 s, rather than waiting, since a slow one means a page blocked as it
 * loads (a synchronous IPC call: see BalladBridge in src/shared/ipc.ts), which
 * makes every new window and reload take about 30 seconds.
 */
export async function newWindow(t: Launched, previous?: Page): Promise<Page> {
  const started = Date.now();
  while (Date.now() - started < 10_000) {
    const found = t.app.windows().find((w) => w !== t.win && w !== previous && !w.isClosed());
    if (found) return found;
    await t.win.waitForTimeout(50);
  }
  const titles = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => `${w.getTitle()}${w.webContents.isLoading() ? ' (still loading)' : ''}`));
  throw new Error(`No new window within 10 s: the app has ${titles.join(', ')}; Playwright sees ${t.app.windows().length}. One still loading is blocked as it loads (a synchronous IPC call?).`);
}

/** The rail's button for a module ("Places", "Names"…). */
export async function rail(win: Page, label: string): Promise<void> {
  await win.locator(`nav[aria-label="Modules"] [aria-label="${label}"]`).click();
}

export type SectionName = 'Writing' | 'Filmmaking' | 'Tabletop' | 'Play';

/** The world menu's button: the Ballad mark at the top of the rail, labeled "<section> · <world>". */
export const worldMenu = (win: Page) => win.locator('nav[aria-label="Modules"] [aria-label*=" · "]').first();

/** Opens the world menu, once any menu still closing has gone. */
export async function openWorldMenu(win: Page): Promise<void> {
  await win.locator('[role="menu"]').first().waitFor({ state: 'detached' });
  await worldMenu(win).click();
  await win.getByRole('group', { name: 'Section' }).waitFor();
}

/** Opens a section from the world menu (not if it's open already: clicking Tabletop again would switch GM and player). */
export async function section(win: Page, name: SectionName): Promise<void> {
  if ((await worldMenu(win).getAttribute('aria-label'))?.startsWith(`${name} · `)) return;
  await openWorldMenu(win);
  await win
    .getByRole('group', { name: 'Section' })
    .getByRole('menuitem', name === 'Tabletop' ? { name: /^Tabletop · / } : { name, exact: true })
    .click();
  await win.locator(`nav[aria-label="Modules"] [aria-label^="${name} · "]`).waitFor();
  await win.locator('[role="menu"]').first().waitFor({ state: 'detached' });
}

/** Tabletop: switches between the GM's view and a player's (the status bar's role button). */
export async function role(win: Page, to: 'gm' | 'player'): Promise<void> {
  const button = win.locator('footer button', { hasText: /GM View|Player View/ }).first();
  // textContent, not innerText: it shows in capitals.
  const now = (await button.textContent())?.includes('Player') ? 'player' : 'gm';
  if (now === to) return;
  await button.click();
  await win.locator('footer button', { hasText: to === 'gm' ? 'GM View' : 'Player View' }).waitFor();
}

/** Goes straight to a route ("/names", "/bible/place"…). */
export async function go(win: Page, route: string): Promise<void> {
  await win.evaluate((r) => (location.hash = `#${r}`), route);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Local "YYYY-MM-DD" for `offset` days from today. */
export function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Picks an option in one of the app's dropdowns (a Radix combobox, not a native <select>). */
export async function choose(win: Page, name: string, option: string): Promise<void> {
  await win.getByRole('combobox', { name }).click();
  await win.getByRole('option', { name: option, exact: true }).click();
}

/** Records in a vault collection that aren't deleted. */
export function live<T extends { deletedAt?: string | null }>(collection: Record<string, T>): T[] {
  return Object.values(collection).filter((r) => !r.deletedAt);
}

/** Writes a squiggle on a handwriting sheet: a click to start writing, then the pen across it, then Esc. */
export async function scribbleOn(win: Page, sheet: Locator) {
  await sheet.scrollIntoViewIfNeeded();
  await sheet.click({ position: { x: 40, y: 40 } });
  const b = (await sheet.boundingBox())!;
  await win.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.5);
  await win.mouse.down();
  for (let i = 1; i <= 12; i++) await win.mouse.move(b.x + b.width * (0.2 + i * 0.03), b.y + b.height * (0.5 + (i % 2 ? 0.1 : -0.1)));
  await win.mouse.up();
  await win.keyboard.press('Escape');
}
