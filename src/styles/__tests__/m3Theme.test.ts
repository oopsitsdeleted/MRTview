import { describe, expect, it } from 'vitest';
import { formatMotionPhaseLabel } from '../../components/M3Expressive';
import { buildM3ExpressiveTheme } from '../m3Theme';

describe('buildM3ExpressiveTheme (Material 3 Expressive 2025 spec)', () => {
  const LINE_SEEDS = [
    { id: 'DTL', hex: '#005ec4' },
    { id: 'NSL', hex: '#d42e12' },
    { id: 'EWL', hex: '#009645' },
    { id: 'CCL', hex: '#fa9e0d' },
    { id: 'NEL', hex: '#9900aa' },
    { id: 'TEL', hex: '#9d5b25' },
  ];

  it('generates full M3 color roles for all 6 MRT lines in both light and dark modes', () => {
    for (const line of LINE_SEEDS) {
      for (const isDark of [false, true]) {
        const theme = buildM3ExpressiveTheme(line.hex, isDark);
        const vars = theme.cssVars as Record<string, string>;

        expect(theme.primaryHex).toMatch(/^#[0-9a-f]{6}$/i);
        expect(theme.surfaceContainerHex).toMatch(/^#[0-9a-f]{6}$/i);
        expect(vars['--md-sys-color-primary']).toBe(theme.primaryHex);
        expect(vars['--md-sys-color-primary-container']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(vars['--md-sys-color-surface-container-high']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(vars['--md-sys-color-on-surface']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(vars['--md-sys-color-tertiary']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(vars['--md-sys-color-error']).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('produces distinct primary palettes when switching MRT lines', () => {
    const dtl = buildM3ExpressiveTheme('#005ec4', false);
    const nsl = buildM3ExpressiveTheme('#d42e12', false);
    const ewl = buildM3ExpressiveTheme('#009645', false);
    expect(dtl.primaryHex).not.toBe(nsl.primaryHex);
    expect(nsl.primaryHex).not.toBe(ewl.primaryHex);
  });

  it('falls back safely when given a malformed hex seed', () => {
    const fallback = buildM3ExpressiveTheme('invalid', true);
    expect(fallback.primaryHex).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('formats LAUNCHING phase as ACCELERATING for polished UI copy', () => {
    expect(formatMotionPhaseLabel('LAUNCHING')).toBe('ACCELERATING');
    expect(formatMotionPhaseLabel('CRUISING')).toBe('CRUISING');
    expect(formatMotionPhaseLabel('BRAKING')).toBe('BRAKING');
    expect(formatMotionPhaseLabel('HOLDING')).toBe('HOLDING');
    expect(formatMotionPhaseLabel('DOCKED', false, 2.4)).toBe('DOCKED 3s');
    expect(formatMotionPhaseLabel('DOCKED', true)).toBe('TERMINUS');
  });
});
