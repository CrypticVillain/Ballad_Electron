/**
 * updates.ts — how updating Ballad stands, as the app's page is told it
 * (main/appUpdates.ts does the updating). No Electron in it.
 *
 *   off          this copy isn't updated: one run from source, or a system
 *                updates aren't set up for yet (only Windows, for now)
 *   idle         nothing checked yet
 *   checking     asking monospacelabs.dev for the newest version
 *   current      this is the newest (`checkedAt`: when it was asked)
 *   available    a newer one is out (Download Updates Automatically is off)
 *   downloading  fetching it (`percent`)
 *   ready        fetched and checked: Restart To Update, or it's put in
 *                when Ballad next closes
 *   failed       it couldn't be checked, fetched, or it didn't hold up
 *                (`message` says which); nothing was installed
 */
export type AppUpdateState = 'off' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';
export type AppUpdateStatus = {
  state: AppUpdateState;
  /** This copy's version, and the newer one's (when there is one). */
  version: string;
  newVersion: string;
  percent: number;
  checkedAt: number;
  message: string;
  /** Download Updates Automatically: on, a newer version is fetched as soon as it's found. */
  auto: boolean;
};
export const NO_APP_UPDATE: AppUpdateStatus = { state: 'off', version: '', newVersion: '', percent: 0, checkedAt: 0, message: '', auto: true };

/** Where Ballad asks for updates: the update file (latest.yml) is under it, served by monospacelabs.dev. */
export const UPDATE_FEED = 'https://monospacelabs.dev/updates/ballad';
