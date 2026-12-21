import { Navigate, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { CopyIcon, StickyNoteIcon, Trash2Icon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Empty } from '@/components/shared/bits';
import { Sidebar, SidebarLink, SidebarSection } from '@/components/shell/Sidebar';
import { confirmDelete } from '@/components/tabletop/Sharing';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { useRole, useSection, useWorld, useWorldRecords } from '@/lib/hooks';
import { byOrder, type World } from '@/lib/model';
import { createBoard, deleteBoard, duplicateBoard } from './actions';
import { BoardCanvas } from './BoardCanvas';
import type { Board } from './model';

/**
 * Boards (/boards, /boards/$boardId): a world's freeform plotting boards, as
 * many as you like, in Writing, Filmmaking and Tabletop. A campaign's boards
 * are its GM's: a player's view has no Boards, and Play's table is never
 * sent them (main/table.ts). The canvas is BoardCanvas.
 */

/** A page of Boards: where there's a world of your own to plot (else Home). Never a player's. */
function BoardsOnly({ children }: { children: (world: World) => ReactNode }) {
  const section = useSection();
  const world = useWorld();
  const player = useRole() === 'player';
  if (section === 'play' || player || !world) return <Navigate to="/" replace />;
  return <>{children(world)}</>;
}

/** /boards: the first board, or how to start. */
export function BoardsIndex() {
  return <BoardsOnly>{(world) => <IndexBody world={world} />}</BoardsOnly>;
}

function IndexBody({ world }: { world: World }) {
  const boards = useWorldRecords('boards');
  const navigate = useNavigate();
  const first = [...boards].sort(byOrder)[0];
  if (first) return <Navigate to="/boards/$boardId" params={{ boardId: first.id }} replace />;
  return (
    <>
      <BoardsSidebar world={world} />
      <main data-surface="diagram" className="flex min-w-0 flex-1 items-center justify-center bg-background">
        <Empty title="No Boards Yet" action={<Button onClick={() => void navigate({ to: '/boards/$boardId', params: { boardId: createBoard(world.id).id } })}>New Board</Button>}>
          A canvas to plot on: cards for your ideas, scenes and people, frames to group them, and lines between them.
        </Empty>
      </main>
    </>
  );
}

/** /boards/$boardId: one board. */
export function BoardScreen() {
  const { boardId } = useParams({ from: '/boards/$boardId' });
  return <BoardsOnly>{(world) => <ScreenBody world={world} boardId={boardId} />}</BoardsOnly>;
}

function ScreenBody({ world, boardId }: { world: World; boardId: string }) {
  const board = useWorldRecords('boards').find((b) => b.id === boardId);
  if (!board) return <Navigate to="/boards" replace />;
  return (
    <>
      <BoardsSidebar world={world} />
      <BoardCanvas key={board.id} board={board} world={world} />
    </>
  );
}

function BoardsSidebar({ world }: { world: World }) {
  const boards = [...useWorldRecords('boards')].sort(byOrder);
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const open = (board: Board) => void navigate({ to: '/boards/$boardId', params: { boardId: board.id } });
  const remove = (board: Board) =>
    confirmDelete({
      noun: 'Board',
      name: board.name || 'Untitled Board',
      area: `${world.section}:boards`,
      extra: board.cards.length ? 'Its cards go with it; the scenes and entries they stand for stay.' : undefined,
      remove: () => deleteBoard(board.id),
      after: () => path === `/boards/${board.id}` && void navigate({ to: '/boards' }),
    });
  return (
    <Sidebar title="Boards" addLabel="New Board" onAdd={() => open(createBoard(world.id))}>
      <SidebarSection title={`Boards · ${boards.length}`}>
        {boards.map((board) => (
          <ContextMenu key={board.id}>
            <ContextMenuTrigger className="block">
              <SidebarLink to={`/boards/${board.id}`} icon={StickyNoteIcon} label={board.name || 'Untitled Board'} meta={board.cards.length || undefined} />
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={() => open(duplicateBoard(board))}>
                <CopyIcon /> Duplicate Board
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onSelect={() => remove(board)}>
                <Trash2Icon /> Delete Board
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </SidebarSection>
      <p className="mt-auto px-2.5 text-xs text-muted-foreground">
        Double-click the board for a card. Drag it to pan, scroll to zoom, Shift + drag to pick several.{world.section === 'tabletop' && ' Only the GM sees boards.'}
      </p>
    </Sidebar>
  );
}
