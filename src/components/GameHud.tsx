import {
  Activity,
  ArrowRight,
  Building2,
  Compass,
  FastForward,
  HelpCircle,
  Layers,
  MapPin,
  MapPinned,
  Menu,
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
import { useMemo, useState } from 'react';
import type { CameraDirectorStatus, CameraMode } from '../map/MRTMapView';
import type { MapProvider, VisualTheme } from '../map/styles';
import { resolveSingaporeZone, type SgDistrictZone } from '../map/zoning';
import type {
  DeviceSensorStatus,
  FusionSnapshot,
} from '../sensors/types';
import type { OverheadLandmarkResult } from '../services/onemap';
import { getRollingStockForLine } from '../track/spline';
import type { ActiveRoute, MrtNetworkData, TrackPose } from '../track/types';

export type TrackingMode = 'simulator' | 'live';

interface GameHudProps {
  mode: TrackingMode;
  network: MrtNetworkData;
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
  onOpenGuide: () => void;
  onOpenRouteSheet: () => void;
  onToggleDebug: () => void;
  onSimTogglePlay: () => void;
  onSimCycleSpeed: () => void;
  onSimShakeTest: () => void;
  onSimSkipStation: () => void;
  onJumpToAnyStation: (lineId: string, stationCode: string) => void;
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
  network,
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
  onOpenGuide,
  onOpenRouteSheet,
  onToggleDebug,
  onSimTogglePlay,
  onSimCycleSpeed,
  onSimShakeTest,
  onSimSkipStation,
  onJumpToAnyStation,
  onLiveStartSensors,
  onLiveDepart,
  onLiveSnapStation,
  onLiveToggleHold,
  onLiveRecalibrateAxis,
}: GameHudProps) {
  const [jumpOpen, setJumpOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [jumpLineFilter, setJumpLineFilter] = useState<string>('ALL');
  const [jumpQuery, setJumpQuery] = useState('');

  const allJumpStations = useMemo(() => {
    const q = jumpQuery.trim().toLowerCase();
    const list: Array<{
      lineId: string;
      lineColor: string;
      code: string;
      name: string;
      zoneLabel: string;
      zoneColor: string;
    }> = [];

    for (const line of network.lines) {
      if (jumpLineFilter !== 'ALL' && line.id !== jumpLineFilter) continue;
      for (const st of line.stations) {
        if (
          q &&
          !st.name.toLowerCase().includes(q) &&
          !st.code.toLowerCase().includes(q) &&
          !line.shortName.toLowerCase().includes(q)
        ) {
          continue;
        }
        const z = resolveSingaporeZone(st.lng, st.lat);
        list.push({
          lineId: line.id,
          lineColor: line.color,
          code: st.code,
          name: st.name,
          zoneLabel:
            z.zoneType === 'cbd-financial'
              ? 'CBD'
              : z.zoneType === 'hdb-heartland'
              ? 'HDB'
              : z.zoneType === 'heritage-conservation'
              ? 'Heritage'
              : z.zoneType === 'condo-greenbelt'
              ? 'Condo'
              : z.zoneType === 'tech-business'
              ? 'Tech'
              : 'Orchard',
          zoneColor: z.badgeColor,
        });
      }
    }
    return list;
  }, [network, jumpLineFilter, jumpQuery]);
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
    mapProvider === 'google-3d'
      ? 'Real 3D'
      : mapProvider === 'satellite-3d'
      ? 'Satellite AR'
      : mapProvider === 'onemap-hd'
      ? 'OneMap HD'
      : 'Vector AR';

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
              <span className="depth-tag">
                {pose.depthM > 0 ? `-${pose.depthM}m` : 'ELEVATED'}
              </span>
          </div>

          <div className="zone-banner hide-mobile">
            <Building2
              size={11}
              style={{ color: districtZone.badgeColor, flexShrink: 0 }}
            />
            <span className="zone-name">{districtZone.name}</span>
          </div>
        </div>

        {/* MOBILE COMPACT TOP-RIGHT ACTIONS (ONLY 2 BUTTONS SO 3D VIEW GETS FRONT-ROW SEAT!) */}
        <div className="mobile-top-actions">
          <button
            className={`hud-btn ${
              mapProvider === 'google-3d' || mapProvider === 'satellite-3d'
                ? 'active'
                : ''
            }`}
            onClick={onToggleMapProvider}
            title="Switch 3D view mode"
          >
            <Layers size={14} />
            <span>{mapProvider === 'google-3d' ? '3D' : mapProvider === 'satellite-3d' ? 'Sat' : mapProvider === 'onemap-hd' ? '1Map' : 'Vec'}</span>
          </button>
          <button
            className={`hud-btn ${mobileMenuOpen ? 'active' : ''}`}
            onClick={() => setMobileMenuOpen((o) => !o)}
            aria-label="Toggle controls menu"
          >
            {mobileMenuOpen ? <X size={15} /> : <Menu size={15} />}
          </button>
        </div>

        {/* TOP-RIGHT QUICK TOOLBAR (ALWAYS VISIBLE ON DESKTOP, CLEAN DROPDOWN ON MOBILE) */}
        <div className={`hud-toolbar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <button
            className="hud-btn"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenGuide();
            }}
            title="Quick Start Guide & 1-Shot Nearby MRT Detector"
          >
            <HelpCircle size={14} />
            <span>Start</span>
          </button>

          <button
            className="hud-btn"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenRouteSheet();
            }}
            title="Choose MRT line, station & sensor mode"
          >
            <Route size={14} />
            <span>Route</span>
          </button>

          <button
            className="hud-btn"
            onClick={() => {
              setMobileMenuOpen(false);
              onToggleTheme();
            }}
            title="Toggle Night / Daylight lighting"
          >
            {theme === 'cyber-night' ? <Moon size={14} /> : <Sun size={14} />}
            <span>
              {theme === 'cyber-night' ? 'Night' : 'Daylight'}
            </span>
          </button>

          <button
            className={`hud-btn hide-mobile ${
              mapProvider === 'google-3d' || mapProvider === 'satellite-3d'
                ? 'active'
                : ''
            }`}
            onClick={onToggleMapProvider}
            title="Switch between Satellite AR (free), Google Real 3D (photo-textured), OneMap HD, and Vector AR"
          >
            <Layers size={14} />
            <span>{providerLabel}</span>
          </button>

          <button
            className={`hud-btn ${cameraMode === 'free' ? 'warn' : ''}`}
            onClick={() => {
              setMobileMenuOpen(false);
              onCycleCamera();
            }}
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
            onClick={() => {
              setMobileMenuOpen(false);
              onToggleDebug();
            }}
            title="Live IMU Sensor Fusion Telemetry & Settings"
          >
            <SlidersHorizontal size={14} />
            <span>IMU</span>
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
              {cameraMode === 'street' && cameraStatus.roadLocked && (
                <span className="sub-pill road">ROAD CAM</span>
              )}
              {cameraMode !== 'free' &&
                cameraMode !== 'isometric' &&
                cameraStatus.xrayActive && (
                  <span className="sub-pill curve">
                    {cameraStatus.trainUnderBuilding
                      ? 'X-RAY · UNDER BLDG'
                      : cameraStatus.blockingCount > 0
                      ? `X-RAY · ${cameraStatus.blockingCount} BLDG`
                      : 'X-RAY · CLEAR VIEW'}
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
              aria-label="Jump to Any MRT Station"
            >
              <div className="jump-popover-header">
                <span>Jump to Any SG MRT Station</span>
                <button
                  className="hud-btn"
                  style={{ padding: '3px 6px' }}
                  onClick={() => setJumpOpen(false)}
                  aria-label="Close station jump"
                >
                  <X size={13} />
                </button>
              </div>

              <div className="jump-line-tabs">
                <button
                  className={`jump-line-tab ${jumpLineFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => {
                    setJumpLineFilter('ALL');
                    setJumpQuery('');
                  }}
                >
                  ALL
                </button>
                {network.lines.map((line) => (
                  <button
                    key={line.id}
                    className={`jump-line-tab ${jumpLineFilter === line.id ? 'active' : ''}`}
                    style={
                      jumpLineFilter === line.id
                        ? { backgroundColor: line.color, color: '#fff', borderColor: line.color }
                        : undefined
                    }
                    onClick={() => {
                      setJumpLineFilter(line.id);
                      setJumpQuery('');
                    }}
                  >
                    {line.shortName}
                  </button>
                ))}
              </div>

              <input
                type="text"
                className="hud-input jump-search-input"
                placeholder="Search station (e.g. Jurong, Changi, Orchard)…"
                value={jumpQuery}
                onChange={(e) => setJumpQuery(e.target.value)}
              />

              <div className="jump-station-list">
                {allJumpStations.map((st) => {
                  const isCurrent =
                    st.lineId === route.line.id &&
                    st.code === pose.fromStation.code;
                  return (
                    <button
                      key={`${st.lineId}:${st.code}`}
                      className={`jump-station-item ${isCurrent ? 'current' : ''}`}
                      onClick={() => {
                        onJumpToAnyStation(st.lineId, st.code);
                        setJumpQuery('');
                        setJumpOpen(false);
                      }}
                    >
                      <span
                        className="jump-st-pill"
                        style={{ backgroundColor: st.lineColor }}
                      >
                        {st.code}
                      </span>
                      <span className="jump-st-name">{st.name}</span>
                      <span
                        className="jump-st-zone"
                        style={{
                          borderColor: st.zoneColor,
                          color: st.zoneColor,
                        }}
                      >
                        {st.zoneLabel}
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
                <span className="hide-sm">{simPlaying ? 'Pause' : 'Ride'}</span>
              </button>
              <button className="hud-btn hide-mobile" onClick={onSimCycleSpeed}>
                <FastForward size={14} />
                <span>{simTimeScale}x</span>
              </button>
              <button
                className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                onClick={() => setJumpOpen((o) => !o)}
                title="Jump directly to any MRT station on this line"
              >
                <MapPinned size={14} />
                <span className="hide-sm">Jump Stn</span>
              </button>
              <button
                className="hud-btn warn hide-mobile"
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
                  <span>Go</span>
                </button>
              )}
              <button
                className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                onClick={() => setJumpOpen((o) => !o)}
                title="Snap to any MRT station on this line"
              >
                <MapPinned size={14} />
                <span className="hide-sm">Jump</span>
              </button>
              <button className="hud-btn" onClick={onLiveSnapStation} title="Snap to next station">
                <SkipForward size={14} />
                <span className="hide-sm">Snap Next</span>
              </button>
              <button
                className={`hud-btn ${snapshot.manualHold ? 'warn' : ''}`}
                onClick={onLiveToggleHold}
                title="Pause/resume during tunnel signal hold"
              >
                <Pause size={14} />
                <span className="hide-sm">{snapshot.manualHold ? 'Resume' : 'Hold'}</span>
              </button>
              <button
                className="hud-btn hide-mobile"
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
