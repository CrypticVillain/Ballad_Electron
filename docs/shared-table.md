# A shared table: the plan

December 2026. Decided: the suite's cloud, end-to-end encrypted, the GM's computer as the referee, per-player views (decisions 1-4). Open: room and cost (5). Phase 0 (the seam) and phase 1 (signing in, the schema drafted) are done.

Today everyone at a Ballad table sits at one computer and switches accounts: `apps/desktop/src/main/table.ts` stands in for a server, and Play's window is already its client (it loads a campaign from it and sends its changes back, record by record). This plan moves that server off the computer, so the GM and each player play from their own, anywhere.

## What it should feel like

- The GM opens Play on their computer; players open Ballad on theirs, see the campaign on Play's Home, and are at the table: the started or shown scene, their tokens, the chat, the dice, the music, as today.
- Everything a player can't see today stays unseen, by construction: hidden tokens, GM-only rolls and whispers, the GM's notes and boards never reach a player's computer, not even sealed.
- Between sessions a player still has their character, their journal, what was shared with them, and the last scene they saw; their own sheet changes sync to the GM when the GM is next online.
- Play by hand works exactly as now (the user's rule: automation is never forced). Nothing about the table's rules changes; only where the server runs.
- The one-computer table stays, for testing, the demo game and playing in one room on one screen.

## Decisions

1. **Where it runs. Recommended: the suite's cloud.** The suite already has one account (Google or an emailed code) and one Supabase project that Overture, Nocturne and Libretto sign in to (`Monospace-Suite_Electron/supabase`). Ballad joins it with a schema of its own (`ballad`). Players can be anywhere, nobody opens ports, and Libretto's sharing (links, roles, taking somebody out) and live channels are prior art to copy.
   Alternative: the GM's computer hosts on the local network. No server, but only for players in the same house or behind a port forward, and it needs its own discovery and security. Possible later as a second transport behind the same seam (phase 0).
2. **Who can read it. Recommended: end-to-end encrypted, as Libretto and Nocturne are.** The server passes and stores sealed bytes and never reads a map, a token or a chat line. It costs: nothing searchable server-side, and new players join only once the GM's computer has let them in (as Libretto's newcomers wait for the owner).
3. **Who is the referee. Recommended: the GM's computer.** It already is (`main/table.ts`, `main/tableAccess.ts`, `shared/walls.ts`: what a player may change, what a player may see). Players send *intents* ("move my token here", "open this door", "roll this"); the GM's computer checks them with the same code, applies them to the campaign it holds, and sends each player only what they may see. A player's window shows its own move at once and is corrected if it's refused, as today (`allowed()` sends back what was refused). Consequence: live play needs the GM's computer running, which a session does anyway; without it players see the last state and can change only their own sheets.
4. **What a player receives. Recommended: per-player views, sealed to them.** A key everyone at the table shares would let every player open everything stored with it, hidden tokens included. So the GM's computer seals: the table's public view once, with the table's key; whispers, a player's own hidden rolls and anything shown to one player alone, to that player (Libretto's per-account key pairs). GM-only records are never sent at all.
5. **Room and cost. To decide.** Maps and music are files (a map is often 2-10 MB, a track 3-8 MB). Libretto allows 10 GB of sealed files per account. The Library's bundled maps and free music needn't be uploaded (every copy of Ballad has them); a GM's own uploads do. Supabase plan limits (storage, egress, Realtime connections and messages) decide what a table of six can do; check the project's plan before phase 3.
6. **Later, not now:** a co-GM; players in a browser with no install (Libretto's link-for-anyone shows it's possible, read-only); voice and video (tables use Discord).

## How it's built

```
Play window (unchanged)  ──IPC──  main/table.ts (the referee's rules, unchanged)
                                        │
                                  TableTransport
                           ┌────────────┴────────────┐
                    LocalTransport               CloudTransport
              (today: other accounts'        (suite account, ballad schema,
               vault files on this PC)        sealed records + live channel)
```

- **The seam (phase 0).** Everything `main/table.ts` does that reaches another account (reading its vault, writing to it, `seed`, `mirrorSheets`, invites) goes through one `TableTransport` interface. Today's behavior becomes `LocalTransport`, unchanged, with every test still passing. The messages between the GM's side and a player's side are named and typed (intents in, views out), not "a record changed".
- **Records and the live channel.** Two paths, as in Libretto:
  - *Live*, during a session: Supabase Realtime broadcast on a private channel per campaign table (`ballad-table:<campaign space>`), every message sealed and signed in the main process (copy Libretto's `seal.ts`, `roster.ts`, `live.ts` patterns: who's who from the GM's signed roster, counters against replay, size and rate caps). Token moves, rolls, chat, pings, doors, effects, music start and stop, turn order.
  - *Durable*, for catching up and between sessions: sealed records in the `ballad` schema, per audience (the table's view, each player's own), versioned, so a player who connects late gets the current state from the GM's computer, or the last published state if the GM is offline.
- **Ordering.** The GM's computer numbers everything it sends; a player applies in order and asks for what's missing. No merging during play: the referee's version wins, which is what the table expects.
- **Characters.** A player's character lives in their own vault, as now. Their computers sync it through their account (as Nocturne syncs records); the GM's party copy is mirrored as `mirrorSheets` does today, through the transport, newer wins.
- **Media.** A map or track a GM uploaded is sealed once with the table's key and stored as a file; players fetch it the first time a scene needs it and keep it beside their vault. Library maps and music are referenced by their id and never uploaded.
- **Music in time.** Tracks already start from a wall-clock time; across computers that clock is the server's (the offset measured when connecting), so everyone hears the same moment.
- **Accounts.** Today's accounts are local profiles. Signing in links one to a suite account; test players and the demo game stay local profiles on the one-computer table. Invites by email become an invite link (and the email, for an account that already exists), joined from Play's Home, let in by the GM's computer as Libretto's owner lets newcomers in.

## What isn't trusted

Everything from the channel and from storage is checked before use, as Libretto does (`shared/cloud/check.ts`): shapes, sizes, ids, and that the sender is who the roster says, at the role it says. A player's intent is checked by the GM's computer against the campaign it holds, never taken as a record. A message from a player that isn't theirs to send (another's token, a GM-only field) is dropped and the player is sent the truth, as `allowed()` does today. The server can delay or withhold messages; it can't forge, read or reorder them unseen.

## Phases

0. **The seam. Done (December 2026).** `TableTransport`, `LocalTransport`, typed intents and views; no behavior change; all tests pass. Small, and worth doing first even if the rest waits.
   - Where it is: `main/table.ts` keeps Play's window and the IPC's entry points; `main/table/side.ts` is the open account's side (it makes intents, has the referee judge them, routes the views back); `main/table/referee.ts` is the GM's side, pure (`judge`, `campaignView`, `mirrorTargets`, invites, leaving); `main/table/transport.ts` is `TableTransport` (`accounts`, `read`, `owed`, `deliver`); `main/table/local.ts` is `LocalTransport`; `shared/table/protocol.ts` the messages (`v: 1`; intents `changes`, `act`, `answer`, `leaveCampaign`, `leaveSheet`; views `campaign`, `records`, `corrections`).
   - Decided: the transport is storage-shaped for now (read another account's records, deliver a `records` view into its vault), because on one computer the referee runs on whichever account is open and reads the GM's vault itself. In phase 2-3 a player's side sends its intent instead and the GM's computer calls the same referee functions; `read` of the GM's campaign becomes the published view. The referee takes a timestamp in each intent (`at`) instead of reading the clock, so it judges the same anywhere.
   - Decided: scene changes and chat entries stay record changes inside a `changes` intent (the referee narrows each by collection: `changeKind`), so one batch from a window is judged and delivered as one, as today.
   - `act` (a Tabletop sheet's roll, to Play's window) never leaves the computer today: it's typed, not carried; online it's still local, and the Play window turns it into a chat entry that is.
   - The contract: `main/table/table.test.ts` runs `TableSide` between two computers in memory (`main/table/fake.ts`: a GM's and a player's, separate vaults, every delivery carried as JSON and checked by `isTableMessage`, a computer able to go offline). A cloud transport must pass it.
1. **Signing in. Done (December 2026).** The suite account in Ballad (Nocturne's and Libretto's sign-in, copied), local profiles linked to it; the `ballad` migration and its security tests (now the suite's `0038`, run by its `npm run test:db`).
   - Where it is: `src/main/cloud/` (`account.ts`: Google or a code by email, the account key, the recovery key and the two key pairs, as Libretto's `main/cloud/account.ts`; `deletion.ts`: Delete Monospace Account, as Nocturne's `accountDeletionRequest.ts`; `identity.ts`: who's signed in and which local account it's linked to; `config.ts`, `project.ts`, `callback.ts`, `memoryStore.ts`, `failure.ts`, `ask.ts`), `src/shared/cloud/seal.ts` (Libretto's, bound to Ballad's name), `src/shared/cloud/status.ts` (what the page is told), `window.api.cloud`, and the page's part in `components/dialogs/MonospaceAccount.tsx` (Account Settings) and the account menu. Each copied file says where it came from; their tests came with them.
   - Decided: one Monospace account on a computer, linked to one local account. Signing in from a local account's Account Settings links it; signing out of the Monospace account unlinks it; another local account can't sign in meanwhile, and is told which one is linked. Test players, the demo game and the one-computer table stay local profiles, unlinked. Linking changes nothing else: nothing is synced in this phase.
   - Decided: every Ballad account has both key pairs from the start (Libretto's way for accounts made before signing keys isn't needed). The account's key is Ballad's own (`ballad.accounts`), as Libretto's is Libretto's: one recovery key per app, as the suite has today.
   - The schema (the suite's `supabase/migrations/0038_ballad_shared_table.sql`): `accounts`; `spaces` (a campaign's table: its GM, the key in use); `members` (GM or player; a player who joins by an invite **waits** until the GM's computer lets them in, `admit`, with their copy of the key); `space_keys`; `invites` (token hashes only, and who's inviting sealed with the link's secret: no key of the table's); `records` per audience (`table`, or one player's id; never the GM's alone), sealed, versioned, written only by the GM's computer (`put_records`), read by `pull_records` or the table with Row Level Security; Realtime's private channel `ballad-table:<space>`, heard and spoken on only by the people let in. Its security tests: the suite's `supabase/tests/ballad_security.test.sql` (111, passing, December 2026).
   - Left for phase 2: the newcomer's side of waiting (they poll; the table's channel isn't theirs until they're let in), the roster the GM signs (Libretto's `roster.ts`), and checking what comes in (Libretto's `shared/cloud/check.ts`); `spaceKeys.ts` comes with the first table key.
2. **A campaign online, read-only.** The GM publishes the table's view; a player on another computer joins by link and sees the shown scene, handouts and chat, live.
3. **Playing.** Player intents (move, roll, chat, doors, effects, macros, sheet actions), the GM's checks, corrections, reconnecting and catching up, the music clock.
4. **Maps and music** shared as sealed files, with room limits shown.
5. **Characters across computers.** Synced through the player's account, mirrored to the GM.
6. **Hardening and going live.** Rate and size caps tuned, many players, slow connections, a GM who drops mid-session; a "Going live" checklist like Libretto's (migration pushed when you say so, the sign-in email's rule for Ballad, environment keys in release builds).

## Testing

- An in-memory fake server for unit tests (Libretto's `fakeServer.ts` pattern), so every intent, check and view is tested without a network.
- The suite's local Supabase (Docker) for database security tests and for syncing through the real API. The migration is the suite's `0038`; its tests, `supabase/tests/ballad_security.test.sql`, run with the suite's `npm run test:db`. To run them without resetting a local database that something else uses: the migration and the tests in one transaction that's rolled back (`begin;`, then both files; the tests end with `rollback`), through `psql -U postgres` in the database's container.
- No test signs in for real: the end-to-end tests have no cloud (`e2e/app.ts` sets `BALLAD_SUPABASE_URL` empty), and `e2e/account.e2e.ts` names one where nothing answers.
- End-to-end: two copies of Ballad on this computer under two profiles, a GM and a player, signed in to the local Supabase, playing a scene together; windows stay behind yours, as every test's do.

## Going live

What signing in (and the table) needs before a release build has it. The first is done; the rest are the next major step, the product owner's to do.

- **The migration, in the suite's repository. Done (December 2026).** `Monospace-Suite_Electron/supabase/migrations/0038_ballad_shared_table.sql`, its tests in `supabase/tests/ballad_security.test.sql` (111 passing), and `ballad` in the local `config.toml`'s schemas. It isn't pushed to the project, but the next `supabase db push --remote` from the suite's `supabase/` folder, for any app, sends it too: harmless (empty tables, behind Row Level Security). Until the project has it, a change to Ballad's schema is a change to that file; after, a new migration.
- **The migration pushed, and the schema exposed**: `supabase db push --remote` from the suite's `supabase/` folder (`--dry-run` first: it should list `0038` and nothing unexpected), then in the project, Settings → API → Exposed schemas, add `ballad`.
- **The sign-in email's rule for Ballad**: the suite's sign-in email (`supabase/templates/sign-in-code.html`, and the subjects of `[auth.email.template.magic_link]` and `confirmation` in `config.toml`) names the app by the length of the address it comes back to. Ballad's is 101 to 105 characters (`main/cloud/callback.ts`, NAMED; measured in its test), Libretto's 85 to 89, Harmony's 64 to 68. So the rule goes first: `{{ if gt (len .RedirectTo) 96 }}Ballad{{ else if gt (len .RedirectTo) 76 }}Libretto{{ else if gt (len .RedirectTo) 56 }}Harmony…` (Libretto's rule isn't in yet either), in the template, both subjects, and the live project's "Magic Link" and "Confirm signup" templates (Authentication → Emails), set by hand. Until then Ballad's emails name another app.
- **The allowed redirect**: Ballad comes back to `http://127.0.0.1:<port>/auth/callback?app=ballad&…`, which `additional_redirect_urls` in `config.toml` already allows (`"http://127.0.0.1:*/auth/callback"`); check that the live project's Authentication → URL Configuration has the same.
- **The environment keys**: `MAIN_VITE_SUPABASE_URL` and `MAIN_VITE_SUPABASE_PUBLISHABLE_KEY` in `apps/desktop/.env.local` (git-ignored; `apps/desktop/.env.example` shows them) for release builds. Without them nothing of the cloud shows (Account Settings says signing in isn't set up). Never the secret key: `main/cloud/config.ts` refuses one.
- **Account deletion** needs nothing new: Ballad asks through the suite's `request_account_deletion` (`0020`, `0022`), and every `ballad` table goes with the account (`on delete cascade`). Sealed files (phase 4) will need the nightly function's help, as Libretto's do.

## Not solved yet

- **The GM's computer is the table.** If it drops mid-session, play pauses for everyone until it's back (players keep what they see). A co-GM or a hand-over would fix that later.
- **Room and cost** depend on the Supabase plan (decision 5).
- **A player taken out** keeps what was already sent to them, as with any sharing; from then on they're sent nothing, and the table gets a new key.
- **Two GMs' computers at once** (the same GM on a laptop and a desktop): one is the referee at a time; which one, and handing over, needs a rule (likely: the one that opened Play last, the other read-only).
