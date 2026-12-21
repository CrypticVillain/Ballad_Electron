import { PenLineIcon } from 'lucide-react';
import { Portrait } from '@/components/shared/Portrait';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import type { World } from '@/lib/model';
import { SECTION_INFO } from '@/lib/sections';
import type { CardRef } from './model';
import type { Thing } from './things';

/** Boards → Add Linked Card: search the world's scenes and entries, and pick one. */
export function PickThing({ open, onClose, world, scenes, entries, onPick }: { open: boolean; onClose: () => void; world: World; scenes: Thing[]; entries: Thing[]; onPick: (ref: CardRef) => void }) {
  const row = (thing: Thing) => (
    <CommandItem
      key={thing.ref.id}
      value={`${thing.name} ${thing.kind} ${thing.line ?? ''} ${thing.ref.id}`}
      onSelect={() => {
        onClose();
        onPick(thing.ref);
      }}
    >
      {thing.entry ? <Portrait image={thing.entry.image} name={thing.name} className="size-5 rounded-full" text="text-[8px]" /> : <PenLineIcon />}
      <span className="truncate">{thing.name}</span>
      <CommandShortcut>{thing.kind}</CommandShortcut>
    </CommandItem>
  );
  return (
    <CommandDialog open={open} onOpenChange={(o) => !o && onClose()} title="Add Linked Card" description="Pick a scene or an entry: its card shows its name as it is now, and opens it" className="sm:max-w-[560px]">
      <CommandInput placeholder={`A scene, a person, a place in ${world.name || 'this world'}…`} />
      <CommandList className="max-h-[400px]">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {entries.length > 0 && <CommandGroup heading={world.section === 'film' ? 'Cast, Crew & Locations' : 'World Bible'}>{entries.map(row)}</CommandGroup>}
        {scenes.length > 0 && <CommandGroup heading={world.section === 'tabletop' ? 'Sessions & Notes' : `${SECTION_INFO[world.section].scene}s`}>{scenes.map(row)}</CommandGroup>}
      </CommandList>
    </CommandDialog>
  );
}
