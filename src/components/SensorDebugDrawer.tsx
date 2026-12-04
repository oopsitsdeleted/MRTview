import { Activity, ExternalLink, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GroundTruthState } from '../sensors/simulator';
import type {
  DeviceSensorStatus,
  FusionSnapshot,
  SimulatorConfig,
  TelemetryPoint,
} from '../sensors/types';
import type { TrackingMode } from './GameHud';

interface SensorDebugDrawerProps {
  mode: TrackingMode;
  snapshot: FusionSnapshot;
  telemetry: TelemetryPoint[];
  sensorStatus: DeviceSensorStatus;
  groundTruth: GroundTruthState | null;
  simConfig: SimulatorConfig;
  oneMapToken: string;
  googleMapsKey: string;
  onUpdateSimConfig: (patch: Partial<SimulatorConfig>) => void;
  onChangeOneMapToken: (token: string) => void;
  onChangeGoogleMapsKey: (key: string) => void;
  onClose: () => void;
}

function drawSparkline(
  canvas: HTMLCanvasElement | null,
  series: Array<{ values: number[]; color: string; width?: number }>,
  minVal: number,
  maxVal: number,
  drawZeroLine = true
) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300;
  const h = canvas.clientHeight || 54;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const mapY = (v: number) => {
    const t = (v - minVal) / Math.max(1e-6, maxVal - minVal);
    return h - Math.max(0, Math.min(1, t)) * (h - 6) - 3;
  };

  if (drawZeroLine && minVal < 0 && maxVal > 0) {
    const zy = mapY(0);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, zy);
    ctx.lineTo(w, zy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  for (const s of series) {
    const vals = s.values;
    if (vals.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width ?? 1.6;
    ctx.beginPath();
    for (let i = 0; i < vals.length; i++) {
      const x = (i / (vals.length - 1)) * w;
      const y = mapY(vals[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  ctx.restore();
}

export function SensorDebugDrawer({
  mode,
  snapshot,
  telemetry,
  sensorStatus,
  groundTruth,
  simConfig,
  oneMapToken,
  googleMapsKey,
  onUpdateSimConfig,
  onChangeOneMapToken,
  onChangeGoogleMapsKey,
  onClose,
}: SensorDebugDrawerProps) {
  const accelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gyroCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [gmapsDraft, setGmapsDraft] = useState(googleMapsKey);

  useEffect(() => {
    setGmapsDraft(googleMapsKey);
  }, [googleMapsKey]);

  useEffect(() => {
    drawSparkline(
      accelCanvasRef.current,
      [
        {
          values: telemetry.map((p) => p.rawAccelFwd),
          color: 'rgba(148, 163, 184, 0.45)',
          width: 1,
        },
        {
          values: telemetry.map((p) => p.filteredAccelFwd),
          color: '#34d399',
          width: 2,
        },
      ],
      -1.6,
      1.6,
      true
    );

    drawSparkline(
      gyroCanvasRef.current,
      [
        {
          values: telemetry.map((p) => p.expectedYawRight),
          color: '#fbbf24',
          width: 1.5,
        },
        {
          values: telemetry.map((p) => p.measuredYawRight),
          color: '#38bdf8',
          width: 1.8,
        },
      ],
      -0.09,
      0.09,
      true
    );

    drawSparkline(
      speedCanvasRef.current,
      [
        {
          values: telemetry.map((p) => p.velocityMps * 3.6),
          color: '#818cf8',
          width: 2,
        },
      ],
      0,
      85,
      false
    );
  }, [telemetry]);

  const groundTruthErrM =
    mode === 'simulator' &&
    groundTruth &&
    groundTruth.segmentIndex === snapshot.segmentIndex
      ? Math.round(snapshot.s - groundTruth.s)
      : null;

  return (
    <aside className="hud-card debug-drawer" aria-label="IMU Telemetry Inspector">
      <div className="sheet-header" style={{ marginBottom: 10 }}>
        <strong style={{ fontSize: 13 }}>1D Rail Sensor Fusion Telemetry</strong>
        <button
          className="hud-btn"
          style={{ padding: '4px 7px' }}
          onClick={onClose}
          aria-label="Close telemetry"
        >
          <X size={14} />
        </button>
      </div>

      {/* SPARKLINE 1: ACCEL */}
      <div className="sparkline-card">
        <div className="sparkline-header">
          <span>FWD ACCEL (raw gray · filtered green)</span>
          <span>{snapshot.filteredAccelFwd.toFixed(2)} m/s²</span>
        </div>
        <canvas ref={accelCanvasRef} className="sparkline-canvas" />
      </div>

      {/* SPARKLINE 2: GYRO CURVATURE MATCHING */}
      <div className="sparkline-card">
        <div className="sparkline-header">
          <span>YAW RATE (gyro cyan · track κ·v gold)</span>
          <span>{snapshot.measuredYawRightRadPerS.toFixed(3)} rad/s</span>
        </div>
        <canvas ref={gyroCanvasRef} className="sparkline-canvas" />
      </div>

      {/* SPARKLINE 3: VELOCITY */}
      <div className="sparkline-card">
        <div className="sparkline-header">
          <span>FUSED TRAIN SPEED (0–85 km/h)</span>
          <span>{snapshot.speedKmh.toFixed(1)} km/h</span>
        </div>
        <canvas ref={speedCanvasRef} className="sparkline-canvas" />
      </div>

      {/* METRICS */}
      <div className="metrics-grid">
        <div className="metric-box">
          <div className="metric-k">Axis Lock</div>
          <div className="metric-v">
            {snapshot.axisLock.locked
              ? `${Math.round(snapshot.axisLock.angleDeg)}° (${Math.round(
                  snapshot.axisLock.confidence * 100
                )}%)`
              : 'Learning…'}
          </div>
        </div>
        <div className="metric-box">
          <div className="metric-k">Est. MEMS Bias</div>
          <div className="metric-v">{snapshot.accelBiasMps2.toFixed(3)} m/s²</div>
        </div>
        <div className="metric-box">
          <div className="metric-k">Rail Rumble RMS</div>
          <div className="metric-v">{snapshot.railRumbleRms.toFixed(3)}</div>
        </div>
        <div className="metric-box">
          <div className="metric-k">
            {mode === 'simulator' ? 'Pos Error vs Truth' : 'IMU Rate'}
          </div>
          <div className="metric-v">
            {mode === 'simulator'
              ? groundTruthErrM !== null
                ? `${groundTruthErrM >= 0 ? '+' : ''}${groundTruthErrM} m`
                : 'Station sync'
              : `${sensorStatus.sampleRateHz} Hz`}
          </div>
        </div>
      </div>

      {/* DEDICATED LIGHTWEIGHT IRL IMU FIELD TESTER */}
      <a
        href="./tester.html"
        className="hud-btn"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          marginBottom: 12,
          padding: '8px 11px',
          textDecoration: 'none',
          fontSize: 12,
          fontWeight: 600,
          borderColor: 'rgba(56, 189, 248, 0.38)',
          background: 'rgba(56, 189, 248, 0.1)',
          color: 'var(--text-primary)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <Activity size={14} style={{ color: 'var(--accent)' }} />
          IRL Field Tester (Record Raw IMU)
        </span>
        <ExternalLink size={12} style={{ opacity: 0.72 }} />
      </a>

      {/* SIMULATOR PHONE ORIENTATION STRESS CONTROLS */}
      {mode === 'simulator' && (
        <div style={{ marginBottom: 12 }}>
          <span className="sheet-label">Simulator Passenger Orientation</span>
          <label className="slider-row">
            <span>
              Phone Yaw vs Train ({simConfig.phoneYawOffsetDeg}° — sideways test!)
            </span>
            <input
              type="range"
              min={0}
              max={355}
              step={5}
              value={simConfig.phoneYawOffsetDeg}
              onChange={(e) =>
                onUpdateSimConfig({ phoneYawOffsetDeg: Number(e.target.value) })
              }
            />
          </label>
          <label className="slider-row">
            <span>Phone Viewing Tilt ({simConfig.phoneTiltDeg}°)</span>
            <input
              type="range"
              min={0}
              max={75}
              step={5}
              value={simConfig.phoneTiltDeg}
              onChange={(e) =>
                onUpdateSimConfig({ phoneTiltDeg: Number(e.target.value) })
              }
            />
          </label>
        </div>
      )}

      {/* OPTIONAL GOOGLE PHOTOREALISTIC 3D KEY */}
      <div style={{ marginBottom: 12 }}>
        <label className="sheet-label" htmlFor="gmaps-key-input">
          Google Photorealistic 3D Key (Real 3D Mode)
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            id="gmaps-key-input"
            type="password"
            className="hud-input"
            style={{ flex: 1 }}
            placeholder="Paste Maps Demo Key or Cloud API Key (AIza...)"
            value={gmapsDraft}
            onChange={(e) => setGmapsDraft(e.target.value)}
          />
          <button
            type="button"
            className="hud-btn primary"
            style={{ padding: '6px 10px' }}
            onClick={() => onChangeGoogleMapsKey(gmapsDraft.trim())}
          >
            Apply
          </button>
        </div>
        <div
          style={{
            fontSize: 10,
            color: 'var(--text-muted)',
            marginTop: 5,
            lineHeight: 1.45,
          }}
        >
          Supports a free personal-Gmail <strong>Maps Demo Key</strong> (no credit card;
          dev/low-volume quotas) or a Google Cloud key with{' '}
          <strong>Maps JavaScript API</strong> + <strong>Map Tiles API</strong> (1,000
          free 3D loads/mo — set a ~30/day cap). Stored in <code>localStorage</code> only.
        </div>
      </div>

      {/* OPTIONAL ONEMAP TOKEN */}
      <div>
        <label className="sheet-label" htmlFor="onemap-token-input">
          Optional OneMap API Token (Live Surface Addresses)
        </label>
        <input
          id="onemap-token-input"
          type="password"
          className="hud-input"
          placeholder="Optional — OneMap HD tiles & SG landmarks work without a key"
          value={oneMapToken}
          onChange={(e) => onChangeOneMapToken(e.target.value)}
        />
        <div
          style={{
            fontSize: 10,
            color: 'var(--text-muted)',
            marginTop: 5,
            lineHeight: 1.4,
          }}
        >
          Stored locally in browser storage only. Basemaps: OpenFreeMap (OSM) &
          OneMap © Singapore Land Authority.
        </div>
      </div>
    </aside>
  );
}
