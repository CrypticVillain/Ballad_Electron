/**
 * window.ts — the main window.
 *
 * Security defaults (keep them): the renderer is sandboxed, isolated from the
 * preload, and has no Node. Links that leave the app open in the browser, and
 * the window can't be navigated away from the app. Right-clicking text has
 * its menu: spelling suggestions, Cut, Copy, Paste (contextMenu.ts).
 */
import { BrowserWindow, screen, shell } from 'electron';
import { join } from 'node:path';
import { iconImage } from './appIcon';
import { startBehind, toBottom } from './behind';
import { attachTextMenu } from './contextMenu';
import { noFocus } from './focus';
import { windowBackground } from './look';

/**
 * A test's run (focus.ts: any run an automation tool started, or one given
 * `--no-focus`): the app's windows open without taking the focus from what
 * you're doing, and nothing brings them forward (a window opened again,
 * Play's window). They're shown, just not activated, and can't be
 * (`focusable: !NO_FOCUS` on each window). The tests drive them all the same.
 */
export const NO_FOCUS = noFocus(process.argv);
// Under a test's run, windows open at the bottom of the pile (behind.ts); its helper starts now, while the first window loads.
if (NO_FOCUS) startBehind();

/**
 * Shows a window: in front and focused, or (a test's run) without taking the
 * focus and behind every other window, so it never covers what you're doing.
 * A test's window that's already shown is left where it is.
 */
export function reveal(window: BrowserWindow) {
  if (window.isDestroyed()) return;
  if (NO_FOCUS) {
    if (window.isVisible()) return;
    return toBottom(window, () => {
      if (!window.isDestroyed()) window.showInactive();
    });
  }
  window.show();
  window.focus();
}

/**
 * `--display=<n or name>` (the end-to-end tests pass 4): where the window
 * opens. 1 is the main monitor, 2 the next one, and so on, left to right
 * (then top to bottom); or a monitor by (part of) its name, like "ASUS". The
 * window is centered in it, made smaller if it doesn't fit. A monitor that
 * isn't there leaves it where it would have been. The Play window opens there
 * too (table.ts).
 */
export function onDisplay(width: number, height: number): { x: number; y: number; width: number; height: number } | null {
  const want = process.argv
    .find((a) => a.startsWith('--display='))
    ?.slice('--display='.length)
    .trim();
  if (!want) return null;
  const primary = screen.getPrimaryDisplay();
  const others = screen
    .getAllDisplays()
    .filter((d) => d.id !== primary.id)
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  const all = [primary, ...others];
  const n = /^\d+$/.test(want) ? Number(want) : NaN;
  const display = Number.isFinite(n) ? all[n - 1] : all.find((d) => d.label.toLowerCase().includes(want.toLowerCase()));
  if (!display) return null;
  const area = display.workArea;
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  return { x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + (area.height - h) / 2), width: w, height: h };
}

export function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    ...onDisplay(1360, 860),
    minWidth: 980,
    minHeight: 600,
    show: false,
    focusable: !NO_FOCUS,
    title: 'Ballad',
    // The icon you picked (Settings → Appearance, or the installer).
    icon: iconImage(),
    autoHideMenuBar: true,
    // Shown before the page paints, so there's no flash: the open style's --rail (main/look.ts).
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });

  window.once('ready-to-show', () => (NO_FOCUS ? reveal(window) : window.show()));
  attachTextMenu(window, NO_FOCUS);

  // target="_blank" / window.open → the user's browser, never a new Electron window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return window;
}

/** Brings the window forward (a second launch, the Dock icon). */
export function showWindow(window: BrowserWindow | null) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  reveal(window);
}
