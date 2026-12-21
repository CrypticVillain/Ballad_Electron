import { Link } from '@tanstack/react-router';
import { ChevronsUpDownIcon, ExternalLinkIcon, XIcon } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { Empty, Label, SpecRow } from '@/components/shared/bits';
import { Hint } from '@/components/shared/Hint';
import { Portrait } from '@/components/shared/Portrait';
import { InkSurface } from '@/components/ink/InkSurface';
import { NoteFace, useNoteInk } from '@/components/ink/NoteSheet';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { NOTE_SIZE } from '@/lib/ink';
import { useBooks, useLive, useRecord, useWorldRecords } from '@/lib/hooks';
import { byOrder, live, type Book, type Entry, type Scene, type Section } from '@/lib/model';
import { kindInfo, SECTION_INFO } from '@/lib/sections';
import { useWorldEntries } from '@/lib/shared';
import { cn } from '@/lib/utils';
import type { SidePaneShows } from '@/stores/preferences';
import { useVault } from '@/stores/vault';
import type { ResearchNote } from '@/writing/research/model';
import { showBeside, toggleSidePane } from './beside';
import { NOTE_INFO } from './notes';
import { ScenePage } from './ScenePage';

/**
 * SidePane — the manuscript's second pane (side by side): another scene of
 * the world's books, written in and saved like the first; or something to
 * read while writing, a world bible entry or (Writing) a research note.
 * Picked from the list at its top; the same scene never opens in both.
 */
export function SidePane({ book, scene, section, shows, focus, style }: { book: Book; scene: Scene; section: Section; shows: SidePaneShows | null; focus: boolean; style?: CSSProperties }) {
  const sideScene = useRecord('scenes', shows?.kind === 'scene' ? shows.id : undefined);
  const entries = useWorldEntries();
  const entry = shows?.kind === 'entry' ? entries.find((e) => e.id === shows.id) : undefined;
  const research = useRecord('research', shows?.kind === 'research' ? shows.id : undefined);
  const books = useBooks();
  // A scene the open view can't see (another book's, the GM's from a player's) isn't shown.
  const scene2 = sideScene && books.some((b) => b.id === sideScene.bookId) ? sideScene : undefined;
  const pick = (next: SidePaneShows) => showBeside(book.id, next);

  return (
    <section aria-label="Side By Side" className="flex min-w-[320px] flex-col" style={style}>
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b px-3">
        <Picker section={section} current={scene.id} shows={shows} label={scene2?.title || entry?.name || research?.title || ''} onPick={pick} />
        <Hint label="Close Side By Side · Ctrl+\">
          <Button variant="ghost" size="icon-sm" aria-label="Close Side By Side" className="ml-auto rounded-full" onClick={toggleSidePane}>
            <XIcon />
          </Button>
        </Hint>
      </div>
      {scene2 ? (
        <ScenePage key={scene2.id} scene={scene2} section={section} focus={focus} className="flex-1" />
      ) : entry ? (
        <EntryView key={entry.id} entry={entry} section={section} />
      ) : research ? (
        <ResearchView key={research.id} note={research} />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <Empty title="Side By Side">
            Pick a {SECTION_INFO[section].scene.toLowerCase()} to write in beside this one, or {section === 'writing' ? 'an entry or a research note' : 'an entry'} to keep in view, from the list above.
          </Empty>
        </div>
      )}
    </section>
  );
}

/** The list of what the pane can show: the books' scenes, then the world bible, then (Writing) research. Type to narrow it. */
function Picker({ section, current, shows, label, onPick }: { section: Section; current: string; shows: SidePaneShows | null; label: string; onPick: (shows: SidePaneShows) => void }) {
  const [open, setOpen] = useState(false);
  const books = useBooks();
  const scenes = useLive('scenes');
  const parts = useLive('parts');
  const entries = useWorldEntries();
  const research = useWorldRecords('research');
  const info = SECTION_INFO[section];
  const groups = useMemo(() => {
    const order = new Map(parts.map((p) => [p.id, p.order]));
    return books.map((b) => {
      const partOrder = parts.filter((p) => p.bookId === b.id).sort(byOrder).map((p) => p.id);
      const inBook = scenes.filter((s) => s.bookId === b.id && s.id !== current && (s.kind === 'note' || order.has(s.partId)));
      const sorted = inBook.sort((x, y) => Number(x.kind === 'note') - Number(y.kind === 'note') || partOrder.indexOf(x.partId) - partOrder.indexOf(y.partId) || x.order - y.order);
      return { book: b, scenes: sorted };
    });
  }, [books, scenes, parts, current]);
  const kinds = info.kinds.map((kind) => ({ kind, label: kindInfo(kind, section).plural, entries: entries.filter((e) => e.kind === kind && e.name).sort((a, b) => a.name.localeCompare(b.name)) }));
  const choose = (next: SidePaneShows) => {
    onPick(next);
    setOpen(false);
  };
  const sceneName = (s: Scene) => s.title || (s.kind === 'note' ? `Untitled ${NOTE_INFO[s.category ?? 'general'].label}` : `Untitled ${info.scene}`);
  const what = shows?.kind === 'scene' ? info.scene : shows?.kind === 'research' ? 'Research' : shows?.kind === 'entry' ? 'Entry' : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label="Show Beside" className="max-w-[min(100%,320px)] min-w-0 justify-between gap-2 rounded-full">
          {what && <span className="label shrink-0">{what}</span>}
          <span className="truncate">{label || (what ? 'Untitled' : 'Pick What To Show')}</span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] p-0">
        <Command>
          <CommandInput placeholder="Find a scene, entry or note…" aria-label="Find what to show" />
          <CommandList className="max-h-[50vh]">
            <CommandEmpty>Nothing by that name.</CommandEmpty>
            {groups.map(({ book: b, scenes: list }) =>
              list.length ? (
                <CommandGroup key={b.id} heading={b.title || `Untitled ${info.book.title}`}>
                  {list.map((s) => (
                    <CommandItem key={s.id} value={`${s.id} ${sceneName(s)}`} onSelect={() => choose({ kind: 'scene', id: s.id })}>
                      <span className="truncate">{sceneName(s)}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null,
            )}
            {kinds.map(({ kind, label: heading, entries: list }) =>
              list.length ? (
                <CommandGroup key={kind} heading={heading}>
                  {list.map((e) => (
                    <CommandItem key={e.id} value={`${e.id} ${e.name}`} onSelect={() => choose({ kind: 'entry', id: e.id })}>
                      <span className="truncate">{e.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null,
            )}
            {section === 'writing' && research.length > 0 && (
              <CommandGroup heading="Research">
                {research.map((n) => (
                  <CommandItem key={n.id} value={`${n.id} ${n.title}`} onSelect={() => choose({ kind: 'research', id: n.id })}>
                    <span className="truncate">{n.title || 'Untitled Note'}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const PAGE = 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-8 pt-7 pb-16';

/** An entry to read beside the text: who or what it is, its spec rows, its About (or a document's sheet) and handwriting. */
function EntryView({ entry, section }: { entry: Entry; section: Section }) {
  const info = kindInfo(entry.kind, section);
  const ink = useVault((s) => live(s.vault.inks).find((i) => i.entryId === entry.id));
  const specs = entry.specs.filter((s) => s.value.trim());
  return (
    <div className={PAGE} data-writing-pane="">
      <div className="flex items-center gap-3.5">
        <Portrait image={entry.image} name={entry.name} className="size-14 rounded-2xl" text="text-base" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <Label>{entry.document ? 'Document' : info.singular}</Label>
          <h2 className="truncate font-display text-2xl leading-tight font-black uppercase">{entry.name || 'Untitled'}</h2>
          {entry.tagline && <p className="truncate text-[13.5px] text-muted-foreground">{entry.tagline}</p>}
        </div>
      </div>
      {specs.length > 0 && (
        <dl className="flex flex-col gap-1.5">
          {specs.map((s, i) => (
            <SpecRow key={i} label={s.label}>
              {s.value}
            </SpecRow>
          ))}
        </dl>
      )}
      {entry.document ? <DocumentView entry={entry} /> : entry.about ? <p className="text-[14.5px] leading-relaxed whitespace-pre-wrap">{entry.about}</p> : <p className="text-[13px] text-muted-foreground">Nothing written about {entry.name || 'it'} yet.</p>}
      {ink && !entry.via && <InkSurface ink={ink} editable={false} />}
      <OpenLink to={`/bible/${entry.kind}/${entry.id}`} label={`Open ${entry.name || 'It'}`} />
    </div>
  );
}

function DocumentView({ entry }: { entry: Entry }) {
  const ink = useNoteInk({ strokes: entry.ink ?? [], save: () => undefined, writing: false, editable: false, onDone: () => undefined });
  return (
    <div className="relative w-full overflow-hidden rounded-md bg-background shadow-[0_0_0_1px_rgb(0_0_0/0.12),0_6px_24px_rgb(0_0_0/0.12)]" style={{ aspectRatio: `${NOTE_SIZE.width} / ${NOTE_SIZE.height}` }}>
      <NoteFace ink={ink} label="Document" text={entry.about} writing={false} />
    </div>
  );
}

/** A research note to read beside the text. */
function ResearchView({ note }: { note: ResearchNote }) {
  const ink = useVault((s) => live(s.vault.inks).find((i) => i.researchId === note.id));
  const link = /^https?:\/\//i.test(note.source.trim());
  return (
    <div className={PAGE} data-writing-pane="">
      <div className="flex flex-col gap-1">
        <Label>Research</Label>
        <h2 className="font-display text-2xl leading-tight font-black uppercase">{note.title || 'Untitled Note'}</h2>
        {note.source &&
          (link ? (
            <a href={note.source.trim()} target="_blank" rel="noreferrer" className="truncate text-[13px] text-link hover:underline">
              {note.source}
            </a>
          ) : (
            <p className="text-[13px] text-muted-foreground">{note.source}</p>
          ))}
      </div>
      {note.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {note.tags.map((t) => (
            <span key={t} className="rounded-full border px-2.5 py-0.5 text-[12px]">
              #{t}
            </span>
          ))}
        </div>
      )}
      <p className={cn('text-[14.5px] leading-relaxed whitespace-pre-wrap', !note.body && 'text-muted-foreground')}>{note.body || 'Nothing written yet.'}</p>
      {ink && <InkSurface ink={ink} editable={false} />}
      <OpenLink to={`/writing/research/${note.id}`} label="Open The Note" />
    </div>
  );
}

function OpenLink({ to, label }: { to: string; label: string }) {
  return (
    <Button asChild variant="outline" size="sm" className="self-start rounded-full">
      <Link to={to}>
        <ExternalLinkIcon /> {label}
      </Link>
    </Button>
  );
}
