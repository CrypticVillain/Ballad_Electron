import { create } from 'zustand';
import { NO_CLOUD, type CloudStatus } from '../../../shared/cloud/status';

/**
 * Cloud store — the Monospace account as main/cloud/ tells it (never a key or
 * a token): who's signed in, which local account it's linked to, how its key
 * stands. Asked once as the app starts (not at page load: nothing waits for
 * it), then kept up to date. Without a cloud in this copy it stays NO_CLOUD,
 * and nothing of it shows.
 */
export const useCloud = create<CloudStatus>(() => NO_CLOUD);

let started = false;
/** Starts listening (the account menu and Account Settings call it; once is enough). */
export function startCloudStatus(): void {
  if (started || !window.api?.cloud) return;
  started = true;
  window.api.cloud.onStatus((status) => useCloud.setState(status, true));
  void window.api.cloud.status().then((status) => useCloud.setState(status, true));
}
