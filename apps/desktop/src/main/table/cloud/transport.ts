/**
 * transport.ts — the table's transport with campaigns online (phase 0's seam,
 * table/transport.ts): every account on this computer is reached as before
 * (the one-computer table's transport, unchanged), and a campaign online that
 * this account has joined is reached through what its GM's computer published
 * (guest.ts). The GM's computer is an account like any other here: its
 * Monospace id, its name, and a vault holding only what this player may see.
 *
 * Read-only for now (phase 2): nothing is delivered to a GM online. A
 * player's changes are intents in phase 3, sent live to the GM's computer,
 * which judges them with the same referee.
 */
import type { TableChange } from '../../../shared/ipc';
import type { RecordsView } from '../../../shared/table/protocol';
import type { TableAccount, TableTransport, VaultFile } from '../transport';

/** A campaign online as the transport needs it (guest.ts). */
export type Joined = { gm: { user: string; name: string }; vault(): VaultFile; state: { state: string } };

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
    return this.online(accountId) ? [] : this.local.owed(accountId);
  }

  deliver(view: RecordsView): void {
    // (Online, a player changes nothing yet: phase 3 sends their intents to the GM's computer instead.)
    if (this.online(view.to)) return;
    this.local.deliver(view);
  }
}
