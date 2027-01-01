/**
 * The vault format's version (renderer/src/lib/model.ts). Raised when a vault, or a record in it, changes in a way an
 * older Ballad would get wrong; lib/migrate.ts brings older vaults up to it. A vault from a newer Ballad isn't opened
 * (stores/vault.ts load), and a record from one isn't touched (main/sync).
 * Raising it past 7: a synced record may come from a version 7 Ballad, so main/sync/engine.ts open() must bring it up to
 * date as it arrives.
 */
export const VAULT_VERSION = 7;
