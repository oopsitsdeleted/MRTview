import {
  Hct,
  SchemeVibrant,
  argbFromHex,
  hexFromArgb,
} from '@material/material-color-utilities';
import type { CSSProperties } from 'react';

export interface M3ExpressiveTheme {
  cssVars: CSSProperties;
  surfaceContainerHex: string;
  primaryHex: string;
  tertiaryHex: string;
  secondaryHex: string;
  errorHex: string;
  onSurfaceVariantHex: string;
}

function argbToRgba(argb: number, alpha: number): string {
  const r = (argb >> 16) & 255;
  const g = (argb >> 8) & 255;
  const b = argb & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates an official Material 3 Expressive (2025 color spec) dynamic color
 * token set seeded from the active Singapore MRT line brand color using
 * `@material/material-color-utilities`.
 *
 * `SchemeVibrant` preserves recognizable line hues (DTL blue, NSL red, EWL green,
 * CCL amber, NEL purple, TEL brown) while boosting primary/tertiary chroma and
 * expressive tonal surface containers per Material 3 Expressive guidelines.
 */
export function buildM3ExpressiveTheme(
  seedHex: string,
  isDark: boolean
): M3ExpressiveTheme {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(seedHex) ? seedHex : '#005ec4';
  const sourceHct = Hct.fromInt(argbFromHex(safeHex));
  const scheme = new SchemeVibrant(sourceHct, isDark, 0.0, '2025', 'phone');

  const primaryHex = hexFromArgb(scheme.primary);
  const secondaryHex = hexFromArgb(scheme.secondary);
  const tertiaryHex = hexFromArgb(scheme.tertiary);
  const errorHex = hexFromArgb(scheme.error);
  const surfaceContainerHex = hexFromArgb(scheme.surfaceContainer);
  const onSurfaceVariantHex = hexFromArgb(scheme.onSurfaceVariant);

  // Semantic transit phase tokens harmonized for Material 3 light/dark contrast
  const goodBg = isDark ? '#0f5232' : '#c4f5d7';
  const goodFg = isDark ? '#a6f4c5' : '#00391c';
  const goodSolid = isDark ? '#6ee7a8' : '#146c3c';

  const warnBg = isDark ? '#5c3c00' : '#ffdea6';
  const warnFg = isDark ? '#ffdea6' : '#3d2500';
  const warnSolid = isDark ? '#f5b841' : '#8a5600';

  const vars: Record<string, string> = {
    '--md-sys-color-primary': primaryHex,
    '--md-sys-color-on-primary': hexFromArgb(scheme.onPrimary),
    '--md-sys-color-primary-container': hexFromArgb(scheme.primaryContainer),
    '--md-sys-color-on-primary-container': hexFromArgb(scheme.onPrimaryContainer),
    '--md-sys-color-primary-fixed': hexFromArgb(scheme.primaryFixed),
    '--md-sys-color-primary-fixed-dim': hexFromArgb(scheme.primaryFixedDim),
    '--md-sys-color-on-primary-fixed': hexFromArgb(scheme.onPrimaryFixed),

    '--md-sys-color-secondary': secondaryHex,
    '--md-sys-color-on-secondary': hexFromArgb(scheme.onSecondary),
    '--md-sys-color-secondary-container': hexFromArgb(scheme.secondaryContainer),
    '--md-sys-color-on-secondary-container': hexFromArgb(scheme.onSecondaryContainer),

    '--md-sys-color-tertiary': tertiaryHex,
    '--md-sys-color-on-tertiary': hexFromArgb(scheme.onTertiary),
    '--md-sys-color-tertiary-container': hexFromArgb(scheme.tertiaryContainer),
    '--md-sys-color-on-tertiary-container': hexFromArgb(scheme.onTertiaryContainer),

    '--md-sys-color-error': errorHex,
    '--md-sys-color-on-error': hexFromArgb(scheme.onError),
    '--md-sys-color-error-container': hexFromArgb(scheme.errorContainer),
    '--md-sys-color-on-error-container': hexFromArgb(scheme.onErrorContainer),

    '--md-sys-color-surface': hexFromArgb(scheme.surface),
    '--md-sys-color-surface-dim': hexFromArgb(scheme.surfaceDim),
    '--md-sys-color-surface-bright': hexFromArgb(scheme.surfaceBright),
    '--md-sys-color-surface-container-lowest': hexFromArgb(scheme.surfaceContainerLowest),
    '--md-sys-color-surface-container-low': hexFromArgb(scheme.surfaceContainerLow),
    '--md-sys-color-surface-container': surfaceContainerHex,
    '--md-sys-color-surface-container-high': hexFromArgb(scheme.surfaceContainerHigh),
    '--md-sys-color-surface-container-highest': hexFromArgb(scheme.surfaceContainerHighest),

    '--md-sys-color-on-surface': hexFromArgb(scheme.onSurface),
    '--md-sys-color-on-surface-variant': onSurfaceVariantHex,
    '--md-sys-color-outline': hexFromArgb(scheme.outline),
    '--md-sys-color-outline-variant': hexFromArgb(scheme.outlineVariant),

    '--md-sys-color-inverse-surface': hexFromArgb(scheme.inverseSurface),
    '--md-sys-color-inverse-on-surface': hexFromArgb(scheme.inverseOnSurface),
    '--md-sys-color-inverse-primary': hexFromArgb(scheme.inversePrimary),
    '--md-sys-color-scrim': argbToRgba(scheme.scrim, isDark ? 0.62 : 0.42),

    // Expressive translucent tonal containers for floating HUD cards over 3D Singapore
    '--md-hud-surface': argbToRgba(scheme.surfaceContainerHigh, isDark ? 0.88 : 0.91),
    '--md-hud-surface-strong': argbToRgba(scheme.surfaceContainerLow, isDark ? 0.96 : 0.97),
    '--md-hud-surface-toolbar': argbToRgba(scheme.surfaceContainerHighest, isDark ? 0.88 : 0.92),
    '--md-hud-outline': argbToRgba(scheme.outlineVariant, isDark ? 0.65 : 0.72),
    '--md-hud-state-hover': argbToRgba(scheme.onSurface, 0.08),
    '--md-hud-state-pressed': argbToRgba(scheme.onSurface, 0.12),
    '--md-hud-primary-tint': argbToRgba(scheme.primary, isDark ? 0.18 : 0.11),

    // Semantic transit motion state containers
    '--md-status-good': goodSolid,
    '--md-status-good-container': goodBg,
    '--md-status-on-good-container': goodFg,
    '--md-status-warn': warnSolid,
    '--md-status-warn-container': warnBg,
    '--md-status-on-warn-container': warnFg,

    // Active MRT line brand accent
    '--mrt-line-color': safeHex,
  };

  return {
    cssVars: vars as CSSProperties,
    surfaceContainerHex,
    primaryHex,
    tertiaryHex,
    secondaryHex,
    errorHex,
    onSurfaceVariantHex,
  };
}
