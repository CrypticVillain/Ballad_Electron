import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Field, FIELD } from '@/components/shared/Field';
import { confirmRulesetChange, RulesetField } from '@/components/shared/RulesetField';
import { SelectField } from '@/components/shared/SelectField';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { createWorld, restore, trashWorld, updateTabletop, updateFilm, updateWorld } from '@/lib/actions';
import { changedFields } from '@/lib/draft';
import { useLive, useRecord, useSection } from '@/lib/hooks';
import { FILM_FORMATS } from '@/lib/model';
import { campaignRulesetId } from '@/lib/rulesets';
import { tabletopDefaults, filmDefaults, SECTION_INFO, worldSection } from '@/lib/sections';
import { useProjectSync } from '@/stores/sync';
import { useUi } from '@/stores/ui';
import { CopyCampaignDialog } from '@/tabletop/copy/CopyCampaignDialog';
import { SyncDialog } from './SyncDialog';
import { SequelDialog } from '@/sequel/SequelDialog';
import { PlayersField } from '@/tabletop/members/Players';
import { TableSettingsButton } from '@/play/table/TableSettings';

/**
 * The world dialogs, opened from the world menu (the mark at the top of the
 * rail), Home's sidebar and search. In Filmmaking and Tabletop a world is a
 * production or a campaign, and the words follow:
 *
 *   New      a name, a genre and the world's "now" (a production's format, a
 *            campaign's ruleset); it opens with a first book (script, session log) ready
 *   Edit     the same, for the open one (Home edits them in place too); a new
 *            ruleset asks first (its characters aren't converted); a campaign's
 *            Table Settings (play/table/TableSettings: its automation and more)
 *   Delete   confirms; the toast after can undo it
 *   Copy     Tabletop: a new campaign from one, with what you pick (tabletop/copy)
 *   Sync     the same project on your other computers (SyncDialog)
 *   Sequel   Writing and Filmmaking: a new world or production that follows one, with what you pick (sequel/)
 */
export function WorldDialogs() {
  const dialog = useUi((s) => s.world);
  const close = () => useUi.getState().openWorldDialog(null);
  return (
    <>
      <WorldForm open={dialog?.kind === 'create' || dialog?.kind === 'edit'} id={dialog?.kind === 'edit' ? dialog.id : null} onClose={close} />
      <DeleteWorld id={dialog?.kind === 'delete' ? dialog.id : null} onClose={close} />
      <CopyCampaignDialog id={dialog?.kind === 'copy' ? dialog.id : null} onClose={close} />
      <SequelDialog id={dialog?.kind === 'sequel' ? dialog.id : null} onClose={close} />
      <SyncDialog id={dialog?.kind === 'sync' ? dialog.id : null} onClose={close} />
    </>
  );
}

function WorldForm({ open, id, onClose }: { open: boolean; id: string | null; onClose: () => void }) {
  const navigate = useNavigate();
  const world = useRecord('worlds', id);
  const openSection = useSection();
  // A campaign made from Play is Tabletop's.
  const section = world?.section ?? worldSection(openSection);
  const info = SECTION_INFO[section];
  const blank = { name: '', genre: '', era: '', format: filmDefaults().format, ruleset: tabletopDefaults().ruleset };
  // Only what's changed here is kept and saved: the rest shows as it is now, should it change on another computer.
  const [changes, setChanges] = useState<Partial<typeof blank>>({});
  useEffect(() => {
    if (open) setChanges({});
  }, [open, id]);
  const now = world
    ? { name: world.name, genre: world.genre, era: world.era, format: world.film?.format ?? blank.format, ruleset: world.tabletop ? campaignRulesetId(world) : blank.ruleset }
    : blank;
  const draft = { ...now, ...changes };
  const set = (more: Partial<typeof blank>) => setChanges((c) => ({ ...c, ...more }));

  const save = async () => {
    if (world && section === 'tabletop' && !(await confirmRulesetChange(campaignRulesetId(world), draft.ruleset))) return;
    const values = { name: draft.name.trim() || `Untitled ${info.container}`, genre: draft.genre.trim(), era: draft.era.trim() };
    // (One deleted on another computer while this was open isn't made again.)
    if (id && !world) return onClose();
    const target = world ?? createWorld({ ...values, section }).world;
    if (world) {
      const changed = changedFields({ name: world.name, genre: world.genre, era: world.era }, values);
      if (Object.keys(changed).length) updateWorld(world.id, changed);
    }
    if (section === 'film' && (!world || draft.format !== now.format)) updateFilm(target.id, { format: draft.format });
    if (section === 'tabletop' && (!world || draft.ruleset !== now.ruleset)) updateTabletop(target.id, { ruleset: draft.ruleset });
    if (!world) void navigate({ to: '/' });
    onClose();
  };
  const placeholder = { writing: 'The Glass Archipelago', film: 'How Glass Is Made', tabletop: 'The Sunken Lantern' }[section];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-black uppercase">
            {world ? 'Edit' : 'New'} {info.container}
          </DialogTitle>
          <DialogDescription>
            {section === 'film'
              ? 'A video, a short or a feature: its script, shots, schedule, budget, cast and crew. You can change all of this later.'
              : section === 'tabletop'
                ? 'Its session log, the party’s sheets, encounters, a bestiary, NPCs, places and lore. You can change all of this later.'
                : world
                  ? 'Its name, genre and the year it is now in its own calendar.'
                  : 'Its own books, characters, places, lore and timeline. You can change all of this later.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Name">
            <Input autoFocus value={draft.name} placeholder={placeholder} maxLength={80} onChange={(e) => set({ name: e.target.value })} className={FIELD} />
          </Field>
          <div className={section === 'tabletop' ? 'flex flex-col gap-3' : 'grid grid-cols-2 gap-3'}>
            <Field label="Genre">
              <Input value={draft.genre} placeholder={section === 'film' ? 'Documentary' : 'Low Fantasy'} onChange={(e) => set({ genre: e.target.value })} className={FIELD} />
            </Field>
            {section === 'film' ? (
              <Field label="Format">
                <SelectField label="Format" value={draft.format} onChange={(format) => set({ format })} options={FILM_FORMATS.map((f) => ({ value: f as string, label: f }))} />
              </Field>
            ) : section === 'tabletop' ? (
              <Field label="Ruleset">
                <RulesetField value={draft.ruleset} onChange={(ruleset) => set({ ruleset })} />
              </Field>
            ) : (
              <Field label="Now (Its Year)">
                <Input value={draft.era} placeholder="402 A.F." onChange={(e) => set({ era: e.target.value })} className={FIELD} />
              </Field>
            )}
          </div>
          {world && section === 'tabletop' && <PlayersField worldId={world.id} />}
          {world && section === 'tabletop' && (
            <div className="flex flex-col gap-1.5">
              <span className="label">Table Settings</span>
              <span className="flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-muted-foreground">How it plays in Play: what the rules do by themselves, and what’s done by hand.</span>
                <TableSettingsButton world={world} />
              </span>
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{world ? 'Save' : `Create ${info.container}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteWorld({ id, onClose }: { id: string | null; onClose: () => void }) {
  const navigate = useNavigate();
  const world = useRecord('worlds', id);
  const info = SECTION_INFO[world?.section ?? 'writing'];
  const books = useLive('books').filter((b) => b.worldId === id).length;
  const entries = useLive('entries').filter((e) => e.worldId === id).length;
  const sync = useProjectSync(id);
  const synced = Boolean(sync && sync.state !== 'off');
  const remove = () => {
    if (!world) return;
    trashWorld(world.id);
    void navigate({ to: '/' });
    toast(`${info.container} Deleted`, { description: world.name || `Untitled ${info.container}`, action: { label: 'Undo', onClick: () => restore('worlds', world.id) } });
  };
  return (
    <AlertDialog open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="sm:max-w-[420px]">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {world?.name || `This ${info.container}`}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its {books === 1 ? 'book' : `${books} books`} and {entries === 1 ? '1 world-bible entry' : `${entries} world-bible entries`} go with it{synced ? ', here and on your other computers' : ''}. You can undo it straight after.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline">Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant="destructive" onClick={remove}>
              Delete {info.container}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
