import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Settings → Data → Import A Backup: asks for a backup (an Open dialog) and
 * reads it for the renderer, which checks it and says what's in it before
 * anything changes (renderer/src/lib/backup). Nothing is imported here.
 */

/** A vault bigger than this is no vault Ballad wrote (and more than a page can hold as text). */
const LIMIT = 400 * 1024 * 1024;

export async function openBackup(event: IpcMainInvokeEvent): Promise<{ name: string; text: string } | null> {
  const window = BrowserWindow.fromWebContents(event.sender);
  const options: Electron.OpenDialogOptions = { title: 'Import A Backup', properties: ['openFile'], filters: [{ name: 'Ballad backup (JSON)', extensions: ['json'] }] };
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  const file = result.canceled ? undefined : result.filePaths[0];
  if (!file) return null;
  if ((await stat(file)).size > LIMIT) throw new Error('That file is too big to be a Ballad backup (over 400 MB).');
  return { name: path.basename(file), text: await readFile(file, 'utf8') };
}
