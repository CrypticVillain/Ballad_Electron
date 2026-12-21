import { useNavigate } from '@tanstack/react-router';
import { CaseSensitiveIcon, ChevronDownIcon, ChevronUpIcon, ReplaceIcon, Undo2Icon, WholeWordIcon, XIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { flushEditors, setActiveEditor, useOpenEditors } from '@/components/editor/open';
import { confirmDelete } from '@/components/shared/Confirm';
import { PillTabs } from '@/components/shared/bits';
import { FIELD } from '@/components/shared/Field';
import { Hint } from '@/components/shared/Hint';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Book, Scene, Section } from '@/lib/model';
import { SECTION_INFO } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { NOTE_INFO } from '@/screens/manuscript/notes';
import { bookScenes, closeFind, findInScenes, replaceInScenes, undoPoint, useFind, type FindScope } from './actions';
import { caretAfter, clearMarks, findInEditor, markMatches, replaceInEditor, reveal, type Place } from './editor';

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

/**
 * FindBar — Find and Replace, under a scene's top bar (Ctrl+F finds, Ctrl+H
 * replaces). In the scene: the matches marked in the text, the count,
 * Previous and Next (Enter, Shift+Enter), Replace and Replace All. In the
 * whole book: every scene's matches listed with the words around them (click
 * one to go to it), and Replace All after a confirm, undone in one go.
 * Match Case and Whole Word work in both. Replacing keeps each match's style
 * and leaves mentions and handwriting alone (find.ts); it doesn't count
 * toward today's words.
 *
 * "The scene" is the one whose text had the focus last (side by side, there
 * are two).
 */
export function FindBar({ scene, book, section, side }: { scene: Scene; book: Book; section: Section; side: string | null }) {
  const navigate = useNavigate();
  const find = useFind();
  const query = useMemo(() => ({ text: find.text, matchCase: find.matchCase, wholeWord: find.wholeWord }), [find.text, find.matchCase, find.wholeWord]);
  const targetId = useOpenEditors((o) => (side && o.active === side ? side : scene.id));
  const open = useOpenEditors((o) => o.editors[targetId]);
  const findBox = useRef<HTMLInputElement>(null);
  const replaceBox = useRef<HTMLInputElement>(null);
  const [undo, setUndo] = useState<{ label: string; run: () => void } | null>(null);
  const info = SECTION_INFO[section];
  const sceneNoun = book.audience === 'player' ? 'Entry' : scene.kind === 'note' ? 'Note' : info.scene;
  const bookNoun = book.audience === 'player' ? 'Journal' : section === 'tabletop' ? 'Log' : section === 'film' ? 'Script' : 'Book';

  // The open scene's matches, found again as its text changes.
  const [version, setVersion] = useState(0);
  useEffect(() => open?.editor.onChange(() => setVersion((v) => v + 1)), [open]);
  // `version`: the editor stays the same object as its text changes.
  const places = useMemo(() => (open ? findInEditor(open.editor, query) : []), [open, query, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [current, setCurrent] = useState(0);
  const index = places.length ? Math.min(current, places.length - 1) : -1;

  // The bar takes the focus each time it's asked for (Ctrl+F, Ctrl+H).
  useEffect(() => {
    const box = find.replacing && find.text ? replaceBox.current : findBox.current;
    box?.focus();
    box?.select();
  }, [find.asked]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Goes to a match in the text: marked as the current one, scrolled to. */
  const show = (i: number, list: Place[] = places) => {
    setCurrent(i);
    const at = list[i];
    if (open && at) requestAnimationFrame(() => reveal(open.editor, at));
  };

  // A new search (or another scene): the first match from the caret on, or the one picked in the book's list.
  const goTo = find.goTo;
  useEffect(() => {
    if (!open) return;
    const list = findInEditor(open.editor, query);
    if (goTo?.sceneId === open.sceneId) {
      useFind.setState({ goTo: null });
      show(Math.min(goTo.index, Math.max(0, list.length - 1)), list);
      return;
    }
    const caret = open.editor.prosemirrorState.selection.from;
    const i = list.findIndex((p) => p.to >= caret);
    if (find.scope === 'scene') show(i < 0 ? 0 : i, list);
    else setCurrent(i < 0 ? 0 : i);
  }, [open, query, goTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // The matches marked in the text (not in the book's list alone: the open scene's are marked too).
  useEffect(() => {
    if (!open) return;
    markMatches(open.editor, places, index);
    return clearMarks;
  }, [open, places, index]);

  const step = (by: 1 | -1) => places.length && show((index + by + places.length) % places.length);

  const close = () => {
    const at = places[index];
    closeFind();
    if (open && at) caretAfter(open.editor, at);
  };

  const replaceOne = () => {
    const at = places[index];
    if (!open || !at) return;
    open.flush();
    replaceInEditor(open.editor, [at], find.replacement);
    open.flush(false);
    const next = findInEditor(open.editor, query);
    const i = next.findIndex((p) => p.from >= at.from + find.replacement.length);
    if (next.length) show(i < 0 ? 0 : i, next);
  };

  const offerUndo = (title: string, description: string, run: () => number) => {
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      setUndo(null);
      const left = run();
      toast(left ? 'Undone, Mostly' : 'Replace Undone', left ? { description: `${many(left, sceneNoun.toLowerCase())} changed since ${left === 1 ? 'was' : 'were'} left as ${left === 1 ? 'it is' : 'they are'}.` } : undefined);
    };
    setUndo({ label: title, run: once });
    toast(title, { description, duration: 12_000, action: { label: 'Undo', onClick: once } });
  };

  const replaceAllHere = () => {
    if (!open || !places.length) return;
    const count = places.length;
    const done = undoPoint([open.sceneId]);
    replaceInEditor(open.editor, places, find.replacement);
    open.flush(false);
    offerUndo(`Replaced ${many(count, 'Match', 'Matches')}`, `In this ${sceneNoun.toLowerCase()}. Ctrl+Z in the text undoes it too.`, done());
  };

  // ── The whole book ──
  const scenesById = useVault((s) => s.vault.scenes);
  const parts = useVault((s) => s.vault.parts);
  const deferred = useDeferredValue(query);
  const results = useMemo(
    () => (find.scope === 'book' && deferred.text ? findInScenes(bookScenes(book.id), deferred) : []),
    // bookScenes reads the vault: found again when the book's scenes or acts change.
    [find.scope, deferred, book.id, scenesById, parts], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const total = results.reduce((n, r) => n + r.matches.length, 0);

  const openMatch = (sceneId: string, i: number) => {
    useFind.setState({ goTo: { sceneId, index: i } });
    setActiveEditor(sceneId);
    if (sceneId !== scene.id && sceneId !== side) void navigate({ to: '/manuscript/$sceneId', params: { sceneId } });
  };

  const replaceAllBook = async () => {
    // What's typed in an open scene counts: saved first, then found again.
    flushEditors();
    const found = findInScenes(bookScenes(book.id), query);
    const count = found.reduce((n, r) => n + r.matches.length, 0);
    if (!count) return;
    const ok = await confirmDelete(
      `Replace ${many(count, 'Match', 'Matches')}?`,
      `“${find.text}” becomes ${find.replacement ? `“${find.replacement}”` : 'nothing (it’s deleted)'} in ${many(found.length, sceneNoun.toLowerCase())} of this ${bookNoun.toLowerCase()}. Undo puts them back.`,
      'Replace All',
    );
    if (!ok) return;
    const done = replaceInScenes(
      found.map((r) => r.scene.id),
      query,
      find.replacement,
    );
    offerUndo(`Replaced ${many(done.count, 'Match', 'Matches')}`, `In ${many(done.scenes, sceneNoun.toLowerCase())}.`, done.undo);
  };

  const onFindKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && find.scope === 'scene') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' && results[0]) {
      e.preventDefault();
      openMatch(results[0].scene.id, 0);
    }
  };

  const set = (changes: Partial<ReturnType<typeof useFind.getState>>) => useFind.setState(changes);
  const status = !find.text
    ? ''
    : find.scope === 'book'
      ? total
        ? `${many(total, 'Match', 'Matches')} · ${many(results.length, sceneNoun)}`
        : 'No Matches'
      : places.length
        ? `${index + 1} of ${places.length}`
        : 'No Matches';
  const scopes: { value: FindScope; label: string }[] = [
    { value: 'scene', label: `This ${sceneNoun}` },
    { value: 'book', label: `Whole ${bookNoun}` },
  ];

  return (
    <div
      role="search"
      aria-label="Find And Replace"
      className="flex shrink-0 flex-col gap-2 border-b bg-background px-6 py-2"
      onKeyDown={(e) => {
        // Esc anywhere in the bar closes it (and not Focus mode, too).
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Input ref={findBox} aria-label="Find" placeholder="Find" value={find.text} onChange={(e) => set({ text: e.target.value })} onKeyDown={onFindKey} className={cn(FIELD, 'h-8 w-56')} />
        <span aria-live="polite" className="min-w-[88px] font-mono text-[11px] text-muted-foreground tabular-nums">
          {status}
        </span>
        {find.scope === 'scene' && (
          <>
            <IconToggle label="Previous Match · Shift+Enter" onClick={() => step(-1)} disabled={!places.length}>
              <ChevronUpIcon />
            </IconToggle>
            <IconToggle label="Next Match · Enter" onClick={() => step(1)} disabled={!places.length}>
              <ChevronDownIcon />
            </IconToggle>
          </>
        )}
        <IconToggle label="Match Case" pressed={find.matchCase} onClick={() => set({ matchCase: !find.matchCase })}>
          <CaseSensitiveIcon />
        </IconToggle>
        <IconToggle label="Whole Word" pressed={find.wholeWord} onClick={() => set({ wholeWord: !find.wholeWord })}>
          <WholeWordIcon />
        </IconToggle>
        <PillTabs label="Where To Find" value={find.scope} options={scopes} onChange={(scope) => set({ scope })} />
        <IconToggle label="Show Replace · Ctrl+H" pressed={find.replacing} onClick={() => set({ replacing: !find.replacing })}>
          <ReplaceIcon />
        </IconToggle>
        <IconToggle label="Close Find · Esc" onClick={close} className="ml-auto">
          <XIcon />
        </IconToggle>
      </div>
      {find.replacing && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            ref={replaceBox}
            aria-label="Replace With"
            placeholder="Replace with"
            value={find.replacement}
            onChange={(e) => set({ replacement: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && find.scope === 'scene') {
                e.preventDefault();
                replaceOne();
              }
            }}
            className={cn(FIELD, 'h-8 w-56')}
          />
          {find.scope === 'scene' && (
            <Button variant="outline" size="sm" disabled={index < 0} onClick={replaceOne}>
              Replace
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={find.scope === 'scene' ? !places.length : !total} onClick={() => (find.scope === 'scene' ? replaceAllHere() : void replaceAllBook())}>
            Replace All
          </Button>
          {undo && (
            <Button variant="ghost" size="sm" onClick={undo.run}>
              <Undo2Icon /> Undo Replace
            </Button>
          )}
        </div>
      )}
      {find.scope === 'book' && find.text && (
        <div aria-label="Matches In The Book" role="list" className="-mx-2 max-h-[38vh] overflow-y-auto">
          {results.map(({ scene: s, matches }) => (
            <div key={s.id} role="listitem" className="flex flex-col py-1">
              <span className="label px-2 py-0.5">
                {s.title || (s.kind === 'note' ? `Untitled ${NOTE_INFO[s.category ?? 'general'].label}` : `Untitled ${sceneNoun}`)} · {matches.length}
              </span>
              {matches.slice(0, 50).map((m, i) => (
                <button key={i} type="button" onClick={() => openMatch(s.id, i)} className="truncate rounded-md px-2 py-1 text-left text-[13px] hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
                  <span className="text-muted-foreground">{m.before}</span>
                  <mark className="rounded-[3px] bg-primary/25 px-0.5 text-foreground">{m.text}</mark>
                  <span className="text-muted-foreground">{m.after}</span>
                </button>
              ))}
              {matches.length > 50 && <span className="px-2 py-1 text-[12px] text-muted-foreground">And {many(matches.length - 50, 'more')} in this {sceneNoun.toLowerCase()}.</span>}
            </div>
          ))}
          {!results.length && <p className="px-2 py-1 text-[12.5px] text-muted-foreground">Nothing in this {bookNoun.toLowerCase()} matches. Names linked with @ or # aren’t searched: they’re their entries’ names.</p>}
        </div>
      )}
    </div>
  );
}

function IconToggle({ label, pressed, onClick, disabled, className, children }: { label: string; pressed?: boolean; onClick: () => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <Hint label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label.split(' · ')[0]}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className={cn('rounded-full', pressed && 'bg-primary/12 text-primary hover:bg-primary/18 hover:text-primary', className)}
      >
        {children}
      </Button>
    </Hint>
  );
}
