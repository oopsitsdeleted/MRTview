import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Database,
  DoorClosed,
  Download,
  FileSpreadsheet,
  Flag,
  Gauge,
  MapPin,
  OctagonAlert,
  Play,
  PlayCircle,
  RefreshCw,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Square,
  StickyNote,
  Sun,
  Trash2,
  Undo2,
  Vibrate,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import networkRaw from '../data/mrt-network.json';
import { buildActiveRoute } from '../track/spline';
import type { MrtNetworkData, RouteDirection } from '../track/types';
import {
  ImuFieldRecorder,
  buildExportFilename,
  buildTextSummary,
  serializeLogCsv,
  serializeLogJson,
} from './recorder';
import {
  deleteSessionLog,
  estimateLogBytes,
  listSessionSummaries,
  loadSessionLog,
} from './storage';
import type {
  FacingDirection,
  GroundTruthPhase,
  HoldingStyle,
  LiveTesterReadout,
  MarkerType,
  RideSessionLog,
  SavedSessionSummary,
} from './types';

const NETWORK = networkRaw as MrtNetworkData;
const PREFS_KEY = 'mrtview_field_tester_prefs_v1';
const DEFAULT_LINE_ID = 'NSL';
const DEFAULT_STATION_CODE = 'NS18';
const READOUT_POLL_MS = 80; // ~12.5 Hz UI refresh keeps 60 Hz sensor loop silky smooth

const HOLDING_OPTIONS: ReadonlyArray<{ value: HoldingStyle; label: string }> = [
  { value: 'hand', label: 'Hand' },
  { value: 'lap', label: 'Lap' },
  { value: 'flat_seat', label: 'Flat / Seat' },
  { value: 'pocket', label: 'Pocket' },
  { value: 'standing_pole', label: 'Standing' },
];

const FACING_OPTIONS: ReadonlyArray<{ value: FacingDirection; label: string }> = [
  { value: 'forward', label: 'Forward' },
  { value: 'sideways_left', label: 'Sideways L' },
  { value: 'sideways_right', label: 'Sideways R' },
  { value: 'backward', label: 'Backward' },
  { value: 'unsure', label: 'Unsure' },
];

const QUICK_NOTE_PRESETS = [
  'Crowded',
  'Heavy brake',
  'Jerky stop',
  'Standing sway',
  'Phone bump',
];

const PHASE_LABELS: Record<GroundTruthPhase, string> = {
  STATION_STOP: 'Station Stop',
  DOORS_CLOSED: 'Doors Closed',
  ACCEL: 'Accelerating',
  CRUISE: 'Cruising',
  BRAKE: 'Braking',
  SIGNAL_STOP: 'Signal Stop',
};

const MARKER_META: Record<
  MarkerType,
  { label: string; short: string; color: string; bg: string }
> = {
  DOORS_CLOSED: {
    label: 'DOORS',
    short: 'DC',
    color: '#e2e8f0',
    bg: 'rgba(148, 163, 184, 0.22)',
  },
  DEPART: {
    label: 'MOVING',
    short: 'D',
    color: '#6ee7b7',
    bg: 'rgba(16, 185, 129, 0.24)',
  },
  CRUISE: {
    label: 'CRUISE',
    short: 'C',
    color: '#7dd3fc',
    bg: 'rgba(14, 165, 233, 0.24)',
  },
  BRAKE_START: {
    label: 'BRAKE',
    short: 'B',
    color: '#fcd34d',
    bg: 'rgba(245, 158, 11, 0.25)',
  },
  ARRIVE_STATION: {
    label: 'ARRIVED',
    short: 'A',
    color: '#fda4af',
    bg: 'rgba(244, 63, 94, 0.28)',
  },
  SIGNAL_STOP: {
    label: 'SIG STOP',
    short: 'S',
    color: '#d8b4fe',
    bg: 'rgba(168, 85, 247, 0.28)',
  },
  SIGNAL_RESUME: {
    label: 'RESUMED',
    short: 'R',
    color: '#c4b5fd',
    bg: 'rgba(139, 92, 246, 0.26)',
  },
  PHONE_MOVED: {
    label: 'MOVED',
    short: 'M',
    color: '#fdba74',
    bg: 'rgba(249, 115, 22, 0.24)',
  },
  NOTE: {
    label: 'NOTE',
    short: 'N',
    color: '#93c5fd',
    bg: 'rgba(59, 130, 246, 0.24)',
  },
};

interface SavedPrefs {
  lineId: string;
  stationCode: string;
  direction: RouteDirection;
  holdingStyle: HoldingStyle;
  facingDirection: FacingDirection;
  gpsEnabled: boolean;
}

function loadInitialPrefs(): SavedPrefs {
  const defaultLine =
    NETWORK.lines.find((l) => l.id === DEFAULT_LINE_ID) ?? NETWORK.lines[0];
  const defaultStation =
    defaultLine.stations.find((s) => s.code === DEFAULT_STATION_CODE)?.code ??
    defaultLine.stations[0].code;

  const fallback: SavedPrefs = {
    lineId: defaultLine.id,
    stationCode: defaultStation,
    direction: 'forward',
    holdingStyle: 'hand',
    facingDirection: 'sideways_left',
    gpsEnabled: false,
  };

  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
    const line = NETWORK.lines.find((l) => l.id === parsed.lineId) ?? defaultLine;
    const stationValid = line.stations.some((s) => s.code === parsed.stationCode);
    const holdingValid = HOLDING_OPTIONS.some((o) => o.value === parsed.holdingStyle);
    const facingValid = FACING_OPTIONS.some((o) => o.value === parsed.facingDirection);
    return {
      lineId: line.id,
      stationCode: stationValid ? (parsed.stationCode as string) : line.stations[0].code,
      direction: parsed.direction === 'reverse' ? 'reverse' : 'forward',
      holdingStyle: holdingValid ? (parsed.holdingStyle as HoldingStyle) : fallback.holdingStyle,
      facingDirection: facingValid
        ? (parsed.facingDirection as FacingDirection)
        : fallback.facingDirection,
      gpsEnabled: Boolean(parsed.gpsEnabled),
    };
  } catch {
    return fallback;
  }
}

function formatClock(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatMarkerTime(tMs: number): string {
  const sec = Math.max(0, tMs / 1000);
  const m = Math.floor(sec / 60);
  const rem = sec - m * 60;
  return `${String(m).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function fmtSigned(val: number | null, digits = 2): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const rounded = Object.is(Number(val.toFixed(digits)), -0) ? 0 : val;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(digits)}`;
}

function fmtPlain(val: number | null, digits = 1): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtTriple(
  a: number | null,
  b: number | null,
  c: number | null,
  digits = 2
): string {
  if (a === null && b === null && c === null) return '—, —, —';
  return `${fmtSigned(a, digits)}  ${fmtSigned(b, digits)}  ${fmtSigned(c, digits)}`;
}

function triggerHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on browsers that block vibration
  }
}

function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function drawTelemetryCanvas(
  canvas: HTMLCanvasElement | null,
  points: LiveTesterReadout['sparkline'],
  ticks: LiveTesterReadout['markerTicks'],
  recording: boolean
): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(180, canvas.clientWidth || 320);
  const h = Math.max(80, canvas.clientHeight || 124);
  const pxW = Math.round(w * dpr);
  const pxH = Math.round(h * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  // Subtle dark chart background
  ctx.fillStyle = '#080e1a';
  ctx.fillRect(0, 0, w, h);

  const padLeft = 34;
  const padRight = 6;
  const padTop = 14;
  const padBottom = 10;
  const plotW = Math.max(20, w - padLeft - padRight);
  const plotH = Math.max(20, h - padTop - padBottom);

  // Dynamic symmetric Y range starting at ±2.0 m/s² so braking/accel pulses pop
  let maxAbs = 2.0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const peak = Math.max(Math.abs(p.filtAFwd), Math.abs(p.linMag), Math.abs(p.gravDev));
    if (peak > maxAbs) maxAbs = peak;
  }
  const yLimit = maxAbs <= 2.0 ? 2.0 : maxAbs <= 3.5 ? 3.5 : Math.ceil(maxAbs * 1.15);

  const mapY = (v: number): number => {
    const clamped = Math.max(-yLimit, Math.min(yLimit, v));
    const t = (clamped + yLimit) / (2 * yLimit);
    return padTop + (1 - t) * plotH;
  };

  // Horizontal grid lines (+yLimit, +yLimit/2, 0, -yLimit/2, -yLimit)
  const gridLevels = [yLimit, yLimit / 2, 0, -yLimit / 2, -yLimit];
  ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  for (const level of gridLevels) {
    const y = mapY(level);
    ctx.beginPath();
    if (level === 0) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
    } else {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
    }
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();

    if (level === yLimit || level === 0 || level === -yLimit) {
      ctx.fillStyle = level === 0 ? '#cbd5e1' : '#64748b';
      const label = level === 0 ? '0.0' : `${level > 0 ? '+' : ''}${level.toFixed(1)}`;
      ctx.fillText(label, padLeft - 4, y);
    }
  }
  ctx.setLineDash([]);

  if (points.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      recording ? 'Buffering sensor samples…' : 'Start recording to stream live traces',
      padLeft + plotW / 2,
      padTop + plotH / 2 - 8
    );
    ctx.restore();
    return;
  }

  const firstT = points[0].tSec;
  const lastT = points[points.length - 1].tSec;
  const minWindowSec = 12;
  const maxWindowSec = 24;
  const winStart = lastT - firstT > maxWindowSec ? lastT - maxWindowSec : firstT;
  const winEnd = Math.max(lastT, winStart + minWindowSec);
  const span = Math.max(0.1, winEnd - winStart);

  const mapX = (tSec: number): number =>
    padLeft + ((tSec - winStart) / span) * plotW;

  // Vertical colored tick lines for user ground-truth marker taps
  ctx.font = '700 8px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i];
    if (tick.tSec < winStart || tick.tSec > winEnd) continue;
    const x = mapX(tick.tSec);
    const meta = MARKER_META[tick.type];
    ctx.strokeStyle = meta.color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(x, padTop - 2);
    ctx.lineTo(x, padTop + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = meta.color;
    ctx.fillText(meta.short, Math.max(padLeft + 6, Math.min(w - padRight - 6, x)), 2);
  }
  ctx.globalAlpha = 1;

  // Clip series traces strictly inside the plot box so scrolled points never overlap Y-axis labels
  ctx.save();
  ctx.beginPath();
  ctx.rect(padLeft, padTop - 2, plotW, plotH + 4);
  ctx.clip();

  // Subtle shaded fill under filtered aFwd relative to 0 line (highlights braking dips!)
  const zeroY = mapY(0);
  ctx.beginPath();
  ctx.moveTo(mapX(points[0].tSec), zeroY);
  for (let i = 0; i < points.length; i++) {
    ctx.lineTo(mapX(points[i].tSec), mapY(points[i].filtAFwd));
  }
  ctx.lineTo(mapX(points[points.length - 1].tSec), zeroY);
  ctx.closePath();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.13)';
  ctx.fill();

  const strokeSeries = (
    pick: (p: LiveTesterReadout['sparkline'][number]) => number,
    color: string,
    lineWidth: number
  ) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const x = mapX(points[i].tSec);
      const y = mapY(pick(points[i]));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };

  // |grav|-9.81 (amber), |linAccel| (emerald), filtered aFwd (cyan on top)
  strokeSeries((p) => p.gravDev, '#fbbf24', 1.35);
  strokeSeries((p) => p.linMag, '#34d399', 1.45);
  strokeSeries((p) => p.filtAFwd, '#38bdf8', 2.2);

  ctx.restore();
  ctx.restore();
}

export function TesterApp() {
  const initialPrefs = useMemo(() => loadInitialPrefs(), []);

  const [source, setSource] = useState<'live' | 'simulator'>('live');
  const [lineId, setLineId] = useState<string>(initialPrefs.lineId);
  const [stationCode, setStationCode] = useState<string>(initialPrefs.stationCode);
  const [direction, setDirection] = useState<RouteDirection>(initialPrefs.direction);
  const [holdingStyle, setHoldingStyle] = useState<HoldingStyle>(
    initialPrefs.holdingStyle
  );
  const [facingDirection, setFacingDirection] = useState<FacingDirection>(
    initialPrefs.facingDirection
  );
  const [gpsEnabled, setGpsEnabled] = useState<boolean>(initialPrefs.gpsEnabled);
  const [notes, setNotes] = useState<string>('');

  const [setupOpen, setSetupOpen] = useState<boolean>(true);
  const [telemetryOpen, setTelemetryOpen] = useState<boolean>(true);
  const [noteOpen, setNoteOpen] = useState<boolean>(false);
  const [noteDraft, setNoteDraft] = useState<string>('');

  const [busyRecord, setBusyRecord] = useState<boolean>(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [readout, setReadout] = useState<LiveTesterReadout | null>(null);
  const [tapToast, setTapToast] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SavedSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(true);
  const [justSavedLog, setJustSavedLog] = useState<RideSessionLog | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const recorderRef = useRef<ImuFieldRecorder | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const noteInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [canvasResizeTick, setCanvasResizeTick] = useState(0);

  const getRecorder = useCallback((): ImuFieldRecorder => {
    if (!recorderRef.current) {
      recorderRef.current = new ImuFieldRecorder();
    }
    return recorderRef.current;
  }, []);

  const isSecure =
    typeof window === 'undefined' ? true : Boolean(window.isSecureContext);
  const supportsWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  // Persist lightweight route/posture preferences (keep source defaulting to 'live')
  useEffect(() => {
    try {
      const payload: SavedPrefs = {
        lineId,
        stationCode,
        direction,
        holdingStyle,
        facingDirection,
        gpsEnabled,
      };
      localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore private browsing quota errors
    }
  }, [lineId, stationCode, direction, holdingStyle, facingDirection, gpsEnabled]);

  const selectedLine = useMemo(
    () => NETWORK.lines.find((l) => l.id === lineId) ?? NETWORK.lines[0],
    [lineId]
  );

  const stationIndex = useMemo(() => {
    const idx = selectedLine.stations.findIndex((s) => s.code === stationCode);
    return idx >= 0 ? idx : 0;
  }, [selectedLine, stationCode]);

  const canGoForward =
    selectedLine.isLoop || stationIndex < selectedLine.stations.length - 1;
  const canGoReverse = selectedLine.isLoop || stationIndex > 0;

  const effectiveDirection: RouteDirection =
    direction === 'forward' && !canGoForward
      ? 'reverse'
      : direction === 'reverse' && !canGoReverse
        ? 'forward'
        : direction;

  const activeRoute = useMemo(
    () => buildActiveRoute(selectedLine, selectedLine.stations[stationIndex].code, effectiveDirection),
    [selectedLine, stationIndex, effectiveDirection]
  );

  const forwardDestLabel = useMemo(() => {
    if (selectedLine.isLoop) {
      const next =
        selectedLine.stations[(stationIndex + 1) % selectedLine.stations.length];
      return `CW via ${next.name}`;
    }
    if (!canGoForward) return 'Terminus';
    return selectedLine.stations[selectedLine.stations.length - 1].name;
  }, [selectedLine, stationIndex, canGoForward]);

  const reverseDestLabel = useMemo(() => {
    if (selectedLine.isLoop) {
      const prev =
        selectedLine.stations[
          (stationIndex - 1 + selectedLine.stations.length) %
            selectedLine.stations.length
        ];
      return `CCW via ${prev.name}`;
    }
    if (!canGoReverse) return 'Terminus';
    return selectedLine.stations[0].name;
  }, [selectedLine, stationIndex, canGoReverse]);

  const lineColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of NETWORK.lines) {
      map.set(l.id, l.color);
    }
    return map;
  }, []);

  const refreshSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const list = await listSessionSummaries();
      setSessions(list);
    } catch {
      // Keep existing list on transient storage error
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setTapToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setTapToast(null);
      toastTimerRef.current = null;
    }, 1800);
  }, []);

  // Load saved sessions on mount; dispose recorder on unmount (StrictMode safe)
  useEffect(() => {
    void refreshSessions();
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      recorderRef.current?.dispose();
      recorderRef.current = null;
    };
  }, [refreshSessions]);

  const recording = Boolean(readout?.recording);

  // Lightweight ~12.5 Hz polling while recording
  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const rec = recorderRef.current;
      if (rec) {
        setReadout(rec.getReadout());
      }
    }, READOUT_POLL_MS);
    return () => window.clearInterval(id);
  }, [recording]);

  // Redraw sparkline whenever telemetry data or canvas width updates
  useEffect(() => {
    if (!telemetryOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setCanvasResizeTick((t) => t + 1);
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [telemetryOpen]);

  useEffect(() => {
    if (!telemetryOpen) return;
    drawTelemetryCanvas(
      canvasRef.current,
      readout?.sparkline ?? [],
      readout?.markerTicks ?? [],
      recording
    );
  }, [telemetryOpen, readout, recording, canvasResizeTick]);

  // Focus inline note input when opened
  useEffect(() => {
    if (noteOpen) {
      noteInputRef.current?.focus();
    }
  }, [noteOpen]);

  const handleSelectLine = (nextLineId: string) => {
    if (recording) return;
    const nextLine = NETWORK.lines.find((l) => l.id === nextLineId);
    if (!nextLine) return;
    setLineId(nextLine.id);
    const preferred =
      nextLine.id === DEFAULT_LINE_ID
        ? nextLine.stations.find((s) => s.code === DEFAULT_STATION_CODE)?.code
        : undefined;
    const midIdx = Math.min(Math.floor(nextLine.stations.length / 2), nextLine.stations.length - 1);
    setStationCode(preferred ?? nextLine.stations[Math.max(0, midIdx - 1)]?.code ?? nextLine.stations[0].code);
    setDirection('forward');
  };

  const handleNotesChange = (nextNotes: string) => {
    setNotes(nextNotes);
    if (recording && recorderRef.current) {
      recorderRef.current.updateNotes(nextNotes);
    }
  };

  const handleStart = async () => {
    if (busyRecord || recording) return;
    setBusyRecord(true);
    setStartError(null);
    setExportFeedback(null);
    try {
      const rec = getRecorder();
      const ok = await rec.start({
        route: activeRoute,
        source,
        holdingStyle,
        facingDirection,
        gpsEnabled,
        notes: notes.trim(),
      });
      const nextReadout = rec.getReadout();
      setReadout(nextReadout);
      if (ok) {
        triggerHaptic(30);
        setJustSavedLog(null);
        setSetupOpen(false);
        showToast(source === 'simulator' ? 'Sim recording started' : 'Live IMU recording');
      } else {
        setStartError(
          nextReadout.permissionError ??
            'Could not start sensors. Ensure motion permission is allowed over HTTPS.'
        );
      }
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'Failed to start recording.');
    } finally {
      setBusyRecord(false);
    }
  };

  const handleStop = async () => {
    if (busyRecord || !recording) return;
    setBusyRecord(true);
    try {
      const rec = recorderRef.current;
      if (!rec) return;
      const savedLog = await rec.stop();
      setReadout(rec.getReadout());
      setNoteOpen(false);
      setNoteDraft('');
      triggerHaptic([25, 40, 25]);
      if (savedLog) {
        setJustSavedLog(savedLog);
        showToast(`Saved ${savedLog.samples.length.toLocaleString()} samples`);
      }
      await refreshSessions();
    } finally {
      setBusyRecord(false);
    }
  };

  const handleTapMarker = (type: MarkerType, note?: string) => {
    const rec = recorderRef.current;
    if (!rec || !recording) return;
    const marker = rec.addMarker(type, note);
    setReadout(rec.getReadout());
    if (!marker) return;

    triggerHaptic(type === 'ARRIVE_STATION' ? [25, 30, 45] : 25);
    const meta = MARKER_META[type];
    const detail =
      type === 'ARRIVE_STATION'
        ? `Arrived ${marker.stationCode}`
        : note
          ? `${meta.label}: ${note}`
          : `${meta.label} @ ${formatMarkerTime(marker.tMs)}`;
    showToast(detail);
  };

  const handleUndoMarker = () => {
    const rec = recorderRef.current;
    if (!rec || !recording) return;
    const removed = rec.undoLastMarker();
    setReadout(rec.getReadout());
    if (removed) {
      triggerHaptic(18);
      showToast(`Undid ${MARKER_META[removed.type].label}`);
    }
  };

  const handleFixStation = (nextSegIdx: number) => {
    const rec = recorderRef.current;
    if (!rec || !recording) return;
    rec.setGroundTruthSegmentIndex(nextSegIdx);
    setReadout(rec.getReadout());
    const seg = activeRoute.segments[nextSegIdx];
    if (seg) {
      showToast(`Leg → ${seg.fromStation.code} → ${seg.toStation.code}`);
    }
  };

  const handleSubmitNote = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    handleTapMarker('NOTE', trimmed);
    setNoteDraft('');
    setNoteOpen(false);
  };

  const resolveLogForAction = async (
    id: string,
    directLog?: RideSessionLog
  ): Promise<RideSessionLog | null> => {
    if (directLog && directLog.meta.id === id) return directLog;
    if (justSavedLog && justSavedLog.meta.id === id) return justSavedLog;
    const loaded = await loadSessionLog(id);
    if (!loaded) {
      setExportFeedback('Could not load session from IndexedDB.');
    }
    return loaded;
  };

  const handleExportJson = async (id: string, directLog?: RideSessionLog) => {
    const log = await resolveLogForAction(id, directLog);
    if (!log) return;
    const json = serializeLogJson(log);
    const filename = buildExportFilename(log, 'json');
    downloadTextFile(json, filename, 'application/json');
    setExportFeedback(`Downloaded ${filename}`);
  };

  const handleExportCsv = async (id: string, directLog?: RideSessionLog) => {
    const log = await resolveLogForAction(id, directLog);
    if (!log) return;
    const csv = serializeLogCsv(log);
    const filename = buildExportFilename(log, 'csv');
    downloadTextFile(csv, filename, 'text/csv;charset=utf-8');
    setExportFeedback(`Downloaded ${filename}`);
  };

  const handleShareJson = async (id: string, directLog?: RideSessionLog) => {
    const log = await resolveLogForAction(id, directLog);
    if (!log) return;
    const json = serializeLogJson(log);
    const filename = buildExportFilename(log, 'json');
    const summary = buildTextSummary(log);

    try {
      const file = new File([json], filename, { type: 'application/json' });
      if (
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          title: `MRTview IMU Log (${log.meta.lineId} ${log.meta.startStationCode})`,
          text: summary,
          files: [file],
        });
        setExportFeedback(`Shared ${filename}`);
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
    }
    // Fallback cleanly to file download if browser rejects file share
    downloadTextFile(json, filename, 'application/json');
    setExportFeedback(`File share unsupported here — downloaded ${filename}`);
  };

  const handleCopySummary = async (id: string, directLog?: RideSessionLog) => {
    const log = await resolveLogForAction(id, directLog);
    if (!log) return;
    const ok = await copyToClipboard(buildTextSummary(log));
    if (ok) {
      setCopiedId(id);
      setExportFeedback('Summary copied to clipboard.');
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    } else {
      setExportFeedback('Clipboard unavailable in this browser context.');
    }
  };

  const handleDeleteSession = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    await deleteSessionLog(id);
    setConfirmDeleteId(null);
    if (justSavedLog?.meta.id === id) {
      setJustSavedLog(null);
    }
    setExportFeedback('Session deleted.');
    await refreshSessions();
  };

  // Current leg & marker helpers
  const gtSegIdx = Math.max(
    0,
    Math.min(activeRoute.segments.length - 1, readout?.currentGtSegmentIndex ?? 0)
  );
  const currentGtSeg = activeRoute.segments[gtSegIdx];
  const currentGtPhase: GroundTruthPhase = readout?.currentGtPhase ?? 'STATION_STOP';
  const markers = readout?.markers ?? [];
  const recentMarkers = useMemo(() => markers.slice(-6).reverse(), [markers]);

  const raw = readout?.lastRaw;
  const fusion = readout?.fusion;
  const gravMag =
    raw &&
    raw.gravAx !== null &&
    raw.gravAy !== null &&
    raw.gravAz !== null
      ? Math.hypot(raw.gravAx, raw.gravAy, raw.gravAz)
      : null;

  const fusionSegLen =
    fusion && fusion.segmentLengthM > 0
      ? fusion.segmentLengthM
      : currentGtSeg.lengthM;
  const fusionProgressPct = fusion
    ? Math.max(0, Math.min(100, (fusion.s / Math.max(1, fusionSegLen)) * 100))
    : 0;

  const holdingLabel =
    HOLDING_OPTIONS.find((o) => o.value === holdingStyle)?.label ?? holdingStyle;
  const facingLabel =
    FACING_OPTIONS.find((o) => o.value === facingDirection)?.label ?? facingDirection;
  const setupSummary = `${selectedLine.shortName} · ${activeRoute.startStationCode} · ${holdingLabel} · ${facingLabel} · ${source === 'simulator' ? 'Sim' : 'Live'}`;

  const justSavedDurationSec = useMemo(() => {
    if (!justSavedLog || justSavedLog.samples.length === 0) return 0;
    const last = justSavedLog.samples[justSavedLog.samples.length - 1];
    return Math.max(0, last[0] / 1000);
  }, [justSavedLog]);

  const justSavedBytes = useMemo(() => {
    if (!justSavedLog) return 0;
    return estimateLogBytes(justSavedLog);
  }, [justSavedLog]);

  const activeError = startError || readout?.permissionError || null;
  const inSignalStop = currentGtPhase === 'SIGNAL_STOP';

  return (
    <>
      {/* COMPACT STICKY TOP HEADER */}
      <header className="ft-header">
        <div className="ft-header-inner">
          <div className="ft-header-row">
            <div className="ft-header-left">
              <a href="./" className="ft-back-link">
                <ArrowLeft size={14} />
                <span>Back to MRTview</span>
              </a>
              <span className="ft-badge">
                <Activity size={11} />
                FIELD TESTER
              </span>
            </div>
            <div
              className={`ft-rec-pill mono ${recording ? 'is-recording' : ''}`}
              aria-live="polite"
            >
              <span className="ft-rec-dot" />
              <span>
                {recording ? 'REC' : 'IDLE'} {formatClock(readout?.elapsedSec ?? 0)}
              </span>
            </div>
          </div>

          <div className="ft-status-strip mono">
            <span className="ft-stat-chip">
              <strong>{Math.round(readout?.sampleRateHz ?? 0)}</strong> Hz
            </span>
            <span className="ft-stat-chip">
              <strong>{(readout?.sampleCount ?? 0).toLocaleString()}</strong> smp
            </span>
            <span className="ft-stat-chip">
              <strong>~{formatBytes(readout?.approxBytes ?? 0)}</strong>
            </span>
            <span
              className={`ft-stat-chip ${readout?.wakeLockActive ? 'wake-on' : ''}`}
              title="Screen Wake Lock status"
            >
              <Sun size={11} />
              <span>Wake {readout?.wakeLockActive ? 'ON' : 'off'}</span>
            </span>
            {readout?.lastSavedIso && (
              <span className="ft-stat-chip saved-chip">
                <Check size={11} />
                <span>Saved {formatShortTime(readout.lastSavedIso)}</span>
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="ft-main">
        {/* HTTPS WARNING BANNER */}
        {!isSecure && source === 'live' && (
          <div className="ft-alert ft-alert-warn" role="alert">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div className="ft-alert-body">
              <div className="ft-alert-title">HTTPS required for live phone IMU</div>
              <div>
                iOS Safari and Android Chrome block <code>DeviceMotionEvent</code> on
                plain HTTP. Open the GitHub Pages HTTPS URL or run{' '}
                <code>npm run dev:https</code> over LAN.
              </div>
              {!recording && (
                <button
                  type="button"
                  className="ft-inline-link-btn"
                  onClick={() => setSource('simulator')}
                >
                  <PlayCircle size={13} />
                  Switch to Desktop Sim Demo
                </button>
              )}
            </div>
          </div>
        )}

        {/* PERMISSION / SENSOR ERROR BANNER */}
        {activeError && (
          <div className="ft-alert ft-alert-error" role="alert">
            <OctagonAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div className="ft-alert-body">
              <div className="ft-alert-title">Sensor access issue</div>
              <div>{activeError}</div>
            </div>
            <button
              type="button"
              className="ft-icon-btn"
              onClick={() => setStartError(null)}
              aria-label="Dismiss error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* POST-STOP INSTANT EXPORT BANNER */}
        {justSavedLog && !recording && (
          <section
            className="ft-export-banner"
            aria-label="Session saved and ready to export"
          >
            <div className="ft-export-banner-top">
              <div>
                <div className="ft-export-banner-title">
                  <CheckCircle2 size={18} />
                  <span>Session Auto-Saved to Phone</span>
                </div>
                <div className="ft-export-banner-meta mono">
                  {justSavedLog.meta.lineId} · {justSavedLog.meta.startStationCode} (
                  {justSavedLog.meta.direction === 'forward' ? '→' : '←'}{' '}
                  {justSavedLog.meta.destinationName}) ·{' '}
                  {formatClock(justSavedDurationSec)} ·{' '}
                  {justSavedLog.samples.length.toLocaleString()} smp ·{' '}
                  {justSavedLog.markers.length} markers · ~{formatBytes(justSavedBytes)}
                </div>
              </div>
              <button
                type="button"
                className="ft-icon-btn"
                onClick={() => setJustSavedLog(null)}
                aria-label="Dismiss saved session banner"
              >
                <X size={14} />
              </button>
            </div>
            <div className="ft-action-row">
              <button
                type="button"
                className="ft-act-btn is-primary"
                onClick={() => void handleExportJson(justSavedLog.meta.id, justSavedLog)}
              >
                <Download size={14} />
                Download JSON
              </button>
              {supportsWebShare && (
                <button
                  type="button"
                  className="ft-act-btn is-share"
                  onClick={() => void handleShareJson(justSavedLog.meta.id, justSavedLog)}
                >
                  <Share2 size={14} />
                  Share
                </button>
              )}
              <button
                type="button"
                className="ft-act-btn"
                onClick={() => void handleExportCsv(justSavedLog.meta.id, justSavedLog)}
              >
                <FileSpreadsheet size={14} />
                CSV
              </button>
              <button
                type="button"
                className="ft-act-btn"
                onClick={() =>
                  void handleCopySummary(justSavedLog.meta.id, justSavedLog)
                }
              >
                {copiedId === justSavedLog.meta.id ? (
                  <Check size={14} />
                ) : (
                  <Copy size={14} />
                )}
                {copiedId === justSavedLog.meta.id ? 'Copied!' : 'Copy Summary'}
              </button>
            </div>
          </section>
        )}

        <div className="ft-grid">
          {/* LEFT / PRIMARY COLUMN: Record Control + Giant Event Pad */}
          <div className="ft-col-primary">
            {/* PRIMARY RECORD BUTTON */}
            <div className="ft-slot-record">
              {!recording ? (
                <button
                  type="button"
                  className="ft-record-btn is-start"
                  onClick={() => void handleStart()}
                  disabled={busyRecord}
                >
                  <Play size={22} fill="currentColor" />
                  <span className="ft-record-btn-copy">
                    <span className="ft-record-btn-main">
                      {busyRecord ? 'Starting Sensors…' : 'Start Sensors & Record'}
                    </span>
                    <span className="ft-record-btn-sub">
                      {source === 'simulator'
                        ? `Desktop Sim Demo · 60 Hz synthetic IMU · ${selectedLine.shortName} ${activeRoute.startStationCode}`
                        : `Live 60 Hz raw IMU + fusion · auto-saves every 5s`}
                    </span>
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  className="ft-record-btn is-stop"
                  onClick={() => void handleStop()}
                  disabled={busyRecord}
                >
                  <Square size={20} fill="currentColor" />
                  <span className="ft-record-btn-copy">
                    <span className="ft-record-btn-main">
                      {busyRecord ? 'Saving Session…' : 'Stop & Save Session'}
                    </span>
                    <span className="ft-record-btn-sub mono">
                      Auto-saves to IndexedDB · {markers.length} markers ·{' '}
                      {formatClock(readout?.elapsedSec ?? 0)}
                    </span>
                  </span>
                </button>
              )}
            </div>

            {/* GIANT ONE-THUMB GROUND-TRUTH EVENT PAD */}
            <section
              className="ft-card ft-slot-pad"
              aria-label="Ground-truth event pad"
            >
              {/* Current Leg Banner */}
              <div
                className="ft-leg-banner"
                style={{ '--line-color': selectedLine.color } as CSSProperties}
              >
                <div className="ft-leg-top">
                  <div className="ft-leg-route">
                    <span>
                      {currentGtSeg.fromStation.code} {currentGtSeg.fromStation.name}
                    </span>{' '}
                    <span style={{ color: 'var(--ft-text-muted)' }}>→</span>{' '}
                    <span>
                      {currentGtSeg.toStation.code} {currentGtSeg.toStation.name}
                    </span>{' '}
                    <span className="ft-leg-len mono">
                      ({Math.round(currentGtSeg.lengthM).toLocaleString()} m)
                    </span>
                  </div>
                </div>
                <div className="ft-leg-bottom">
                  <div className="ft-leg-tags">
                    <span className={`ft-phase-pill ft-phase-${currentGtPhase}`}>
                      {PHASE_LABELS[currentGtPhase]}
                    </span>
                    <span className="ft-env-pill">
                      {currentGtSeg.underground ? 'TUNNEL' : 'VIADUCT'}
                    </span>
                    <span className="ft-env-pill mono">
                      {activeRoute.isLoop ? 'Loop' : 'Leg'} {gtSegIdx + 1}/
                      {activeRoute.segments.length}
                    </span>
                  </div>

                  <label className="ft-fix-stn-wrap">
                    <span>Fix Stn</span>
                    <select
                      className="ft-fix-stn"
                      aria-label="Fix current station leg"
                      value={gtSegIdx}
                      disabled={!recording}
                      onChange={(e) => handleFixStation(Number(e.target.value))}
                    >
                      {activeRoute.segments.map((seg, idx) => (
                        <option key={`${seg.id}-${idx}`} value={idx}>
                          {seg.fromStation.code} → {seg.toStation.code} (
                          {Math.round(seg.lengthM)}m)
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="ft-pad-hint">
                <span>
                  {recording
                    ? `Tap as you feel the train change state · App: ${Math.round(fusion?.s ?? 0)}/${Math.round(fusionSegLen)} m`
                    : 'Start recording to unlock one-thumb marker pad'}
                </span>
                {tapToast && (
                  <span className="ft-tap-toast" role="status">
                    <Check size={11} />
                    {tapToast}
                  </span>
                )}
              </div>

              <div className={`ft-pad-stack ${recording ? '' : 'is-idle'}`}>
                {/* 1. DOORS CLOSED */}
                <button
                  type="button"
                  className={`ft-gt-btn ft-btn-doors ${
                    recording && currentGtPhase === 'DOORS_CLOSED' ? 'is-current' : ''
                  }`}
                  disabled={!recording}
                  onClick={() => handleTapMarker('DOORS_CLOSED')}
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <DoorClosed size={18} />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">Doors Closed</span>
                      <span className="ft-gt-btn-sub">
                        Stopped at {currentGtSeg.fromStation.code} — ready to launch
                      </span>
                    </span>
                  </span>
                  {recording && currentGtPhase === 'DOORS_CLOSED' && (
                    <span className="ft-gt-active-tag">Now</span>
                  )}
                </button>

                {/* 2. STARTED MOVING */}
                <button
                  type="button"
                  className={`ft-gt-btn is-big ft-btn-depart ${
                    recording && currentGtPhase === 'ACCEL' ? 'is-current' : ''
                  }`}
                  disabled={!recording}
                  onClick={() => handleTapMarker('DEPART')}
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <Play size={20} fill="currentColor" />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">Started Moving</span>
                      <span className="ft-gt-btn-sub">
                        Leaving {currentGtSeg.fromStation.code}{' '}
                        {currentGtSeg.fromStation.name}
                      </span>
                    </span>
                  </span>
                  {recording && currentGtPhase === 'ACCEL' && (
                    <span className="ft-gt-active-tag">Now</span>
                  )}
                </button>

                {/* 3. CRUISING */}
                <button
                  type="button"
                  className={`ft-gt-btn ft-btn-cruise ${
                    recording && currentGtPhase === 'CRUISE' ? 'is-current' : ''
                  }`}
                  disabled={!recording}
                  onClick={() => handleTapMarker('CRUISE')}
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <Gauge size={18} />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">Cruising</span>
                      <span className="ft-gt-btn-sub">Steady speed / coasting</span>
                    </span>
                  </span>
                  {recording && currentGtPhase === 'CRUISE' && (
                    <span className="ft-gt-active-tag">Now</span>
                  )}
                </button>

                {/* 4. STARTED BRAKING */}
                <button
                  type="button"
                  className={`ft-gt-btn is-big ft-btn-brake ${
                    recording && currentGtPhase === 'BRAKE' ? 'is-current' : ''
                  }`}
                  disabled={!recording}
                  onClick={() => handleTapMarker('BRAKE_START')}
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <AlertTriangle size={20} />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">Started Braking</span>
                      <span className="ft-gt-btn-sub">
                        Slowing for {currentGtSeg.toStation.code}{' '}
                        {currentGtSeg.toStation.name}
                      </span>
                    </span>
                  </span>
                  {recording && currentGtPhase === 'BRAKE' && (
                    <span className="ft-gt-active-tag">Now</span>
                  )}
                </button>

                {/* 5. STOPPED AT STATION (HUGE 68px+ primary target) */}
                <button
                  type="button"
                  className={`ft-gt-btn is-huge ft-btn-arrive ${
                    recording &&
                    currentGtPhase === 'STATION_STOP' &&
                    markers.length > 0 &&
                    markers[markers.length - 1].type === 'ARRIVE_STATION'
                      ? 'is-current'
                      : ''
                  }`}
                  disabled={!recording}
                  onClick={() => handleTapMarker('ARRIVE_STATION')}
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <Flag size={22} />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">Stopped at Station</span>
                      <span className="ft-gt-btn-sub">
                        Arrived {currentGtSeg.toStation.code}{' '}
                        {currentGtSeg.toStation.name}
                      </span>
                    </span>
                  </span>
                  <ArrowRight size={18} style={{ flexShrink: 0, opacity: 0.9 }} />
                </button>

                {/* 6. SIGNAL STOP / RESUMED */}
                <button
                  type="button"
                  className={`ft-gt-btn ft-btn-signal ${
                    inSignalStop ? 'is-resuming is-current' : ''
                  }`}
                  disabled={!recording}
                  onClick={() =>
                    handleTapMarker(inSignalStop ? 'SIGNAL_RESUME' : 'SIGNAL_STOP')
                  }
                >
                  <span className="ft-gt-btn-left">
                    <span className="ft-gt-btn-icon">
                      <OctagonAlert size={18} />
                    </span>
                    <span className="ft-gt-btn-text">
                      <span className="ft-gt-btn-title">
                        {inSignalStop ? 'Resumed (After Signal Stop)' : 'Signal Stop'}
                      </span>
                      <span className="ft-gt-btn-sub">
                        {inSignalStop
                          ? 'Tap when train rolls forward again'
                          : 'Unscheduled stop between stations'}
                      </span>
                    </span>
                  </span>
                  {recording && inSignalStop && (
                    <span className="ft-gt-active-tag">Hold</span>
                  )}
                </button>

                {/* 7. COMPACT ROW: Moved Phone | + Note | Undo Last */}
                <div className="ft-gt-mini-row">
                  <button
                    type="button"
                    className="ft-gt-mini-btn"
                    disabled={!recording}
                    onClick={() => handleTapMarker('PHONE_MOVED')}
                  >
                    <Vibrate size={16} style={{ color: '#fdba74' }} />
                    <span>Moved Phone</span>
                  </button>
                  <button
                    type="button"
                    className={`ft-gt-mini-btn ${noteOpen ? 'is-active-note' : ''}`}
                    disabled={!recording}
                    onClick={() => setNoteOpen((open) => !open)}
                  >
                    <StickyNote size={16} style={{ color: '#93c5fd' }} />
                    <span>+ Note</span>
                  </button>
                  <button
                    type="button"
                    className="ft-gt-mini-btn"
                    disabled={!recording || markers.length === 0}
                    onClick={handleUndoMarker}
                  >
                    <Undo2 size={16} style={{ color: '#fda4af' }} />
                    <span>Undo Last</span>
                  </button>
                </div>

                {/* Inline Quick Note Input */}
                {noteOpen && recording && (
                  <div className="ft-note-composer">
                    <form className="ft-note-form" onSubmit={handleSubmitNote}>
                      <input
                        ref={noteInputRef}
                        type="text"
                        className="ft-input"
                        style={{ minHeight: 36, padding: '6px 10px', fontSize: 12.5 }}
                        placeholder="Quick note (e.g. jerk at points, shifted grip)"
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="ft-note-submit"
                        disabled={!noteDraft.trim()}
                      >
                        Log
                      </button>
                      <button
                        type="button"
                        className="ft-icon-btn"
                        style={{ height: 36, width: 34 }}
                        onClick={() => setNoteOpen(false)}
                        aria-label="Close note box"
                      >
                        <X size={14} />
                      </button>
                    </form>
                    <div className="ft-note-presets">
                      {QUICK_NOTE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className="ft-note-preset"
                          onClick={() => {
                            handleTapMarker('NOTE', preset);
                            setNoteOpen(false);
                            setNoteDraft('');
                          }}
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* RECENT MARKERS LOG (last 6 events) */}
              <div className="ft-markers-block">
                <div className="ft-markers-head">
                  <span className="ft-label">
                    Recent Markers ({markers.length} total)
                  </span>
                  <span className="ft-label mono" style={{ textTransform: 'none' }}>
                    App s / seg len
                  </span>
                </div>
                {recentMarkers.length === 0 ? (
                  <div className="ft-empty-note">
                    No markers yet — tap above as the train departs, cruises, brakes,
                    and stops.
                  </div>
                ) : (
                  <div className="ft-markers-list">
                    {recentMarkers.map((m) => {
                      const meta = MARKER_META[m.type];
                      const segLen =
                        activeRoute.segments[m.segmentIndex]?.lengthM ??
                        currentGtSeg.lengthM;
                      return (
                        <div key={m.id} className="ft-marker-row">
                          <div className="ft-marker-left">
                            <span className="ft-marker-time mono">
                              {formatMarkerTime(m.tMs)}
                            </span>
                            <span
                              className="ft-marker-tag"
                              style={{ color: meta.color, background: meta.bg }}
                            >
                              {meta.label}
                            </span>
                            <span className="ft-marker-stn">
                              {m.stationCode}
                              {m.note ? ` · ${m.note}` : ''}
                            </span>
                          </div>
                          <span className="ft-marker-fusion mono">
                            {Math.round(m.fusionS)}/{Math.round(segLen)}m ·{' '}
                            {Math.round(m.fusionSpeedKmh)}k
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* RIGHT / SECONDARY COLUMN: Setup + Live Telemetry + Saved Sessions */}
          <div className="ft-col-secondary">
            {/* PRE-RIDE SETUP CARD (auto-collapses while recording) */}
            <section className="ft-card ft-slot-setup" aria-label="Pre-ride setup">
              <button
                type="button"
                className="ft-card-head"
                aria-expanded={setupOpen}
                onClick={() => setSetupOpen((o) => !o)}
              >
                <span className="ft-card-head-left">
                  <SlidersHorizontal size={15} style={{ color: 'var(--ft-cyan)', flexShrink: 0 }} />
                  <span className="ft-card-title">Ride Setup</span>
                  {!setupOpen && (
                    <span className="ft-card-summary mono">{setupSummary}</span>
                  )}
                </span>
                <ChevronDown
                  size={16}
                  className={`ft-chevron ${setupOpen ? 'is-open' : ''}`}
                />
              </button>

              {setupOpen && (
                <div className="ft-card-body">
                  {/* Source Mode Pill */}
                  <div className="ft-field">
                    <span className="ft-label">Sensor Source</span>
                    <div className="ft-seg-control" role="group" aria-label="Sensor source">
                      <button
                        type="button"
                        className={`ft-seg-btn ${source === 'live' ? 'is-active' : ''}`}
                        disabled={recording}
                        onClick={() => setSource('live')}
                      >
                        <Smartphone size={14} />
                        Live Phone IMU
                      </button>
                      <button
                        type="button"
                        className={`ft-seg-btn ${
                          source === 'simulator' ? 'is-active-sim' : ''
                        }`}
                        disabled={recording}
                        onClick={() => setSource('simulator')}
                      >
                        <PlayCircle size={14} />
                        Desktop Sim Demo
                      </button>
                    </div>
                  </div>

                  {/* MRT Line Pill Bar (all 8 lines) */}
                  <div className="ft-field">
                    <span className="ft-label">MRT Line</span>
                    <div className="ft-line-grid" role="group" aria-label="MRT line">
                      {NETWORK.lines.map((line) => (
                        <button
                          key={line.id}
                          type="button"
                          className={`ft-line-pill ${
                            line.id === selectedLine.id ? 'is-active' : ''
                          }`}
                          style={{ '--line-color': line.color } as CSSProperties}
                          disabled={recording}
                          onClick={() => handleSelectLine(line.id)}
                          title={line.name}
                        >
                          <span
                            className="ft-line-dot"
                            style={{ background: line.color }}
                          />
                          <span>{line.shortName}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Boarding Station Dropdown */}
                  <div className="ft-field">
                    <label className="ft-label" htmlFor="ft-station-select">
                      Boarding Station ({selectedLine.name})
                    </label>
                    <select
                      id="ft-station-select"
                      className="ft-select"
                      value={selectedLine.stations[stationIndex].code}
                      disabled={recording}
                      onChange={(e) => setStationCode(e.target.value)}
                    >
                      {selectedLine.stations.map((st) => (
                        <option key={st.code} value={st.code}>
                          {st.code} {st.name}
                          {st.depthM > 0 ? ` · UG ${st.depthM}m` : ' · Elevated'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Direction Toggle */}
                  <div className="ft-field">
                    <span className="ft-label">Travel Direction</span>
                    <div className="ft-dir-row" role="group" aria-label="Travel direction">
                      <button
                        type="button"
                        className={`ft-dir-btn ${
                          effectiveDirection === 'forward' ? 'is-active' : ''
                        }`}
                        disabled={recording || !canGoForward}
                        onClick={() => setDirection('forward')}
                      >
                        <span>→ {forwardDestLabel}</span>
                      </button>
                      <button
                        type="button"
                        className={`ft-dir-btn ${
                          effectiveDirection === 'reverse' ? 'is-active' : ''
                        }`}
                        disabled={recording || !canGoReverse}
                        onClick={() => setDirection('reverse')}
                      >
                        <span>← {reverseDestLabel}</span>
                      </button>
                    </div>
                  </div>

                  {/* Holding Style Chips */}
                  <div className="ft-field">
                    <span className="ft-label">Holding Style</span>
                    <div className="ft-chip-row" role="group" aria-label="Holding style">
                      {HOLDING_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`ft-chip ${
                            holdingStyle === opt.value ? 'is-active' : ''
                          }`}
                          disabled={recording}
                          onClick={() => setHoldingStyle(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Facing Direction Chips */}
                  <div className="ft-field">
                    <span className="ft-label">Facing Direction</span>
                    <div
                      className="ft-chip-row"
                      role="group"
                      aria-label="Facing direction"
                    >
                      {FACING_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`ft-chip ${
                            facingDirection === opt.value ? 'is-active' : ''
                          }`}
                          disabled={recording}
                          onClick={() => setFacingDirection(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Optional GPS Reference Toggle */}
                  <label
                    className={`ft-toggle-row ${recording ? 'is-disabled' : ''}`}
                    htmlFor="ft-gps-toggle"
                  >
                    <div>
                      <div className="ft-toggle-title">
                        <MapPin size={13} style={{ color: 'var(--ft-cyan)' }} />
                        Log GPS reference when available
                      </div>
                      <div className="ft-toggle-sub">
                        Logged separately for calibration on viaducts — never fed into
                        IMU fusion.
                      </div>
                    </div>
                    <input
                      id="ft-gps-toggle"
                      type="checkbox"
                      className="ft-switch"
                      checked={gpsEnabled}
                      disabled={recording}
                      onChange={(e) => setGpsEnabled(e.target.checked)}
                    />
                  </label>

                  {/* Optional Notes Input */}
                  <div className="ft-field">
                    <label className="ft-label" htmlFor="ft-notes-input">
                      Ride Notes (optional)
                    </label>
                    <input
                      id="ft-notes-input"
                      type="text"
                      className="ft-input"
                      placeholder="e.g. R151 Car 3, iPhone 15 / Pixel, crowded"
                      value={notes}
                      onChange={(e) => handleNotesChange(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </section>

            {/* COLLAPSIBLE LIVE TELEMETRY & REAL-TIME SPARKLINE */}
            <section
              className="ft-card ft-slot-telemetry"
              aria-label="Live telemetry and sparkline"
            >
              <button
                type="button"
                className="ft-card-head"
                aria-expanded={telemetryOpen}
                onClick={() => setTelemetryOpen((o) => !o)}
              >
                <span className="ft-card-head-left">
                  <Activity size={15} style={{ color: 'var(--ft-emerald)', flexShrink: 0 }} />
                  <span className="ft-card-title">Raw vs App Fusion</span>
                  <span className="ft-card-summary mono">
                    {fusion
                      ? `${fusion.phase} · ${fusion.speedKmh.toFixed(1)} km/h · a ${fmtSigned(fusion.filteredAccelFwd, 2)}`
                      : 'Idle'}
                  </span>
                </span>
                <ChevronDown
                  size={16}
                  className={`ft-chevron ${telemetryOpen ? 'is-open' : ''}`}
                />
              </button>

              {telemetryOpen && (
                <div className="ft-card-body">
                  {/* Sensor Health & Fusion Flags */}
                  <div className="ft-sensor-flags mono">
                    <span
                      className={`ft-flag-pill ${readout?.hasLinearAccel ? 'is-ok' : ''}`}
                    >
                      linAccel {readout?.hasLinearAccel ? 'OK' : '—'}
                    </span>
                    <span
                      className={`ft-flag-pill ${readout?.hasRawAccel ? 'is-ok' : ''}`}
                    >
                      grav {readout?.hasRawAccel ? 'OK' : '—'}
                    </span>
                    <span className={`ft-flag-pill ${readout?.hasGyro ? 'is-ok' : ''}`}>
                      gyro {readout?.hasGyro ? 'OK' : '—'}
                    </span>
                    <span
                      className={`ft-flag-pill ${readout?.hasOrientation ? 'is-ok' : ''}`}
                    >
                      orient {readout?.hasOrientation ? 'OK' : '—'}
                    </span>
                    {fusion?.handJitterGated && (
                      <span className="ft-flag-pill is-gated">GATED</span>
                    )}
                    {fusion?.curveLockActive && (
                      <span className="ft-flag-pill is-curve">CURVE</span>
                    )}
                    {(readout?.gpsCount ?? 0) > 0 && (
                      <span className="ft-flag-pill is-ok">
                        GPS {readout?.gpsCount}
                      </span>
                    )}
                  </div>

                  {/* Scrolling Canvas Chart */}
                  <div className="ft-spark-wrap">
                    <div className="ft-spark-legend">
                      <div className="ft-legend-items">
                        <span className="ft-legend-item">
                          <span
                            className="ft-legend-swatch"
                            style={{ background: '#38bdf8' }}
                          />
                          <span>filt aFwd</span>
                        </span>
                        <span className="ft-legend-item">
                          <span
                            className="ft-legend-swatch"
                            style={{ background: '#34d399' }}
                          />
                          <span>|linAccel|</span>
                        </span>
                        <span className="ft-legend-item">
                          <span
                            className="ft-legend-swatch"
                            style={{ background: '#fbbf24' }}
                          />
                          <span>|g|-9.81</span>
                        </span>
                      </div>
                      <span className="mono">m/s² · 0 dashed</span>
                    </div>
                    <canvas
                      ref={canvasRef}
                      className="ft-spark-canvas"
                      aria-label="Live acceleration sparkline comparing filtered forward acceleration, linear acceleration magnitude, and gravity deviation"
                    />
                  </div>

                  {/* Side-by-side compact metrics */}
                  <div className="ft-telemetry-cols mono">
                    {/* App Estimate (RailFusionEngine) */}
                    <div className="ft-tel-box">
                      <div className="ft-tel-box-title">
                        <span>App Fusion</span>
                        <span>{fusion?.phase ?? 'DOCKED'}</span>
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">Speed</span>
                        <span className="ft-kv-v">
                          {fusion ? `${fusion.speedKmh.toFixed(1)} km/h` : '0.0 km/h'}
                        </span>
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">Dist s</span>
                        <span className="ft-kv-v">
                          {Math.round(fusion?.s ?? 0)} / {Math.round(fusionSegLen)} m
                        </span>
                      </div>
                      <div className="ft-progress-track">
                        <div
                          className="ft-progress-fill"
                          style={{ width: `${fusionProgressPct.toFixed(1)}%` }}
                        />
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">aFwd</span>
                        <span className="ft-kv-v">
                          {fusion
                            ? `${fmtSigned(fusion.filteredAccelFwd, 2)} m/s²`
                            : '—'}
                        </span>
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">Bias</span>
                        <span className="ft-kv-v">
                          {fusion ? fmtSigned(fusion.accelBiasMps2, 3) : '—'}
                        </span>
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">AxisLock</span>
                        <span className="ft-kv-v">
                          {fusion
                            ? fusion.axisLock.locked
                              ? `${Math.round(fusion.axisLock.angleDeg)}° (${Math.round(
                                  fusion.axisLock.confidence * 100
                                )}%)`
                              : 'Learning…'
                            : '—'}
                        </span>
                      </div>
                      <div className="ft-kv">
                        <span className="ft-kv-k">Rumble</span>
                        <span className="ft-kv-v">
                          {fusion ? fusion.railRumbleRms.toFixed(3) : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Raw Phone Sensors */}
                    <div className="ft-tel-box">
                      <div className="ft-tel-box-title is-raw">
                        <span>Raw Sensors</span>
                        <span>{raw?.screenAngle ?? 0}°</span>
                      </div>
                      <div className="ft-vec-row">
                        <div className="ft-vec-head">
                          <span>linAccel (x,y,z)</span>
                          <span>m/s²</span>
                        </div>
                        <div className="ft-vec-vals">
                          {raw
                            ? fmtTriple(raw.linAx, raw.linAy, raw.linAz, 2)
                            : '—, —, —'}
                        </div>
                      </div>
                      <div className="ft-vec-row">
                        <div className="ft-vec-head">
                          <span>inclGrav (x,y,z)</span>
                          <span>
                            |g| {gravMag !== null ? gravMag.toFixed(2) : '—'}
                          </span>
                        </div>
                        <div className="ft-vec-vals">
                          {raw
                            ? fmtTriple(raw.gravAx, raw.gravAy, raw.gravAz, 2)
                            : '—, —, —'}
                        </div>
                      </div>
                      <div className="ft-vec-row">
                        <div className="ft-vec-head">
                          <span>gyro (α,β,γ)</span>
                          <span>°/s</span>
                        </div>
                        <div className="ft-vec-vals">
                          {raw
                            ? fmtTriple(raw.rotAlpha, raw.rotBeta, raw.rotGamma, 1)
                            : '—, —, —'}
                        </div>
                      </div>
                      <div className="ft-vec-row">
                        <div className="ft-vec-head">
                          <span>orient (α,β,γ)</span>
                          <span>°</span>
                        </div>
                        <div className="ft-vec-vals">
                          {raw
                            ? fmtTriple(raw.oriAlpha, raw.oriBeta, raw.oriGamma, 0)
                            : '—, —, —'}
                        </div>
                      </div>
                      <div className="ft-kv" style={{ marginTop: 2 }}>
                        <span className="ft-kv-k">Interval</span>
                        <span className="ft-kv-v">
                          {raw && raw.intervalMs !== null
                            ? `${fmtPlain(raw.intervalMs, 1)} ms`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* SAVED SESSIONS & 1-TAP EXPORT */}
            <section
              className="ft-card ft-slot-sessions"
              aria-label="Saved sessions"
            >
              <div className="ft-card-head">
                <div className="ft-card-head-left">
                  <Database size={15} style={{ color: 'var(--ft-amber)', flexShrink: 0 }} />
                  <span className="ft-card-title">
                    Saved Sessions ({sessions.length})
                  </span>
                  <span className="ft-card-summary">IndexedDB · survives reload</span>
                </div>
                <button
                  type="button"
                  className="ft-icon-btn"
                  onClick={() => void refreshSessions()}
                  aria-label="Refresh saved sessions"
                  title="Refresh list"
                >
                  <RefreshCw size={13} />
                </button>
              </div>

              <div className="ft-card-body">
                {exportFeedback && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: '#bae6fd',
                      background: 'rgba(56, 189, 248, 0.1)',
                      border: '1px solid rgba(56, 189, 248, 0.28)',
                      borderRadius: 8,
                      padding: '6px 9px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                    role="status"
                  >
                    <span>{exportFeedback}</span>
                    <button
                      type="button"
                      onClick={() => setExportFeedback(null)}
                      aria-label="Dismiss message"
                      style={{
                        background: 'transparent',
                        border: 0,
                        color: 'inherit',
                        padding: 2,
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}

                {sessionsLoading && sessions.length === 0 ? (
                  <div className="ft-empty-note">Loading saved logs…</div>
                ) : sessions.length === 0 ? (
                  <div className="ft-empty-note">
                    No saved rides yet. Record a live MRT hop (or run Desktop Sim Demo)
                    — sessions auto-save every 5 seconds.
                  </div>
                ) : (
                  <div className="ft-sessions-list">
                    {sessions.map((s) => {
                      const dotColor = lineColorMap.get(s.lineId) ?? '#38bdf8';
                      const isDeleting = confirmDeleteId === s.id;
                      const isCopied = copiedId === s.id;
                      return (
                        <article key={s.id} className="ft-session-card">
                          <div className="ft-session-top">
                            <div className="ft-session-title">
                              <span
                                className="ft-line-dot"
                                style={{ background: dotColor }}
                              />
                              <span>
                                {s.lineId} · {s.startStationCode}{' '}
                                {s.direction === 'forward' ? '→' : '←'}
                              </span>
                              <span
                                className={`ft-src-badge ${
                                  s.source === 'simulator'
                                    ? 'ft-src-sim'
                                    : 'ft-src-live'
                                }`}
                              >
                                {s.source === 'simulator' ? 'SIM' : 'LIVE'}
                              </span>
                            </div>
                            <span className="ft-session-date mono">
                              {formatSessionDate(s.createdAtIso)}
                            </span>
                          </div>

                          <div className="ft-session-stats mono">
                            <span>{formatClock(s.durationSec)}</span>
                            <span>{s.sampleCount.toLocaleString()} smp</span>
                            <span>{s.markerCount} mk</span>
                            {s.gpsCount > 0 && <span>{s.gpsCount} gps</span>}
                            <span>~{formatBytes(s.approxBytes)}</span>
                          </div>

                          {s.notes && (
                            <div className="ft-session-notes">“{s.notes}”</div>
                          )}

                          <div className="ft-action-row">
                            <button
                              type="button"
                              className="ft-act-btn is-primary"
                              onClick={() => void handleExportJson(s.id)}
                            >
                              <Download size={13} />
                              Download JSON
                            </button>
                            {supportsWebShare && (
                              <button
                                type="button"
                                className="ft-act-btn is-share"
                                onClick={() => void handleShareJson(s.id)}
                              >
                                <Share2 size={13} />
                                Share
                              </button>
                            )}
                            <button
                              type="button"
                              className="ft-act-btn"
                              onClick={() => void handleExportCsv(s.id)}
                            >
                              <FileSpreadsheet size={13} />
                              CSV
                            </button>
                            <button
                              type="button"
                              className="ft-act-btn"
                              onClick={() => void handleCopySummary(s.id)}
                            >
                              {isCopied ? <Check size={13} /> : <Copy size={13} />}
                              {isCopied ? 'Copied!' : 'Copy Summary'}
                            </button>
                            <button
                              type="button"
                              className={`ft-act-btn ${
                                isDeleting ? 'is-danger-confirm' : 'is-danger'
                              }`}
                              onClick={() => void handleDeleteSession(s.id)}
                              onBlur={() => {
                                if (confirmDeleteId === s.id) {
                                  setConfirmDeleteId(null);
                                }
                              }}
                            >
                              <Trash2 size={13} />
                              {isDeleting ? 'Confirm?' : 'Delete'}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>

        <footer className="ft-footer-tip">
          Exports compact <code>mrtview-imu-log-v1</code> JSON (~1.2 MB / 5 min @ 60 Hz).
          Replay offline with <code>node scripts/replay-imu-log.mjs &lt;file.json&gt;</code>.
        </footer>
      </main>
    </>
  );
}
