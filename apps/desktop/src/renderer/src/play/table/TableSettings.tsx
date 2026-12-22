import { SlidersHorizontalIcon } from 'lucide-react';
import { useState } from 'react';
import { SIDEBAR_ROW } from '@/components/shell/Sidebar';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { World } from '@/lib/model';
import { cn } from '@/lib/utils';
import { useVault } from '@/stores/vault';
import { allAutomations, AUTOMATIONS, MASTER_RULE, setTableRules, TABLE_RULE_INFO, tableRules, type TableRules } from './rules';

/**
 * Play → Table Settings: how a campaign plays, the GM's to set (play/table/
 * rules). From a campaign you run on Play's Home, the sidebar of Scenes and
 * of Play's window, Tabletop's Edit Campaign and Campaign Home. A setting
 * under another is grayed while that one's off. Automation: the master
 * switch (Apply Rules Automatically), then a toggle for each kind of
 * automation under it (rules AUTOMATIONS), off while it's off.
 */

/** A button (Edit Campaign, Campaign Home) that opens Table Settings. */
export function TableSettingsButton({ world, className, variant = 'outline' }: { world: World; className?: string; variant?: 'outline' | 'ghost' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant={variant} size="xs" className={className} onClick={() => setOpen(true)} title="Table Settings: how this campaign plays in Play">
        <SlidersHorizontalIcon /> Table Settings…
      </Button>
      {open && <TableSettingsDialog world={world} onClose={() => setOpen(false)} />}
    </>
  );
}

/** A sidebar row (Play's window, Scenes) that opens Table Settings. */
export function TableSettingsRow({ world }: { world: World }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={SIDEBAR_ROW}>
        <SlidersHorizontalIcon className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate">Table Settings</span>
      </button>
      {open && <TableSettingsDialog world={world} onClose={() => setOpen(false)} />}
    </>
  );
}

export function TableSettingsDialog({ world: initial, onClose }: { world: World; onClose: () => void }) {
  const world = useVault((s) => s.vault.worlds[initial.id]) ?? initial;
  const rules = tableRules(world);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100vh-64px)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Table Settings · {world.name || 'Untitled Campaign'}</DialogTitle>
          <DialogDescription>How this campaign plays in Play, for everyone at the table.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          <AutomationSettings world={world} rules={rules} />
          {TABLE_RULE_INFO.map((g) => (
            <section key={g.group} className="flex flex-col gap-2">
              <h3 className="label">{g.group}</h3>
              {g.rules.map((r) => (
                <SettingRow key={r.key} label={r.label} note={r.note} checked={rules[r.key]} disabled={r.under ? !rules[r.under] : false} indent={Boolean(r.under)} onChange={(v) => setTableRules(world, { [r.key]: v })} />
              ))}
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** One setting's row: its label, what it does, and its switch. */
function SettingRow({ label, note, checked, disabled, indent, onChange }: { label: string; note: string; checked: boolean; disabled?: boolean; indent?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 rounded-xl border p-3', indent && 'ml-5', disabled && 'opacity-50')}>
      <span className="flex flex-col gap-0.5">
        <span className="text-[13.5px] font-semibold">{label}</span>
        <span className="text-[12.5px] text-muted-foreground">{note}</span>
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}

/** Automation: Apply Rules Automatically, and each kind's own toggle under it (grayed and off while it's off), with All On and All Off. */
function AutomationSettings({ world, rules }: { world: World; rules: TableRules }) {
  const master = rules.applyRules;
  return (
    <section aria-label="Automation" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="label">Automation</h3>
        <span className="flex gap-1">
          <Button type="button" variant="ghost" size="xs" disabled={!master} onClick={() => setTableRules(world, allAutomations(true))}>
            All On
          </Button>
          <Button type="button" variant="ghost" size="xs" disabled={!master} onClick={() => setTableRules(world, allAutomations(false))}>
            All Off
          </Button>
        </span>
      </div>
      <SettingRow label={MASTER_RULE.label} note={MASTER_RULE.note} checked={master} onChange={(v) => setTableRules(world, { applyRules: v })} />
      {AUTOMATIONS.map((a) => (
        <SettingRow key={a.key} label={a.label} note={a.note} checked={rules[a.key]} disabled={!master} indent onChange={(v) => setTableRules(world, { [a.key]: v })} />
      ))}
    </section>
  );
}
