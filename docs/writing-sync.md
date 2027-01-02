# Sync and co-writing: the plan

December 2026. Phases 0, 1 and 2 are built (January 1, 2027): your own projects on your own computers, and what you changed on two of them brought together, with the suite's migration `0061` live and no installer yet. The rest is a plan for the product owner to read, change and approve. It follows the shape of [shared-table.md](shared-table.md), the plan and record of Play's online table, and it borrows as much as it can from that work and from Libretto's sync ([Libretto's `docs/cloud.md`](../../Libretto_Electron/docs/cloud.md)).

**How big is it?** About as big as the whole shared table again (its phases 0 to 8), not counting a phone app. The first useful piece, your own writing on your own two computers, is about a quarter of that.

## What it's for

Today a novel, a screenplay, a film's production or a campaign's world lives on one computer. Compared with Campfire, World Anvil, Scrivener and Final Draft, Ballad is missing three things: (1) your writing following you between your own computers, (2) writing with other people, or showing them your work, and (3) reading or working from a phone or a browser. This plan adds them, in that order, through the suite's cloud that Ballad already signs in to.

What it deliberately isn't:

- **Not a web app.** Ballad stays an app on your computer with your vault on your disk. The cloud is a way for copies to meet, never the place you work.
- **Not a change to the table.** Play's online table keeps its own rules (the GM's computer is the referee). This plan is about the writing side.
- **Not shared folders.** The README's old idea, a vault in a OneDrive or Dropbox folder, is dropped (decision 1).
- **Not a phone app, yet.** A link that opens in any browser comes first. A phone app is the last and largest phase, and may be its own project.

## What it should feel like

- You sign in on your laptop, turn on **Sync** for a project, and it's on your desktop a moment later, pictures included. Offline on a train, you write as always; it catches up when you're back.
- If you changed the same scene on both computers, nothing is lost: the two are brought together, and whatever lost is in the scene's revisions, labeled.
- You send a co-writer a link. They join from their Ballad and have the project. Each of you writes in your own copy; changes meet when they sync. Later, two people in the same scene see each other type.
- You send a beta reader a link that opens in a browser. They read; they need no account and no Ballad.
- If you never sign in, nothing changes at all.

## What's already there to build on

| Piece | Where | Reuse |
|---|---|---|
| The Monospace account, sign-in, the account key, the recovery key, two key pairs | `main/cloud/` | As is. |
| Sealing records and files so the server can't read them | `shared/cloud/seal.ts`, `main/table/cloud/sealing.ts` | As is, with new names bound in. |
| A player's own characters and journals synced between their computers | `main/table/cloud/own.ts` (`OwnSync`) | The pattern, and its tests, are the starting point. The engine itself is too simple for whole projects (see below). |
| Sealed pictures and tracks, sent once, checked on arrival, the Library's never uploaded | `main/table/cloud/files.ts` | Mostly as is. |
| The fake server, the fake network (slow, lossy), the in-memory server over HTTP for two copies of Ballad | `fakeServer.ts`, `wire.ts`, `e2e/` | As is: this is how every phase is tested. |
| The table's live channel: signed, sealed, paced, in pieces | `main/table/cloud/live.ts` | As is for live co-writing (phase 5). |
| Signed lists of who's in, invite links, letting people in, taking them out with a new key | `roster.ts`, `host.ts`; Libretto's `sharing.ts` | The pattern. Libretto's is closer (owner, editor, viewer) than the table's (GM, player). |
| Libretto's sync engine: versions, merging, "nothing deleted because it's missing", a vault put back from a backup | Libretto `main/cloud/engine.ts` (2,250 lines, 2,300 of tests) | Copied and adapted, as Ballad copied Libretto's sign-in. It is the single biggest thing to borrow. |
| Libretto's live editing together (Yjs) | Libretto `live.ts`, `shared/cloud/liveDoc.ts` | The pattern for phase 5. Ballad's editor (BlockNote) supports Yjs itself. |
| Libretto's "link for anyone" (a sealed page in a browser) | Libretto `snapshot.ts`, the website's `libretto/open` page | The pattern for the reader link (phase 4). |
| Account deletion, the nightly cleanup | suite `0020`, `0022`, `delete-due-accounts` | As is, if new tables cascade and files sit under folders the function already lists. |
| Revisions of a scene; comments; the Trash; the vault's backup file; whole-vault export | the vault | As is. They become the safety net. |

What needs real work, found by reading the code:

- **The vault is one file, held whole by the window.** `vault.json` holds every project. The window keeps all of it in memory and saves all of it 400 ms after a change. Sync runs in the main process and must hand changes to the window (`applyRemote`), as own-sync already does. An open editor reads a scene once, when it opens: a change that arrives for a scene being typed in would be overwritten by the next keystroke unless it waits for a pause and reloads the editor.
- **Delete Forever leaves no trace.** A record emptied from the Trash is simply gone. Sync needs to know "this was deleted" from "this computer never had it". Own-sync works around this for its few records; whole projects need it done properly.
- **Records have no version number**, only a time (`updatedAt`). Clocks on two computers differ. The server's version (already in the schema) and "which version this change was made from" carry the weight; the time is only the tie-breaker.
- **Two Ballads of different versions.** A vault from a newer Ballad opened by an older one is stamped as the older version today, with no warning. With sync, a newer Ballad's records will reach an older Ballad. This must be closed before anything syncs.
- **Some records are big or busy.** A board is one record with every card in it. A project's record holds its calendar and its sidebar layouts. A day's word count is one number. Whole-record "newer wins" loses work on all three.
- **Revisions are full copies and never pruned.** Fine on a disk. In the cloud's database, they are most of a novelist's room.
- **Pictures and tracks are named by a random id, not by what's in them**, and nothing deletes unused ones. The table's file code already sends by a hash of the bytes, so nothing is sent twice.
- **`OwnSync` picks records by "is it one of my characters' things".** Its sister function for campaigns picks by `worldId` and misses parts and scenes (which point at a book, not a world). Whole-project picking has to be written and tested on its own.

## Decisions

Each has options, a recommendation and why. The owner decides.

1. **Where it runs. Recommended: the suite's cloud, in Ballad's own schema, as the table does.** One account, one project, patterns already proven twice.
   - Alternative: the vault in a shared folder (OneDrive, Dropbox). No server to pay for. But the vault is one file: two computers that both wrote get a "conflicted copy" of everything, and the person sorts it out by hand. Scrivener users report exactly this with Dropbox ([its forum](https://forum.literatureandlatte.com/t/dropbox-conflict-resolution/26539)). Not recommended.

2. **What syncs. Recommended: project by project, turned on by you.** A project (a writing world, a film, a campaign) has a **Sync** switch, and a "sync all my projects" switch in Account Settings. Things that belong to the account and not a project (your spells and items, the word-count calendar) go with the account.
   - Alternative: the whole vault, always. Simpler to explain, but it uploads the demo game and old experiments, and sharing would still need per-project pieces.
   - **Pictures and audio: recommended on, with limits.** 50 MB a file (the bucket's limit, already), sent once by content, the Library's bundled files never sent. A switch per project to leave media out. Ballad imports no video today, so film projects are stills, audio and paperwork; if video import is ever added, it stays local unless this is revisited.
   - **Never synced:** starter and sample content (every computer has its own), preferences, what a GM's table published to you (the table's own), window and sidebar layout.

3. **How it's stored in the cloud. Recommended: each synced project is a "space" with its own key, from the start, even when it's only yours.** Sharing a project later is then only "let somebody into its space", with nothing to move. This is Libretto's model, and the lesson of the table's phase 6 to 7 (the campaign first traveled with the GM's account, then had to be moved to the table).
   - Alternative: put everything in the account's own records, as own-sync does (`own_records`). No new database tables for phase 1. But its room is 20,000 records and 256 MB an account, it tells other computers nothing (they ask every minute), and sharing would mean moving every project later, on a live system.

4. **End-to-end encrypted. Recommended: yes, like the table and Libretto.** The server stores bytes it can't open. Not a title, not a word.
   What it costs, plainly:
   - **Lose every computer and the recovery key, and the cloud copy can't be opened.** By anyone, the owner of Ballad included. Your computers' own vaults are unaffected.
   - No search on the server, so no "search my novel from a web page".
   - A browser can't read a project without a key. So a web reader works by link only (decision 9), not by signing in to a website.
   - A phone must be given the key: you type the recovery key once.
   - The server can't merge anything. All merging happens on your computers. More code here, less trust needed there.
   - A co-writer waits to be let in until one of the owner's computers is on (as at the table).
   - Alternative: readable by the server. Easier web and phone, server-side search. But it breaks the suite's promise, and a writer's unpublished manuscript is exactly what people don't want read.

5. **How two edits to the same thing meet.** This is the heart of it. Three tools exist:
   - **A. Whole record, newer wins, the loser kept.** What own-sync does today: a scene changed on two computers keeps the newer; the other becomes a revision labeled **Changed On Two Computers**. Simple, safe, sometimes annoying (you fix one typo on the laptop and it "beats" a page written on the desktop; the page is in revisions, but you have to go get it).
   - **B. Merge inside the record.** Each computer remembers the record as it last synced (the "base"). Compare both sides with the base: different paragraphs changed, keep both; the same paragraph changed, newer wins and the loser is kept. This is what Libretto does for its lists and heads.
   - **C. A shared live document (a CRDT, here Yjs).** Every keystroke merges, character by character. It is what Google Docs-style typing together needs. Ballad's editor, BlockNote, [supports Yjs directly](https://www.blocknotejs.org/docs/features/collaboration). But a CRDT as the *stored* format would change the vault's format for every scene, grow each scene with its whole editing history, and make revisions and export harder. End-to-end encrypted CRDT storage is also still young ([secsync](https://github.com/nikgraf/secsync) calls itself beta).

   **Recommended, by kind of thing:**

   | Kind | Phase 1 | Later |
   |---|---|---|
   | Prose scenes, screenplay scenes, journal pages | A: newer wins, loser kept as a revision | B by paragraph (phase 2). C only while two people are in the scene at once (phase 5), saved back as an ordinary scene, as Libretto does. Never C as the stored format. |
   | Boards | A, with the loser kept as a copy beside it ("Board (Changed On Laptop)"), because boards have no history | B by card, frame and line (phase 2) |
   | Worldbuilding entries, shots, shoot days, budgets, breakdowns, other structured records | A, loser kept in the sync journal (rule 4 below) | B field by field (phase 2) |
   | The project's own record (name, calendar, eras) | B from the start, field by field: it's touched too often for A | |
   | Order of scenes and parts | Each scene carries its own place. Two reorders: newer wins per scene; ties sorted the same way on every computer | |
   | Revisions, comments | Only ever added. Two computers adding is two entries | |
   | Word count per day | Added up, never "newer wins" | |
   | Deletes | The Trash is an ordinary change. Delete Forever is sent as "deleted". Deleted on one side and changed on the other: **the change wins** | |

   Screenplay scenes are the same editor with script blocks, so they follow prose. Locked scripts and colored revision rounds (`scriptSnapshots`) are only ever added.

6. **Live co-writing, or taking turns. Recommended: taking turns first; live later, for scenes only.** "Taking turns" here means each person writes in their own copy and changes meet at sync, within seconds when both are online. With paragraph merging (phase 2), two people in different scenes, or different paragraphs of one scene, never notice each other. Seeing each other type (phase 5) is a large phase of its own, and worth it mainly for screenwriting pairs. Comments exist and sync from phase 3. **Suggestions** (tracked changes to accept or reject) don't exist in Ballad today and are not in this plan.

7. **Roles. Recommended: owner, co-writer, reader first; commenter one phase later.**
   - **Owner**: one person. Lets people in, takes them out, deletes the project from the cloud. Their room is used.
   - **Co-writer**: changes anything in the project. Can't let people in or take them out.
   - **Reader**: gets the project, changes nothing.
   - **Commenter** (phase 4): reads, and adds comments only. It comes later because the server can't see inside a sealed record: it can't tell a comment from a rewritten chapter. It needs a separate lane that commenters may write to, and every computer refusing anything else from them.
   - **What's shared is the whole project.** One key opens one project. Sharing only one manuscript out of a project, with the worldbuilding kept private, isn't in this plan; the reader link (decision 9) covers "read my draft", and a manuscript can be moved to a project of its own.
   - Somebody taken out keeps what they already had. From then on they get nothing, and the project gets a new key. Same as the table.

8. **How sharing relates to the table. Recommended: keep them separate.**
   - A campaign's GM and players already share *the table's view*: only what the GM's computer shows them. That doesn't change. **Players never become members of the campaign's project.**
   - A campaign that isn't online syncs between the GM's own computers like any project.
   - While a campaign is online, its records travel with the table (phase 7 of the table). Project sync leaves an online campaign's records alone, exactly as the account sync does today. One owner per record at a time, tested.
   - A **Co-GM is not a co-writer.** A Co-GM helps run sessions. Whether a GM can also invite someone to prep the world with them as a co-writer is left for after phase 3: it's possible (the campaign is a project), but two memberships on one campaign need care.
   - Own-sync (a player's characters and journals) stays as it is. Folding it into the new engine is cleanup for later, not a goal.

9. **Phone and web. Recommended: a reader link in a browser first; a phone app last.**
   - **Reader link** (phase 4): the owner's Ballad makes a read-only page of one manuscript or script, sealed with a key that's only in the link. Anyone with the link reads it in a browser. Libretto does this today, and the suite's website already has such a page for it.
   - **Phone app**: Libretto's phone app (`Libretto_Expo`) wraps the desktop app's screens in a phone shell with a vault on the phone. It works offline, but **it has no sign-in and no sync yet**; it has only proven that the phone can open what the desktop sealed. It has never run on an iPhone. So there's no finished pattern to copy. Realistic: wait until Libretto's phone app syncs, then decide. A phone *reader* (sign in, type the recovery key, read and comment) is the sensible first phone step.
   - A full web app (sign in on a website and write) is not planned: it conflicts with decision 4.

10. **Room and cost. Not decided; needs the owner.** No repository says which Supabase plan the project is on.
    - Words are small. A 100,000-word novel is under 1 MB as plain text, and 1.6 MB as Ballad stores it. Revisions are the multiplier: each is a full copy of a scene.
    - Measured in phase 0 (made-up text that packs slightly worse than English; `main/sync/sizes.test.ts`, `SYNC_TALK=1` says the numbers). Sealed records are packed first, so the cloud holds much less than the vault does:

      | Project | In the vault | In the cloud, sealed | One change sends |
      |---|---|---|---|
      | A novel of 100,000 words, 50 scenes, 120 entries | 1.6 MB | 0.43 MB | 7.5 KB (a 2,000-word scene, whole) |
      | A feature script, 110 scenes, 400 shots | 1.0 MB | 0.30 MB | 1.9 KB |
      | A board of 500 cards | 0.13 MB | 0.05 MB | 45 KB (the board, whole) |

      So a novel with 20 revisions of every scene is about 8 MB, and the free plan's 0.5 GB of database would hold some 60 of those. A board is the costly one to change, since a moved card sends it whole: paced in phase 1, by card in phase 2.
    - Sealed records live in the **database**, which is the scarce room on any plan. Pictures and audio live in **file storage**, which is cheaper and larger.
    - Proposed limits, matching Libretto's: all of a person's own projects together, 1 GB of records and 10 GB of files; each shared project, 256 MB and 2 GB, counted against its owner; 50 MB a file. The suite already promises each person more than a free plan holds in total, so these are ceilings, not what the plan can carry for many people. From memory, Supabase's free plan is about 500 MB of database and 1 GB of files, and its paid plan about 8 GB and 100 GB for about $25 a month: **check the pricing page before deciding**.
    - Recommended to keep room down: automatic revisions sync only the newest few per scene (hand-saved ones always); media can be left out per project.

## The rules that can't bend

1. **Local-first.** Everything works with no connection and no account. The vault on this computer is always the copy you work on.
2. **Off until you turn it on.** Signing in syncs nothing by itself (as today). Each project is turned on by you. Turning it off leaves your local copy whole.
3. **The one-computer app stays exactly as it is.** Not signed in: no new files, no new prompts, no changed behavior. Every existing test passes unchanged, as each table phase required.
4. **A sync bug must never lose writing.** Concretely:
   - **A full copy before the first sync** of a vault (as import already makes `vault-before-import-…`).
   - **A sync journal.** Whenever something that came from the cloud replaces or deletes something here, what was here is written down first, beside the vault, and kept 30 days. **Undo Last Sync** and "show me what sync changed" read from it.
   - **Losers are kept where you'd look:** a scene's in its revisions, a board's as a copy, labeled.
   - **Nothing is deleted from the cloud because it's missing here**, only because it was seen being deleted. A lost or damaged vault gets its projects back.
   - **A change always beats a delete.**
   - **A scene being typed in is left alone**; what came for it waits for a pause.
   - **An older Ballad never touches a newer Ballad's records.** It says "Update Ballad to sync this project" and waits.
   - **Backups and export keep working** and never depend on the cloud.
5. **Your keys are yours.** Keys are made on your computer and never leave it unsealed. The page (the window) never holds a key; the main process does all sealing, as now.
6. **What comes in isn't trusted.** Every record from the cloud is checked for shape and size before it reaches the vault, as the table checks everything.
7. **Nothing forced, nothing automated without a manual way.** Merging is offered with the loser kept; you can always put the other version back by hand.
8. **Account deletion removes it all.** Deleting the Monospace account removes every synced project and file from the cloud (30 days' notice, as now). Your computers' vaults stay. A shared project you own goes for everyone; they keep the copy on their computers.
9. **Live migrations are never edited.** Every database change is a new numbered file in the suite's repository (`0042` is the next free number at this writing), pushed only by the owner.

## How it's built

```
The window (vault store)  ──IPC──  main: ProjectSync (one per synced project)
                                        │
                              pull → check → merge → journal → applyRemote
                              what changed here → seal → push over its base
                                        │
                                   ProjectServer
                          ┌─────────────┴─────────────┐
                     fake (in memory)            Supabase (ballad schema)
```

- **One engine, one project at a time.** It decides which records belong to a project (written fresh, with its own tests), seals each one, and pushes it "over the version it was made from". If the server has a newer one, the push is refused; the engine pulls, merges, and sends again. This is own-sync's loop and Libretto's.
- **The base.** For merging inside a record (decision 5, B), each computer keeps the last synced copy of each record beside the vault. That's roughly a second copy of each synced project on disk.
- **Files** go as the table's and own-sync's do: sealed, named by a keyed hash of their bytes, sent once, checked on arrival.
- **Sharing** adds people to a project's space: an invite link, a hello, the owner's computer letting them in with a sealed copy of the key, and the owner's signed list of who's who. Every record is signed by its writer, so "Changed By Ana" is true and a reader can't pass for a co-writer.
- **Live** (phase 5) opens a temporary shared document for one scene while two or more people are in it, over the table's kind of channel. When they leave, it's saved as an ordinary scene.
- **`VAULT_VERSION`** changed once, in phase 0 (deletes and the sync's mark are recorded in the vault). Everything else sync needs is kept beside the vault, as the table's state is.

## Phases

Sizes compare with the table's phases: its phase 0 (the seam) was **small**; 1, 4 and 5 **medium**; 2, 3, 6, 7 and 8 **large**.

0. **The safety net, and proof that two copies meet without losing a word.** *Medium.* The riskiest part of this whole plan is rule 4, so it goes first, with no cloud and no sharing.
   - *What the person gets:* nothing to see except safety: Ballad refuses to open a vault from a newer Ballad instead of quietly downgrading it; Delete Forever is remembered.
   - *What's built:* the sync journal and undo; the copy before first sync; records of deletes; the version guard; "which records are this project's"; the engine's loop with rule A; incoming changes reaching an open editor safely. All behind a test-only switch.
   - *How it's tested:* on the fake server. Two and three make-believe computers with real-sized projects (a 100,000-word novel, a script, a board with 500 cards) make thousands of random edits, go offline, crash mid-save, restore an old backup, delete and undelete. After every run: all computers hold the same project, and **every word anyone typed is in the project, a revision, a copy, or the journal**. Run with many seeds, like the table's crowd test. Also measures real sizes for decision 10.
   - *Migration:* none.
   - *Left unsolved:* everything visible. No real server yet.
   - **Built (January 1, 2027).** `main/sync`: `project.ts` (which records are a project's), `engine.ts` (the loop), `merge.ts`, `journal.ts` (and undo), `server.ts` (what the real server must do), `fakeServer.ts` and `bench.ts` (the make-believe computers). The window's side is `takeSync` in `stores/vault.ts` and the open editors. Nothing in the app runs the engine; `BALLAD_TEST_SYNC=1` only lets a test hand the window what a sync would. `VAULT_VERSION` is 7: `deleted` (Delete Forever, remembered 180 days) and `synced` (the mark, below).
   - *What the random edits found, now rules of the engine:*
     - **Dates can't tell that a backup was put back** if something was written in it before it synced. So each sync writes a mark in the vault first; a vault whose mark is behind was put back. What was written in it goes on, and the newer version it would have replaced is kept as a revision or a copy.
     - **What was deleted after that backup comes back with it.** Nobody can tell whether you restored it for that; bringing it back loses nothing.
     - **What the window wouldn't take isn't sent either.** Somebody typing in a scene as sync corrected it had its old text sent over the newer one.
     - **A part or book deleted for good comes back if a live scene is still in it**, as it last was.
     - **A change is always stamped later than what it changes**, so a computer whose clock is behind isn't taken for an old backup.
   - *Checked:* each run of the tests plays 48 made-up histories of 150 edits; the finished engine also played 1,080 others, and none lost a word. A person's own deletions, and what was never on the disk when a computer went down, don't count as lost.
   - *For phase 1 to settle:* the music a campaign uses belongs to the account's sync, not the project's; the words counted each day are the account's, added up; records from an older Ballad need bringing up to date as they arrive, from the first version after 7; importing a backup while a project syncs; a field being typed in outside the manuscript (a worldbuilding entry) has no "somebody's typing" yet; an online campaign's records must be left to the table. A Ballad from before version 7 doesn't know to refuse a newer vault, so everybody updates before sync goes on.

1. **Your projects on your computers.** *Large (about the table's phase 5 and a half again).*
   - *Gets:* the Sync switch on a project; it appears on your other computer with its pictures; a status line (In Step, Syncing, Waiting, Offline); Undo Last Sync; room used.
   - *Built:* the real server calls; project spaces and keys; files; settings; the first-sync flow; turning sync off; deleting a project from the cloud.
   - *Tested:* the engine's tests on the fake server; database security tests in the suite; end-to-end with two copies of Ballad as one made-up account through the in-memory server (the `BALLAD_TEST_ACCOUNT` way), windows kept behind yours.
   - *Migration:* one new file (project spaces, their keys, sealed records, file room, the cleanup list for deleted projects). Drafted with sharing's tables in mind so phase 3 adds to it rather than reshaping it.
   - *Left unsolved:* same scene on both computers is still "newer wins, loser in revisions"; boards likewise; no sharing.
   - **Built (January 1, 2027); the suite's migration `0061` is live, and no installer has this yet.** `main/sync`: `projects.ts` (which projects sync here, and the rounds), `projectFiles.ts` (pictures and audio), `cloud.ts` (the real calls), `fakeCloud.ts` (the one in memory). `main/table/online.ts` runs it for the linked account. The window's side: the world menu's **Sync…** and **Settings → Sync** (`SyncDialog.tsx`), and the status bar.
   - *Decided while building:*
     - **On, off and out are three things.** Turned off on a computer, a project stays there, in the cloud and on the others. **Remove From The Cloud** stops it everywhere, and every computer keeps its copy. Deleted forever, it goes from the others as anything in it does, and a change on one of them still wins.
     - **Your other computers bring a project in by themselves** once it's on. Only the first computer is asked.
     - **The account has a project of its own** (`ACCOUNT`): your spells, items, pictures, music library and word counts. It's turned on with your first project. Words written on two computers the same day are added up.
     - **A project's key is sealed with the account key.** Sharing (phase 3) adds the same key sealed to each other person.
     - **Files are named by their name here, not their contents**: a file here is named by chance and never rewritten, so every computer works out the same name and nothing about files has to be in the records. One of the Library's own goes as a note of which it is.
     - **A sealed record over 32 KB is a file**, and its row says which. The database holds 64 MB of records a person, all projects together, while the plan is the free one.
     - **Automatic revisions: each scene's newest ten go**, and every one you saved or that sync kept for you. The others stay on the computer that made them.
     - **Pictures can be left out, for one project on one computer.** The writing still syncs.
     - **A campaign online is the table's** until it's taken offline; the status says Online Table.
     - **Importing a backup while projects sync** is taken as a backup put back: nothing newer in the cloud is lost, and a project the backup hasn't got comes back.
   - *How often:* a moment after you stop (at most every ten seconds while you write), and every minute. With nothing new, a round is one small question.
   - *Checked:* unit tests of the whole of it on a cloud in memory; 95 tests of the migration on a local database; and two copies of Ballad as one account (`e2e/projects-sync.e2e.ts`). On the live project, only that `0061`'s functions are there and refuse anybody signed out. **Not checked: a signed-in sync through the real cloud**, and two real computers.
   - *Still open:* (a field being typed in outside the manuscript: done in phase 2.) Records from an older Ballad are taken as they are, which is right until the vault's version is 8: then `engine.ts` `open()` must bring them up to date. Everybody updates to a Ballad with vault version 7 before sync goes on.

2. **Finer merging.** *Medium.*
   - *Gets:* edits to different paragraphs of one scene both survive; cards added to a board on two computers are both there; two fields of one character sheet or shot changed in two places both survive.
   - *Built:* the base copies; merge by paragraph, by card, by field; a plain "here's what was merged" note.
   - *Tested:* the phase 0 random-edit test, now also checking that non-overlapping edits both land; merge tables for each kind of record.
   - *Migration:* none.
   - *Left unsolved:* two people rewriting the same paragraph still means one wins and one is kept aside. Only live editing avoids that.
   - **Built (January 1, 2027); in no installer yet.** `shared/sync/merge.ts` (`mergeRecord`), which `main/sync/engine.ts` uses where a record changed in both places; `stores/typing.ts`; a board's Undo (`writing/boards/edit.ts rebase`). The base copies were there already: the engine remembers each record as it last synced.
   - *Decided while building:*
     - **Every record is merged, by field; every list, by what's in it**: paragraphs, cards, a sheet's spells and items, an entry's details, a calendar's months, handwriting's strokes. Some fields only mean something together and go as one: a card's place, a scene's part and order, a character's class and level, a storyboard frame and the drawing it was made from.
     - **A paragraph is known by its editor's id**, or by its words where the two computers gave it different ones (a scene first opened on each).
     - **A paragraph moved here and changed there** is moved and changed. Taken out here and changed there, it stays. Written at the end on both, both are there, the older first.
     - **Only a real meeting keeps a loser**: a revision for a scene, a copy for a board whose words met (not for a card moved on both), the journal for anything else. Ballad says so when it happens; what came together whole is only listed in the project's Sync….
     - **What you're typing in waits**, in any field that saves as you type, for five seconds after the last key. Then it's merged.
     - **The caret stays where it was** when a scene that's open gets new text.
     - **Undo on a board takes back what you did**, not what came from the other computer since.
     - **A scene written in while its part went to the Trash elsewhere** brings the part back out with it.
     - **A backup put back isn't merged**: it wasn't made from what last synced, so the newer is taken whole and the other kept, as in phase 0.
     - **A dialog with a Save saves only what was changed in it** (`lib/draft.ts`): a world's, a homebrew spell's or item's, and a sheet's items, spells, attacks and features, which are found in their list as it is by then.
   - *Checked:* 6,000 made-up pairs of changes to one scene, in which nothing that didn't meet may go missing or be there twice; two computers that keep to their own paragraphs, cards and fields, which never lose a change; phase 0's random histories, unchanged; and two copies of Ballad writing in one open scene.
   - *Still open:* the small form that edits an effect in Play saves the whole effect.

3. **Sharing a project: co-writers and readers.** *Large (the table's phase 2, plus part of 8).*
   - *Gets:* Share on a project; invite links for a co-writer or a reader; who's in it; Take Out; Leave; "Changed By"; comments from everyone.
   - *Built:* links, hellos, the owner's signed list, signed records, taking out with a new key, the newcomer's wait, a shared project counted against its owner's room.
   - *Tested:* fake server with an owner, a co-writer and a reader; a "nothing a reader writes is ever taken" test and a "somebody taken out opens nothing new" test, like the table's "nothing hidden" test; end-to-end with two copies of Ballad as two accounts.
   - *Migration:* one new file (members, signed lists, links), or part of phase 1's if that isn't pushed yet.
   - *Left unsolved:* no commenter; no reader link; no typing together; the owner's computer must be on to let somebody in.

4. **Commenters and the reader link.** *Medium.*
   - *Gets:* invite somebody who can only comment; a link that opens one manuscript or script read-only in any browser.
   - *Built:* the comments lane; the published page (made by the owner's Ballad, sealed with the link's own key); a page on the suite's website to open it.
   - *Tested:* fake server; the published page checked to contain no script, no notes, no comments, nothing but the text chosen; the website's copy of the unsealing code kept identical by a test, as Libretto's is.
   - *Migration:* one new file (the lane, published pages).
   - *Left unsolved:* a link can be passed on; the page is as of its last publish.

5. **Typing together in a scene.** *Large (the table's phase 3).*
   - *Gets:* two co-writers in the same prose or screenplay scene see each other's words and cursors as they type.
   - *Built:* a shared document per open scene (Yjs, through BlockNote), on a sealed, signed channel reusing the table's `live.ts`; who saves; falling back to ordinary sync when anything goes wrong; everything that arrives checked against the editor's own rules before it's shown.
   - *Tested:* fake server and fake network; two editors typing at once converge; a dropped connection loses nothing; malformed input is refused. End-to-end with two copies of Ballad.
   - *Migration:* a small one (who may use a project's live channel), unless folded into phase 3's.
   - *Left unsolved:* boards and structured records are not live; undo while typing together takes back only your own typing.

6. **Hardening, and going live.** *Large (the table's phase 6).* Slow and lossy networks, very large projects, many projects, a full room, two versions of Ballad in one shared project, pruning synced revisions, tidying unused files, the nightly cleanup, and a Going Live checklist for the owner like the table's (migrations pushed, schema exposed, limits checked against the plan, two real computers by hand).
   - Some of the going-live steps can come right after phase 1 if the owner wants own-computer sync released before sharing exists.

7. **A phone.** *Very large, and not sized with confidence.* A reader first: sign in, type the recovery key, read and comment. It depends on Libretto's phone app solving sign-in, key storage and sync first. Treat it as a separate project to plan when that exists.

## Risks, and what this plan doesn't solve

- **Size.** Phases 0 to 6 together are about the table's phases 0 to 8 again. Phase 0 plus 1 is the smallest release worth having.
- **Losing writing** is the risk that matters, which is why phase 0 exists. Tests lower it; they don't remove it. The journal and the first-sync copy are the backstop when a bug gets through.
- **The same paragraph rewritten in two places** always has a loser unless both were typing together live. The loser is kept, but somebody has to look.
- **The lost recovery key.** Some people will lose every computer and the key, and their cloud copy will be unreadable. The app can remind; it can't rescue.
- **The owner's computer.** With end-to-end encryption, only the owner's computer lets a newcomer in or makes a new key. Owner offline for a week: newcomers wait a week.
- **Somebody taken out keeps what they had.** True of any sharing.
- **The server can hold changes back** (it can't read or forge them). Libretto has a partial answer (a short code two people compare); this plan doesn't include one.
- **Room and cost are unknown** until the Supabase plan is known (decision 10). Database room for sealed text, not file storage, is the tight one.
- **Clocks.** "Newer" depends on computers' clocks where two sides changed the same thing. A badly wrong clock picks the wrong winner. Nothing is lost (the loser is kept), but it will surprise somebody.
- **A project is shared whole.** No private notes inside a shared project; no sharing one book of several.
- **Suggestions (tracked changes) are not planned.** Editors who work that way will still ask for a Word export.
- **Campaigns have two kinds of sharing** (the table, and project sync). Keeping them apart (decision 8) is simple to state and will need careful tests.
- **Film assets.** Fine today (no video). If video is ever imported, sync of it is unplanned.
- **Phone.** There's no working pattern in the suite yet. This plan can't promise one.
- **Search across devices and on the web** isn't possible on the server with end-to-end encryption.

## The first three questions, before phase 0

1. **Who is this for first: you on your own two computers, or you and a co-writer?** If the first, phases 0 to 2 can ship on their own and sharing can wait. If co-writing is the point, is "changes meet within seconds, each in your own copy" enough, or is seeing each other type (phase 5) the feature?
   **Answered (December 2026): co-writing, and seeing each other type is the goal.** So phase 5 is the feature, not an extra, and decision 6's "taking turns first" is only the road to it. The shortest road is phases 0, 1, 3, then 5: the safety net, project spaces, sharing, typing together. Finer merging (2) and commenters and the reader link (4) move after it; until 2 is built, what two co-writers change in one scene while *not* in it together (one of them offline) is still "newer wins, the loser kept as a revision". Phases 1 and 3 can share one migration.
2. **End-to-end encrypted, with its costs?** Above all: lose every computer and the recovery key, and the cloud copy is gone for good; and a browser reads only by link. Yes or no decides the design of everything after phase 0.
   **Answered (December 2026): optional.** End-to-end encryption is a feature, on by default, and a shared project's owner can turn it off for co-writing. Proposed shape (not yet agreed): one format and one code path either way. Every project has a key and every record is sealed with it; the switch only says **where the key is kept**. On: the key is sealed for each member's own keys, as at the table, and the server can't open anything. Off: the key is also kept on the server, readable by the project's members (a database rule), so a co-writer gets in without the owner's computer being on and nobody needs a recovery key for that project; the server, and so the suite's operator, could open it, and the switch says so in plain words. Turning it on later makes a new key and seals everything again, but can't make the server forget what it could read before: said when switching. This replaces decision 4's "yes" with "yes by default, the owner's choice per project".
3. **Which Supabase plan is the project on, and what may this cost a month?** That decides the limits, whether pictures and audio sync by default, and how many revisions go to the cloud.
   **Answered (December 2026): Free while building, Pro before going live**, and room for users weighed against cost even with a paid subscription in the app. Free (for every app of the suite together): 0.5 GB of database, 1 GB of files, 5 GB of egress, 2,000,000 Realtime messages a month, 200 connections, 50 MB a file, no backups, and a project paused after a week with no activity. Pro (from $25 a month): 8 GB of disk then $0.125 a GB, 100 GB of files then about $0.021 a GB, 250 GB of egress then $0.09 a GB, 5,000,000 messages then $2.50 a million, 500 connections. What follows for the design (to be agreed):
   - **The database is the scarce room, so sealed records shouldn't live in it.** Keep in the database only a small row a record (its id, version, size, hash, who wrote it); the sealed bytes go to object storage. Decision 10's "sealed records live in the database" changes with this.
   - **Files in Cloudflare R2, decided (December 2026)**, for every app of the suite: its egress is free, which matters most to Harmony, where one file goes to many people. Backblaze B2 (about $0.007 a GB, egress free up to three times what's stored) would be cheaper for a synced writing project alone, downloaded about once for each other computer. The plan is `cloudflare-files.md`: Supabase stays the account, the rules and the list of files; the database signs short-lived tickets, and a Cloudflare Worker checks them in front of a private bucket. Whether large sealed records (old versions) go there too is settled with this plan's phase 1.
   - **Typing together must not spend Realtime messages a keystroke.** Each message counts once for the sender and once for each listener, on the same 2,000,000 the table uses. Batch what's typed (a few times a second, only while something changed), send cursors seldom, and prefer a direct connection between the two computers (WebRTC, Supabase only to introduce them), with the Realtime channel as the fallback.
   - **Connections**: a synced project that isn't shared asks every so often and holds no Realtime connection; a shared one connects only while it's open.
