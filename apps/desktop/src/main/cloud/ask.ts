/**
 * ask.ts — asking the person, in a dialog of the system's, before what can't
 * be taken back: a new recovery key in place of the one they have. The page
 * asks too, in its own words; this one is drawn by the system from the main
 * process, so a page made to misbehave can neither skip it nor answer it.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/ask.ts, December
 * 2026). Ballad's end-to-end tests never get this far (they don't sign in).
 */
import { BrowserWindow, dialog } from 'electron';

export async function sure(message: string, detail: string, yes: string): Promise<boolean> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const options = { type: 'warning' as const, buttons: ['Cancel', yes], defaultId: 0, cancelId: 0, noLink: true, title: 'Ballad', message, detail };
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
  return response === 1;
}
