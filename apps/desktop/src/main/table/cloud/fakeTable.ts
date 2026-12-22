/**
 * fakeTable.ts — a table online in memory, for the tests: a GM's computer and
 * a player's (fake.ts's computers, each its own FakeNet: they share nothing on
 * this computer), between them only a cloud in memory (fakeServer.ts). The
 * GM's runs a TableHost on its campaign, the player's joins with an invite
 * link and reaches the campaign through CloudTransport, as main/table/online.ts
 * puts them together in the app.
 */
import { makeAccount, type Account } from '../../../shared/cloud/seal';
import { applyChanges, type TableAccount, type VaultFile } from '../transport';
import { FakeNet, type FakeComputer } from '../fake';
import { FakeTableCloud } from './fakeServer';
import { TableGuest, type GuestState } from './guest';
import { TableHost, type HostState } from './host';
import { CloudTransport } from './transport';

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export type CloudTable = {
  cloud: FakeTableCloud;
  gm: FakeComputer;
  player: FakeComputer;
  host: TableHost;
  guest: TableGuest;
  gmAccount: Account;
  playerAccount: Account;
  /** What each computer kept, as it last wrote it. */
  kept: { host: HostState | null; guest: GuestState | null };
  /** Everything said has been taken in, on both sides. */
  settle(): Promise<void>;
  close(): void;
};

/**
 * A GM (`gmUser` online; `gmLocal` on their computer) with a campaign (`worldId`) online, and a player (`playerUser`
 * online, `playerLocal` on theirs) who joined it with an invite link and was let in.
 */
export async function cloudTable(o: { gm: TableAccount; player: TableAccount; gmVault: VaultFile; playerVault: VaultFile; worldId: string; gmUser?: string; playerUser?: string; admit?: boolean }): Promise<CloudTable> {
  const cloud = new FakeTableCloud();
  const gmUser = o.gmUser ?? o.gm.id;
  const playerUser = o.playerUser ?? o.player.id;
  const [{ account: gmAccount }, { account: playerAccount }] = await Promise.all([makeAccount(gmUser), makeAccount(playerUser)]);
  const kept: CloudTable['kept'] = { host: null, guest: null };
  const gm = new FakeNet().add(o.gm, o.gmVault);
  const guests: TableGuest[] = [];
  const player = new FakeNet().add(o.player, o.playerVault, (t) => new CloudTransport(t, () => guests));
  const host = await TableHost.start(
    {
      server: cloud.as(gmUser),
      account: gmAccount,
      name: o.gm.name,
      local: o.gm.id,
      vault: () => copy(gm.vault),
      mine: (changes) => void applyChanges(gm.vault, copy(changes)),
      keep: (s) => (kept.host = s && copy(s)),
    },
    o.worldId,
  );
  gm.listeners.push((changes) => host.changed(changes));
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
      },
    },
    link,
  );
  guests.push(guest);
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await host.settle();
      await guest.pull().catch(() => {});
      await guest.settle();
    }
  };
  if (o.admit !== false) {
    await host.upkeep();
    await guest.check();
    await settle();
  }
  return { cloud, gm, player, host, guest, gmAccount, playerAccount, kept, settle, close: () => (host.close(), guest.close()) };
}
