/**
 * transport.ts — how Play's table reaches accounts other than the open one
 * (docs/shared-table.md, phase 0: the seam). The referee (referee.ts) and this
 * account's side of the table (side.ts) never touch another account's data
 * but through a TableTransport:
 *
 *   LocalTransport (local.ts)   today: the other accounts' vault files on this computer
 *   FakeTransport (fake.ts)     the tests: computers in memory, each with its accounts' vaults
 *   CloudTransport (cloud/transport.ts)   campaigns online: the GM's computer publishes, a player's sends it intents
 *
 * What a transport carries is the protocol's (shared/table/protocol.ts): a
 * `records` view into an account's vault. Reading another account's records
 * stands, for now, for the GM's side answering from the campaign it holds.
 */
import type { TableChange } from '../../shared/ipc';
import type { RecordsView, TableIntent } from '../../shared/table/protocol';

/** An account the table can reach. */
export type TableAccount = { id: string; name: string; email: string };

export type Invite = { email: string; sentAt: string };
export type WorldFile = { id: string; name: string; section?: string; deletedAt?: string | null; tabletop?: { members?: { accountId: string }[]; invites?: Invite[]; declined?: Invite[]; ruleset?: unknown }; dnd?: unknown };
/** An account's vault, as stored: its records by collection, then id. */
export type VaultFile = { version?: number; worlds?: Record<string, WorldFile> } & Record<string, unknown>;

export interface TableTransport {
  /** Every account the table can reach (on one computer: its accounts), in the order the app lists them. */
  accounts(): TableAccount[];
  /** An account's records as stored (its vault), or null: none yet, or unreadable. Not what's still owed to it (`owed`). A copy: changing it changes nothing. */
  read(accountId: string): VaultFile | null;
  /** Changes delivered to an account that it hasn't taken in yet (oldest first): the referee counts them as the campaign's. */
  owed(accountId: string): TableChange[];
  /**
   * Records into an account's vault (never the open account's: that one's
   * the main window's to save). One that has no vault yet gets one, at the
   * view's `version`. Nothing's written if nothing changes. Never throws:
   * what can't be taken just now is owed and delivered with the next, or a
   * moment later.
   */
  deliver(view: RecordsView): void;
  /**
   * An intent for a referee that isn't on this computer (a campaign online: its GM's computer judges it, phase 3):
   * sent there, true. False: the campaign's GM is reached here, and this side's referee judges it as ever. A
   * transport without one has every GM here.
   */
  intend?(intent: TableIntent): boolean;
  /** Whether an account is a GM online (their computer isn't this one): what's the player's alone on a sheet isn't mirrored to them (phase 5). */
  online?(accountId: string): boolean;
  /**
   * Whether the open account sees a campaign as its GM does though it isn't theirs (a Co-GM at a campaign online: the
   * GM named them, and their computer has the campaign as the table keeps it).
   */
  asGm?(ownerId: string, worldId: string): boolean;
  /** The open account leaves a campaign online (after its intent to leave is sent): off its table. */
  leaveOnline?(ownerId: string, worldId: string): void;
}

/** Changes applied to a vault, in place: whether anything changed. */
export function applyChanges(vault: VaultFile, changes: TableChange[]): boolean {
  let changed = false;
  for (const { collection, id, record } of changes) {
    const records = (vault[collection] ??= {}) as Record<string, unknown>;
    if (JSON.stringify(records[id] ?? null) === JSON.stringify(record ?? null)) continue;
    if (record) records[id] = record;
    else delete records[id];
    changed = true;
  }
  return changed;
}
