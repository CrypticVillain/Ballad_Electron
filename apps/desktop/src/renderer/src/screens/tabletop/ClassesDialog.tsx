import { PlusIcon, XIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FIELD } from '@/components/shared/Field';
import { Hint } from '@/components/shared/Hint';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { updateRecord } from '@/lib/actions';
import { classesOf, isMulticlass, totalLevel } from '@/lib/multiclass';
import type { ClassEntry, PlayerCharacter } from '@/lib/model';
import { cn } from '@/lib/utils';
import { useCharacterRuleset } from '@/lib/rulesets/hooks';

/**
 * ClassesDialog — a character's classes by hand: each one's name (the SRD's
 * or any other), subclass, level and hit die; add one, take one out. It
 * changes only those, and (if left ticked, for more than one class) the
 * spell slots they give. Level Up is what adds features and hit points.
 */
export function ClassesDialog({ pc, onClose }: { pc: PlayerCharacter; onClose: () => void }) {
  const rules = useCharacterRuleset(pc);
  const [rows, setRows] = useState<(ClassEntry & { key: number })[]>(() => classesOf(pc).map((c, key) => ({ ...c, key })));
  const [slots, setSlots] = useState(true);
  const set = (key: number, changes: Partial<ClassEntry>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...changes } : r)));
  const total = totalLevel(rows);
  const several = rows.length > 1 || isMulticlass(pc);
  const names = rows.map((r) => r.className.trim().toLowerCase());
  const problem = total > 20 ? 'Levels add up to 20 at most.' : several && names.some((n) => !n) ? 'Every class needs a name.' : new Set(names).size < names.length ? 'Each class goes in once.' : '';

  /** A class named anew is the SRD's of that name, or none of them; its subclass is then its own. */
  const rename = (row: ClassEntry & { key: number }, className: string) => {
    const cls = rules.classOf({ className });
    set(row.key, { className, classId: cls?.id, subclassId: undefined, hitDie: cls?.hitDie ?? row.hitDie });
  };
  const save = () => {
    const next: ClassEntry[] = rows.map((r) => ({ className: r.className.trim(), subclass: r.subclass.trim(), level: r.level, classId: r.classId, subclassId: r.subclassId, hitDie: r.hitDie }));
    updateRecord('pcs', pc.id, rules.multiclass.changeClasses(pc, next, several && slots));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-4 overflow-y-auto sm:max-w-[640px]">
        <div className="flex flex-col gap-1">
          <DialogTitle>Classes</DialogTitle>
          <DialogDescription>Set each class and its level by hand. Hit points, features and proficiencies stay as they are on the sheet.</DialogDescription>
        </div>
        <datalist id="srd-classes">
          {rules.classes.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>
        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <li key={row.key} aria-label={row.className || `Class ${i + 1}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_64px_80px_28px] items-end gap-2">
              <Labeled label="Class">
                <Input aria-label={`Class ${i + 1}`} list="srd-classes" value={row.className} placeholder="Ranger" onChange={(e) => rename(row, e.target.value)} className={cn(FIELD, 'h-9')} />
              </Labeled>
              <Labeled label="Subclass">
                <Input aria-label={`Subclass ${i + 1}`} value={row.subclass} placeholder="—" onChange={(e) => set(row.key, { subclass: e.target.value, subclassId: undefined })} className={cn(FIELD, 'h-9')} />
              </Labeled>
              <Labeled label="Level">
                <Input
                  aria-label={`Level ${i + 1}`}
                  inputMode="numeric"
                  value={row.level}
                  onChange={(e) => set(row.key, { level: Math.max(1, Math.min(20, Number(e.target.value.replace(/\D/g, '')) || 1)) })}
                  onFocus={(e) => e.target.select()}
                  className={cn(FIELD, 'h-9 font-mono')}
                />
              </Labeled>
              <Labeled label="Hit Die">
                <SelectField label={`Hit die ${i + 1}`} value={row.hitDie ?? rules.classOf(row)?.hitDie ?? 8} onChange={(hitDie) => set(row.key, { hitDie })} options={[6, 8, 10, 12].map((d) => ({ value: d, label: `d${d}` }))} className="h-9 w-full" />
              </Labeled>
              <Hint label={`Take ${row.className || 'it'} out`}>
                <Button variant="ghost" size="icon-xs" className="mb-1.5" aria-label={`Remove ${row.className || 'class'}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
                  <XIcon />
                </Button>
              </Hint>
            </li>
          ))}
        </ul>
        <Button variant="outline" size="sm" className="self-start" disabled={total >= 20} onClick={() => setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, className: '', subclass: '', level: 1 }])}>
          <PlusIcon /> Add Class
        </Button>
        {several && (
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox checked={slots} onCheckedChange={(v) => setSlots(v === true)} /> Set the spell slots these classes give
          </label>
        )}
        <footer className="flex items-center gap-2 border-t pt-3">
          <span className="text-[13px] text-muted-foreground" role="status">
            {problem || `Level ${total} in all`}
          </span>
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={Boolean(problem)} onClick={save}>
            Save
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="label text-[9.5px]">{label}</span>
      {children}
    </div>
  );
}
