/**
 * failure.ts — what a failed call to the cloud means, as a CloudWhy the page
 * can say in its own words (shared/cloud/status.ts). No Electron in it.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/supabase.ts's
 * failure() and server.ts's CloudError, December 2026); the rest of those
 * files (syncing and sharing through the API) is for phases 2 and 3.
 */
import type { CloudWhy } from '../../shared/cloud/status';

export const TIMED_OUT = 'Timed out waiting for the cloud';

export class CloudError extends Error {
  constructor(
    readonly why: CloudWhy,
    message: string,
  ) {
    super(message);
  }
}

export function failure(error: { message?: string; code?: string; hint?: string | null; status?: number; statusCode?: string | number } | null | undefined): CloudError {
  const message = error?.message ?? 'The cloud didn’t answer.';
  const code = error?.code ?? '';
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  if (/fetch failed|failed to fetch|network|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|terminated|timed out waiting/i.test(message) || /^PGRST00[0-3]$/.test(code) || status === 429 || status >= 500) return new CloudError('offline', message);
  if (code === 'PGRST301' || code === 'PGRST303' || status === 401 || /jwt/i.test(message) || /^Sign in first/.test(message)) return new CloudError('signed-out', message);
  if (code === '42501' || status === 403 || /row-level security/i.test(message)) return new CloudError('denied', message);
  if (code === 'P0002') return new CloudError('gone', message);
  return new CloudError('other', message);
}
