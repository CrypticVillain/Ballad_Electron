/**
 * fake.ts — a table in memory, for the tests (table.test.ts): computers,
 * each with its accounts' vaults and its own side of the table, reaching each
 * other only through a FakeTransport, the way a cloud would carry them. A
 * computer can go offline: what's delivered to it waits (owed) until it's
 * back, as a vault file that couldn't be written does on one computer.
 */
import type { TableChange, TablePlaying } from '../../shared/ipc';
import { isTableMessage, type RecordsView } from '../../shared/table/protocol';
import { TableSide } from './side';
import { applyChanges, type TableAccount, type TableTransport, type VaultFile } from './transport';

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** One computer at the table: one account open, its vault, its windows. */
export class FakeComputer {
  readonly vaults = new Map<string, VaultFile>();
  /** What reached its Play window, batch by batch. */
  readonly window: TableChange[][] = [];
  /** The campaign its Play window shows, or null. */
  playing: TablePlaying = null;
  online = true;
  readonly side: TableSide;
  /** Who's told of what changed in the open account's own vault (online: the GM's computer publishes it, cloud/host.ts). */
  readonly listeners: ((changes: TableChange[]) => void)[] = [];

  constructor(
    readonly net: FakeNet,
    readonly me: TableAccount,
    vault: VaultFile,
    /** The transport it goes through (a cloud's, around this one: cloud/transport.ts). */
    wrap: (transport: TableTransport) => TableTransport = (t) => t,
  ) {
    this.vaults.set(me.id, copy(vault));
    this.side = new TableSide(wrap(new FakeTransport(net)), {
      me: () => this.me.id,
      // The main window saves them.
      mine: (changes) => {
        applyChanges(this.vaults.get(this.me.id)!, copy(changes));
        for (const l of this.listeners) l(copy(changes));
      },
      show: (changes) => this.playing && this.window.push(copy(changes)),
      playing: () => this.playing,
      closePlay: () => (this.playing = null),
      now: () => net.now,
    });
  }

  /** The open account's records as stored. */
  get vault(): VaultFile {
    return this.vaults.get(this.me.id)!;
  }

  /** What its main window does with its own changes: saves them, then relays them (main/table.ts relay). */
  saved(changes: TableChange[]) {
    applyChanges(this.vault, copy(changes));
    for (const l of this.listeners) l(copy(changes));
    this.side.relay(changes);
  }
}

/** The computers and what's between them. */
export class FakeNet {
  readonly computers: FakeComputer[] = [];
  /** Deliveries waiting for a computer that's offline, by account. */
  readonly pending = new Map<string, TableChange[]>();
  /** Every message carried, as it went (JSON: what a network would carry). */
  readonly carried: string[] = [];
  now = '2026-12-22T12:00:00.000Z';

  /** A computer with one account open. */
  add(me: TableAccount, vault: VaultFile = { version: 1 }, wrap?: (transport: TableTransport) => TableTransport): FakeComputer {
    const computer = new FakeComputer(this, me, vault, wrap);
    this.computers.push(computer);
    return computer;
  }

  holder(accountId: string): FakeComputer | undefined {
    return this.computers.find((c) => c.vaults.has(accountId) || c.me.id === accountId);
  }

  /** A computer back online: what waited for its accounts delivered, in order. */
  connect(computer: FakeComputer) {
    computer.online = true;
    for (const [id, changes] of [...this.pending]) {
      if (this.holder(id) !== computer) continue;
      this.pending.delete(id);
      this.write(id, changes);
    }
  }

  write(accountId: string, changes: TableChange[], version?: number) {
    const computer = this.holder(accountId);
    if (!computer) return;
    if (!computer.online) {
      this.pending.set(accountId, [...(this.pending.get(accountId) ?? []), ...copy(changes)]);
      return;
    }
    const vault = computer.vaults.get(accountId) ?? (version ? { version } : null);
    if (!vault) return;
    applyChanges(vault, copy(changes));
    computer.vaults.set(accountId, vault);
  }
}

/** A computer's way to the others: everything goes as JSON, and is checked as it arrives. */
export class FakeTransport implements TableTransport {
  constructor(private readonly net: FakeNet) {}

  accounts(): TableAccount[] {
    return this.net.computers.map((c) => c.me);
  }

  read(accountId: string): VaultFile | null {
    const vault = this.net.holder(accountId)?.vaults.get(accountId);
    return vault ? copy(vault) : null;
  }

  owed(accountId: string): TableChange[] {
    return copy(this.net.pending.get(accountId) ?? []);
  }

  deliver(view: RecordsView) {
    const wire = JSON.stringify(view);
    this.net.carried.push(wire);
    const message: unknown = JSON.parse(wire);
    if (!isTableMessage(message) || message.type !== 'records') throw new Error(`Not a records view: ${wire}`);
    this.net.write(message.to, message.changes, message.version);
  }
}
