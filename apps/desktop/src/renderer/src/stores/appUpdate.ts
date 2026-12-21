import { create } from 'zustand';
import { NO_APP_UPDATE, type AppUpdateStatus } from '../../../shared/updates';

/** Updating Ballad, as the main process says it stands (shared/updates.ts). */
export const useAppUpdate = create<AppUpdateStatus>(() => NO_APP_UPDATE);

/** Asks how updating stands, and keeps the store in step from then on. Returns how to stop. */
export function followAppUpdate(): () => void {
  let stopped = false;
  void window.api.app.update().then((update) => {
    if (!stopped) useAppUpdate.setState(update, true);
  });
  const off = window.api.app.onUpdate((update) => useAppUpdate.setState(update, true));
  return () => {
    stopped = true;
    off();
  };
}
