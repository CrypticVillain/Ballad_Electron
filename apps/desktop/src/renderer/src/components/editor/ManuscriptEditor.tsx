import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu, type PartialBlock } from '@blocknote/core';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import { getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote, type DefaultReactSuggestionItem } from '@blocknote/react';
import { BookOpenIcon, CircleUserIcon, ClapperboardIcon, ContactIcon, MapPinIcon, PenLineIcon, PlusIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useResolvedTheme } from '@/components/shared/useResolvedTheme';
import { createEntry, createInk, updateSceneContent } from '@/lib/actions';
import type { Entry, EntryKind, Scene, Section } from '@/lib/model';
import { kindInfo } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { usePreferences } from '@/stores/preferences';
import { schema, SCREENPLAY, SCREENPLAY_LABEL, SCREENPLAY_NEXT, type BalladEditor, type ScreenplayElement } from './schema';
import { DualToggle, ScriptAssist, type ScriptAssistHandle } from '@/film/script/ScriptAssist';
import { useWorldEntries } from '@/lib/shared';
import { editPending, editSaved } from '@/lib/idle';
import { InkPageContext } from './InkBlock';
import { TYPING_MS } from '@/stores/typing';
import { registerEditor, setActiveEditor } from './open';

/** A manuscript needs prose blocks, not media or tables: the slash menu keeps these. */
const SLASH_ITEMS = new Set(['paragraph', 'heading', 'heading_2', 'heading_3', 'quote', 'bullet_list', 'numbered_list', 'check_list', 'page_break']);

const KIND_ICON: Record<EntryKind, typeof CircleUserIcon> = { character: CircleUserIcon, place: MapPinIcon, lore: BookOpenIcon, crew: ContactIcon };

/** What @ and # name in each section. */
const TRIGGERS: Record<Section, { at: EntryKind[]; hash: EntryKind[] }> = {
  writing: { at: ['character', 'place'], hash: ['lore'] },
  film: { at: ['character', 'crew', 'place'], hash: [] },
  tabletop: { at: ['character', 'place'], hash: ['lore'] },
  play: { at: ['character', 'place'], hash: ['lore'] },
};

const PLACEHOLDER: Record<Section, string> = {
  writing: 'Start writing. @ names a character or place, # a piece of lore.',
  film: 'Start with a scene heading (INT. KITCHEN - NIGHT). Tab changes the element; @ names cast, crew or a location.',
  tabletop: 'What happened at the table? @ names an NPC or place, # a piece of lore.',
  play: 'What happened at the table? @ names an NPC or place, # a piece of lore.',
};

/** The editors on the page, by scene: what each holds now, ids and all (Read Aloud reads the script from here). */
const open = new Map<string, () => unknown[]>();
/** What a scene's editor holds now (its blocks with the editor's ids, unsaved typing too), if it's open. */
export const liveContent = (sceneId: string): unknown[] | undefined => open.get(sceneId)?.();

const isElement = (type: string): type is ScreenplayElement => (SCREENPLAY as readonly string[]).includes(type);

/** Whether the caret is at the very end of its block's text (so Enter would start a new block, not split this one). */
function caretAtEnd(): boolean {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const node = range.endContainer;
  const inline = (node instanceof Element ? node : node.parentElement)?.closest('.bn-inline-content');
  if (!inline) return false;
  const rest = document.createRange();
  rest.setStart(range.endContainer, range.endOffset);
  rest.setEnd(inline, inline.childNodes.length);
  return rest.toString().length === 0;
}

/**
 * ManuscriptEditor — one scene's text (BlockNote): a manuscript's prose, a
 * script's screenplay, a session's notes. Type @ to name a character or
 * place (in a script: cast, crew or a location), # for lore, or make a new
 * one on the spot; / for headings, quotes and breaks, and Handwriting (a
 * sheet to write or draw on with a pen, a finger or the mouse: not in a
 * script, and never counted as words or exported).
 *
 * In a script (`section` film) the screenplay elements come first: the bar
 * above picks one, Tab and Shift+Tab step through them, and Enter at the end
 * of one starts the usual next one (Character → Dialogue → Action).
 *
 * Saved a moment after you stop typing; the words you add count toward today.
 * While it's on the screen, Find and Replace and the side-by-side pane reach it through open.ts.
 * Mount it with key={scene.id}: the document is read once, when it mounts; what sync brings for the scene while it's
 * open comes through open.ts `reload`, once nobody's typing in it (stores/vault.ts takeSync).
 * `placeholder`: what an empty one says (a Tabletop note's, by its category).
 */
export function ManuscriptEditor({ scene, worldId, section, placeholder, paper = false }: { scene: Scene; worldId: string; section: Section; placeholder?: string; paper?: boolean }) {
  const theme = useResolvedTheme();
  const font = usePreferences((s) => s.manuscriptFont);
  // @ and # name what you can see: a player, what's shared with them.
  const entries = useWorldEntries();
  const script = section === 'film';
  const editor = useCreateBlockNote({
    schema,
    initialContent: scene.content.length
      ? (scene.content as PartialBlock<typeof schema.blockSchema, typeof schema.inlineContentSchema, typeof schema.styleSchema>[])
      : script
        ? [{ type: 'sceneHeading' }]
        : undefined,
    placeholders: { emptyDocument: placeholder ?? PLACEHOLDER[section], default: '' },
  });
  const [current, setCurrent] = useState<string>('paragraph');
  // A script's autocomplete (film/script): it takes Tab, arrows and Enter while it's showing.
  const assist = useRef<ScriptAssistHandle>(null);

  useEffect(() => {
    const read = () => editor.document as unknown[];
    open.set(scene.id, read);
    return () => {
      if (open.get(scene.id) === read) open.delete(scene.id);
    };
  }, [editor, scene.id]);

  // Debounced save: one vault write per pause in typing, flushed on unmount.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When something was last typed here; and whether the text is being replaced with what sync brought (no edit of yours). */
  const typedAt = useRef(-Infinity);
  const reloading = useRef(false);
  const save = (typed?: boolean) => updateSceneContent(scene.id, editor.document as unknown[], typed);
  useEffect(
    () => {
      const flush = (typed?: boolean) => {
        if (!timer.current) return;
        clearTimeout(timer.current);
        timer.current = null;
        save(typed);
        editSaved();
      };
      const typing = () => timer.current !== null || Date.now() - typedAt.current < TYPING_MS;
      const reload = (content: unknown[]) => {
        const at = editor.getTextCursorPosition().block.id;
        const into = editor.prosemirrorState.selection.$from.parentOffset;
        const blocks = content.length ? content : [{ type: script ? 'sceneHeading' : 'paragraph' }];
        reloading.current = true;
        try {
          editor.transact((tr) => {
            tr.setMeta('addToHistory', false);
            editor.replaceBlocks(editor.document, blocks as never);
          });
          // The caret stays in the paragraph it was in, if that's still there, and as far into it.
          if (editor.getBlock(at)) {
            editor.setTextCursorPosition(at, 'start');
            const { from, $from } = editor.prosemirrorState.selection;
            editor._tiptapEditor.commands.setTextSelection(from + Math.min(into, $from.parent.content.size));
          }
        } finally {
          reloading.current = false;
        }
      };
      const unregister = registerEditor({ sceneId: scene.id, editor, flush, typing, reload });
      return () => {
        flush();
        unregister();
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const setElement = (type: ScreenplayElement) => {
    const block = editor.getTextCursorPosition().block;
    editor.updateBlock(block, { type } as never);
    setCurrent(type);
    editor.focus();
  };

  /** A script's keys: Tab / Shift+Tab step through the elements; Enter at an element's end starts the next one. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!script || event.ctrlKey || event.metaKey || event.altKey) return;
    if (assist.current?.onKey(event)) return;
    if (document.querySelector('.bn-suggestion-menu')) return;
    const block = editor.getTextCursorPosition().block;
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const index = isElement(block.type) ? SCREENPLAY.indexOf(block.type) : -1;
      const next = index < 0 ? 'action' : SCREENPLAY[(index + (event.shiftKey ? -1 : 1) + SCREENPLAY.length) % SCREENPLAY.length]!;
      setElement(next);
    } else if (event.key === 'Enter' && !event.shiftKey && isElement(block.type) && caretAtEnd()) {
      event.preventDefault();
      event.stopPropagation();
      // An empty element (Enter twice) turns back into Action, as screenwriting apps do.
      const empty = Array.isArray(block.content) && block.content.length === 0;
      if (empty && block.type !== 'action') {
        setElement('action');
        return;
      }
      const type = SCREENPLAY_NEXT[block.type];
      const [inserted] = editor.insertBlocks([{ type } as never], block, 'after');
      if (inserted) editor.setTextCursorPosition(inserted, 'start');
      setCurrent(type);
    }
  };

  const screenplayItems = (): DefaultReactSuggestionItem[] =>
    SCREENPLAY.map((type) => ({
      title: SCREENPLAY_LABEL[type],
      group: 'Screenplay',
      icon: <ClapperboardIcon size={18} />,
      onItemClick: () => setElement(type),
    }));

  const handwritingItem: DefaultReactSuggestionItem = {
    title: 'Handwriting',
    subtext: 'Write or draw with a pen, a finger or the mouse',
    group: 'Ballad',
    aliases: ['handwriting', 'ink', 'draw', 'pen', 'sketch', 'write', 'scribble'],
    icon: <PenLineIcon size={18} />,
    onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'handwriting', props: { inkId: createInk(scene.id).id } } as never),
  };

  const slashItems = async (query: string) =>
    filterSuggestionItems(
      [...(script ? screenplayItems() : []), ...getDefaultReactSlashMenuItems(editor).filter((item) => SLASH_ITEMS.has((item as { key?: string }).key ?? '')), ...(script ? [] : [handwritingItem])],
      query,
    );

  /** @ or #: the world's entries of those kinds, then "New … “query”". */
  const mentionItems = (kinds: EntryKind[]) => async (query: string) => {
    const matches: DefaultReactSuggestionItem[] = entries
      .filter((e) => kinds.includes(e.kind) && e.name)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => {
        const Icon = KIND_ICON[entry.kind];
        return {
          title: entry.name,
          subtext: entry.tagline || undefined,
          icon: <Icon size={16} />,
          onItemClick: () => mention(editor, entry),
        };
      });
    const items = filterSuggestionItems(matches, query).slice(0, 8);
    const name = query.trim();
    if (name) {
      for (const kind of kinds) {
        items.push({
          title: `New ${kindInfo(kind, section).singular} “${name}”`,
          icon: <PlusIcon size={16} />,
          onItemClick: () => mention(editor, createEntry(worldId, kind, { name })),
        });
      }
    }
    return items;
  };

  const triggers = TRIGGERS[section];

  return (
    <InkPageContext.Provider value={scene.id}>
    <div onKeyDownCapture={onKeyDown} onFocusCapture={() => setActiveEditor(scene.id)}>
      {script && (
        <div role="toolbar" aria-label="Screenplay element" className="sticky top-0 z-10 mb-3 flex flex-wrap gap-1 bg-background px-[54px] py-2">
          {SCREENPLAY.map((type) => (
            <button
              key={type}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setElement(type)}
              aria-pressed={current === type}
              className={cn(
                'h-[26px] rounded-full border px-2.5 font-mono text-[10.5px] tracking-[0.06em] text-muted-foreground uppercase hover:text-foreground',
                current === type && 'border-foreground bg-foreground text-background-solid hover:text-background-solid',
              )}
            >
              {SCREENPLAY_LABEL[type]}
            </button>
          ))}
          <DualToggle editor={editor} current={current} />
          <span className="ml-auto self-center font-mono text-[10.5px] text-muted-foreground">Tab · Shift+Tab</span>
        </div>
      )}
      <BlockNoteView
        editor={editor}
        // On paper (a script's page) always light: BlockNote's own .dark class would bring the dark tokens back inside it.
        theme={paper ? 'light' : theme}
        slashMenu={false}
        className="ballad-editor"
        data-font={font}
        data-script={script ? '' : undefined}
        onSelectionChange={() => setCurrent(editor.getTextCursorPosition().block.type)}
        onChange={() => {
          if (reloading.current) return;
          typedAt.current = Date.now();
          if (timer.current) clearTimeout(timer.current);
          else editPending();
          timer.current = setTimeout(() => {
            timer.current = null;
            save();
            editSaved();
          }, 350);
        }}
      >
        <SuggestionMenuController triggerCharacter="/" getItems={slashItems} />
        <SuggestionMenuController triggerCharacter="@" getItems={mentionItems(triggers.at)} />
        {triggers.hash.length > 0 && <SuggestionMenuController triggerCharacter="#" getItems={mentionItems(triggers.hash)} />}
      </BlockNoteView>
      {script && <ScriptAssist editor={editor} ref={assist} />}
    </div>
    </InkPageContext.Provider>
  );
}

function mention(editor: BalladEditor, entry: Entry) {
  editor.insertInlineContent([{ type: 'mention', props: { entryId: entry.id, name: entry.name, kind: entry.kind } }, ' ']);
}
