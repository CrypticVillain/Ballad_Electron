/**
 * config.ts — which cloud this copy of Ballad talks to, worked out from the
 * build and the environment, with no Electron in it (so it's tested:
 * config.test.ts).
 *
 * A release build names the suite's Supabase project in
 * apps/desktop/.env.local (git-ignored; .env.example shows what goes there):
 * MAIN_VITE_SUPABASE_URL and MAIN_VITE_SUPABASE_PUBLISHABLE_KEY. Set,
 * BALLAD_SUPABASE_URL and BALLAD_SUPABASE_PUBLISHABLE_KEY take their place,
 * even set empty: the end-to-end tests set them empty, so a developer's
 * .env.local never reaches a test, or point them at a local Supabase.
 *
 * With neither there's no cloud: nothing of it shows anywhere, and Account
 * Settings says signing in isn't set up in this copy. (Libretto's
 * main/cloud/project.ts does the same, December 2026.)
 */

export type Project = { url: string; key: string };

/** Over https, or on this computer (a local Supabase). */
const isProject = (address: string): boolean => {
  try {
    const { protocol, hostname } = new URL(address);
    return protocol === 'https:' || (protocol === 'http:' && (hostname === '127.0.0.1' || hostname === 'localhost'));
  } catch {
    return false;
  }
};

/**
 * The project, or null when there's none to sign in to. A secret key is never taken: it would be in every copy of the
 * app, and Row Level Security doesn't hold for it.
 */
export function projectFrom(env: Record<string, string | undefined>, built: { url?: string; key?: string }): Project | null {
  const pick = (name: string, fromBuild: string | undefined) => (name in env ? (env[name] ?? '') : (fromBuild ?? '')).trim();
  const url = pick('BALLAD_SUPABASE_URL', built.url);
  const key = pick('BALLAD_SUPABASE_PUBLISHABLE_KEY', built.key);
  if (!isProject(url) || !key || /^sb_secret_/i.test(key) || key.length > 500) return null;
  return { url: url.replace(/\/+$/, ''), key };
}
