import type { FusionSnapshot, MotionPhase } from '../sensors/types';
import type { RouteDirection } from '../track/types';

export type HoldingStyle =
  | 'hand'
  | 'lap'
  | 'flat_seat'
  | 'pocket'
  | 'standing_pole'
  | 'other';

export type FacingDirection =
  | 'forward'
  | 'sideways_left'
  | 'sideways_right'
  | 'backward'
  | 'unsure';

export type GroundTruthPhase =
  | 'STATION_STOP'
  | 'DOORS_CLOSED'
  | 'ACCEL'
  | 'CRUISE'
  | 'BRAKE'
  | 'SIGNAL_STOP';

export type MarkerType =
  | 'DOORS_CLOSED'
  | 'DEPART'
  | 'CRUISE'
  | 'BRAKE_START'
  | 'ARRIVE_STATION'
  | 'SIGNAL_STOP'
  | 'SIGNAL_RESUME'
  | 'PHONE_MOVED'
  | 'NOTE';

export interface RideMarker {
  id: string;
  tMs: number;
  epochMs: number;
  type: MarkerType;
  segmentIndex: number;
  stationCode: string;
  stationName: string;
  nextStationCode: string;
  note?: string;
  fusionS: number;
  fusionSpeedKmh: number;
  fusionPhase: MotionPhase;
}

export interface GpsFixLog {
  tMs: number;
  epochMs: number;
  lat: number;
  lng: number;
  accuracyM: number;
  speedMps: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
}

/**
 * Column labels matching indices 0..25 of each compact `RawSampleRow` tuple.
 */
export const SAMPLE_COLUMNS = [
  'tMs',
  'intervalMs',
  'linAx',
  'linAy',
  'linAz',
  'gravAx',
  'gravAy',
  'gravAz',
  'rotAlpha',
  'rotBeta',
  'rotGamma',
  'oriAlpha',
  'oriBeta',
  'oriGamma',
  'oriAbsolute',
  'compassDeg',
  'screenAngle',
  'fSegIdx',
  'fS',
  'fV',
  'fRawAFwd',
  'fFiltAFwd',
  'fBiasFwd',
  'fRumble',
  'fAxisDeg',
  'fFlags',
] as const;

export type SampleColumnName = (typeof SAMPLE_COLUMNS)[number];

/**
 * Compact 26-element numeric/null sample tuple matching `SAMPLE_COLUMNS[0..25]`.
 *
 * - [0] tMs: relative ms from recording start (1 dec)
 * - [1] intervalMs: evt.interval (number|null)
 * - [2..4] linAx, linAy, linAz: evt.acceleration.{x,y,z} in m/s^2 (number|null)
 * - [5..7] gravAx, gravAy, gravAz: evt.accelerationIncludingGravity.{x,y,z} in m/s^2 (number|null)
 * - [8..10] rotAlpha, rotBeta, rotGamma: RAW evt.rotationRate.{alpha,beta,gamma} in deg/s (number|null)
 * - [11..13] oriAlpha, oriBeta, oriGamma: deviceorientation.{alpha,beta,gamma} in deg (number|null)
 * - [14] oriAbsolute: 0 | 1 | null
 * - [15] compassDeg: webkitCompassHeading or deviceorientationabsolute.alpha (number|null)
 * - [16] screenAngle: screen.orientation?.angle ?? 0
 * - [17] fSegIdx: live RailFusionEngine segmentIndex
 * - [18] fS: live fusion arc position s in meters (2 dec)
 * - [19] fV: live fusion velocityMps (3 dec)
 * - [20] fRawAFwd: live fusion rawAccelFwd (4 dec)
 * - [21] fFiltAFwd: live fusion filteredAccelFwd (4 dec)
 * - [22] fBiasFwd: live fusion accelBiasMps2 (4 dec)
 * - [23] fRumble: live fusion railRumbleRms (4 dec)
 * - [24] fAxisDeg: live fusion axisLock.locked ? axisLock.angleDeg : -1 (1 dec)
 * - [25] fFlags: packed bitmask via `packFusionFlags`
 */
export type RawSampleRow = [
  tMs: number,
  intervalMs: number | null,
  linAx: number | null,
  linAy: number | null,
  linAz: number | null,
  gravAx: number | null,
  gravAy: number | null,
  gravAz: number | null,
  rotAlpha: number | null,
  rotBeta: number | null,
  rotGamma: number | null,
  oriAlpha: number | null,
  oriBeta: number | null,
  oriGamma: number | null,
  oriAbsolute: 0 | 1 | null,
  compassDeg: number | null,
  screenAngle: number,
  fSegIdx: number,
  fS: number,
  fV: number,
  fRawAFwd: number,
  fFiltAFwd: number,
  fBiasFwd: number,
  fRumble: number,
  fAxisDeg: number,
  fFlags: number,
];

export const PHASE_TO_CODE: Record<MotionPhase, number> = {
  DOCKED: 0,
  LAUNCHING: 1,
  CRUISING: 2,
  BRAKING: 3,
  HOLDING: 4,
};

export const CODE_TO_PHASE: readonly MotionPhase[] = [
  'DOCKED',
  'LAUNCHING',
  'CRUISING',
  'BRAKING',
  'HOLDING',
] as const;

export const FUSION_FLAG_PHASE_MASK = 0x7;
export const FUSION_FLAG_AXIS_LOCKED = 1 << 3; // 8
export const FUSION_FLAG_HAND_JITTER_GATED = 1 << 4; // 16
export const FUSION_FLAG_CURVE_LOCK_ACTIVE = 1 << 5; // 32

export interface UnpackedFusionFlags {
  phase: MotionPhase;
  axisLocked: boolean;
  handJitterGated: boolean;
  curveLockActive: boolean;
}

/**
 * Pack fusion boolean flags and `MotionPhase` into a non-overlapping bitmask:
 * - bits 0..2: phaseCode (0=DOCKED, 1=LAUNCHING, 2=CRUISING, 3=BRAKING, 4=HOLDING)
 * - bit 3 (8): axisLocked
 * - bit 4 (16): handJitterGated
 * - bit 5 (32): curveLockActive
 */
export function packFusionFlags(flags: UnpackedFusionFlags): number {
  const phaseCode = PHASE_TO_CODE[flags.phase] ?? 0;
  return (
    (phaseCode & FUSION_FLAG_PHASE_MASK) |
    (flags.axisLocked ? FUSION_FLAG_AXIS_LOCKED : 0) |
    (flags.handJitterGated ? FUSION_FLAG_HAND_JITTER_GATED : 0) |
    (flags.curveLockActive ? FUSION_FLAG_CURVE_LOCK_ACTIVE : 0)
  );
}

/**
 * Unpack a `fFlags` bitmask back into its `MotionPhase` and boolean flags.
 */
export function unpackFusionFlags(bits: number): UnpackedFusionFlags {
  const safe = Number.isFinite(bits) ? bits | 0 : 0;
  const phaseCode = safe & FUSION_FLAG_PHASE_MASK;
  return {
    phase: CODE_TO_PHASE[phaseCode] ?? 'DOCKED',
    axisLocked: (safe & FUSION_FLAG_AXIS_LOCKED) !== 0,
    handJitterGated: (safe & FUSION_FLAG_HAND_JITTER_GATED) !== 0,
    curveLockActive: (safe & FUSION_FLAG_CURVE_LOCK_ACTIVE) !== 0,
  };
}

export interface RouteSegmentMeta {
  id: string;
  fromCode: string;
  fromName: string;
  toCode: string;
  toName: string;
  lengthM: number;
  underground: boolean;
}

export interface RideSessionMeta {
  schema: 'mrtview-imu-log-v1';
  id: string;
  createdAtIso: string;
  endedAtIso: string | null;
  source: 'live' | 'simulator';
  lineId: string;
  lineName: string;
  startStationCode: string;
  direction: RouteDirection;
  destinationName: string;
  holdingStyle: HoldingStyle;
  facingDirection: FacingDirection;
  gpsEnabled: boolean;
  notes: string;
  userAgent: string;
  platform: string;
  devicePixelRatio: number;
  sampleRateHzEstimate: number;
  routeSegments: RouteSegmentMeta[];
}

export interface RideSessionLog {
  meta: RideSessionMeta;
  columns: readonly string[];
  samples: RawSampleRow[];
  markers: RideMarker[];
  gps: GpsFixLog[];
}

export interface SavedSessionSummary {
  id: string;
  createdAtIso: string;
  lineId: string;
  startStationCode: string;
  direction: RouteDirection;
  source: 'live' | 'simulator';
  durationSec: number;
  sampleCount: number;
  markerCount: number;
  gpsCount: number;
  approxBytes: number;
  notes: string;
}

export interface LiveRawSnapshot {
  linAx: number | null;
  linAy: number | null;
  linAz: number | null;
  gravAx: number | null;
  gravAy: number | null;
  gravAz: number | null;
  rotAlpha: number | null;
  rotBeta: number | null;
  rotGamma: number | null;
  oriAlpha: number | null;
  oriBeta: number | null;
  oriGamma: number | null;
  intervalMs: number | null;
  screenAngle: number;
}

export interface SparklinePoint {
  tSec: number;
  linMag: number;
  filtAFwd: number;
  gravDev: number;
  speedKmh: number;
}

export interface MarkerTick {
  tSec: number;
  type: MarkerType;
}

export interface LiveTesterReadout {
  recording: boolean;
  sensorActive: boolean;
  source: 'live' | 'simulator';
  elapsedSec: number;
  sampleCount: number;
  markerCount: number;
  gpsCount: number;
  sampleRateHz: number;
  approxBytes: number;
  wakeLockActive: boolean;
  hasLinearAccel: boolean;
  hasRawAccel: boolean;
  hasGyro: boolean;
  hasOrientation: boolean;
  permissionError: string | null;
  currentGtPhase: GroundTruthPhase;
  currentGtSegmentIndex: number;
  lastRaw: LiveRawSnapshot;
  fusion: FusionSnapshot;
  sparkline: SparklinePoint[];
  markerTicks: MarkerTick[];
  markers: RideMarker[];
  lastSavedIso: string | null;
}
