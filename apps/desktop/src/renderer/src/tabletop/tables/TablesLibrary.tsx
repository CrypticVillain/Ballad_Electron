import { useNavigate } from '@tanstack/react-router';
import { ClipboardPasteIcon, CopyIcon, DicesIcon, EyeOffIcon, MessageSquareShareIcon, PlusIcon, SearchIcon, SparklesIcon, TablePropertiesIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Empty, PillTabs } from '@/components/shared/bits';
import { AREA, Field, FIELD } from '@/components/shared/Field';
import { SIDEBAR_ROW, SIDEBAR_ROW_ON } from '@/components/shell/Sidebar';
import { confirmDelete } from '@/components/tabletop/Sharing';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useRole, useWorld } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { addRow, addSampleTables, createTable, deleteTable, duplicateTable, pasteRows, tablesIn, updateTable } from './actions';
import { TableChat } from './chat';
import { parseRows } from './import';
import type { RandomTable, TableRow } from './model';
import { issuesOf, rollTable, toRanges, toWeights, type TableResult } from './roll';

/**
 * Tabletop → Library → Tables (/library/tables?id=…, the GM's): the
 * campaign's random tables. Make one (or add Ballad's samples), name it, pick
 * its rows by weight or by a die's range, type or paste its rows (a list, a
 * document's table, Markdown, CSV), and roll it here. What's wrong (a gap in
 * the ranges, a table it rolls on that isn't there) shows above the rows, and
 * it isn't rolled until it's fixed. In Play's window, Roll To The Chat puts it
 * in the table's chat, for everyone or the GM alone.
 */
export function TablesLibrary({ id }: { id?: string }) {
  const navigate = useNavigate();
  const world = useWorld();
  const role = useRole();
  const all = useVault((s) => s.vault.randomTables);
  const tables = useMemo(() => (world ? tablesIn(all, world.id) : []), [all, world]);
  const [query, setQuery] = useState('');
  const open = (tableId?: string) => void navigate({ to: '/library/$kind', params: { kind: 'tables' }, search: tableId ? { id: tableId } : {} });
  const table = tables.find((t) => t.id === id) ?? tables[0];
  const q = query.trim().toLowerCase();
  const shown = q ? tables.filter((t) => `${t.name} ${t.notes ?? ''} ${t.rows.map((r) => r.text).join(' ')}`.toLowerCase().includes(q)) : tables;

  if (role === 'player') return <Empty title="The GM’s Tables">A campaign’s random tables are its GM’s to make and roll.</Empty>;
  if (!world) return <Empty title="No Campaign Open">Open a campaign in Tabletop to make its random tables.</Empty>;
  const make = () => open(createTable(world.id).id);
  const samples = () => {
    const n = addSampleTables(world.id);
    toast(n ? `${n} Sample ${n === 1 ? 'Table' : 'Tables'} Added` : 'The Samples Are Here Already', { description: n ? 'Ballad’s own: rumors, the road, its weather and what’s in a pack.' : undefined });
    const first = tablesIn(useVault.getState().vault.randomTables, world.id).find((t) => t.name === 'Road Encounters');
    if (n && first) open(first.id);
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[300px] shrink-0 flex-col gap-3 border-r px-3 py-4">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search tables" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${tables.length} ${tables.length === 1 ? 'table' : 'tables'}`} className={cn(FIELD, 'h-8 pl-8')} />
          </div>
          <Button size="sm" onClick={make}>
            <PlusIcon /> New Table
          </Button>
        </div>
        <nav aria-label="Tables" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {shown.map((t) => (
            <button key={t.id} type="button" onClick={() => open(t.id)} aria-current={t.id === table?.id ? 'page' : undefined} className={cn(SIDEBAR_ROW, t.id === table?.id && SIDEBAR_ROW_ON)}>
              <TablePropertiesIcon className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 flex-1 truncate">{t.name || 'Untitled Table'}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{t.mode === 'range' ? t.die : `${t.rows.length}`}</span>
            </button>
          ))}
          {q && !shown.length && <p className="px-2 py-4 text-[12.5px] text-muted-foreground">Nothing matches.</p>}
        </nav>
        <Button variant="outline" size="sm" onClick={samples}>
          <SparklesIcon /> Add Sample Tables
        </Button>
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">
        {table ? (
          <TablePage key={table.id} table={table} tables={tables} onGone={() => open()} onOpen={open} />
        ) : (
          <Empty
            title="No Tables Yet"
            action={
              <div className="flex gap-2">
                <Button onClick={make}>
                  <PlusIcon /> New Table
                </Button>
                <Button variant="outline" onClick={samples}>
                  <SparklesIcon /> Add Sample Tables
                </Button>
              </div>
            }
          >
            Rumors, encounters on the road, what’s in a goblin’s pockets: rows picked by weight or by a die, rolled here or in Play’s chat (/table Name).
          </Empty>
        )}
      </div>
    </div>
  );
}

const NUMBER = 'h-8 w-14 rounded-md border bg-background px-1.5 text-center font-mono text-[12.5px] outline-none focus:border-ring';
const whole = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Math.trunc(Number(v)));

function TablePage({ table, tables, onGone, onOpen }: { table: RandomTable; tables: RandomTable[]; onGone: () => void; onOpen: (id: string) => void }) {
  const chat = useContext(TableChat);
  const [results, setResults] = useState<(TableResult & { at: number })[]>([]);
  const [pasting, setPasting] = useState(false);
  const issues = issuesOf(table, tables);
  const set = (changes: Partial<RandomTable>) => updateTable(table.id, changes);
  const setRow = (rowId: string, changes: Partial<TableRow>) => set({ rows: table.rows.map((r) => (r.id === rowId ? { ...r, ...changes } : r)) });
  const roll = (to?: 'all' | 'gm') => {
    const result = rollTable(table, tables);
    if ('error' in result) return void toast.error('Not Rolled', { description: result.error });
    setResults((list) => [{ ...result, at: Date.now() }, ...list].slice(0, 6));
    if (to && chat) {
      chat.post(result, to === 'gm');
      toast(to === 'gm' ? 'Rolled For The GM' : 'Rolled To The Chat', { description: result.text, duration: 2500 });
    }
  };
  const remove = () => confirmDelete({ noun: 'Table', name: table.name || 'Untitled Table', area: 'tabletop:tables', remove: () => deleteTable(table.id), after: onGone });
  const setMode = (mode: RandomTable['mode']) => {
    if (mode === table.mode) return;
    set(mode === 'range' ? { mode, ...toRanges(table.rows) } : { mode, rows: toWeights(table.rows) });
  };

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-8 pt-7 pb-16">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Table name" value={table.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} className={cn(FIELD, 'min-w-48 flex-1 text-lg font-semibold')} />
        <Button onClick={() => roll()}>
          <DicesIcon /> Roll
        </Button>
        {chat && (
          <>
            <Button variant="outline" onClick={() => roll('all')}>
              <MessageSquareShareIcon /> Roll To The Chat
            </Button>
            <Button variant="outline" onClick={() => roll('gm')}>
              <EyeOffIcon /> Roll For The GM
            </Button>
          </>
        )}
      </div>
      {results.length > 0 && (
        <section aria-label="Rolled" aria-live="polite" className="flex flex-col gap-1.5">
          {results.map((r, i) => (
            <div key={r.at + r.rowId} data-result className={cn('flex flex-col gap-0.5 rounded-xl border px-4 py-2.5', i === 0 ? 'border-primary/60 bg-primary/5' : 'opacity-70')}>
              <span className="font-serif text-[15px] leading-snug">{r.text}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {r.total} on {r.die}
                {r.rolls.map((x) => ` · ${x.label === x.expression ? x.expression : x.label}: ${x.total}`).join('')}
              </span>
            </div>
          ))}
        </section>
      )}
      <Field label="Notes (for you)">
        <Input value={table.notes ?? ''} placeholder="When to roll it" onChange={(e) => set({ notes: e.target.value })} className={FIELD} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          label="Rows are picked"
          value={table.mode}
          onChange={setMode}
          options={[
            { value: 'range', label: 'By A Die Roll' },
            { value: 'weight', label: 'By Weight' },
          ]}
        />
        {table.mode === 'range' ? (
          <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            Roll
            <input aria-label="Dice" value={table.die} onChange={(e) => set({ die: e.target.value.trim() })} className="h-8 w-20 rounded-md border bg-background px-2 font-mono text-[12.5px] text-foreground outline-none focus:border-ring" />
          </label>
        ) : (
          <span className="text-[12.5px] text-muted-foreground">A row of 3 comes up three times as often as a row of 1.</span>
        )}
      </div>
      {issues.length > 0 && (
        <ul role="alert" aria-label="Problems" className="flex flex-col gap-1 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2.5 text-[12.5px] text-destructive">
          {issues.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 px-1 font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
          <span className={table.mode === 'range' ? 'w-[124px]' : 'w-14'}>{table.mode === 'range' ? 'Roll' : 'Weight'}</span>
          <span>Result</span>
        </div>
        <ol aria-label="Rows" className="flex flex-col gap-1.5">
          {table.rows.map((r, i) => (
            <li key={r.id} className="flex items-center gap-2">
              {table.mode === 'range' ? (
                <span className="flex items-center gap-1">
                  <input aria-label={`Row ${i + 1} from`} type="number" value={r.from ?? ''} onChange={(e) => setRow(r.id, { from: whole(e.target.value) })} className={NUMBER} />
                  <span className="text-muted-foreground">–</span>
                  <input aria-label={`Row ${i + 1} to`} type="number" value={r.to ?? ''} onChange={(e) => setRow(r.id, { to: whole(e.target.value) })} className={NUMBER} />
                </span>
              ) : (
                <input aria-label={`Row ${i + 1} weight`} type="number" min={1} value={r.weight ?? ''} onChange={(e) => setRow(r.id, { weight: whole(e.target.value) })} className={NUMBER} />
              )}
              <Input aria-label={`Row ${i + 1}`} value={r.text} placeholder="What it says: {2d6} rolls dice, [[Another Table]] rolls on it" onChange={(e) => setRow(r.id, { text: e.target.value })} className={cn(FIELD, 'h-8 flex-1')} />
              <Button variant="ghost" size="icon-sm" aria-label={`Take out row ${i + 1}`} onClick={() => set({ rows: table.rows.filter((x) => x.id !== r.id) })}>
                <XIcon />
              </Button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={() => addRow(table)}>
            <PlusIcon /> Add Row
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPasting(true)}>
            <ClipboardPasteIcon /> Paste Rows
          </Button>
        </div>
        <p className="px-1 text-[12px] text-muted-foreground">In a row, {'{2d6}'} rolls dice and [[Table Name]] rolls on another of the campaign’s tables. In Play’s chat: /table {table.name || 'Name'} (or /gtable, for you alone).</p>
      </section>
      <div className="flex gap-2 border-t pt-4">
        <Button variant="ghost" size="sm" onClick={() => onOpen(duplicateTable(table).id)}>
          <CopyIcon /> Duplicate
        </Button>
        <Button variant="ghost" size="sm" onClick={remove} className="text-destructive hover:text-destructive">
          <Trash2Icon /> Delete Table
        </Button>
      </div>
      <PasteRows table={table} open={pasting} onClose={() => setPasting(false)} />
    </div>
  );
}

/** Paste Rows: a list, a document's table, Markdown or CSV, read into rows (shown before they go in). */
function PasteRows({ table, open, onClose }: { table: RandomTable; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const pasted = useMemo(() => parseRows(text), [text]);
  const done = (add: boolean) => {
    pasteRows(table, pasted, add);
    setText('');
    onClose();
  };
  const same = pasted.mode === table.mode;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-64px)] flex-col sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-black uppercase">Paste Rows</DialogTitle>
          <DialogDescription>A list (“1-3 Wolves”, “3x Rain”, or just lines), a table copied from a document, Markdown or CSV.</DialogDescription>
        </DialogHeader>
        <Textarea aria-label="Rows to paste" value={text} rows={8} placeholder={'d6,Weather\n1-3,Clear\n4-5,Rain\n6,"Fog, thick"'} onChange={(e) => setText(e.target.value)} className={cn(AREA, 'max-h-64 font-mono text-[12.5px]')} />
        <p aria-live="polite" className="text-[12.5px] text-muted-foreground">
          {pasted.rows.length ? `${pasted.rows.length} ${pasted.rows.length === 1 ? 'row' : 'rows'}, ${pasted.mode === 'range' ? `by a roll of ${pasted.die}` : 'by weight'}.` : 'Nothing to paste yet.'}
        </p>
        {pasted.rows.length > 0 && (
          <ol className="max-h-40 overflow-y-auto rounded-lg border px-3 py-2 text-[12.5px]">
            {pasted.rows.slice(0, 50).map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-14 shrink-0 font-mono text-muted-foreground">{pasted.mode === 'range' ? (r.from === r.to ? r.from : `${r.from}–${r.to}`) : `×${r.weight}`}</span>
                <span className="truncate">{r.text}</span>
              </li>
            ))}
          </ol>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {same && table.rows.some((r) => r.text.trim()) && (
            <Button variant="outline" disabled={!pasted.rows.length} onClick={() => done(true)}>
              Add To The Rows
            </Button>
          )}
          <Button disabled={!pasted.rows.length} onClick={() => done(false)}>
            Replace The Rows
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
