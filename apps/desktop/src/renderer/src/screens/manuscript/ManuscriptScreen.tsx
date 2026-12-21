import { Link, Navigate, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { ArrowLeftRightIcon, Columns2Icon, LayoutGridIcon, MaximizeIcon, MinimizeIcon, SearchIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { flushEditors } from '@/components/editor/open';
import { Empty } from '@/components/shared/bits';
import { Hint } from '@/components/shared/Hint';
import { TopBar } from '@/components/shared/TopBar';
import { Button } from '@/components/ui/button';
import { startBook } from '@/lib/actions';
import { useBooks, useCharacter, useLive, useRecord, useRole, useSection, useSectionInfo, useWorld } from '@/lib/hooks';
import type { Book, Scene, Section, World } from '@/lib/model';
import { JOURNAL } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { clampShare, usePreferences } from '@/stores/preferences';
import { useUi } from '@/stores/ui';
import { useVault } from '@/stores/vault';
import { closeFind, openFind, useFind } from '@/writing/manuscript/find/actions';
import { FindBar } from '@/writing/manuscript/find/FindBar';
import { Binder } from './Binder';
import { ScenePage, useScenePlace } from './ScenePage';
import { ScenePanel } from './ScenePanel';
import { SidePane } from './SidePane';
import { showBeside, toggleSidePane } from './beside';
import { ManuscriptTools } from '@/writing/manuscript/ManuscriptTools';
import { ScriptTools } from '@/film/script/ScriptTools';
import { ReadAloudBar } from '@/film/readaloud/ReadAloud';

/** /manuscript: opens the scene (script scene, session, journal entry) you last worked on in the open world. */
export function ManuscriptIndex() {
  const world = useWorld();
  const info = useSectionInfo();
  const journal = useRole() === 'player';
  const character = useCharacter();
  const books = useBooks();
  const scenes = useLive('scenes');
  const navigate = useNavigate();
  const last = useMemo(() => {
    const ids = new Set(books.map((b) => b.id));
    return scenes.filter((s) => ids.has(s.bookId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }, [books, scenes]);

  if (last) return <Navigate to="/manuscript/$sceneId" params={{ sceneId: last.id }} replace />;
  if (journal) {
    return (
      <main data-surface="editor" className="flex min-w-0 flex-1 items-center justify-center bg-background">
        <Empty
          title="No Journal Yet"
          action={
            character ? (
              <Button onClick={() => void navigate({ to: '/manuscript/$sceneId', params: { sceneId: startBook('', { ...JOURNAL, characterId: character.id }).id } })}>Start {character.name ? `${character.name.split(' ')[0]}’s` : 'Your'} Journal</Button>
            ) : (
              <Button onClick={() => void navigate({ to: '/' })}>Make A Character First</Button>
            )
          }
        >
          Your character’s own notes of each session: what happened, who they met, what they’re after. Kept with the character, apart from the GM’s session log.
        </Empty>
      </main>
    );
  }
  return (
    <main data-surface="editor" className="flex min-w-0 flex-1 items-center justify-center bg-background">
      <Empty
        title={`No ${info.book.title} Yet`}
        action={
          world && <Button onClick={() => void navigate({ to: '/manuscript/$sceneId', params: { sceneId: startBook(world.id).id } })}>Start {world.section === 'writing' ? 'A Book' : `The ${info.book.title}`}</Button>
        }
      >
        {world ? `Start the first ${info.book.title.toLowerCase()} in ${world.name}.` : `Make a ${info.container.toLowerCase()} first, from Home.`}
      </Empty>
    </main>
  );
}

/**
 * /manuscript/$sceneId — writing a scene (a script's scene, a session's
 * notes): the binder on the left, the text in the middle, the scene panel on
 * the right. Focus mode (Ctrl+Shift+F) leaves only the text (and the second
 * pane, if it's open).
 *
 * Side by side (Ctrl+\): a second pane beside the text shows another scene,
 * written in as this one is, or a world bible entry or research note to read
 * (SidePane). It's remembered on this computer, what it shows by book.
 * Ctrl+Shift+\ swaps the two scenes. With both open, the scene panel steps
 * aside when there isn't room for it.
 *
 * Find and Replace (Ctrl+F, Ctrl+H): the bar under the top bar (FindBar), in
 * the scene whose text had the focus last, or across the book.
 */
export function ManuscriptScreen() {
  const { sceneId } = useParams({ from: '/manuscript/$sceneId' });
  const scene = useRecord('scenes', sceneId);
  const book = useRecord('books', scene?.bookId);
  const part = useRecord('parts', scene?.partId);
  const world = useWorld();
  const section = useSection();
  const books = useBooks();
  const focus = useUi((s) => s.focus);

  // A scene of another world (or section, or the other Tabletop view's book) than the open one: back to this one's. (A
  // player's journal needs no campaign; a Tabletop note sits in no part.)
  const note = scene?.kind === 'note';
  if (!scene || !book || (!part && !note) || !books.some((b) => b.id === book.id)) return <Navigate to="/manuscript" replace />;
  return <Writing scene={scene} book={book} world={world} section={section} focus={focus} />;
}

function Writing({ scene, book, world, section, focus }: { scene: Scene; book: Book; world: World | undefined; section: Section; focus: boolean }) {
  const navigate = useNavigate();
  const router = useRouter();
  const { crumbs, note } = useScenePlace(scene, section);
  const writing = section === 'writing' && !note && Boolean(world);
  const sideOpen = usePreferences((s) => s.sidePane);
  const saved = usePreferences((s) => s.sidePanes[book.id] ?? null);
  const share = usePreferences((s) => s.sidePaneShare);
  const findOpen = useFind((s) => s.open);
  const panes = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  // The same scene is never open for writing twice: the second pane asks for another.
  const shows = saved?.kind === 'scene' && saved.id === scene.id ? null : saved;
  const sideScene = useRecord('scenes', shows?.kind === 'scene' ? shows.id : undefined);

  // Leaving a scene (the binder, Back, Ctrl+N): what's typed in either pane is saved before the next one reads it.
  useEffect(() => router.subscribe('onBeforeNavigate', () => flushEditors()), [router]);

  // Opening the scene the second pane shows (from the binder, say): the pane takes the one you were in.
  const previous = useRef(scene.id);
  useEffect(() => {
    const was = previous.current;
    previous.current = scene.id;
    const beside = usePreferences.getState().sidePanes[scene.bookId];
    const left = useVault.getState().vault.scenes[was];
    if (was !== scene.id && beside?.kind === 'scene' && beside.id === scene.id) showBeside(scene.bookId, left && !left.deletedAt ? { kind: 'scene', id: was } : null);
  }, [scene.id, scene.bookId]);

  /** The two scenes change places. */
  const swap = () => {
    if (!sideOpen || !sideScene) return;
    flushEditors();
    showBeside(sideScene.bookId, { kind: 'scene', id: scene.id });
    void navigate({ to: '/manuscript/$sceneId', params: { sceneId: sideScene.id } });
  };
  const swapRef = useRef(swap);
  swapRef.current = swap;

  // Ctrl+F find · Ctrl+H replace · Ctrl+\ side by side · Ctrl+Shift+\ swap (not while a dialog or popup is open).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Backslash' || key === '\\' || key === '|') {
        event.preventDefault();
        if (event.shiftKey) swapRef.current();
        else toggleSidePane();
      } else if (!event.shiftKey && (key === 'f' || key === 'h')) {
        event.preventDefault();
        openFind(key === 'h');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Dragging the line between the panes: the second one's share of their width. */
  const drag = (event: ReactPointerEvent) => {
    const box = panes.current?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    const at = (x: number) => clampShare((box.right - x) / box.width);
    const move = (e: PointerEvent) => setDragging(at(e.clientX));
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragging(null);
      usePreferences.getState().setPreference('sidePaneShare', at(e.clientX));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const width = dragging ?? share;
  const pill = 'rounded-full font-mono text-xs tracking-[0.08em] uppercase';

  return (
    <>
      {!focus && <Binder key={scene.id} book={book} sceneId={scene.id} />}
      <main data-surface="editor" className="flex min-w-0 flex-1 flex-col bg-background">
        <TopBar crumbs={crumbs}>
          {writing && world && !focus && <ManuscriptTools key={scene.id} scene={scene} book={book} world={world} />}
          {section === 'film' && world && !focus && <ScriptTools scene={scene} book={book} world={world} />}
          {(section === 'writing' || section === 'film') && !note && !focus && (
            <Button asChild variant="outline" size="sm" className={pill}>
              <Link to="/corkboard/$bookId" params={{ bookId: book.id }} aria-label="Corkboard">
                <LayoutGridIcon /> <span className="hidden @4xl/topbar:inline">Corkboard</span>
              </Link>
            </Button>
          )}
          <Hint label="Find And Replace · Ctrl+F, Ctrl+H">
            <Button variant="outline" size="icon-sm" className="rounded-full" aria-label="Find And Replace" aria-pressed={findOpen} onClick={() => (findOpen ? closeFind() : openFind(false))}>
              <SearchIcon />
            </Button>
          </Hint>
          <Hint label="Side By Side · Ctrl+\">
            <Button variant="outline" size="icon-sm" className="rounded-full" aria-label="Side By Side" aria-pressed={sideOpen} onClick={toggleSidePane}>
              <Columns2Icon />
            </Button>
          </Hint>
          {sideOpen && sideScene && (
            <Hint label="Swap The Scenes · Ctrl+Shift+\">
              <Button variant="outline" size="icon-sm" className="rounded-full" aria-label="Swap The Scenes" onClick={swap}>
                <ArrowLeftRightIcon />
              </Button>
            </Hint>
          )}
          <Button variant="outline" size="sm" className={pill} aria-label={focus ? 'Leave Focus' : 'Focus'} onClick={() => useUi.getState().setFocus(!focus)}>
            {focus ? <MinimizeIcon /> : <MaximizeIcon />}
            <span className="hidden @4xl/topbar:inline">{focus ? 'Leave Focus' : 'Focus'}</span>
          </Button>
        </TopBar>
        {/* Its own per scene (the screen stays, for the side pane): leaving a scene stops it, and the next one reads on. */}
        {section === 'film' && world && !note && <ReadAloudBar key={scene.id} scene={scene} book={book} world={world} />}
        {findOpen && <FindBar scene={scene} book={book} section={section} side={sideOpen && sideScene ? sideScene.id : null} />}
        <div className="@container/writing flex min-h-0 flex-1">
          <div ref={panes} className="flex min-w-0 flex-1 overflow-x-auto">
            <ScenePage key={scene.id} scene={scene} section={section} focus={focus} className="min-w-[320px]" style={{ flex: sideOpen ? `${1 - width} 1 0` : '1 1 0' }} />
            {sideOpen && (
              <>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize The Panes"
                  aria-valuemin={30}
                  aria-valuemax={70}
                  aria-valuenow={Math.round((1 - width) * 100)}
                  tabIndex={0}
                  onPointerDown={drag}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                    e.preventDefault();
                    usePreferences.getState().setPreference('sidePaneShare', clampShare(share + (e.key === 'ArrowLeft' ? 0.05 : -0.05)));
                  }}
                  className={cn('w-1.5 shrink-0 cursor-col-resize border-l bg-transparent outline-none hover:bg-border focus-visible:bg-ring', dragging !== null && 'bg-border')}
                />
                <SidePane book={book} scene={scene} section={section} shows={shows} focus={focus} style={{ flex: `${width} 1 0` }} />
              </>
            )}
          </div>
          {!focus && (
            <div className={sideOpen ? 'hidden @min-[960px]/writing:contents' : 'contents'}>
              <ScenePanel key={scene.id} scene={scene} section={section} />
            </div>
          )}
        </div>
      </main>
    </>
  );
}
