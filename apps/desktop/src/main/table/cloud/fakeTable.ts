/**
 * fakeTable.ts — a table online in memory, for the tests: a GM's computer and
 * a player's (fake.ts's computers, each its own FakeNet: they share nothing on
 * this computer), between them only a cloud in memory (fakeServer.ts). The
 * GM's runs a TableHost on its campaign, the player's joins with an invite
 * link and reaches the campaign through CloudTransport, as main/table/online.ts
 * puts them together in the app: what the player's side sends goes to the
 * GM's computer as intents, what the GM's computer takes shows in the GM's
 * Play window, and the player's own character is mirrored into their vault
 * from what the GM's computer publishes.
 */
import { makeAccount, type Account } from '../../../shared/cloud/seal';
import { applyChanges, type TableAccount, type VaultFile } from '../transport';
import { FakeNet, type FakeComputer } from '../fake';
import { FakeTableCloud } from './fakeServer';
import { TableGuest, type GuestState } from './guest';
import { TableHost, type HostDeps, type HostState } from './host';
import type { TableChange } from '../../../shared/ipc';
import { CloudTransport } from './transport';
import type { FileStore } from './files';

/**
 * Files on the computers (phase 4): the GM's own (by name), the Library's (by a hash of their bytes), and what a
 * player's keeps (by "<kind>/<name>"). Phase 6: the player's own pictures (by name), which of the GM's maps came from
 * a catalog address (name → address), and what an address gives (address → bytes; not there: it fails).
 */
export type TableMedia = { gm: Map<string, Uint8Array>; library?: Map<string, string>; player: Map<string, Uint8Array>; /** (How the GM's computer reads one, if not at once from `gm`.) */ read?: (name: string) => Promise<Uint8Array | undefined>; own?: Map<string, Uint8Array>; catalog?: Map<string, string>; web?: Map<string, Uint8Array> };

/** A player's computer's files, in memory (`web`: what catalog addresses give it; none: it can't fetch from one). */
export const memoryStore = (files: Map<string, Uint8Array>, library: (lib: string) => boolean = () => true, web?: Map<string, Uint8Array>): FileStore => ({
  has: async (kind, name) => files.has(`${kind}/${name}`),
  write: async (kind, name, bytes) => void files.set(`${kind}/${name}`, new Uint8Array(bytes)),
  clear: async () => files.clear(),
  library: async (lib) => library(lib),
  list: async () => [...files.keys()].map((k) => ({ kind: k.split('/')[0] as 'maps' | 'music', name: k.split('/')[1]! })),
  remove: async (kind, name) => void files.delete(`${kind}/${name}`),
  ...(web ? { catalog: async (url: string) => web.get(url) ?? null } : {}),
});

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export type CloudTable = {
  cloud: FakeTableCloud;
  gm: FakeComputer;
  player: FakeComputer;
  host: TableHost;
  guest: TableGuest;
  /** The GM's Ballad closes (the table stays: players see what was published), and opens again, from what it kept. */
  gmAway(): void;
  gmBack(): Promise<void>;
  gmAccount: Account;
  playerAccount: Account;
  /** What the GM's computer said to the GM (a change the table didn't take, no room left). */
  notes: string[];
  /** What each computer kept, as it last wrote it. */
  kept: { host: HostState | null; guest: GuestState | null };
  /** Everything said has been taken in, on both sides. */
  settle(): Promise<void>;
  close(): void;
  /** What a TableHost on the GM's computer is made with (phase 6: a second one of theirs, with a vault of its own). */
  hostDeps(vault: () => VaultFile, keep: (s: HostState | null) => void, mine?: (changes: TableChange[]) => void): HostDeps;
};

/**
 * A GM (`gmUser` online; `gmLocal` on their computer) with a campaign (`worldId`) online, and a player (`playerUser`
 * online, `playerLocal` on theirs) who joined it with an invite link and was let in.
 */
export async function cloudTable(o: { gm: TableAccount; player: TableAccount; gmVault: VaultFile; playerVault: VaultFile; worldId: string; gmUser?: string; playerUser?: string; admit?: boolean; media?: TableMedia; now?: () => number; /** Both Play windows are on the table (it's being played: phase 11), whatever the computers' own say. */ playing?: boolean | (() => boolean) }): Promise<CloudTable> {
  const cloud = new FakeTableCloud();
  const gmUser = o.gmUser ?? o.gm.id;
  const playerUser = o.playerUser ?? o.player.id;
  const [{ account: gmAccount }, { account: playerAccount }] = await Promise.all([makeAccount(gmUser), makeAccount(playerUser)]);
  const kept: CloudTable['kept'] = { host: null, guest: null };
  const played = () => (typeof o.playing === 'function' ? o.playing() : o.playing);
  const notes: string[] = [];
  const gm = new FakeNet().add(o.gm, o.gmVault);
  const guests: TableGuest[] = [];
  const player = new FakeNet().add(o.player, o.playerVault, (t) => new CloudTransport(t, () => guests));
  const depsFor = (vault: () => VaultFile, keep: (s: HostState | null) => void, mine: (changes: TableChange[]) => void = () => {}): HostDeps => ({
    server: cloud.as(gmUser),
    account: gmAccount,
    name: o.gm.name,
    local: o.gm.id,
    vault: () => copy(vault()),
    mine,
    keep,
    ...(o.media
      ? {
          media: {
            read: async (_kind: string, name: string) => (o.media!.read ? await o.media!.read(name) : o.media!.gm.get(name)) ?? null,
            library: async () => o.media!.library ?? new Map<string, string>(),
            has: async (_kind: string, name: string) => o.media!.gm.has(name),
            write: async (_kind: string, name: string, bytes: Uint8Array) => void o.media!.gm.set(name, new Uint8Array(bytes)),
            catalog: async (name: string) => o.media!.catalog?.get(name) ?? null,
          },
        }
      : {}),
    ...(o.now ? { now: o.now } : {}),
  });
  const hostDeps = {
    ...depsFor(
      () => gm.vault,
      (s: HostState | null) => (kept.host = s && copy(s)),
      (changes: TableChange[]) => void applyChanges(gm.vault, copy(changes)),
    ),
    show: (changes: TableChange[]) => void (gm.playing?.ownerId === o.gm.id && gm.window.push(copy(changes))),
    note: (text: string) => void notes.push(text),
    watching: () => played() ?? gm.playing?.worldId === o.worldId,
  };
  let host = await TableHost.start(hostDeps, o.worldId);
  let hostOn = true;
  gm.listeners.push((changes) => hostOn && host.changed(changes));
  const link = await host.invite(String(o.gmVault.worlds?.[o.worldId]?.name ?? 'A Campaign'));
  const guest = await TableGuest.join(
    {
      server: cloud.as(playerUser),
      account: playerAccount,
      name: o.player.name,
      local: o.player.id,
      keep: (s) => (kept.guest = s && copy(s)),
      show: (changes) => {
        if (player.playing?.ownerId === gmUser) player.window.push(copy(changes));
        // (The player's own character, as the GM's computer has it: theirs here too, the newer winning.)
        player.side.mirror(gmUser, changes);
      },
      watching: () => played() ?? player.playing?.ownerId === gmUser,
      ...(o.media ? { store: memoryStore(o.media.player, undefined, o.media.web), ownMedia: { read: async (_kind: string, name: string) => o.media!.own?.get(name) ?? null } } : {}),
      ...(o.now ? { now: o.now } : {}),
    },
    link,
  );
  guests.push(guest);
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      if (hostOn) await host.settle();
      await guest.pull().catch(() => {});
      await guest.settle();
      await guest.files?.settle();
    }
  };
  if (o.admit !== false) {
    await host.upkeep();
    await guest.check();
    await settle();
  }
  const table: CloudTable = {
    cloud,
    gm,
    player,
    host,
    guest,
    gmAccount,
    playerAccount,
    notes,
    kept,
    settle,
    gmAway: () => {
      hostOn = false;
      host.close();
    },
    gmBack: async () => {
      host = await TableHost.resume(hostDeps, copy(kept.host!));
      table.host = host;
      hostOn = true;
      await settle();
    },
    close: () => (host.close(), guest.close()),
    hostDeps: depsFor,
  };
  return table;
}
