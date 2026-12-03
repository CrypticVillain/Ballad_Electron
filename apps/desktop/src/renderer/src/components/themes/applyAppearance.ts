/**
 * applyAppearance.ts — puts an appearance on the page: on <html>, data-style
 * (the style), the `.dark` class (the mode), data-text (the Text font setting),
 * data-effects and data-surface-off (the surfaces with their effects off).
 * styles/themes/tokens.css and touches.css switch on them.
 *
 * The source is the suite repo's themes/ folder (Monospace-Suite_Electron);
 * the copies in the apps are written by `npm run themes` there. Don't edit a copy.
 */
import type { Appearance } from '../../../../shared/themes/appearance';

/** Applies it and returns the mode it resolved to. Call before paint (useLayoutEffect). */
export function applyAppearance(appearance: Appearance, systemDark: boolean, reducedMotion = false): 'light' | 'dark' {
  const mode = appearance.theme === 'system' ? (systemDark ? 'dark' : 'light') : appearance.theme;
  const html = document.documentElement;
  html.dataset.style = appearance.style;
  html.classList.toggle('dark', mode === 'dark');
  html.style.colorScheme = mode;
  html.dataset.text = appearance.text;
  html.dataset.effects = appearance.effects === 'reduced' || reducedMotion ? 'reduced' : 'full';
  // The kinds of surface with their style effects off (touches.css).
  html.dataset.surfaceOff = appearance.plainSurfaces.join(' ');
  addLens();
  return mode;
}

/**
 * The filter Liquid's glass bends what's behind it with (touches.css:
 * backdrop-filter: url(#monospace-lens)). A filter has to be in the page to
 * be used, so this puts it there once: a hidden SVG, out of the way of
 * everything else. Low, smooth noise pushes each point a little out of place,
 * like looking through water.
 */
function addLens() {
  if (document.getElementById('monospace-lens') || !document.body) return;
  const holder = document.createElement('div');
  holder.innerHTML =
    '<svg aria-hidden="true" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden">' +
    '<filter id="monospace-lens" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
    '<feTurbulence type="fractalNoise" baseFrequency="0.008 0.013" numOctaves="2" seed="7" result="noise"/>' +
    '<feGaussianBlur in="noise" stdDeviation="2.5" result="smooth"/>' +
    '<feDisplacementMap in="SourceGraphic" in2="smooth" scale="26" xChannelSelector="R" yChannelSelector="G"/>' +
    '</filter></svg>';
  document.body.appendChild(holder.firstChild!);
}
