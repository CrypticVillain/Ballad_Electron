/**
 * AppearancePanel.tsx — the suite's appearance controls, the same in every
 * app's Settings › Appearance and in the setup: a live preview, the style
 * gallery, light or dark, the text font, effects, and "Apply to all Monospace
 * apps".
 *
 * It only shows and reports: the app holds the appearance (and applies it with
 * applyAppearance.ts). The preview is a small app window drawn whole in the
 * style you point at (hover or keyboard focus; else the one in use): its
 * tokens (tokens.css lets any element carry its own data-style, and
 * data-mode="light" keeps it light inside a dark window) and its touches,
 * effects included (touches-preview.css, for [data-preview]). Light or dark is
 * the preview's own, so either can be seen without changing the app's.
 *
 * Its text is English unless the app passes `translate`, which is asked for
 * every piece it shows (the styles' names and blurbs among them), "{0}"
 * standing for what changes.
 *
 * The source is the suite repo's themes/ folder (Monospace-Suite_Electron);
 * the copies in the apps are written by `npm run themes` there. Don't edit a copy.
 */
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { SURFACES, TEXT_FONTS, THEME_MODES, type Appearance, type SurfaceKind } from '../../../../shared/themes/appearance';
import { DEFAULT_STYLE, STYLES, STYLE_SECTIONS, suiteStyle, type StyleId, type SuiteStyle } from '../../../../shared/themes/styles';

/** An app's way to show text in its own language: the English, with "{0}", "{1}"… for what changes. */
export type Translate = (english: string, args?: unknown[]) => string;
/** English, its blanks filled in. */
const english: Translate = (text, args) => (args ? text.replace(/\{(\d+)\}/g, (all, i: string) => (args[Number(i)] === undefined ? all : String(args[Number(i)]))) : text);
/** A sentence with a part in it shown apart (bold, say): the text before "{0}" and after it. */
const around = (text: string) => {
  const at = text.indexOf('{0}');
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 3)];
};

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

const LABEL = 'font-mono text-[10.5px] tracking-[var(--label-tracking)] text-muted-foreground uppercase';
const FOCUS = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribeDark = (onChange: () => void) => {
  darkQuery.addEventListener('change', onChange);
  return () => darkQuery.removeEventListener('change', onChange);
};

function Segments<T extends string>({ label, value, options, onPick, small }: { label: string; value: T; options: readonly { id: T; name: string }[]; onPick: (id: T) => void; small?: boolean }) {
  return (
    <div role="group" aria-label={label} className={cx('flex gap-1 rounded-[calc(var(--radius)+2px)] border border-border bg-muted', small ? 'p-0.5' : 'p-1')}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onPick(o.id)}
          className={cx(
            'min-w-0 flex-1 rounded-[var(--radius)] border font-medium',
            // A label wraps rather than spill out when the column is narrow.
            small ? 'h-[24px] px-2.5 text-xs whitespace-nowrap' : 'min-h-[32px] px-2 py-1 text-[13px] leading-tight',
            FOCUS,
            value === o.id ? 'border-border bg-card text-foreground shadow-xs' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}

/**
 * A small app window in one style: module bar, sidebar, a page with a heading,
 * text, buttons and an avatar, and the status bar. It carries the same hooks
 * the apps give touches.css (.rail-ink, data-panes, data-surface, .font-display,
 * .uppercase, data-slot), so it shows what the style does to them.
 */
export function StylePreview({ style, mode, text, effects, plainSurfaces = [], className, translate: t = english }: { style: StyleId; mode: 'light' | 'dark'; text: Appearance['text']; effects: Appearance['effects']; plainSurfaces?: SurfaceKind[]; className?: string; translate?: Translate }) {
  const label = 'uppercase font-mono text-[9.5px] tracking-[var(--label-tracking)] text-muted-foreground';
  return (
    <div
      aria-hidden
      data-preview=""
      data-style={style}
      data-mode={mode}
      data-text={text}
      data-effects={effects}
      data-surface-off={plainSurfaces.join(' ')}
      className={cx('@container/preview relative isolate flex h-[180px] flex-col [@media(max-height:720px)]:h-[136px] overflow-hidden rounded-[calc(var(--radius)+4px)] border border-rail-border bg-rail font-sans text-foreground select-none', mode === 'dark' && 'dark', className)}
    >
      <div className="flex min-h-0 flex-1">
        <div className="rail-ink flex w-11 shrink-0 flex-col items-center gap-1.5 bg-rail py-2.5">
          <span className="grid size-7 place-items-center rounded-[var(--tile-radius)] bg-primary text-[11px] font-bold text-primary-foreground">B</span>
          <span className="grid size-7 place-items-center rounded-[var(--tile-radius)] border border-rail-border bg-rail-item text-[11px] font-bold">H</span>
          <span className="grid size-7 place-items-center rounded-[var(--tile-radius)] border border-rail-border bg-rail-item text-[11px] font-bold">O</span>
        </div>
        <div data-panes="" className="flex min-w-0 flex-1">
          {/* Left out when the preview is narrow, so the page keeps its room. */}
          <div className="hidden w-[136px] shrink-0 flex-col gap-0.5 rounded-tl-[var(--radius)] @min-[380px]/preview:flex border-r border-sidebar-border bg-sidebar px-2 py-2.5 text-[12px] text-sidebar-foreground">
            <span className={cx(label, 'px-1.5 pb-1')}>{t('Chapters')}</span>
            <span className="truncate rounded-[calc(var(--radius)-2px)] bg-sidebar-accent px-1.5 py-1 font-medium text-sidebar-accent-foreground">{t('Low Water')}</span>
            <span className="flex items-center gap-1.5 px-1.5 py-1">
              <span className="truncate">{t('The Lamp')}</span>
              <span className="led-unread ml-auto grid h-4 min-w-4 place-items-center rounded-full bg-unread px-1 font-mono text-[9px] font-bold text-unread-foreground">2</span>
            </span>
            <span className="truncate px-1.5 py-1">{t('What It Uncovered')}</span>
          </div>
          <div data-surface="page" className="flex min-w-0 flex-1 flex-col gap-1.5 bg-background px-4 py-3">
            {/* A short window gets a shorter preview: the label goes and the text keeps one line. */}
            <span className={cx(label, '[@media(max-height:720px)]:hidden')}>{t('Chapter one')}</span>
            <span className="font-display truncate text-[24px] leading-tight">{t('Low Water')}</span>
            <p className="line-clamp-2 text-[12.5px] [@media(max-height:720px)]:line-clamp-1 leading-snug text-muted-foreground">
              {t('The tide went out further than anyone alive had seen, and it did not come back. By noon the harbor was a field of wet glass.')}
            </p>
            <div className="mt-auto flex items-center gap-2">
              <span data-slot="button" data-variant="default" data-size="sm" className="inline-flex h-7 items-center rounded-md bg-primary px-3 text-xs font-medium whitespace-nowrap text-primary-foreground">
                {t('Save')}
              </span>
              <span data-slot="button" data-variant="outline" data-size="sm" className="inline-flex h-7 items-center rounded-md border border-input bg-background px-3 text-xs font-medium whitespace-nowrap">
                {t('Share')}
              </span>
              <span className="truncate text-xs text-link underline underline-offset-2">{t('Notes')}</span>
              <span data-slot="avatar" className="ml-auto grid size-6 shrink-0 place-items-center rounded-md bg-avatar-1 text-[10px] font-semibold text-avatar-foreground">
                W
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="rail-ink flex h-6 shrink-0 items-center gap-2 bg-rail px-3 font-mono text-[10px] whitespace-nowrap text-muted-foreground">
        <span className="led-online size-1.5 shrink-0 rounded-full bg-online" />
        <span>{t('Saved')}</span>
        <span>{t('· {0} words', [412])}</span>
        <span className="ml-auto">{t('Ctrl K Search')}</span>
      </div>
    </div>
  );
}

function StyleTile({ style, picked, onPick, onPoint, t }: { style: SuiteStyle; picked: boolean; onPick: () => void; onPoint: (on: boolean) => void; t: Translate }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      title={t(style.blurb)}
      onClick={onPick}
      onMouseEnter={() => onPoint(true)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      className={cx(
        'relative flex min-w-0 flex-col gap-1.5 rounded-lg border bg-card p-1.5 text-left transition-[box-shadow,border-color]',
        FOCUS,
        picked ? 'border-primary shadow-[0_0_0_1px_var(--primary)]' : 'border-border hover:border-input',
      )}
    >
      {/* A tiny window in that style: rail, page, heading, key. */}
      <span data-style={style.id} className="flex h-[46px] w-full rounded-[min(var(--radius),6px)] border border-rail-border bg-rail py-1 pr-1 pl-3">
        <span className="flex min-w-0 flex-1 flex-col justify-between overflow-hidden rounded-[min(calc(var(--radius)-2px),4px)] border border-border bg-background px-1.5 py-1 text-foreground">
          <span className="text-[13px] leading-none whitespace-nowrap" style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)' as never }}>
            Aa
          </span>
          <span className="flex items-center gap-1">
            <span className="h-[6px] w-4 rounded-[min(var(--radius),3px)] bg-primary" />
            <span className="h-[2px] flex-1 rounded-full bg-input" />
          </span>
        </span>
      </span>
      <span className="truncate px-0.5 text-xs leading-tight font-semibold">{t(style.name)}</span>
      {/* Marked on the picture, so the name keeps its room in a narrow tile. */}
      {style.id === DEFAULT_STYLE && <span className="absolute top-0.5 right-0.5 rounded-sm border border-border bg-card px-1 text-[9px] leading-[14px] font-medium text-muted-foreground">{t('Default')}</span>}
    </button>
  );
}

export interface AppearancePanelProps {
  value: Appearance;
  onChange: (patch: Partial<Appearance>) => void;
  /** Shows "Apply to all Monospace apps" (the apps; the setup applies to all anyway). */
  onApplyAll?: () => void;
  /** Said beside the button after it's pressed ("Applied to all Monospace apps"). */
  applyAllNote?: string;
  /** The kinds of working surface this app has, for the "Style effects on" switches (all of them, in the setup). */
  surfaces?: readonly SurfaceKind[];
  /** What this app keeps on paper, which no style touches ("Docs, slides and notebook pages are paper…"), said under the switches. None: nothing is said. */
  paper?: ReactNode;
  /** More controls for this app, after the shared ones (the setup's app icon). */
  children?: ReactNode;
  className?: string;
  /** The panel's text in the app's language (English without it). */
  translate?: Translate;
}

export function AppearancePanel({ value, onChange, onApplyAll, applyAllNote, surfaces, paper, children, className, translate: t = english }: AppearancePanelProps) {
  const current = suiteStyle(value.style);
  // The style the preview shows: the one pointed at, else the one in use.
  const [pointed, setPointed] = useState<StyleId | null>(null);
  const shown = suiteStyle(pointed ?? value.style);
  // Light or dark: the preview's own once picked; until then, the app's.
  const systemDark = useSyncExternalStore(subscribeDark, () => darkQuery.matches);
  const appMode = value.theme === 'system' ? (systemDark ? 'dark' : 'light') : value.theme;
  const [previewMode, setPreviewMode] = useState<'light' | 'dark' | null>(null);
  const mode = previewMode ?? appMode;

  // One column, the full width: the preview (pinned, so a style can be pointed at and seen at once),
  // then the gallery under it, then the settings.
  return (
    <div className={className}>
      <div className="flex flex-col gap-5">
        <div className="sticky top-0 z-10 -mt-1 flex flex-col gap-2 bg-background pt-1 pb-1">
          <div className="flex items-center justify-between gap-3">
            <span className={LABEL}>{t('Preview')}</span>
            <Segments
              small
              label={t('Preview in')}
              value={mode}
              options={[
                { id: 'light', name: t('Light') },
                { id: 'dark', name: t('Dark') },
              ]}
              onPick={setPreviewMode}
            />
          </div>
          <StylePreview style={shown.id} mode={mode} text={value.text} effects={value.effects} plainSurfaces={value.plainSurfaces} translate={t} />
          <p className="min-h-[2lh] text-xs leading-snug text-muted-foreground" aria-live="polite">
            <span className="font-semibold text-foreground">{t(shown.name)}</span>
            {shown.id === value.style ? t(' · in use. ') : t(' · click to use it. ')}
            {t(shown.blurb)}
            {shown.signature && (shown.signature === 'dark' ? t(' Drawn around dark mode; both work.') : t(' Drawn around light mode; both work.'))}
          </p>
        </div>

        <div className="flex flex-col gap-3" onMouseLeave={() => setPointed(null)}>
          {STYLE_SECTIONS.map((section) => (
            <div key={section.name} className="flex flex-col gap-2">
              <span className={LABEL}>{t(section.name)}</span>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
                {STYLES.filter((s) => section.groups.includes(s.group)).map((s) => (
                  <StyleTile
                    key={s.id}
                    style={s}
                    picked={s.id === value.style}
                    onPick={() => onChange({ style: s.id })}
                    onPoint={(on) => setPointed((was) => (on ? s.id : was === s.id ? null : was))}
                    t={t}
                  />
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs leading-snug text-muted-foreground">
            {t('Point at a style to preview it above.')} {around(t('{0} is in use.'))[0]}
            <span className="font-semibold text-foreground">{t(current.name)}</span>
            {around(t('{0} is in use.'))[1]}
          </p>
        </div>

        <div className="@container/settings">
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 @min-[460px]/settings:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className={LABEL}>{t('Theme')}</span>
              <Segments
                label={t('Theme')}
                value={value.theme}
                options={THEME_MODES.map((m) => ({ ...m, name: t(m.name) }))}
                onPick={(theme) => {
                  setPreviewMode(null);
                  onChange({ theme });
                }}
              />
              <span className="text-xs leading-snug text-muted-foreground">{t('Match Windows follows your light or dark mode, and changes when it does.')}</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className={LABEL}>{t('Text font')}</span>
              <Segments label={t('Text font')} value={value.text} options={TEXT_FONTS.map((f) => ({ ...f, name: t(f.name) }))} onPick={(text) => onChange({ text })} />
              <span className="text-xs leading-snug text-muted-foreground">
                {t(TEXT_FONTS.find((f) => f.id === value.text)!.blurb)} {t('Plain is Inter Tight.')}
              </span>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={value.effects === 'reduced'}
                onChange={(e) => onChange({ effects: e.target.checked ? 'reduced' : 'full' })}
                className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium">{t('Reduce effects')}</span>
                <span className="text-xs leading-snug text-muted-foreground">{t('No scanlines, grain, glow or blinking. Always on when Windows has animations off.')}</span>
              </span>
            </label>
            {children}
          </div>
        </div>

        {/* One switch per kind of working surface: on, a surface wears the style's effects (its
            pattern, grain, scanlines, glow); off, just its colors. Paper is never styled. */}
        <div className="flex flex-col gap-2">
          <span className={LABEL}>{t('Style effects on')}</span>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-6 gap-y-2.5">
            {SURFACES.filter((k) => !surfaces || surfaces.includes(k.id)).map((k) => {
              const on = !value.plainSurfaces.includes(k.id);
              return (
                <label key={k.id} className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) =>
                      onChange({ plainSurfaces: e.target.checked ? value.plainSurfaces.filter((x) => x !== k.id) : [...value.plainSurfaces, k.id] })
                    }
                    className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-medium">{t(k.name)}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{t(k.blurb)}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <span className="text-xs leading-snug text-muted-foreground">
            {t('Effects are a style’s patterns, grain, scanlines and glow; a surface without them keeps the style’s colors.')}
            {paper && <> {paper}</>}
          </span>
        </div>

        {onApplyAll && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <button
              type="button"
              data-slot="button"
              data-variant="outline"
              onClick={onApplyAll}
              className={cx('h-9 rounded-md border border-input bg-background px-4 text-sm font-medium whitespace-nowrap hover:bg-accent hover:text-accent-foreground', FOCUS)}
            >
              {t('Apply to all Monospace apps')}
            </button>
            <span className="text-xs leading-snug text-muted-foreground" aria-live="polite">
              {applyAllNote ?? t('Every Monospace app takes this look, open or not. Each can still be changed on its own afterward.')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
