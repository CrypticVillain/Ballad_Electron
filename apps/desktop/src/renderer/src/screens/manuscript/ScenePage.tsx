import { useMemo, type CSSProperties } from 'react';
import { ManuscriptEditor } from '@/components/editor/ManuscriptEditor';
import { updateScene } from '@/lib/actions';
import { useLive, useRecord, useWorld } from '@/lib/hooks';
import { byOrder, type Scene, type Section } from '@/lib/model';
import { SECTION_INFO } from '@/lib/sections';
import { roman } from '@/lib/text';
import { cn } from '@/lib/utils';
import { usePreferences } from '@/stores/preferences';
import { useAutoRevision, useEditorKey } from '@/writing/manuscript/ManuscriptTools';
import { NOTE_INFO } from './notes';
import { useSessionNumber } from './ScenePanel';

/** Where a scene sits and what it's called: its book, act and number, in its section's words. */
export function useScenePlace(scene: Scene, section: Section) {
  const book = useRecord('books', scene.bookId);
  const part = useRecord('parts', scene.partId || undefined);
  const pov = useRecord('entries', scene.povId);
  const parts = useLive('parts');
  const scenes = useLive('scenes');
  const session = useSessionNumber(scene);
  const info = SECTION_INFO[section];
  // A player's journal is made of entries (a session, as they saw it).
  const sceneNoun = book?.audience === 'player' ? 'Entry' : info.scene;
  const note = scene.kind === 'note' ? NOTE_INFO[scene.category ?? 'general'] : null;
  const partNumber = useMemo(() => (part ? parts.filter((p) => p.bookId === part.bookId).sort(byOrder).findIndex((p) => p.id === part.id) + 1 : 0), [parts, part]);
  const sceneNumber = useMemo(
    () => (section === 'tabletop' ? session : scenes.filter((s) => s.partId === part?.id).sort(byOrder).findIndex((s) => s.id === scene.id) + 1),
    [section, session, scenes, part?.id, scene.id],
  );
  const bookTitle = book?.title || `Untitled ${info.book.title}`;
  const crumbs = note ? [bookTitle, 'Notes', note.label] : [bookTitle, `${book?.partNoun ?? info.book.partNoun} ${roman(partNumber)}`, `${sceneNoun} ${sceneNumber}`];
  return { book, part, pov, note, sceneNoun, partNumber, sceneNumber, crumbs };
}

/**
 * ScenePage — a scene being written: where it sits, its title and its text,
 * in a scrolling pane of its own (the manuscript's, or the second pane
 * beside it: two scenes written side by side). A script is on paper unless
 * that's turned off; a manuscript or session never is.
 */
export function ScenePage({ scene, section, focus, className, style }: { scene: Scene; section: Section; focus: boolean; className?: string; style?: CSSProperties }) {
  const world = useWorld();
  const scriptPaper = usePreferences((s) => s.scriptPaper);
  const paper = section === 'film' && scriptPaper;
  const { book, pov, note, sceneNoun, partNumber, sceneNumber } = useScenePlace(scene, section);
  // A Writing scene's own tools (writing/manuscript): an automatic revision now and then.
  useAutoRevision(scene, section === 'writing' && !note && Boolean(world));
  const editorKey = useEditorKey(scene.id);
  return (
    <div className={cn('min-w-0 overflow-x-hidden overflow-y-auto', paper && 'px-6', className)} style={style} data-selectable data-writing-pane="">
      {/* A script on paper (Settings → Appearance, Scripts On Plain Paper): a white page no style reaches, on the editor surface. */}
      <article
        data-paper={paper || undefined}
        className={cn(
          'mx-auto flex w-full max-w-[700px] flex-col gap-4 px-12 pt-10 pb-32',
          focus && 'max-w-[760px] pt-16',
          section === 'film' && 'max-w-[760px]',
          paper && 'my-7 min-h-[1050px] rounded-[3px] border border-black/10 bg-white px-[54px] pb-24 text-[#0a0a0a] shadow-[0_1px_2px_rgb(0_0_0/0.06)]',
        )}
      >
        <div className="flex flex-col gap-1.5">
          <span className="font-mono text-[11.5px] tracking-[0.08em] text-link uppercase">
            {note ? (
              <>
                {note.label}
                {scene.pinned && ' · Pinned'}
              </>
            ) : (
              <>
                {book?.partNoun} {roman(partNumber)} · {sceneNoun} {sceneNumber}
                {pov && section === 'writing' && ` · POV ${pov.name.split(' ')[0]}`}
                {scene.when && section !== 'writing' && ` · ${scene.when}`}
              </>
            )}
          </span>
          {/* Wraps instead of scrolling sideways; Enter goes to the text. */}
          <textarea
            aria-label={`${note ? 'Note' : sceneNoun} title`}
            rows={1}
            value={scene.title}
            placeholder={`UNTITLED ${(note?.label ?? sceneNoun).toUpperCase()}`}
            onChange={(e) => updateScene(scene.id, { title: e.target.value.replace(/\n/g, ' ') })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              e.currentTarget.closest('article')?.querySelector<HTMLElement>('.bn-editor')?.focus();
            }}
            className="field-sizing-content w-full resize-none overflow-hidden bg-transparent font-display text-[40px] leading-[1.05] font-black uppercase outline-none placeholder:text-muted-foreground/40"
          />
        </div>
        <div className="-mx-[54px]">
          <ManuscriptEditor key={`${scene.id}:${editorKey}`} scene={scene} worldId={world?.id ?? ''} section={section} paper={paper} placeholder={note ? `${note.placeholder} @ names an NPC or place; / makes a checklist or a heading.` : undefined} />
        </div>
      </article>
    </div>
  );
}
