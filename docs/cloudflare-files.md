# Files on Cloudflare R2: the plan

Every app of the suite keeps its cloud files in Supabase Storage today. This plan moves them to Cloudflare R2, one app at a time. Supabase stays the account, the database, the rules and Realtime.

**Decided (December 2026):**

- **Cloudflare R2**, over Backblaze B2, because its egress is free however many people download a file.
- **Deleted files are kept 7 days**, and each person can change that, up to 30. One choice for every app, unless they set an app’s own. They can empty their cloud trash at any time, from an app or the website.
- **5 GB an account while testing**, shared by every app. The limit for release is decided later, with costs and pricing.
- **The website and every app show the same account page:** space used by each app, the limit, usage, the subscription, how long deleted files are kept, and Empty Trash.
- **App settings stay out of the website.** They're changed in the apps only.
- **No promise that data stays in the EU.**
- **Every app has testers only**, so each one switches at once, with no version that works both ways.

**Where it stands:** phases 0 to 6 are live: the Worker, the shared part, Ballad, the website's storage page, Harmony, Overture, Libretto and Nocturne (testers need the new versions). Clearing the old buckets is next. The plan is in Ballad's repo, and the shared part is in the suite's (Monospace-Suite_Electron, `workers/files`).

## Why it fits the suite

Harmony is the case that decides it: one file goes to everyone who can see the message. A 25 MB file opened by 200 people is 5 GB, which is the Supabase Free plan's egress for a whole month, for every app together. On R2 it's 200 reads and no egress charge.

| | Supabase Storage | Cloudflare R2 |
| --- | --- | --- |
| Free | 1 GB kept, 5 GB of egress | 10 GB kept, 1 million writes and 10 million reads a month |
| Kept, past that | about $0.021 a GB (Pro, past 100 GB) | $0.0185 a GB |
| Egress | $0.09 a GB (Pro, past 250 GB) | free |
| Writes, reads | in the plan | $4.50 and $0.36 a million; deletes are free |

**R2's price goes up.** $0.0185 a GB is the rate for new subscriptions from January 1, 2027; one started before that keeps $0.015 until March 15, 2027. Plan with $0.0185. (`writing-sync.md` compared at $0.015.) Backblaze is cheaper until a month's downloads pass about 4.2 times what's stored.

What it would cost, storage only: 100 GB is about $1.70 a month, 1 TB about $18, 5 TB about $92. A Cloudflare Worker's Free plan takes 100,000 requests a day, for all the apps together, and refuses more; Workers Paid is $5 a month with 10 million requests, then $0.30 a million.

## What there is to move

| App | Bucket | Biggest file | Sealed | Clients that use it |
| --- | --- | --- | --- | --- |
| Ballad | `ballad` | 50 MB | yes | Ballad_Electron |
| Harmony | `harmony-attachments` | 25 MB | no | Harmony_Electron |
| Overture | `attachments` | 50 MB | no | Overture_Electron |
| Libretto | `libretto` | 50 MB | yes | Libretto_Electron, Libretto_Expo |
| Nocturne | `nocturne` | 12 MB | yes | Nocturne_Electron, Nocturne_Swift, Nocturne_GeckoView |

Two things in the database lean on Supabase Storage, so this is more than changing an address:

- **Who may read, add and delete** is Storage's own row rules (`storage.objects`).
- **How much room is left** adds up the sizes in `storage.objects`, as do the lists of a table's files and the nightly cleanup.

R2 knows nothing of either, so the database needs its own list of files.

## How it works

Three parts: a list of files in the database, a small Worker in front of a private bucket, and a signed **ticket** between them.

1. The app asks the database to add, read or delete a file, with the person's own sign-in.
2. The database checks the same rules as today, and the room, and answers with a full address holding a ticket: what may be done, to which object, its exact size and SHA-256 for an upload, and until when.
3. The app sends that request to the Worker. The Worker checks the signature and streams the file to or from R2.
4. For an upload or a delete, the Worker answers with a signed **receipt**, which the app hands back to the database. Only then does a file count as there, or its room as free.

The database and the Worker share one secret, used to sign tickets and receipts. It's in Supabase's Vault and the Worker's secrets, and never in an app. The Worker has no Supabase key, and nothing has an R2 key: a Worker reaches its bucket by a binding.

Why this rather than the presigned addresses `writing-sync.md` suggested:

- **Size.** A presigned upload lets the app write straight to R2, and Cloudflare documents no way to limit its size. The Worker refuses what isn't the size that was granted, and R2 itself checks the hash.
- **No extra server call.** Tickets are signed in the database, so there's no Supabase Edge Function to call (Free has 500,000 a month) and no storage key to guard.
- **Browser links.** Harmony needs addresses a picture or a video can load by itself. A ticket in the address does that; one call signs up to a hundred, as Harmony asks for now.

The catch is that every request goes through the Worker, so its daily limit counts, and a request's body can be 100 MB at most on Cloudflare's Free and Pro plans. No app allows more than 50 MB today.

### The rules that keep it safe

- **An object's name is a new random id every time**, never the file's own name. A file replaced is a new object and the old one is deleted, so nothing is ever overwritten and an old ticket can't reach a new file.
- **Room is taken when the upload is granted**, at the size asked for, one at a time per owner. Asked for again before it arrives, it's the same upload and takes no more. One never finished gives its room back within a day.
- **An upload can't finish more than an hour after its ticket ends.** The Worker takes a later one away again. So 80 minutes after an upload is granted, nothing more can arrive for it, and a file deleted sooner keeps its room until it's deleted once more after that.
- **Room is given back only on the Worker's receipt**, so saying a file was deleted doesn't free it. A file in the trash still takes room.
- **A sent-again upload is harmless.** The Worker writes only if nothing is there; if the object is already there at that size, it gives the receipt again.
- **Tickets are short:** 15 minutes to upload, 5 to download, an hour for Harmony's links (as now). Someone removed from a server or a table can use a ticket they already have until then, which is how signed links work today.
- **Harmony's and Overture's files aren't sealed**, so the Worker sends anything but known pictures, audio and video as a download, with `nosniff`, from an address that shares nothing with the website. Cloudflare can read those files, as Supabase can now.
- **The address comes from the database with each ticket.** No app has Cloudflare's address in it, so the address, or the vendor, can change without an update to any app.
- **No caching** in front of the bucket: a cached copy can outlive a delete.

### In the database (new migrations)

A `files` schema: `files.objects` (id, app, name, owner, size, hash, content type, state, when), and functions to grant uploads, reads and deletes, to take receipts, and to list what's due for deletion.

Each app keeps its own rules. A grant asks the app's own function (`ballad.can_add_file`, `libretto.can_edit`, `harmony_attachment_readable` and the rest). The functions that count bytes or list files are changed to read `files.objects`, app by app as each moves.

Rows in `files.objects` outlive the account they belong to: they're how the cleanup knows what to delete.

**The cleanup is a function of its own, `clean-files`, run every hour** rather than with the nightly `delete-due-accounts`. Trash then goes within the hour of its time, a file deleted soon after its upload gives its room back the same hour, and a few runs can fail with nothing kept past 30 days. It gets delete tickets from the database, sends them to the Worker and hands back the receipts. The daily check that watches account deletion watches it too.

## Deleted files: the cloud trash

- **How long:** 7 days unless the person chooses otherwise: **Don't Keep**, 1, 3, 7, 14 or 30 days. The database refuses more than 30, and the cleanup removes a file 6 hours *before* its 30 days are up, never after.
- **One choice or several:** the choice belongs to the account and every app follows it. An app's settings can turn that off (**Use The Same Time In Every App**) and pick its own. Both are kept with the account, because the server does the deleting, so an app's own choice also holds on the person's other computers.
- **A change counts for what's already in the trash.** A shorter time says first how many files would go, and how big they are.
- **What goes in:** files a person deletes. What an app tidies by itself doesn't: a picture replaced by a newer copy, an upload never finished, files sealed with a key that's gone. Those go at once.
- **Whose choice it is:** the person whose storage the file takes. In a shared workspace or table that's its owner; in Harmony, whoever sent the file.
- **Who can open it:** nobody else. A file deleted from a Harmony message stops opening for everyone the moment it's deleted.
- **Getting one back** happens in the app it came from: sealed files have names that mean nothing outside it. Each app gains that as it moves.
- **On the website**, the trash lists each file's app, size, the day it was deleted and the day it goes, and can be **filtered by app**. Harmony's and Overture's files show their names. Sealed ones say **Encrypted File** and **Open Ballad To See Names** (or whichever app), and deleting one warns that its name can't be shown and that it can't be undone.
- **Restore from the website is a request the app carries out.** The server can't put a sealed file back where it was, because what points to it is sealed too. So **Restore** marks the file **Waiting For Ballad**, and the app does it the next time it's open, online, signed in and unlocked, on any of the person's computers. An app that's already open does it within a minute.
  - Only one computer carries it out, and it's marked done only once the file is back in place. A crash partway leaves it waiting.
  - A waiting file isn't deleted when its time in the trash is up, and **Empty Trash** leaves it alone. It can wait until 30 days after it was deleted, never longer, and the website shows that date. The request can be canceled until it's done.
  - If the place it came from is gone, the app says so, hands the request back (another of the person's computers may have the place), and offers **Save A Copy…**.
  - It takes no extra room, since a file in the trash is already counted.
  - Only the person whose storage it is can ask.
- **Empty Trash**, for one app or all, in each app's settings and on the website. It asks first, says it can't be undone, and gives the room back at once. An upload refused for want of room offers it too.
- **Deleting the account** empties the trash with everything else, after the 30 days it already waits.

This is for files. Deleted records (pages, messages, characters) follow each app's own rules today, and those need checking against the 30-day limit as each app moves.

## Limits

The limits today were each app's own, and three apps have none in bytes: Overture has no limit at all, Harmony counts 20,000 files a person (up to 500 GB), and Nocturne 6,500 (up to 78 GB). With storage that bills by the GB, every app needs one.

**While testing: 5 GB an account**, one amount shared by every app, with an app's own limit inside it where one is needed (Ballad's per table and per player). Amounts are kept in a table by plan, not written into functions, so they can change without a migration and a paid plan can have more. Each account can also have 20,000 files at most, so that empty files can't fill the database. The limit for release is decided later, with costs and pricing.

- **What it could cost:** R2's free 10 GB covers two testers who fill theirs. Ten full accounts are 50 GB, about $0.75 a month.
- **It covers files on R2.** Supabase Free holds 1 GB of files for every app together, so an app that hasn't moved yet keeps the limits it has now. Records (pages, messages, characters) are in Supabase's database, which is much smaller, and keep their own limits too.

## On the website and in the apps

The same things are shown in both places, from the same database functions, so the numbers always agree. On the website they join `/account`, with a switch on `/admin` like the rest. In each app they're in Settings, for the whole account and not only that app.

- **Storage:** used out of the limit, and how much each app takes up, with its trash counted apart. An app that hasn't moved yet is counted from its old bucket and marked as not part of the 5 GB.
- **Usage:** what was added this month, by app. Downloads aren't counted: they cost nothing and have no limit.
- **Subscription:** the plan the account is on and what it includes. There's nothing to buy yet, so for now it says so. Later, paying and changing plan happen on the website, and the apps open that page.
- **Deleted files:** how long they're kept, for every app or by app, the list of what's in the trash with its filter by app, restoring, and **Empty Trash**.

**No app settings on the website.** How long deleted files are kept is there because it belongs to the account: the server does the deleting. Everything else about how an app looks and behaves is changed in that app. Nothing new is built to sync those settings either; Nocturne's sync goes on as it is, sealed.

## Phases

Each ends with its tests passing and is useful to stop at. Pushing migrations and anything in your Cloudflare account are yours.

0. **Prove it, locally and then on Cloudflare.** The Worker with Cloudflare's local R2 (no account needed): a 50 MB upload and download streamed, a wrong size, a wrong hash, an expired ticket, part of a file (for seeking in video). Then the same on a real test bucket. *Go or no-go:* Free allows 10 ms of CPU a request; if 50 MB streamed doesn't fit in it, Workers Paid is needed from the start.
   **Locally, done December 28, 2026.** 20 tests pass on Cloudflare's own runtime with its local R2: 50 MB up and down unchanged, parts, wrong sizes and hashes, uploads cut off or sent twice, and expired, forged or misused tickets. Tickets signed by the local Postgres work in the Worker, and Postgres accepts its receipts. Signing 100 links takes about 5 ms. Our own code uses 0.1 to 0.2 ms of CPU a request.

   **On Cloudflare, done December 29, 2026: go.** The same Worker tests pass on a deployed Worker with a real bucket (`monospace-files-test`). Cloudflare counted 0 to 1 ms of CPU for each of 24 transfers of 50 MB, and at most 3 ms for any request it reported, so the Free plan's 10 ms is no obstacle. Each 50 MB took 2 to 3 seconds, two at a time. What decides when to move to Workers Paid is the 100,000 requests a day.

   One difference from the local runtime: Cloudflare works out the length of a small upload that doesn't state it. One of the wrong size is still refused.

   **Found on the way, for phase 1:** a file deleted within 15 minutes of its upload could be put back by sending the same upload ticket again, taking room nobody counts. So the database must hand out a delete only once the upload's ticket has expired, or delete a second time after that.
1. **The shared part**, in the suite's repo: the migration (files, trash time, limits by plan, and usage by app), the Worker, the cleanup, and tests: who can do what, room under two uploads at once, forged and reused tickets and receipts, a trash time changed both ways, nothing past 30 days, a restore asked for while the cleanup or Empty Trash runs, a deleted account leaving nothing. Changes nothing for any app.
   **Built, December 29, 2026** (`supabase/migrations/0051_files.sql`, `supabase/functions/clean-files`, `workers/files`): 139 checks of the database's rules pass, and 28 tests of the Worker, most of the new ones with the real database, Worker and cleanup together. With 38,000 files in the list, granting an upload or signing a hundred links takes about 12 ms, and the account page about 40 ms.
   Not done yet: pushing it live, and deploying the function with its schedule. Neither is needed before phase 2 is ready.
2. **Ballad first.** One client, and its file code is behind one interface (`putFile`, `getFile`, `deleteFiles` in `main/table/cloud/server.ts`) with a stand-in server for tests. Table files, players' files and own files, plus the trash and the storage and account page in Settings, which each app after it gains as it moves. The limits lowered in 0045 to fit Supabase's 1 GB can go up again.
   **Built, December 29, 2026** (the suite's `supabase/migrations/0052_ballad_files.sql`; Ballad's `main/cloud/storage.ts`, `main/table/cloud/own.ts` and `ownTrash.ts`, and Settings → **Storage**).
   - **Limits:** 2 GB of files a table and 256 MB a player at a table, as before 0045, inside the GM's 5 GB. What a person's own files and all of a GM's tables could take apart is gone: the account's one limit covers them.
   - **What goes to the trash:** the pictures and music of what a person deletes for good (from Ballad's Trash). A picture replaced by another, and a file nothing has shown for a week, go at once. A table's files never go there: they're copies the GM's computer made for the players.
   - **Taking a campaign offline trashes nothing.** Its pictures stay in the GM's account until the map, or the campaign, is deleted for good, because another of the GM's computers may not have fetched them yet.
   - **Restoring** puts back the record that showed the file (the map, the character) and then the file. A sealed note kept with the trashed file says what it was.
   - **Nothing is tidied** while the account holds something this version of Ballad can't read.
   - **Files on the old storage aren't copied.** Each computer that has a file sends it again, once. One that's only in the old bucket, on no computer, would be lost, so open Ballad on each computer you test with.
3. **The website's storage and account page.** It only needs phase 1; with Ballad moved there's something to show.

   **Built, December 29, 2026** (the website's `components/site/storage.tsx` and `server/routers/storage.ts`; its switch is the suite's `supabase/migrations/0054_website_storage.sql`, off to begin with). Tried in a browser against the local database and Worker: every action, a phone-sized screen, and a delete with the Worker down, which the hourly cleanup finishes.

   To go live: push `0054`, put the website's new version on production, then turn on **Cloud storage** at `/admin`.
4. **Harmony.** Attachments and their links; pictures and video straight from the Worker. Measure requests a day here: this is the app that decides when Workers Paid is worth it.
   **Live, December 30, 2026** (the suite's `supabase/migrations/0057_harmony_files.sql`; Harmony's `main/cloudFiles.ts`, `lib/restores.ts` and Settings → **Storage**). The live project had no Harmony files, so there's nothing to copy.
   - **Who can open a file** hasn't changed: whoever sent it, and whoever can see where it was posted. It counts toward the storage of whoever sent it.
   - **Deleting a message** puts its files in the sender's trash, whoever deleted it. Nobody else can open them from then on.
   - **Restoring** puts a file back in the message box it was sent from, and it's out of the trash once it's sent. Harmony never posts for anyone. If the channel is gone, or you can't send there, it says so and can save a copy.
   - **Uploaded but never sent:** gone after three days.
   - **Video and sound** now play in the message.
   - **Requests, measured:** one to send a file, one for each person who's shown a picture, one for a short video shown and played, and none on coming back to a channel seen a moment ago. So 100,000 a day is about 100,000 pictures seen, across everyone and every app. Long videos take more, as they're fetched in parts.

   **Every tester needs the new Harmony:** since `0057`, an older one can't send files. Not tried yet: the new Harmony against the live storage.
5. **Overture**, then **Libretto** (its desktop and Expo clients together).

   **Live, December 31, 2026.** The live project had no files of either app, so there's nothing to copy.
   - **Overture** (the suite's `supabase/migrations/0058_overture_files.sql`; Overture's `main/cloudFiles.ts` and Settings → **Storage**). A workspace's files count toward its owner's storage, whoever added them. The database can read Overture's records, so it sees for itself that nothing refers to a file any more, and only then does the file go to the owner's trash. Restoring puts back the record that showed it.
   - **Libretto** (`supabase/migrations/0059_libretto_files.sql`, a copy of Libretto's `cloud/libretto-files.sql`; Libretto's `main/cloud/files.ts` and `trash.ts`, and Settings → **Cloud Storage**). PDFs deleted forever, and pictures, recordings, videos and attached files taken out of a notebook or a deck, go to the trash ten minutes later, if nothing uses them. Its files are sealed, so the note that says what each was is sealed too, and the website says Encrypted File.
   - **Restoring in Libretto** puts a thing back on its page or slide. If that's gone, it goes in a notebook called Restored Files. A PDF goes back in the Library.
   - **A shared Libretto file deleted by its owner** takes its files with it at once: the keys to open them go too.
   - **The phone** shares the desktop's code for all of this, and has the same Cloud Storage page.

   **Every tester needs the new Overture and Libretto**, on computers and phones: since `0058` and `0059`, older ones can't send files. Not tried yet: either app against the live storage, or files on a real phone.
6. **Nocturne**, last: three clients in three languages.

   **Live, December 31, 2026.** The live project had no Nocturne files, so there's nothing to copy.
   - **What moves:** the pictures of easels' captures, on the computer, the iPhone and Android (the suite's `supabase/migrations/0060_nocturne_files.sql`). Each has **Settings › Cloud Storage**, with the same page as the other apps.
   - **The trash:** a deleted capture's picture goes there at the next sync, with a sealed note that says what it was and which easel it was on. Restoring puts it back, and makes the easel again if that's gone too. The website says Encrypted File.
   - **With the storage full**, new captures' pictures wait on the device and everything else goes on syncing.
   - **Tried** against a local copy of the storage: the whole of it on the computer, and the sync, trash and storage-full parts of the iPhone's and Android's own code. Not tried yet: the live storage, a real phone, or the iPhone's new page, which needs a Mac to build.

   **Every tester needs the new Nocturne**, on computers and phones: since `0060`, older ones can't send captures' pictures.
7. **Clear the old buckets**, once every app has moved.
8. **Writing sync** (`writing-sync.md`) uses this from its first file, for pictures, audio and perhaps old versions. It can start any time after phase 2. Live typing and records stay in Supabase.

**Each app's switch:** copy its files over, check every size and hash, then release the version that uses R2. Testers must all update: an older version can't see new files. If an app gets real users before its turn, it needs two releases instead: one that reads both places, then one that writes to R2.

**Later, if wanted:** the installers and update feeds, on Vercel Blob now, are also large files downloaded by many. They'd go in a separate public bucket, never this one.

## Your steps

For phase 0, done:

1. Make a Cloudflare account and turn on R2. Expect to be asked for a payment card, though I couldn't confirm that from the docs.
2. Set a billing alert.
3. Sign in to Cloudflare's tool (`wrangler login`) on this computer. I can then make the buckets and deploy the Worker, when you say so.

Phase 2 went live on December 29, 2026: the shared secret, the Worker with its own bucket (`monospace-files`), the migrations (`0051` to `0053`; `0053` fixes the cleanup, which Supabase's API refused), and the cleanup, every hour. What's left:

1. Install the new Ballad on every computer you test with. One from before phase 2 can't add files to the cloud.
2. Try it with two computers: a shared table's map and music, and a file deleted and restored.

Phase 3 is live too: the website's storage page, with its switch on.

No domain is needed. The Worker's free `workers.dev` address will do, and a domain can replace it later.

## To settle

Nothing holds up the build. Before release: the storage limit for each plan, once costs and pricing are worked out.

## Risks

- **The Worker's daily limit is shared.** Past 100,000 requests on the Free plan, files stop loading in every app until midnight UTC. Move to Workers Paid before going live.
- **One more service to be down.** Files fail while everything else works, so each app must say so and let people try again, as Ballad's **Loading Map…** and **Retry** do.
- **A deletion past the trash is final.** I found no object versioning in R2's docs, so the cleanup gets the closest testing. If more than 5,000 trashed files run out of time at once it deletes none of them, and the daily check says so.
- **The shared secret leaking** would open every file to whoever knows its id. Tickets name which secret signed them, so it can be changed with no gap.
- **A free-for-all on downloads.** Egress costs nothing, but reads and requests do past the free amounts, so the Worker counts them by app.

## Sources

Cloudflare's docs, read December 28, 2026: [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [R2 limits](https://developers.cloudflare.com/r2/platform/limits/), [presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [Workers API for R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/), [data location](https://developers.cloudflare.com/r2/reference/data-location/), [consistency](https://developers.cloudflare.com/r2/reference/consistency/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/). Supabase: [Edge Functions pricing](https://supabase.com/docs/guides/functions/pricing); its storage prices are the ones in `writing-sync.md`.
