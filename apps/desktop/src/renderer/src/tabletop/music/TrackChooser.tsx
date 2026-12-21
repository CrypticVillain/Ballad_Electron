import { MusicIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { FIELD } from '@/components/shared/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useLive } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { formatDuration } from './actions';

/** Tabletop → Music: a button that picks one of the Library's tracks (not those `taken`), for music, ambience or a sound effect. */
export function TrackChooser({ label, taken, onPick }: { label: string; taken: string[]; onPick: (trackId: string) => void }) {
  const library = useLive('music');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const choices = library.filter((t) => !taken.includes(t.id) && (!q || t.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <PlusIcon /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-2 p-2">
        <Input aria-label="Search the Library’s music" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the Library’s music" className={cn(FIELD, 'h-8')} />
        <ul className="flex max-h-64 flex-col overflow-y-auto">
          {choices.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(t.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted"
              >
                <MusicIcon className="size-3.5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{t.name || 'Untitled Track'}</span>
                <span className="font-mono text-[10.5px] text-muted-foreground">{formatDuration(t.duration)}</span>
              </button>
            </li>
          ))}
          {!choices.length && <li className="px-2 py-4 text-center text-[12px] text-muted-foreground">{library.length ? 'Nothing else matches.' : 'The Library has no music yet: Library → Music → Add Music.'}</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
