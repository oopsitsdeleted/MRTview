import { useId, type CSSProperties, type ReactNode } from 'react';
import type { MotionPhase } from '../sensors/types';

/**
 * Formats internal sensor motion phases for polished passenger-facing UI.
 * Keeps `MotionPhase = 'LAUNCHING'` unchanged in the sensor engine & tests
 * while displaying `ACCELERATING` in the main app.
 */
export function formatMotionPhaseLabel(
  phase: MotionPhase,
  routeCompleted = false,
  dwellCountdownSec: number | null = null
): string {
  if (routeCompleted) return 'TERMINUS';
  if (phase === 'DOCKED' && dwellCountdownSec !== null && dwellCountdownSec > 0.2) {
    return `DOCKED ${Math.ceil(dwellCountdownSec)}s`;
  }
  if (phase === 'LAUNCHING') return 'ACCELERATING';
  return phase;
}

interface MaterialSymbolProps {
  name: string;
  size?: number;
  filled?: boolean;
  weight?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * Official Google Material Symbols Rounded variable icon font component.
 * Uses `FILL` (0 outline / 1 filled), `wght`, and `opsz` axes per Material 3 Expressive.
 */
export function MaterialSymbol({
  name,
  size = 18,
  filled = false,
  weight = 500,
  className = '',
  style,
}: MaterialSymbolProps) {
  const opsz = Math.max(20, Math.min(48, Math.round(size)));
  return (
    <span
      className={`material-symbols-rounded m3-symbol ${className}`}
      aria-hidden="true"
      style={{
        fontSize: size,
        width: size,
        height: size,
        lineHeight: 1,
        fontVariationSettings: `'FILL' ${filled ? 1 : 0}, 'wght' ${weight}, 'GRAD' 0, 'opsz' ${opsz}`,
        ...style,
      }}
    >
      {name}
    </span>
  );
}

interface M3WavyProgressProps {
  /** Completion percentage from 0 to 100 */
  progressPct: number;
  /** True while the train is actively moving; flattens cleanly when docked/paused */
  active: boolean;
  /** Optional stroke color override (defaults to active MRT line / primary) */
  color?: string;
}

/**
 * Official Material 3 Expressive Wavy Linear Progress Indicator.
 * Animates a continuous rounded sine wave along the active track while moving,
 * smoothly flattens to a crisp line when stationary, and includes M3's stop indicator dot.
 */
export function M3WavyProgress({
  progressPct,
  active,
  color,
}: M3WavyProgressProps) {
  const clipId = useId();
  const clamped = Math.max(0, Math.min(100, progressPct));
  // Build a seamless periodic sine wave path from x = -28 to x = 328 (period = 28)
  const period = 28;
  const amp = active ? 2.6 : 0.01;
  const midY = 6;
  const segments: string[] = [];
  for (let x = -period; x <= 328; x += period) {
    const c1x = x + period * 0.25;
    const c2x = x + period * 0.5;
    const c3x = x + period * 0.75;
    const endX = x + period;
    if (segments.length === 0) {
      segments.push(`M ${x} ${midY}`);
    }
    segments.push(
      `Q ${c1x} ${midY - amp}, ${c2x} ${midY} Q ${c3x} ${midY + amp}, ${endX} ${midY}`
    );
  }
  const wavePath = segments.join(' ');
  const activeEndX = (clamped / 100) * 300;
  const gapPx = clamped > 0 && clamped < 98 ? 5 : 0;
  const inactiveStartX = Math.min(296, activeEndX + gapPx);

  return (
    <div
      className={`m3-wavy-progress ${active ? 'is-active' : 'is-flat'}`}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg
        viewBox="0 0 300 12"
        preserveAspectRatio="none"
        className="m3-wavy-svg"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipId}>
            <rect
              x="0"
              y="0"
              width={Math.max(0, activeEndX)}
              height="12"
              rx="2"
            />
          </clipPath>
        </defs>

        {/* Inactive M3 track */}
        {inactiveStartX < 296 && (
          <line
            x1={inactiveStartX}
            y1={midY}
            x2={296}
            y2={midY}
            stroke="var(--md-sys-color-secondary-container)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        )}

        {/* Active M3 wavy track */}
        {clamped > 0.4 && (
          <g clipPath={`url(#${clipId})`}>
            <path
              d={wavePath}
              fill="none"
              stroke={color || 'var(--md-sys-color-primary)'}
              strokeWidth="3.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="m3-wavy-path"
            />
          </g>
        )}

        {/* M3 stop indicator dot */}
        <circle
          cx="296"
          cy={midY}
          r="2.1"
          fill={color || 'var(--md-sys-color-primary)'}
          opacity={clamped >= 98 ? 1 : 0.85}
        />
      </svg>
    </div>
  );
}

export type ExpressiveShapeVariant = 'cookie12' | 'softBurst' | 'clover4';

/**
 * Generates an SVG path for official Material 3 Expressive decorative shapes
 * (`Cookie12Sided`, `SoftBurst`, `Clover4Leaf`) inside a 100x100 viewBox.
 */
function buildExpressivePolygonPath(variant: ExpressiveShapeVariant): string {
  const cx = 50;
  const cy = 50;
  const steps = variant === 'cookie12' ? 96 : variant === 'softBurst' ? 80 : 72;
  const lobes = variant === 'cookie12' ? 12 : variant === 'softBurst' ? 8 : 4;
  const baseR = variant === 'clover4' ? 37 : 41.5;
  const modAmp = variant === 'cookie12' ? 4.2 : variant === 'softBurst' ? 6.5 : 9.2;
  const pts: string[] = [];

  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const r = baseR + modAmp * Math.cos(lobes * theta);
    const x = cx + r * Math.cos(theta);
    const y = cy + r * Math.sin(theta);
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `${pts.join(' ')} Z`;
}

const SHAPE_PATHS: Record<ExpressiveShapeVariant, string> = {
  cookie12: buildExpressivePolygonPath('cookie12'),
  softBurst: buildExpressivePolygonPath('softBurst'),
  clover4: buildExpressivePolygonPath('clover4'),
};

interface M3ExpressiveBadgeProps {
  variant?: ExpressiveShapeVariant;
  size?: number;
  fill?: string;
  color?: string;
  spin?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Decorative Material 3 Expressive shape container (e.g. Cookie12Sided / SoftBurst / Clover4Leaf).
 */
export function M3ExpressiveBadge({
  variant = 'cookie12',
  size = 28,
  fill = 'var(--md-sys-color-primary-container)',
  color = 'var(--md-sys-color-on-primary-container)',
  spin = false,
  className = '',
  children,
}: M3ExpressiveBadgeProps) {
  return (
    <span
      className={`m3-shape-badge ${spin ? 'm3-shape-spin' : ''} ${className}`}
      style={{ width: size, height: size, color }}
    >
      <svg
        viewBox="0 0 100 100"
        className="m3-shape-svg"
        aria-hidden="true"
      >
        <path d={SHAPE_PATHS[variant]} fill={fill} />
      </svg>
      <span className="m3-shape-content">{children}</span>
    </span>
  );
}

/**
 * Official Material 3 Expressive Loading Indicator:
 * A contained soft-burst shape that rotates with bouncy expressive rhythm.
 */
export function M3LoadingIndicator({ size = 22 }: { size?: number }) {
  return (
    <span
      className="m3-loading-indicator"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 100 100" className="m3-loading-shape">
        <path
          d={SHAPE_PATHS.softBurst}
          fill="var(--md-sys-color-primary)"
        />
      </svg>
    </span>
  );
}
