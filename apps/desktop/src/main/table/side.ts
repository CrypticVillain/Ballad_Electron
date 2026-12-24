/**
 * side.ts — the open account's side of Play's table: what main/table.ts
 * does, without Electron. It turns what the windows ask for into the
 * protocol's intents (shared/table/protocol.ts), has the referee
 * (referee.ts) judge them, and routes what comes back: records into the open
 * account's own vault through its main window (`hooks.mine`), into another
 * account's through the transport, corrections to Play's window
 * (`hooks.show`). Every other account is reached through the transport only,
 * so the tests run it between two computers in memory (fake.ts).
 *
 * On one computer the referee runs here, on whichever account is open; on a
 * shared table it runs on the GM's computer, and a player's side sends it
 * the same intents (the transport's `intend`, phase 3): Play's window shows
 * its own change at once, and the GM's computer's verdict corrects it if it
 * isn't taken as sent. What this side can work out at once without the GM's
 * computer (a player's own character, mirrored into their vault; which of
 * their characters leave with them), it does, as on one computer.
 */
import type { TableCampaign, TableChange, TableInvite, TablePlaying } from '../../shared/ipc';
import { tableMessage } from '../../shared/table/protocol';
import { answered, campaignsFor, campaignView, GM_ONLY, inviteCountsFor, invitesFor, judge, leftCampaign, leftSheet, mirrorTargets, type Sheet } from './referee';
import type { TableTransport, VaultFile } from './transport';

/** What the side needs of this computer's windows. */
export type SideHooks = {
  /** The open account. */
  me(): string;
  /** Changes into the open account's own vault (its main window saves them). */
  mine(changes: TableChange[]): void;
  /** Changes to Play's window, if it's open. */
  show(changes: TableChange[]): void;
  /** The campaign Play's window was opened on, or null. */
  playing(): TablePlaying;
  /** Closes Play's window. */
  closePlay(): void;
  /** The time, for what's changed (tests set it). */
  now?(): string;
};

export class TableSide {
  /** Which account runs a campaign (whose vault it's in), remembered once found. */
  private readonly owners = new Map<string, string>();

  constructor(
    readonly transport: TableTransport,
    private readonly hooks: SideHooks,
  ) {}

  private me = () => this.hooks.me();
  private now = () => this.hooks.now?.() ?? new Date().toISOString();
  private read = (accountId: string): VaultFile | null => this.transport.read(accountId);

  /** Changes into an account's vault: the open account's through its main window, another's through the transport (a GM online: sent to their computer, to judge). */
  private deliver(to: string, changes: TableChange[], version?: number) {
    if (!changes.length) return;
    if (to === this.me()) this.hooks.mine(changes);
    else if (this.transport.intend?.(tableMessage({ type: 'changes', from: this.me(), ownerId: to, changes }))) return;
    else this.transport.deliver(tableMessage({ type: 'records', to, changes, ...(version !== undefined ? { version } : {}) }));
  }

  /** The campaigns the open account can play: its own (it's their GM), then the ones it's a member of. */
  campaigns(): TableCampaign[] {
    return campaignsFor(this.transport.accounts(), this.read, this.me());
  }

  /** A campaign's records, as the open account may see them (JSON), or null. */
  load(ownerId: string, worldId: string): string | null {
    // (A Co-GM at a campaign online sees it as its GM does.)
    const view = campaignView(this.read(ownerId), ownerId, worldId, this.transport.asGm?.(ownerId, worldId) ? ownerId : this.me());
    return view ? JSON.stringify(view.records) : null;
  }

  /** Play's window's changes to a campaign: a player's judged by the referee (what was refused goes back to their window), then into the campaign. */
  send(ownerId: string, sent: TableChange[]) {
    const me = this.me();
    let changes = sent;
    // A GM online: their computer judges it (its verdict corrects Play's window); a character of this player's is theirs here at once.
    if (ownerId !== me && this.transport.intend?.(tableMessage({ type: 'changes', from: me, ownerId, changes: sent }))) return this.mirror(ownerId, sent);
    if (ownerId !== me) {
      const verdict = judge(tableMessage({ type: 'changes', from: me, ownerId, changes: sent }), this.read(ownerId), this.transport.owed(ownerId));
      for (const correction of verdict.corrections) this.hooks.show(correction.changes);
      changes = verdict.taken;
    }
    if (!changes.length) return;
    this.deliver(ownerId, changes);
    this.mirror(ownerId, changes);
  }

  /** The main window's changes: on to Play's window (the open account's campaign: everything; another's: their own sheets there), and sheets mirrored. */
  relay(changes: TableChange[]) {
    const playing = this.hooks.playing();
    if (playing) {
      const shown = playing.ownerId === this.me() ? changes.filter((c) => !GM_ONLY.has(c.collection)) : changes.filter((c) => c.collection === 'pcs' && (c.record as Sheet | null)?.worldId === playing.worldId);
      if (shown.length) this.hooks.show(shown);
    }
    this.mirror(this.me(), changes);
  }

  /** Which account runs a campaign. */
  private campaignOwner(worldId: string): string | null {
    const known = this.owners.get(worldId);
    if (known && this.read(known)?.worlds?.[worldId]) return known;
    for (const account of this.transport.accounts()) {
      if (this.read(account.id)?.worlds?.[worldId]) {
        this.owners.set(worldId, account.id);
        return account.id;
      }
    }
    return null;
  }

  /** Sheets changed in one account's vault, mirrored into the other's (referee mirrorTargets). */
  mirror(from: string, changes: TableChange[]) {
    const out = mirrorTargets(this.read, (worldId) => this.campaignOwner(worldId), from, changes, (gm) => this.transport.online?.(gm) ?? false);
    if (!out.size) return;
    const version = this.read(from)?.version;
    const playing = this.hooks.playing();
    for (const [to, list] of out) {
      this.deliver(to, list, version);
      // The player's own Play window, on the GM's campaign: the GM's copy changed, so it shows the change.
      if (to !== this.me() && to === playing?.ownerId) {
        const shown = list.filter((c) => (c.record as Sheet).worldId === playing.worldId);
        if (shown.length) this.hooks.show(shown);
      }
    }
  }

  /**
   * A character of the open account's brought to a campaign another account runs (phase 5: as it joins a campaign
   * online, or later): into the campaign, played by this account, and so (mirrored) into the GM's party. Only one of
   * theirs (`mine`) that's in no campaign (one at a time), into one they're a player in. 'wait': they aren't its
   * player yet (a newcomer the GM's computer hasn't let in); 'no': it can't be (not theirs, gone, in a campaign).
   */
  bring(pcId: string, ownerId: string, worldId: string): 'done' | 'wait' | 'no' {
    const me = this.me();
    const pc = (this.read(me)?.pcs as Record<string, Sheet> | undefined)?.[pcId];
    if (!pc || !pc.mine || pc.deletedAt || pc.worldId) return 'no';
    if (ownerId === me) return 'no';
    const world = this.read(ownerId)?.worlds?.[worldId];
    if (!world?.tabletop?.members?.some((m) => m.accountId === me)) return 'wait';
    const at = this.now();
    const change: TableChange = { collection: 'pcs', id: pcId, record: { ...pc, worldId, ownerAccountId: me, updatedAt: at } };
    this.hooks.mine([change]);
    this.mirror(me, [change]);
    return 'done';
  }

  /** Records put into another account's vault (made for it: the demo game's players' characters). */
  seed(accountId: string, changes: TableChange[]) {
    if (accountId === this.me()) return;
    this.transport.deliver(tableMessage({ type: 'records', to: accountId, changes, version: this.read(this.me())?.version }));
  }

  /** A character of the open account's leaves a campaign another account runs: the GM's party copy goes to their Trash. */
  leave(pcId: string, worldId: string) {
    const me = this.me();
    const gm = this.campaignOwner(worldId);
    if (!gm || gm === me) return;
    const intent = tableMessage({ type: 'leaveSheet', from: me, ownerId: gm, worldId, pcId, at: this.now() });
    const gone = leftSheet(intent, this.read(gm));
    if (!gone) return;
    // (A GM online: their computer takes the character out, as it judges.)
    if (!this.transport.intend?.(intent)) this.deliver(gm, gone);
    // The player's own Play window, on that campaign (the GM's): the character goes from the table there too.
    const playing = this.hooks.playing();
    if (playing?.ownerId === gm && playing.worldId === worldId) this.hooks.show(gone);
  }

  /** The campaigns the open account is invited to, not yet answered. */
  invites(): TableInvite[] {
    return invitesFor(this.transport.accounts(), this.read, this.me());
  }

  /** How many unanswered invites each account has, by account id. */
  inviteCounts(): Record<string, number> {
    return inviteCountsFor(this.transport.accounts(), this.read);
  }

  /** Joins a campaign the open account is invited to, or declines: false if there's no such invite. */
  answer(ownerId: string, worldId: string, accept: boolean): boolean {
    const me = this.me();
    const email = this.transport.accounts().find((a) => a.id === me)?.email.trim().toLowerCase() ?? '';
    const changes = answered(tableMessage({ type: 'answer', from: me, email, ownerId, worldId, accept, at: this.now() }), this.read(ownerId));
    if (!changes) return false;
    this.deliver(ownerId, changes);
    return true;
  }

  /** The open account leaves a campaign another runs (its characters there out of the party); Play's window on it closes. The characters that left. */
  leaveCampaign(ownerId: string, worldId: string): string[] {
    const intent = tableMessage({ type: 'leaveCampaign', from: this.me(), ownerId, worldId, at: this.now() });
    const left = leftCampaign(intent, this.read(ownerId));
    if (!left) return [];
    // A GM online: their computer takes this player out (and their characters with them), then this one leaves the table.
    if (this.transport.intend?.(intent)) this.transport.leaveOnline?.(ownerId, worldId);
    else this.deliver(ownerId, left.changes);
    const playing = this.hooks.playing();
    if (playing?.ownerId === ownerId && playing.worldId === worldId) this.hooks.closePlay();
    return left.sheets;
  }
}
