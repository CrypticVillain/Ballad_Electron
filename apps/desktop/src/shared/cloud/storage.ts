/**
 * storage.ts — an account's cloud storage as every Monospace app shows it
 * (docs/cloudflare-files.md): what each app takes of it, the plan's limit,
 * what was added this month, how long the trash is kept, and what's in it.
 * The numbers are the server's (the suite's migration 0051); nothing here is
 * about what a file is, which only the app that sealed it can read.
 */

/** The suite's apps, as the server names them. */
export const APPS = { ballad: 'Ballad', harmony: 'Harmony', libretto: 'Libretto', nocturne: 'Nocturne', overture: 'Overture', transpose: 'Transpose' } as const;
export const appName = (app: string): string => (Object.hasOwn(APPS, app) ? APPS[app as keyof typeof APPS] : app);

/** How long deleted files may be kept, in days (0: they're deleted at once). */
export const KEEP_DAYS = [0, 1, 3, 7, 14, 30] as const;
export const keepText = (days: number): string => (days === 0 ? 'Don’t Keep Them' : days === 1 ? '1 Day' : `${days} Days`);

/**
 * One app's part of the storage: files, the trash, what's on its way in or out (it takes room meanwhile), what was
 * added this month, its own keep time (null: the account's), and what it still has in the old storage (it counts
 * once the app moves).
 */
export type AppStorage = { app: string; moved: boolean; bytes: number; files: number; trashBytes: number; trashFiles: number; movingBytes: number; addedBytes: number; addedFiles: number; keepDays: number | null; oldBytes: number };
export type StorageUse = { plan: { name: string; bytes: number }; used: number; files: number; keepDays: number; apps: AppStorage[] };

/** A file in the trash, for the page: Ballad's say what they were (`what`: the collection it was in, and its name), when their note opens; anyone else's are for their own app to name. */
export type TrashItem = { id: string; app: string; size: number; title: string | null; what: { collection: string; name: string } | null; deleted: number; goes: number; restoring: boolean; /** Asked back, but there's nowhere on this computer to put it (its campaign or character isn't here). */ stuck: boolean };
/** What the Storage page shows. `left`: files of this computer's that didn't fit, so they aren't in the account. */
export type StorageHere = { use: StorageUse; trash: TrashItem[]; left: number };
/** A keep time or an emptied trash: how many files, how much. */
export type Amount = { files: number; bytes: number };

/** An app's whole part, trash and all. */
export const appBytes = (a: AppStorage): number => a.bytes + a.trashBytes + a.movingBytes;
