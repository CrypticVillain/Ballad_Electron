/**
 * transport.ts — the table's transport with campaigns online (phase 0's seam,
 * table/transport.ts): every account on this computer is reached as before
 * (the one-computer table's transport, unchanged), and a campaign online that
 * this account has joined is reached through what its GM's computer published
 * (guest.ts). The GM's computer is an account like any other here: its
 * Monospace id, its name, and a vault holding only what this player may see.
 *
 * Playing (phase 3): what this side would deliver to a GM online, or have
 * its referee judge for them, is an intent instead (`intend`), sent live to
 * the GM's computer (guest.ts), which judges it with the same referee and
 * answers. Records are never written into a GM online: `deliver` to one is
 * the same intent (a sheet mirrored, say). What's still waiting for the GM's
 * computer is what's `owed` it.
 */
import type { TableChange } from '../../../shared/ipc';
import { tableMessage, type RecordsView, type TableIntent } from '../../../shared/table/protocol';
import type { TableAccount, TableTransport, VaultFile } from '../transport';

/** A campaign online as the transport needs it (guest.ts). */
export type Joined = {
  gm: { user: string; name: string };
  worldId: string;
  vault(): VaultFile;
  state: { state: string };
  /** An intent, to the GM's computer (guest.ts intend). */
  intend(intent: TableIntent): void;
  /** What's waiting for the GM's computer. */
  owed(): TableChange[];
  /** Off the table (guest.ts leave). */
  leave(): void;
  /** Whether this account is a Co-GM there, with the campaign as the table keeps it (`vault` is then the GM's view). */
  asGm?(): boolean;
};

export class CloudTransport implements TableTransport {
  constructor(
    private readonly local: TableTransport,
    private readonly joined: () => Joined[],
  ) {}

  /** The campaigns online by a GM (one GM can run several). */
  private of(id: string): Joined[] {
    return this.joined().filter((j) => j.gm.user === id && j.state.state !== 'out');
  }

  /** Whether an account is a GM online (not one on this computer). */
  online(id: string): boolean {
    return this.of(id).length > 0 && !this.local.accounts().some((a) => a.id === id);
  }

  accounts(): TableAccount[] {
    const here = this.local.accounts();
    const gms = new Map<string, TableAccount>();
    for (const j of this.joined()) if (j.state.state === 'in' && !here.some((a) => a.id === j.gm.user)) gms.set(j.gm.user, { id: j.gm.user, name: j.gm.name, email: '' });
    return [...here, ...gms.values()];
  }

  read(accountId: string): VaultFile | null {
    if (!this.online(accountId)) return this.local.read(accountId);
    // Several of the GM's campaigns: one vault, as their own would be.
    const out: Record<string, Record<string, unknown>> & { version?: number } = {};
    for (const j of this.of(accountId)) {
      if (j.state.state !== 'in') continue;
      const v = j.vault();
      out.version = Math.max(out.version ?? 0, v.version ?? 1);
      for (const [collection, records] of Object.entries(v)) if (collection !== 'version' && records && typeof records === 'object') out[collection] = { ...out[collection], ...(records as Record<string, unknown>) };
    }
    return out as VaultFile;
  }

  owed(accountId: string): TableChange[] {
    return this.online(accountId) ? this.of(accountId).flatMap((j) => j.owed()) : this.local.owed(accountId);
  }

  /** The campaign online an intent is for: by its campaign (or its changes'), else the GM's first. */
  private campaignFor(intent: TableIntent): Joined | null {
    if (intent.type === 'act') return null;
    const list = this.of(intent.ownerId).filter((j) => j.state.state === 'in');
    const world = 'worldId' in intent ? intent.worldId : intent.type === 'changes' ? intent.changes.map((c) => (c.record as { worldId?: unknown } | null)?.worldId).find((w) => typeof w === 'string') : undefined;
    return list.find((j) => j.worldId === world) ?? list[0] ?? null;
  }

  intend(intent: TableIntent): boolean {
    if (intent.type === 'act' || !this.online(intent.ownerId)) return false;
    this.campaignFor(intent)?.intend(intent);
    return true;
  }

  asGm(ownerId: string, worldId: string): boolean {
    return this.online(ownerId) && this.of(ownerId).some((j) => j.worldId === worldId && j.state.state === 'in' && (j.asGm?.() ?? false));
  }

  leaveOnline(ownerId: string, worldId: string): void {
    for (const j of this.of(ownerId)) if (j.worldId === worldId) j.leave();
  }

  deliver(view: RecordsView): void {
    // (Records are never written into a GM online: the GM's computer is sent the same changes, to judge.)
    if (this.online(view.to)) return void this.intend(tableMessage({ type: 'changes', from: '', ownerId: view.to, changes: view.changes }));
    this.local.deliver(view);
  }
}
