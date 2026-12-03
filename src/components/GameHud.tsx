import {
  Activity,
  ArrowRight,
  Building2,
  Compass,
  FastForward,
  Layers,
  MapPin,
  MapPinned,
  Moon,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Route,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Vibrate,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CameraDirectorStatus, CameraMode } from '../map/MRTMapView';
import type { MapProvider, VisualTheme } from '../map/styles';
import { resolveSingaporeZone, type SgDistrictZone } from '../map/zoning';
import type {
  DeviceSensorStatus,
  FusionSnapshot,
} from '../sensors/types';
import type { OverheadLandmarkResult } from '../services/onemap';
import { getRollingStockForLine } from '../track/spline';
import type { ActiveRoute, TrackPose } from '../track/types';

export type TrackingMode = 'simulator' | 'live';

interface GameHudProps {
  mode: TrackingMode;
  route: ActiveRoute;
  pose: TrackPose;
  snapshot: FusionSnapshot;
  landmark: OverheadLandmarkResult;
  districtZone: SgDistrictZone;
  theme: VisualTheme;
  mapProvider: MapProvider;
  cameraMode: CameraMode;
  cameraStatus: CameraDirectorStatus;
  simPlaying: boolean;
  simTimeScale: number;
  sensorStatus: DeviceSensorStatus;
  debugOpen: boolean;
  onToggleTheme: () => void;
  onToggleMapProvider: () => void;
  onCycleCamera: () => void;
  onOpenRouteSheet: () => void;
  onToggleDebug: () => void;
  onSimTogglePlay: () => void;
  onSimCycleSpeed: () => void;
  onSimShakeTest: () => void;
  onSimSkipStation: () => void;
  onJumpToSegment: (segmentIndex: number) => void;
  onLiveStartSensors: () => void;
  onLiveDepart: () => void;
  onLiveSnapStation: () => void;
  onLiveToggleHold: () => void;
  onLiveRecalibrateAxis: () => void;
}

function formatDistance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.max(0, Math.round(m))} m`;
}

export function GameHud({
  mode,
  route,
  pose,
  snapshot,
  landmark,
  districtZone,
  theme,
  mapProvider,
  cameraMode,
  cameraStatus,
  simPlaying,
  simTimeScale,
  sensorStatus,
  debugOpen,
  onToggleTheme,
  onToggleMapProvider,
  onCycleCamera,
  onOpenRouteSheet,
  onToggleDebug,
  onSimTogglePlay,
  onSimCycleSpeed,
  onSimShakeTest,
  onSimSkipStation,
  onJumpToSegment,
  onLiveStartSensors,
  onLiveDepart,
  onLiveSnapStation,
  onLiveToggleHold,
  onLiveRecalibrateAxis,
}: GameHudProps) {
  const [jumpOpen, setJumpOpen] = useState(false);
  const remainingM = Math.max(0, pose.segmentLengthM - pose.s);
  const progressPct = Math.max(0, Math.min(100, pose.progress * 100));

  // Bidirectional G-force bar (-1.4 to +1.4 m/s^2)
  const normAccel = Math.max(-1, Math.min(1, snapshot.filteredAccelFwd / 1.3));
  const barWidthPct = Math.abs(normAccel) * 50;
  const barLeftPct = normAccel >= 0 ? 50 : 50 - barWidthPct;
  const barColor =
    normAccel >= 0.08
      ? 'var(--good)'
      : normAccel <= -0.08
      ? 'var(--danger)'
      : 'var(--accent)';

  const camLabel =
    cameraMode === 'street'
      ? 'Street 3D'
      : cameraMode === 'chase'
      ? 'Chase 3D'
      : cameraMode === 'isometric'
      ? 'Diorama'
      : 'Free Cam';

  const providerLabel =
    mapProvider === 'satellite-3d'
      ? 'Satellite 3D'
      : mapProvider === 'onemap-hd'
      ? 'OneMap HD'
      : '3D Vector';

  const rollingStock = getRollingStockForLine(pose.lineId);

  return (
    <div className="hud-layer">
      {/* TOP ROW */}
      <div className="hud-top">
        <div className="hud-card hud-route-card">
          <div className="route-header-row">
            <span
              className="line-badge"
              style={{ backgroundColor: pose.lineColor }}
              title={`${rollingStock.model} (${rollingStock.carCount}-car trainset)`}
            >
              <Route size={12} />
              {pose.lineId} · {rollingStock.carCount}C
            </span>
            <span className={`mode-chip ${mode === 'live' ? 'live' : ''}`}>
              {mode === 'live' ? (
                <>
                  <Radio size={11} />
                  LIVE IMU · NO GPS
                </>
              ) : (
                <>
                  <Activity size={11} />
                  SIMULATOR {simTimeScale}x
                </>
              )}
            </span>
          </div>

          <div className="station-flow">
            <div className="station-names">
              <span className="station-from">
                {pose.fromStation.code} {pose.fromStation.name}
              </span>
              <ArrowRight size={13} style={{ flexShrink: 0, opacity: 0.65 }} />
              <span className="station-to">
                {pose.toStation.code} {pose.toStation.name}
              </span>
            </div>
            <span className="dist-countdown">{formatDistance(remainingM)}</span>
          </div>

          <div className="segment-progress-track">
            <div
              className="segment-progress-fill"
              style={{
                width: `${progressPct}%`,
                background: `linear-gradient(90deg, ${pose.lineColor}, ${pose.accentColor})`,
              }}
            />
          </div>

          <div className="overhead-banner">
            <div className="overhead-main">
              <MapPin size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <span className="overhead-label">Above:</span>
              <span className="overhead-name" title={landmark.tagline}>
                {landmark.name}
              </span>
            </div>
            <span className="depth-tag">-{pose.depthM}m</span>
          </div>

          <div className="zone-banner">
            <Building2
              size={11}
              style={{ color: districtZone.badgeColor, flexShrink: 0 }}
            />
            <span className="zone-name">{districtZone.name}</span>
          </div>
        </div>

        {/* TOP-RIGHT QUICK TOOLBAR */}
        <div className="hud-toolbar">
          <button
            className="hud-btn"
            onClick={onOpenRouteSheet}
            title="Choose MRT line, station & sensor mode"
          >
            <Route size={14} />
            <span>Route</span>
          </button>

          <button
            className="hud-btn"
            onClick={onToggleTheme}
            title="Toggle Night / Daylight lighting"
          >
            {theme === 'cyber-night' ? <Moon size={14} /> : <Sun size={14} />}
            <span className="hide-sm">
              {theme === 'cyber-night' ? 'Night' : 'Daylight'}
            </span>
          </button>

          <button
            className={`hud-btn ${mapProvider === 'satellite-3d' ? 'active' : ''}`}
            onClick={onToggleMapProvider}
            title="Switch between Satellite 3D, OneMap HD, and OSM 3D Vector"
          >
            <Layers size={14} />
            <span>{providerLabel}</span>
          </button>

          <button
            className={`hud-btn ${cameraMode === 'free' ? 'warn' : ''}`}
            onClick={onCycleCamera}
            title="Cycle Camera: Street 3D (Low) / Chase 3D / Diorama / Free Orbit"
          >
            {cameraMode === 'street' || cameraMode === 'chase' ? (
              <Navigation size={14} />
            ) : (
              <Compass size={14} />
            )}
            <span>{camLabel}</span>
          </button>

          <button
            className={`hud-btn ${debugOpen ? 'active' : ''}`}
            onClick={onToggleDebug}
            title="Live IMU Sensor Fusion Telemetry & Settings"
          >
            <SlidersHorizontal size={14} />
            <span className="hide-sm">IMU</span>
          </button>
        </div>
      </div>

      {/* LIVE SENSOR PERMISSION PROMPT BANNER */}
      {mode === 'live' && !sensorStatus.active && (
        <div className="hud-card sensor-alert-banner">
          <Smartphone size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>
              Enable Phone Motion Sensors (Zero GPS)
            </div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
              {sensorStatus.errorMessage ||
                'Tap Enable to stream accelerometer & gyroscope data. Keep the phone steady as the train departs to auto-lock the track axis.'}
            </div>
          </div>
          <button className="hud-btn primary" onClick={onLiveStartSensors}>
            Enable IMU
          </button>
        </div>
      )}

      {/* BOTTOM ROW */}
      <div className="hud-bottom">
        {/* SPEEDOMETER & G-METER */}
        <div className="hud-card gauge-card">
          <div className="speed-row">
            <div className="speed-value-wrap">
              <span className="speed-number">
                {Math.round(snapshot.speedKmh).toString().padStart(2, '0')}
              </span>
              <span className="speed-unit">KM/H</span>
            </div>

            <div className="phase-badges">
              <span className={`phase-pill ${snapshot.phase}`}>
                {snapshot.routeCompleted
                  ? 'TERMINUS'
                  : snapshot.phase === 'DOCKED' && snapshot.dwellCountdownSec !== null && snapshot.dwellCountdownSec > 0.2
                  ? `DOCKED ${Math.ceil(snapshot.dwellCountdownSec)}s`
                  : snapshot.phase}
              </span>
              {snapshot.curveLockActive && (
                <span className="sub-pill curve">CURVE LOCK</span>
              )}
              {snapshot.handJitterGated && (
                <span className="sub-pill jitter">JITTER GATED</span>
              )}
              {cameraMode !== 'free' &&
                cameraMode !== 'isometric' &&
                cameraStatus.avoidingBuilding && (
                  <span className="sub-pill curve">
                    {cameraStatus.trainUnderBuilding
                      ? `UNDER BLDG · ${cameraStatus.sideOffsetDeg >= 0 ? '+' : ''}${Math.round(cameraStatus.sideOffsetDeg)}°`
                      : `ORBIT ${cameraStatus.sideOffsetDeg >= 0 ? '+' : ''}${Math.round(cameraStatus.sideOffsetDeg)}°`}
                  </span>
                )}
            </div>
          </div>

          <div className="gforce-wrap">
            <div className="gforce-labels">
              <span>BRAKE</span>
              <span>
                {snapshot.filteredAccelFwd >= 0 ? '+' : ''}
                {snapshot.filteredAccelFwd.toFixed(2)} m/s²
              </span>
              <span>ACCEL</span>
            </div>
            <div className="gforce-bar">
              <div className="gforce-center" />
              <div
                className="gforce-fill"
                style={{
                  left: `${barLeftPct}%`,
                  width: `${barWidthPct}%`,
                  backgroundColor: barColor,
                }}
              />
            </div>
          </div>

          <div className="sensor-meta-row">
            <span>
              AXIS:{' '}
              {snapshot.axisLock.locked
                ? `LOCK ${Math.round(snapshot.axisLock.angleDeg)}°`
                : 'AUTO-LOCK'}
            </span>
            <span>CONF {Math.round(snapshot.confidence * 100)}%</span>
          </div>
        </div>

        {/* TACTILE CONTROLS DOCK */}
        <div className="controls-dock">
          {jumpOpen && (
            <div
              className="hud-card jump-popover"
              role="dialog"
              aria-label="Jump to MRT Station"
            >
              <div className="jump-popover-header">
                <span>Jump to Station ({route.line.shortName})</span>
                <button
                  className="hud-btn"
                  style={{ padding: '3px 6px' }}
                  onClick={() => setJumpOpen(false)}
                  aria-label="Close station jump"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="jump-station-list">
                {route.segments.map((seg, idx) => {
                  const st = seg.fromStation;
                  const stZone = resolveSingaporeZone(st.lng, st.lat);
                  const isCurrent = idx === pose.segmentIndex;
                  return (
                    <button
                      key={`${seg.id}-${idx}`}
                      className={`jump-station-item ${isCurrent ? 'current' : ''}`}
                      onClick={() => {
                        onJumpToSegment(idx);
                        setJumpOpen(false);
                      }}
                    >
                      <span className="jump-st-code">{st.code}</span>
                      <span className="jump-st-name">{st.name}</span>
                      <span
                        className="jump-st-zone"
                        style={{ borderColor: stZone.badgeColor, color: stZone.badgeColor }}
                      >
                        {stZone.zoneType === 'cbd-financial'
                          ? 'CBD'
                          : stZone.zoneType === 'hdb-heartland'
                          ? 'HDB'
                          : stZone.zoneType === 'heritage-conservation'
                          ? 'Heritage'
                          : stZone.zoneType === 'condo-greenbelt'
                          ? 'Condo'
                          : stZone.zoneType === 'tech-business'
                          ? 'Tech'
                          : 'Orchard'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'simulator' ? (
            <div className="controls-row">
              <button className="hud-btn primary" onClick={onSimTogglePlay}>
                {simPlaying ? <Pause size={14} /> : <Play size={14} />}
                <span>{simPlaying ? 'Pause' : 'Ride'}</span>
              </button>
              <button className="hud-btn" onClick={onSimCycleSpeed}>
                <FastForward size={14} />
                <span>{simTimeScale}x</span>
              </button>
              <button
                className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                onClick={() => setJumpOpen((o) => !o)}
                title="Jump directly to any MRT station on this line"
              >
                <MapPinned size={14} />
                <span>Jump Stn</span>
              </button>
              <button
                className="hud-btn warn"
                onClick={onSimShakeTest}
                title="Inject 2 seconds of simulated hand-shake jitter to test outlier gating"
              >
                <Vibrate size={14} />
                <span className="hide-sm">Shake</span>
              </button>
              <button
                className="hud-btn"
                onClick={onSimSkipStation}
                title="Jump to next station platform"
              >
                <SkipForward size={14} />
                <span className="hide-sm">Next</span>
              </button>
            </div>
          ) : (
            <div className="controls-row">
              {snapshot.phase === 'DOCKED' && (
                <button className="hud-btn primary" onClick={onLiveDepart}>
                  <Play size={14} />
                  <span>Departing</span>
                </button>
              )}
              <button
                className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                onClick={() => setJumpOpen((o) => !o)}
                title="Snap to any MRT station on this line"
              >
                <MapPinned size={14} />
                <span>Jump Stn</span>
              </button>
              <button className="hud-btn" onClick={onLiveSnapStation}>
                <SkipForward size={14} />
                <span>Snap Next</span>
              </button>
              <button
                className={`hud-btn ${snapshot.manualHold ? 'warn' : ''}`}
                onClick={onLiveToggleHold}
              >
                <Pause size={14} />
                <span>{snapshot.manualHold ? 'Resume' : 'Hold'}</span>
              </button>
              <button
                className="hud-btn"
                onClick={onLiveRecalibrateAxis}
                title="Re-learn phone orientation on next train acceleration"
              >
                <RotateCcw size={14} />
                <span className="hide-sm">Recal Axis</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
