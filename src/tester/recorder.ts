import { normalizeDeviceMotionRotationRate } from '../sensors/deviceSensors';
import { RailFusionEngine } from '../sensors/railFilter';
import { VirtualMrtSimulator } from '../sensors/simulator';
import type { FusionSnapshot, ImuSample } from '../sensors/types';
import type { ActiveRoute } from '../track/types';
import { estimateLogBytes, saveSessionLog } from './storage';
import {
  packFusionFlags,
  SAMPLE_COLUMNS,
  type FacingDirection,
  type GpsFixLog,
  type GroundTruthPhase,
  type HoldingStyle,
  type LiveRawSnapshot,
  type LiveTesterReadout,
  type MarkerTick,
  type MarkerType,
  type RawSampleRow,
  type RideMarker,
  type RideSessionLog,
  type SparklinePoint,
} from './types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const STANDARD_GRAVITY = 9.80665;
const SIM_DT_SEC = 1 / 60;
const SIM_INTERVAL_MS = 1000 / 60;
const CHECKPOINT_INTERVAL_MS = 5000;
const SPARKLINE_INTERVAL_MS = 1000 / 15;
const SPARKLINE_MAX_POINTS = 300; // ~20 s @ 15 Hz
const UI_EMIT_MIN_INTERVAL_MS = 66; // ~15 Hz throttled push

interface DeviceMotionEventiOS {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface DeviceOrientationEventiOS {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface DeviceOrientationEventExtended extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

interface UndoEntry {
  prevPhase: GroundTruthPhase;
  prevSegmentIndex: number;
}

export interface StartRecorderOptions {
  route: ActiveRoute;
  source: 'live' | 'simulator';
  holdingStyle: HoldingStyle;
  facingDirection: FacingDirection;
  gpsEnabled: boolean;
  notes: string;
}

function nowPerfMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function roundDec(v: number, scale: number): number {
  const r = Math.round(v * scale) / scale;
  return r === 0 ? 0 : r;
}

function finiteOrNull(v: number | null | undefined, scale?: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (scale !== undefined) return roundDec(v, scale);
  return v === 0 ? 0 : v;
}

function finiteOrUndefined(v: number | null | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function roundIntervalMs(v: number | null | undefined): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  // Preserve precision when Safari reports interval in seconds (e.g. 0.0167)
  const scale = Math.abs(v) < 1 ? 10000 : 100;
  return roundDec(v, scale);
}

function getScreenAngle(): number {
  if (
    typeof screen !== 'undefined' &&
    screen.orientation &&
    typeof screen.orientation.angle === 'number' &&
    Number.isFinite(screen.orientation.angle)
  ) {
    return Math.round(screen.orientation.angle);
  }
  if (typeof window !== 'undefined') {
    const legacy = (window as { orientation?: unknown }).orientation;
    if (typeof legacy === 'number' && Number.isFinite(legacy)) {
      return Math.round(legacy);
    }
  }
  return 0;
}

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 24);
}

function generateSessionId(lineId: string, startStationCode: string): string {
  const lineSlug = sanitizeSlug(lineId) || 'MRT';
  const stnSlug = sanitizeSlug(startStationCode) || 'STN';
  const ts = Date.now().toString(36);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${lineSlug}-${stnSlug}-${ts}-${rand}`;
}

function createEmptyRaw(): LiveRawSnapshot {
  return {
    linAx: null,
    linAy: null,
    linAz: null,
    gravAx: null,
    gravAy: null,
    gravAz: null,
    rotAlpha: null,
    rotBeta: null,
    rotGamma: null,
    oriAlpha: null,
    oriBeta: null,
    oriGamma: null,
    intervalMs: null,
    screenAngle: getScreenAngle(),
  };
}

function createDefaultFusionSnapshot(segmentLengthM = 0): FusionSnapshot {
  return {
    segmentIndex: 0,
    s: 0,
    segmentLengthM,
    velocityMps: 0,
    speedKmh: 0,
    rawAccelFwd: 0,
    filteredAccelFwd: 0,
    accelBiasMps2: 0,
    measuredYawRightRadPerS: 0,
    expectedYawRightRadPerS: 0,
    railRumbleRms: 0,
    phase: 'DOCKED',
    axisLock: {
      locked: false,
      ux: 0,
      uy: 1,
      confidence: 0,
      angleDeg: 0,
    },
    curveCorrectionM: 0,
    curveLockActive: false,
    confidence: 0.98,
    handJitterGated: false,
    manualHold: false,
    stationArrivals: 0,
    routeCompleted: false,
    dwellCountdownSec: null,
  };
}

function getPlatformString(): string {
  if (typeof navigator === 'undefined') return 'node';
  const navExt = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  return navExt.userAgentData?.platform || navigator.platform || 'unknown';
}

function formatClock(ms: number): string {
  const safeSec = Math.max(0, ms / 1000);
  const mins = Math.floor(safeSec / 60);
  const rem = safeSec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeCsvCell(value: string): string {
  if (
    value.includes(',') ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Lossless raw IMU + live `RailFusionEngine` + ground-truth marker recorder
 * with crash-safe IndexedDB auto-checkpointing and desktop simulator support.
 */
export class ImuFieldRecorder {
  private onUpdate?: (readout: LiveTesterReadout) => void;

  private recording = false;
  private sensorActive = false;
  private source: 'live' | 'simulator' = 'live';
  private route: ActiveRoute | null = null;
  private fusion: RailFusionEngine | null = null;
  private lastFusion: FusionSnapshot = createDefaultFusionSnapshot();
  private simulator: VirtualMrtSimulator | null = null;
  private log: RideSessionLog | null = null;
  private notes = '';

  private startPerfMs = 0;
  private lastSampleTms = 0;
  private lastElapsedSec = 0;
  private approxBytes = 0;
  private bytesRefreshCounter = 0;

  // Sample rate sliding window
  private rateWindowStartMs = 0;
  private rateWindowSamples = 0;
  private sampleRateHz = 0;

  // Live sensor capability flags & orientation cache
  private hasLinearAccel = false;
  private hasRawAccel = false;
  private hasGyro = false;
  private hasOrientation = false;
  private permissionError: string | null = null;

  private oriAlpha: number | null = null;
  private oriBeta: number | null = null;
  private oriGamma: number | null = null;
  private oriAbsolute: 0 | 1 | null = null;
  private compassDeg: number | null = null;
  private hasWebkitCompass = false;
  private receivedStandardOrientation = false;
  private fusionBetaDeg = 0;
  private fusionGammaDeg = 0;
  private lastRaw: LiveRawSnapshot = createEmptyRaw();

  // Ground-truth state & undo stack
  private currentGtPhase: GroundTruthPhase = 'STATION_STOP';
  private currentGtSegmentIndex = 0;
  private markerSeq = 0;
  private markerUndoStack: UndoEntry[] = [];

  // Sparkline buffers
  private sparkline: SparklinePoint[] = [];
  private markerTicks: MarkerTick[] = [];
  private lastSparklineTms = -Infinity;

  // Timers, wake lock, GPS, persistence
  private simTimerId: ReturnType<typeof setInterval> | null = null;
  private simLastWallMs = 0;
  private simAccumSec = 0;
  private checkpointTimerId: ReturnType<typeof setInterval> | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private gpsWatchId: number | null = null;
  private listenersAttached = false;
  private lifecycleAttached = false;
  private saveInFlight: Promise<void> | null = null;
  private checkpointQueued = false;
  private lastSavedIso: string | null = null;
  private lastEmitPerfMs = 0;

  constructor(onUpdate?: (readout: LiveTesterReadout) => void) {
    this.onUpdate = onUpdate;
  }

  /**
   * Start a new live or simulated IMU recording session.
   * On iOS Safari 13+, call directly inside a user tap/click handler so sensor
   * permission prompts run inside the active user gesture.
   */
  async start(opts: StartRecorderOptions): Promise<boolean> {
    if (!opts.route || opts.route.segments.length === 0) {
      this.permissionError = 'Selected route has no segments.';
      this.emitUpdate(true);
      return false;
    }

    if (opts.source === 'live') {
      if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
        this.permissionError = 'DeviceMotion API is not supported on this browser.';
        this.emitUpdate(true);
        return false;
      }

      if (!window.isSecureContext) {
        this.permissionError =
          'Phone sensors require HTTPS. Open over HTTPS or switch to Desktop Sim Demo.';
        this.emitUpdate(true);
        return false;
      }

      try {
        const dm = DeviceMotionEvent as unknown as DeviceMotionEventiOS;
        if (typeof dm.requestPermission === 'function') {
          const res = await dm.requestPermission();
          if (res !== 'granted') {
            this.permissionError = 'Motion sensor permission was denied.';
            this.emitUpdate(true);
            return false;
          }
        }

        if (typeof DeviceOrientationEvent !== 'undefined') {
          const doEvt = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
          if (typeof doEvt.requestPermission === 'function') {
            const res = await doEvt.requestPermission();
            if (res !== 'granted') {
              this.permissionError = 'Orientation sensor permission was denied.';
              this.emitUpdate(true);
              return false;
            }
          }
        }
      } catch (err) {
        this.permissionError =
          err instanceof Error ? err.message : 'Unable to request sensor permissions.';
        this.emitUpdate(true);
        return false;
      }
    }

    // If a prior session was active, tear down active hooks and persist snapshot
    if (this.recording) {
      this.detachAllInputs();
      if (this.log) {
        this.log.meta.endedAtIso = new Date().toISOString();
        this.log.meta.sampleRateHzEstimate = this.computeOverallSampleRateHz();
        void saveSessionLog(this.log).catch(() => {});
      }
    }

    const now = nowPerfMs();
    const createdAtIso = new Date().toISOString();

    this.route = opts.route;
    this.source = opts.source;
    this.notes = opts.notes;
    this.permissionError = null;
    this.recording = true;
    this.sensorActive = false;

    this.startPerfMs = now;
    this.lastSampleTms = 0;
    this.lastElapsedSec = 0;
    this.bytesRefreshCounter = 0;
    this.rateWindowStartMs = now;
    this.rateWindowSamples = 0;
    this.sampleRateHz = 0;

    this.hasLinearAccel = false;
    this.hasRawAccel = false;
    this.hasGyro = false;
    this.hasOrientation = false;
    this.oriAlpha = null;
    this.oriBeta = null;
    this.oriGamma = null;
    this.oriAbsolute = null;
    this.compassDeg = null;
    this.hasWebkitCompass = false;
    this.receivedStandardOrientation = false;
    this.fusionBetaDeg = 0;
    this.fusionGammaDeg = 0;
    this.lastRaw = createEmptyRaw();

    this.currentGtPhase = 'STATION_STOP';
    this.currentGtSegmentIndex = 0;
    this.markerSeq = 0;
    this.markerUndoStack = [];
    this.sparkline = [];
    this.markerTicks = [];
    this.lastSparklineTms = -Infinity;
    this.lastSavedIso = null;

    this.fusion = new RailFusionEngine(opts.route);
    this.lastFusion = this.fusion.getSnapshot();
    this.simulator = null;

    this.log = {
      meta: {
        schema: 'mrtview-imu-log-v1',
        id: generateSessionId(opts.route.line.id, opts.route.startStationCode),
        createdAtIso,
        endedAtIso: null,
        source: opts.source,
        lineId: opts.route.line.id,
        lineName: opts.route.line.name,
        startStationCode: opts.route.startStationCode,
        direction: opts.route.direction,
        destinationName: opts.route.destinationName,
        holdingStyle: opts.holdingStyle,
        facingDirection: opts.facingDirection,
        gpsEnabled: opts.gpsEnabled,
        notes: opts.notes,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
        platform: getPlatformString(),
        devicePixelRatio:
          typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
            ? window.devicePixelRatio
            : 1,
        sampleRateHzEstimate: 0,
        routeSegments: opts.route.segments.map((seg) => ({
          id: seg.id,
          fromCode: seg.fromStation.code,
          fromName: seg.fromStation.name,
          toCode: seg.toStation.code,
          toName: seg.toStation.name,
          lengthM: roundDec(seg.lengthM, 100),
          underground: seg.underground,
        })),
      },
      columns: [...SAMPLE_COLUMNS],
      samples: [],
      markers: [],
      gps: [],
    };
    this.approxBytes = estimateLogBytes(this.log);

    this.attachLifecycleListeners();

    if (opts.source === 'live') {
      this.attachSensorListeners();
      this.sensorActive = true;
      if (opts.gpsEnabled) {
        this.startGpsWatch();
      }
      await this.requestWakeLock();
    } else {
      this.simulator = new VirtualMrtSimulator(opts.route);
      this.simLastWallMs = nowPerfMs();
      this.simAccumSec = 0;
      this.sensorActive = true;
      this.simTimerId = setInterval(() => this.tickSimulator(), SIM_INTERVAL_MS);
    }

    this.checkpointTimerId = setInterval(() => {
      this.triggerCheckpoint();
    }, CHECKPOINT_INTERVAL_MS);

    this.emitUpdate(true);
    return true;
  }

  /**
   * Stop recording, release sensors/timers/wake lock, and persist final log to IndexedDB.
   */
  async stop(): Promise<RideSessionLog | null> {
    if (!this.recording || !this.log) {
      return null;
    }

    this.lastElapsedSec = this.computeElapsedSec();
    this.recording = false;
    this.sensorActive = false;
    this.detachAllInputs();

    const completedLog = this.log;
    completedLog.meta.endedAtIso = new Date().toISOString();
    completedLog.meta.sampleRateHzEstimate = this.computeOverallSampleRateHz();
    completedLog.meta.notes = this.notes;
    this.approxBytes = estimateLogBytes(completedLog);

    if (this.saveInFlight) {
      await this.saveInFlight;
    }

    try {
      await saveSessionLog(completedLog);
      this.lastSavedIso = new Date().toISOString();
    } catch {
      // Storage errors should not prevent returning the captured in-memory log
    }

    this.emitUpdate(true);
    return completedLog;
  }

  /**
   * Record a user ground-truth marker at the current session timestamp.
   * Tapping `ARRIVE_STATION` logs the arriving `toStation`, resets `currentGtPhase`
   * to `'STATION_STOP'`, and advances `currentGtSegmentIndex` (wrapping on loops,
   * clamped at terminus).
   */
  addMarker(type: MarkerType, note?: string): RideMarker | null {
    if (!this.recording || !this.log || !this.route) {
      return null;
    }

    const segments = this.route.segments;
    if (segments.length === 0) return null;

    const segIdx = Math.max(0, Math.min(segments.length - 1, this.currentGtSegmentIndex));
    const seg = segments[segIdx];
    const tMs = roundDec(this.currentTimelineMs(), 10);
    const snap = this.lastFusion;

    this.markerUndoStack.push({
      prevPhase: this.currentGtPhase,
      prevSegmentIndex: segIdx,
    });

    let stationCode = seg.fromStation.code;
    let stationName = seg.fromStation.name;
    let nextStationCode = seg.toStation.code;

    switch (type) {
      case 'DOORS_CLOSED':
        this.currentGtPhase = 'DOORS_CLOSED';
        break;
      case 'DEPART':
        this.currentGtPhase = 'ACCEL';
        break;
      case 'CRUISE':
        this.currentGtPhase = 'CRUISE';
        break;
      case 'BRAKE_START':
        this.currentGtPhase = 'BRAKE';
        break;
      case 'SIGNAL_STOP':
        this.currentGtPhase = 'SIGNAL_STOP';
        break;
      case 'SIGNAL_RESUME':
        this.currentGtPhase = 'ACCEL';
        break;
      case 'ARRIVE_STATION': {
        stationCode = seg.toStation.code;
        stationName = seg.toStation.name;
        this.currentGtPhase = 'STATION_STOP';
        if (segIdx + 1 < segments.length) {
          this.currentGtSegmentIndex = segIdx + 1;
          nextStationCode = segments[segIdx + 1].toStation.code;
        } else if (this.route.isLoop) {
          this.currentGtSegmentIndex = 0;
          nextStationCode = segments[0].toStation.code;
        } else {
          // Terminus reached: clamp segment index
          this.currentGtSegmentIndex = segIdx;
          nextStationCode = '';
        }
        break;
      }
      case 'PHONE_MOVED':
      case 'NOTE':
        // Do not alter current ground-truth motion phase
        break;
    }

    const trimmedNote = note?.trim();
    const marker: RideMarker = {
      id: `m-${++this.markerSeq}-${Math.round(tMs)}`,
      tMs,
      epochMs: Date.now(),
      type,
      segmentIndex: segIdx,
      stationCode,
      stationName,
      nextStationCode,
      ...(trimmedNote ? { note: trimmedNote } : {}),
      fusionS: roundDec(snap.s, 100),
      fusionSpeedKmh: roundDec(snap.speedKmh, 10),
      fusionPhase: snap.phase,
    };

    this.log.markers.push(marker);
    this.markerTicks.push({
      tSec: roundDec(tMs / 1000, 100),
      type,
    });
    this.approxBytes += 220 + (trimmedNote ? trimmedNote.length : 0);

    this.emitUpdate(true);
    return marker;
  }

  /**
   * Remove the most recent marker and revert `currentGtSegmentIndex` & `currentGtPhase`.
   */
  undoLastMarker(): RideMarker | null {
    if (!this.log || this.log.markers.length === 0) {
      return null;
    }

    const removed = this.log.markers.pop()!;
    const prev = this.markerUndoStack.pop();
    if (prev) {
      this.currentGtPhase = prev.prevPhase;
      this.currentGtSegmentIndex = prev.prevSegmentIndex;
    }
    if (this.markerTicks.length > 0) {
      this.markerTicks.pop();
    }
    this.approxBytes = estimateLogBytes(this.log);

    this.emitUpdate(true);
    return removed;
  }

  /**
   * Manually correct the current ground-truth segment index (e.g. if user missed tapping a stop).
   */
  setGroundTruthSegmentIndex(idx: number): void {
    if (!this.route || this.route.segments.length === 0) return;
    if (!Number.isFinite(idx)) return;
    const clamped = Math.max(
      0,
      Math.min(this.route.segments.length - 1, Math.floor(idx))
    );
    this.currentGtSegmentIndex = clamped;
    this.emitUpdate(true);
  }

  /**
   * Update freeform session notes (applied immediately to active/last log metadata).
   */
  updateNotes(notes: string): void {
    this.notes = notes;
    if (this.log) {
      this.log.meta.notes = notes;
      this.approxBytes = estimateLogBytes(this.log);
    }
    this.emitUpdate(true);
  }

  /**
   * Return an immutable snapshot of live tester telemetry, status, sparkline, and markers.
   */
  getReadout(): LiveTesterReadout {
    const sampleCount = this.log ? this.log.samples.length : 0;
    const markerCount = this.log ? this.log.markers.length : 0;
    const gpsCount = this.log ? this.log.gps.length : 0;

    return {
      recording: this.recording,
      sensorActive: this.sensorActive,
      source: this.source,
      elapsedSec: this.recording ? this.computeElapsedSec() : this.lastElapsedSec,
      sampleCount,
      markerCount,
      gpsCount,
      sampleRateHz: this.sampleRateHz,
      approxBytes: this.approxBytes,
      wakeLockActive: this.wakeLock !== null,
      hasLinearAccel: this.hasLinearAccel,
      hasRawAccel: this.hasRawAccel,
      hasGyro: this.hasGyro,
      hasOrientation: this.hasOrientation,
      permissionError: this.permissionError,
      currentGtPhase: this.currentGtPhase,
      currentGtSegmentIndex: this.currentGtSegmentIndex,
      lastRaw: { ...this.lastRaw },
      fusion: {
        ...this.lastFusion,
        axisLock: { ...this.lastFusion.axisLock },
      },
      sparkline: this.sparkline.slice(),
      markerTicks: this.markerTicks.slice(),
      markers: this.log ? this.log.markers.slice() : [],
      lastSavedIso: this.lastSavedIso,
    };
  }

  /**
   * Return the active recording log (or most recently completed log), or `null`.
   */
  getCurrentLog(): RideSessionLog | null {
    return this.log;
  }

  /**
   * Permanently clean up listeners, timers, GPS watch, and wake lock.
   */
  dispose(): void {
    if (this.recording && this.log) {
      this.log.meta.endedAtIso = new Date().toISOString();
      this.log.meta.sampleRateHzEstimate = this.computeOverallSampleRateHz();
      void saveSessionLog(this.log).catch(() => {});
    }
    this.recording = false;
    this.sensorActive = false;
    this.detachAllInputs();
    this.onUpdate = undefined;
  }

  // ---------------------------------------------------------------------------
  // Private sensor & simulator hooks
  // ---------------------------------------------------------------------------

  private attachSensorListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;
    window.addEventListener('devicemotion', this.handleDeviceMotion);
    window.addEventListener('deviceorientation', this.handleDeviceOrientation);
    window.addEventListener(
      'deviceorientationabsolute',
      this.handleDeviceOrientationAbsolute as EventListener
    );
  }

  private detachSensorListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = false;
    window.removeEventListener('devicemotion', this.handleDeviceMotion);
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation);
    window.removeEventListener(
      'deviceorientationabsolute',
      this.handleDeviceOrientationAbsolute as EventListener
    );
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached) return;
    this.lifecycleAttached = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageHide);
    }
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleAttached) return;
    this.lifecycleAttached = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHide);
    }
  }

  private detachAllInputs(): void {
    this.detachSensorListeners();
    this.detachLifecycleListeners();
    if (this.simTimerId !== null) {
      clearInterval(this.simTimerId);
      this.simTimerId = null;
    }
    if (this.checkpointTimerId !== null) {
      clearInterval(this.checkpointTimerId);
      this.checkpointTimerId = null;
    }
    this.stopGpsWatch();
    this.releaseWakeLock();
  }

  private readonly handleVisibilityChange = (): void => {
    if (!this.recording || typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.triggerCheckpoint();
    } else if (document.visibilityState === 'visible' && this.source === 'live') {
      if (!this.wakeLock) {
        void this.requestWakeLock();
      }
    }
  };

  private readonly handlePageHide = (): void => {
    if (!this.recording) return;
    this.triggerCheckpoint();
  };

  private readonly handleDeviceOrientation = (evt: DeviceOrientationEvent): void => {
    const ext = evt as DeviceOrientationEventExtended;
    this.receivedStandardOrientation = true;

    const alpha = finiteOrNull(evt.alpha, 100);
    const beta = finiteOrNull(evt.beta, 100);
    const gamma = finiteOrNull(evt.gamma, 100);

    if (alpha !== null || beta !== null || gamma !== null) {
      this.hasOrientation = true;
    }
    this.oriAlpha = alpha;
    this.oriBeta = beta;
    this.oriGamma = gamma;
    this.oriAbsolute =
      evt.absolute === true ? 1 : evt.absolute === false ? 0 : null;

    // Mirror LiveDeviceSensorManager's exact beta/gamma state for fusion
    if (typeof evt.beta === 'number' && Number.isFinite(evt.beta)) {
      this.fusionBetaDeg = evt.beta;
    }
    if (typeof evt.gamma === 'number' && Number.isFinite(evt.gamma)) {
      this.fusionGammaDeg = evt.gamma;
    }

    if (
      typeof ext.webkitCompassHeading === 'number' &&
      Number.isFinite(ext.webkitCompassHeading) &&
      ext.webkitCompassHeading >= 0
    ) {
      this.hasWebkitCompass = true;
      this.compassDeg = roundDec(ext.webkitCompassHeading, 100);
    } else if (evt.absolute === true && !this.hasWebkitCompass && alpha !== null) {
      this.compassDeg = alpha;
    }

    this.lastRaw.oriAlpha = this.oriAlpha;
    this.lastRaw.oriBeta = this.oriBeta;
    this.lastRaw.oriGamma = this.oriGamma;
    this.lastRaw.screenAngle = getScreenAngle();
  };

  private readonly handleDeviceOrientationAbsolute = (
    evt: DeviceOrientationEvent
  ): void => {
    const alpha = finiteOrNull(evt.alpha, 100);
    if (!this.hasWebkitCompass && alpha !== null) {
      this.compassDeg = alpha;
    }

    if (!this.receivedStandardOrientation) {
      const beta = finiteOrNull(evt.beta, 100);
      const gamma = finiteOrNull(evt.gamma, 100);
      if (alpha !== null || beta !== null || gamma !== null) {
        this.hasOrientation = true;
      }
      this.oriAlpha = alpha;
      this.oriBeta = beta;
      this.oriGamma = gamma;
      this.oriAbsolute = evt.absolute === false ? 0 : 1;
      if (typeof evt.beta === 'number' && Number.isFinite(evt.beta)) {
        this.fusionBetaDeg = evt.beta;
      }
      if (typeof evt.gamma === 'number' && Number.isFinite(evt.gamma)) {
        this.fusionGammaDeg = evt.gamma;
      }
      this.lastRaw.oriAlpha = this.oriAlpha;
      this.lastRaw.oriBeta = this.oriBeta;
      this.lastRaw.oriGamma = this.oriGamma;
      this.lastRaw.screenAngle = getScreenAngle();
    }
  };

  private readonly handleDeviceMotion = (evt: DeviceMotionEvent): void => {
    if (!this.recording || !this.log || !this.fusion) return;

    const now = nowPerfMs();
    const tMs = Math.max(0, now - this.startPerfMs);
    this.updateSampleRate(now);

    const lin = evt.acceleration;
    const raw = evt.accelerationIncludingGravity;
    const rot = evt.rotationRate;

    const hasLin =
      lin !== null &&
      lin !== undefined &&
      typeof lin.x === 'number' &&
      Number.isFinite(lin.x) &&
      typeof lin.y === 'number' &&
      Number.isFinite(lin.y) &&
      typeof lin.z === 'number' &&
      Number.isFinite(lin.z);

    const hasRaw =
      raw !== null &&
      raw !== undefined &&
      typeof raw.x === 'number' &&
      Number.isFinite(raw.x) &&
      typeof raw.y === 'number' &&
      Number.isFinite(raw.y) &&
      typeof raw.z === 'number' &&
      Number.isFinite(raw.z);

    // Match LiveDeviceSensorManager's exact gyro normalization (handles Firefox Android axis quirk)
    // while still recording raw unmodified `rot.{alpha,beta,gamma}` in the log tuple below.
    const normRot = normalizeDeviceMotionRotationRate(rot);

    this.hasLinearAccel = hasLin;
    this.hasRawAccel = hasRaw;
    this.hasGyro = normRot.hasGyro;

    // Exact same ImuSample mapping as LiveDeviceSensorManager (src/sensors/deviceSensors.ts)
    const sample: ImuSample = {
      timestampMs: now,
      ax: hasLin ? (lin.x ?? 0) : Number.NaN,
      ay: hasLin ? (lin.y ?? 0) : Number.NaN,
      az: hasLin ? (lin.z ?? 0) : Number.NaN,
      gx: normRot.gx,
      gy: normRot.gy,
      gz: normRot.gz,
      betaDeg: this.fusionBetaDeg,
      gammaDeg: this.fusionGammaDeg,
      rawAx: finiteOrUndefined(raw?.x),
      rawAy: finiteOrUndefined(raw?.y),
      rawAz: finiteOrUndefined(raw?.z),
    };

    const snap = this.fusion.step(sample);

    this.recordSampleRow(
      tMs,
      roundIntervalMs(evt.interval),
      finiteOrNull(lin?.x, 10000),
      finiteOrNull(lin?.y, 10000),
      finiteOrNull(lin?.z, 10000),
      finiteOrNull(raw?.x, 10000),
      finiteOrNull(raw?.y, 10000),
      finiteOrNull(raw?.z, 10000),
      finiteOrNull(rot?.alpha, 1000),
      finiteOrNull(rot?.beta, 1000),
      finiteOrNull(rot?.gamma, 1000),
      this.oriAlpha,
      this.oriBeta,
      this.oriGamma,
      this.oriAbsolute,
      this.compassDeg,
      getScreenAngle(),
      snap
    );
  };

  private tickSimulator(): void {
    if (!this.recording || !this.simulator || !this.fusion || !this.log) return;

    const now = nowPerfMs();
    const rawDeltaSec = (now - this.simLastWallMs) / 1000;
    this.simLastWallMs = now;

    // Fallback to one nominal step if timer was faked without advancing performance.now()
    const wallDt =
      rawDeltaSec <= 0 ? SIM_DT_SEC : Math.min(0.1, rawDeltaSec);
    this.simAccumSec += wallDt;

    let steps = 0;
    while (this.simAccumSec >= SIM_DT_SEC - 1e-6 && steps < 4) {
      this.simAccumSec -= SIM_DT_SEC;
      this.stepSimulatorOnce();
      steps++;
    }
  }

  private stepSimulatorOnce(): void {
    if (!this.simulator || !this.fusion || !this.log) return;

    const sample = this.simulator.step(SIM_DT_SEC);
    const snap = this.fusion.step(sample);
    const tMs = sample.timestampMs;

    this.hasLinearAccel = true;
    this.hasRawAccel = true;
    this.hasGyro = true;
    this.hasOrientation = true;
    this.updateSampleRate(this.startPerfMs + tMs);

    // Synthesize matching W3C accelerationIncludingGravity in tilted device frame:
    // stationary level gravity reaction = (0, 0, +g), rotated via R_y(-gamma) * R_x(-beta)
    const betaRad = sample.betaDeg * DEG2RAD;
    const gammaRad = sample.gammaDeg * DEG2RAD;
    const gDevX = -STANDARD_GRAVITY * Math.sin(gammaRad);
    const gDevY = STANDARD_GRAVITY * Math.sin(betaRad) * Math.cos(gammaRad);
    const gDevZ = STANDARD_GRAVITY * Math.cos(betaRad) * Math.cos(gammaRad);

    const gravAx = roundDec(sample.ax + gDevX, 10000);
    const gravAy = roundDec(sample.ay + gDevY, 10000);
    const gravAz = roundDec(sample.az + gDevZ, 10000);

    // Inverse of LiveDeviceSensorManager's deg/s -> rad/s mapping:
    // gx = beta*DEG2RAD, gy = gamma*DEG2RAD, gz = alpha*DEG2RAD
    const rotAlpha = roundDec(sample.gz * RAD2DEG, 1000);
    const rotBeta = roundDec(sample.gx * RAD2DEG, 1000);
    const rotGamma = roundDec(sample.gy * RAD2DEG, 1000);

    this.recordSampleRow(
      tMs,
      roundDec(SIM_INTERVAL_MS, 100),
      roundDec(sample.ax, 10000),
      roundDec(sample.ay, 10000),
      roundDec(sample.az, 10000),
      gravAx,
      gravAy,
      gravAz,
      rotAlpha,
      rotBeta,
      rotGamma,
      0,
      roundDec(sample.betaDeg, 100),
      roundDec(sample.gammaDeg, 100),
      0,
      null,
      0,
      snap
    );
  }

  private recordSampleRow(
    tMsRaw: number,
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
    snap: FusionSnapshot
  ): void {
    if (!this.log) return;

    const tMs = roundDec(tMsRaw, 10);
    this.lastSampleTms = tMs;
    this.lastFusion = snap;

    const fAxisDeg = snap.axisLock.locked
      ? roundDec(snap.axisLock.angleDeg, 10)
      : -1;
    const fFlags = packFusionFlags({
      phase: snap.phase,
      axisLocked: snap.axisLock.locked,
      handJitterGated: snap.handJitterGated,
      curveLockActive: snap.curveLockActive,
    });

    const row: RawSampleRow = [
      tMs,
      intervalMs,
      linAx,
      linAy,
      linAz,
      gravAx,
      gravAy,
      gravAz,
      rotAlpha,
      rotBeta,
      rotGamma,
      oriAlpha,
      oriBeta,
      oriGamma,
      oriAbsolute,
      compassDeg,
      screenAngle,
      snap.segmentIndex,
      roundDec(snap.s, 100),
      roundDec(snap.velocityMps, 1000),
      roundDec(snap.rawAccelFwd, 10000),
      roundDec(snap.filteredAccelFwd, 10000),
      roundDec(snap.accelBiasMps2, 10000),
      roundDec(snap.railRumbleRms, 10000),
      fAxisDeg,
      fFlags,
    ];

    this.log.samples.push(row);

    this.lastRaw = {
      linAx,
      linAy,
      linAz,
      gravAx,
      gravAy,
      gravAz,
      rotAlpha,
      rotBeta,
      rotGamma,
      oriAlpha,
      oriBeta,
      oriGamma,
      intervalMs,
      screenAngle,
    };

    // Fast incremental byte estimate, periodically calibrated with `estimateLogBytes`
    this.approxBytes += 145;
    this.bytesRefreshCounter++;
    if (this.bytesRefreshCounter >= 60) {
      this.bytesRefreshCounter = 0;
      this.approxBytes = estimateLogBytes(this.log);
    }

    // Downsampled ~15 Hz sparkline ring buffer
    if (tMs - this.lastSparklineTms >= SPARKLINE_INTERVAL_MS - 0.5) {
      this.lastSparklineTms = tMs;
      const linMag =
        linAx !== null && linAy !== null && linAz !== null
          ? roundDec(Math.hypot(linAx, linAy, linAz), 1000)
          : 0;
      const gravDev =
        gravAx !== null && gravAy !== null && gravAz !== null
          ? roundDec(Math.hypot(gravAx, gravAy, gravAz) - STANDARD_GRAVITY, 1000)
          : 0;
      this.sparkline.push({
        tSec: roundDec(tMs / 1000, 100),
        linMag,
        filtAFwd: roundDec(snap.filteredAccelFwd, 1000),
        gravDev,
        speedKmh: roundDec(snap.speedKmh, 10),
      });
      if (this.sparkline.length > SPARKLINE_MAX_POINTS) {
        this.sparkline.shift();
      }
    }

    this.emitUpdate(false);
  }

  private updateSampleRate(nowMs: number): void {
    this.rateWindowSamples++;
    const elapsed = nowMs - this.rateWindowStartMs;
    if (elapsed >= 1000) {
      this.sampleRateHz = Math.round((this.rateWindowSamples * 1000) / elapsed);
      this.rateWindowSamples = 0;
      this.rateWindowStartMs = nowMs;
    } else if (this.sampleRateHz === 0 && elapsed >= 200 && this.rateWindowSamples >= 3) {
      this.sampleRateHz = Math.round((this.rateWindowSamples * 1000) / elapsed);
    }
  }

  private computeOverallSampleRateHz(): number {
    if (!this.log || this.log.samples.length < 2) return 0;
    const firstT = this.log.samples[0][0];
    const lastT = this.log.samples[this.log.samples.length - 1][0];
    const spanMs = lastT - firstT;
    if (spanMs <= 0) return 0;
    return roundDec(((this.log.samples.length - 1) * 1000) / spanMs, 10);
  }

  private currentTimelineMs(): number {
    if (this.source === 'simulator' && this.lastSampleTms > 0) {
      return this.lastSampleTms;
    }
    return Math.max(this.lastSampleTms, Math.max(0, nowPerfMs() - this.startPerfMs));
  }

  private computeElapsedSec(): number {
    return roundDec(this.currentTimelineMs() / 1000, 10);
  }

  private triggerCheckpoint(): void {
    if (!this.log || !this.recording) return;
    if (this.saveInFlight) {
      this.checkpointQueued = true;
      return;
    }
    this.checkpointQueued = false;
    const targetLog = this.log;
    targetLog.meta.sampleRateHzEstimate = this.computeOverallSampleRateHz();
    targetLog.meta.notes = this.notes;
    this.saveInFlight = saveSessionLog(targetLog)
      .then(() => {
        if (this.log === targetLog) {
          this.lastSavedIso = new Date().toISOString();
          this.emitUpdate(true);
        }
      })
      .catch(() => {
        // Best-effort checkpoint; retry on next interval or stop()
      })
      .finally(() => {
        this.saveInFlight = null;
        if (this.checkpointQueued && this.recording && this.log === targetLog) {
          this.checkpointQueued = false;
          this.triggerCheckpoint();
        }
      });
  }

  private startGpsWatch(): void {
    if (
      typeof navigator === 'undefined' ||
      !navigator.geolocation ||
      typeof navigator.geolocation.watchPosition !== 'function'
    ) {
      return;
    }
    try {
      this.gpsWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (!this.recording || !this.log) return;
          const fix: GpsFixLog = {
            tMs: roundDec(Math.max(0, nowPerfMs() - this.startPerfMs), 10),
            epochMs: Date.now(),
            lat: roundDec(pos.coords.latitude, 1e6),
            lng: roundDec(pos.coords.longitude, 1e6),
            accuracyM: roundDec(pos.coords.accuracy, 10),
            speedMps: finiteOrNull(pos.coords.speed, 100),
            headingDeg: finiteOrNull(pos.coords.heading, 10),
            altitudeM: finiteOrNull(pos.coords.altitude, 10),
          };
          // Strictly logged for offline viaduct reference — NEVER fed to RailFusionEngine
          this.log.gps.push(fix);
          this.approxBytes += 135;
          this.emitUpdate(false);
        },
        () => {
          // Ignore underground GPS timeouts/unavailability
        },
        {
          enableHighAccuracy: true,
          maximumAge: 1000,
          timeout: 10000,
        }
      );
    } catch {
      this.gpsWatchId = null;
    }
  }

  private stopGpsWatch(): void {
    if (
      this.gpsWatchId !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation &&
      typeof navigator.geolocation.clearWatch === 'function'
    ) {
      try {
        navigator.geolocation.clearWatch(this.gpsWatchId);
      } catch {
        // Ignore cleanup errors
      }
    }
    this.gpsWatchId = null;
  }

  private async requestWakeLock(): Promise<void> {
    try {
      if (
        typeof navigator !== 'undefined' &&
        'wakeLock' in navigator &&
        navigator.wakeLock
      ) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => {
          this.wakeLock = null;
          this.emitUpdate(true);
        });
      }
    } catch {
      // Optional; ignore if browser denies wake lock
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }

  private emitUpdate(immediate: boolean): void {
    if (!this.onUpdate) return;
    const now = nowPerfMs();
    if (!immediate && now - this.lastEmitPerfMs < UI_EMIT_MIN_INTERVAL_MS) {
      return;
    }
    this.lastEmitPerfMs = now;
    this.onUpdate(this.getReadout());
  }
}

// -----------------------------------------------------------------------------
// Export & serialization helpers
// -----------------------------------------------------------------------------

/**
 * Serialize a `RideSessionLog` to compact single-line JSON (`mrtview-imu-log-v1`).
 */
export function serializeLogJson(log: RideSessionLog): string {
  return JSON.stringify(log);
}

/**
 * Serialize sample rows of a `RideSessionLog` to RFC-4180 CSV with exact column header.
 */
export function serializeLogCsv(log: RideSessionLog): string {
  const columns = log.columns.length > 0 ? log.columns : SAMPLE_COLUMNS;
  const lines: string[] = [columns.map((c) => escapeCsvCell(String(c))).join(',')];

  for (let i = 0; i < log.samples.length; i++) {
    const row = log.samples[i];
    const cells = new Array<string>(row.length);
    for (let j = 0; j < row.length; j++) {
      const val = row[j];
      cells[j] = val === null || val === undefined ? '' : String(val);
    }
    lines.push(cells.join(','));
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Build a human-readable plain-text diagnostic summary suitable for chat/email paste.
 */
export function buildTextSummary(log: RideSessionLog): string {
  const { meta, samples, markers, gps } = log;
  const n = samples.length;
  const durationMs = n > 0 ? samples[n - 1][0] : markers.length > 0 ? markers[markers.length - 1].tMs : 0;

  let linCount = 0;
  let gravCount = 0;
  let gyroCount = 0;
  let oriCount = 0;
  for (let i = 0; i < n; i++) {
    const r = samples[i];
    if (r[2] !== null && r[3] !== null && r[4] !== null) linCount++;
    if (r[5] !== null && r[6] !== null && r[7] !== null) gravCount++;
    if (r[8] !== null || r[9] !== null || r[10] !== null) gyroCount++;
    if (r[11] !== null || r[12] !== null || r[13] !== null) oriCount++;
  }
  const pct = (c: number) => (n > 0 ? `${Math.round((c / n) * 100)}%` : '0%');

  const lines: string[] = [
    `MRTview Field Tester Summary (${meta.schema})`,
    `Session: ${meta.id} [${meta.source}]`,
    `Recorded: ${meta.createdAtIso}${meta.endedAtIso ? ` -> ${meta.endedAtIso}` : ' (in progress)'}`,
    `Route: ${meta.lineId} (${meta.lineName}) | ${meta.startStationCode} -> ${meta.destinationName} (${meta.direction})`,
    `Setup: holding=${meta.holdingStyle}, facing=${meta.facingDirection}, gps=${meta.gpsEnabled ? 'on' : 'off'}`,
  ];

  if (meta.notes.trim()) {
    lines.push(`Notes: ${meta.notes.trim()}`);
  }

  const approxBytes = estimateLogBytes(log);
  const hz =
    meta.sampleRateHzEstimate > 0
      ? meta.sampleRateHzEstimate
      : n >= 2 && samples[n - 1][0] > samples[0][0]
      ? roundDec(((n - 1) * 1000) / (samples[n - 1][0] - samples[0][0]), 10)
      : 0;

  lines.push(
    `Stats: duration=${formatClock(durationMs)}, samples=${n} (${hz} Hz), markers=${markers.length}, gps=${gps.length}, size=~${formatBytes(approxBytes)}`
  );
  lines.push(
    `Channels: linAccel=${pct(linCount)}, gravAccel=${pct(gravCount)}, gyro=${pct(gyroCount)}, orient=${pct(oriCount)}`
  );

  // Brief per-leg comparison when DEPART -> ARRIVE_STATION pairs are recorded
  const legLines: string[] = [];
  let activeDepart: RideMarker | null = null;
  for (const m of markers) {
    if (m.type === 'DEPART') {
      activeDepart = m;
    } else if (m.type === 'ARRIVE_STATION' && activeDepart) {
      const seg = meta.routeSegments[m.segmentIndex];
      const trueLen = seg ? seg.lengthM : 0;
      const dtSec = Math.max(0, (m.tMs - activeDepart.tMs) / 1000);
      const label = seg
        ? `${seg.fromCode}->${seg.toCode} (${Math.round(trueLen)}m)`
        : `seg#${m.segmentIndex} -> ${m.stationCode}`;
      legLines.push(
        `  - ${label}: ${dtSec.toFixed(1)}s | app s=${m.fusionS.toFixed(1)}m (${m.fusionPhase}, ${m.fusionSpeedKmh.toFixed(1)} km/h)`
      );
      activeDepart = null;
    }
  }
  if (legLines.length > 0) {
    lines.push('Legs:');
    lines.push(...legLines);
  }

  if (markers.length > 0) {
    lines.push('Markers:');
    for (const m of markers) {
      const dest = m.nextStationCode ? ` -> ${m.nextStationCode}` : '';
      const notePart = m.note ? ` "${m.note}"` : '';
      lines.push(
        `  [${formatClock(m.tMs)}] ${m.type} ${m.stationCode} ${m.stationName}${dest}${notePart} | app: s=${m.fusionS.toFixed(1)}m, ${m.fusionSpeedKmh.toFixed(1)} km/h, ${m.fusionPhase}`
      );
    }
  }

  lines.push(`Device: ${meta.platform} | dpr=${meta.devicePixelRatio} | ${meta.userAgent}`);
  return lines.join('\n');
}

/**
 * Build a cross-platform-safe export filename (no colons or slashes).
 */
export function buildExportFilename(
  log: RideSessionLog,
  ext: 'json' | 'csv'
): string {
  const line = sanitizeSlug(log.meta.lineId) || 'MRT';
  const start = sanitizeSlug(log.meta.startStationCode) || 'STN';
  const dir = log.meta.direction === 'reverse' ? 'rev' : 'fwd';
  const simTag = log.meta.source === 'simulator' ? '-sim' : '';

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(
    log.meta.createdAtIso
  );
  const stamp = isoMatch
    ? `${isoMatch[1]}${isoMatch[2]}${isoMatch[3]}-${isoMatch[4]}${isoMatch[5]}${isoMatch[6]}`
    : String(Date.now());

  return `mrtview-imu-${line}-${start}-${dir}${simTag}-${stamp}.${ext}`;
}
