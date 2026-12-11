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
import {
  formatMotionPhaseLabel,
  M3WavyProgress,
  MaterialSymbol,
} from './M3Expressive';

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
  const isTrainMoving =
    snapshot.speedKmh > 1.5 &&
    (mode === 'live' || simPlaying) &&
    snapshot.phase !== 'DOCKED' &&
    snapshot.phase !== 'HOLDING';

  // Bidirectional G-force bar (-1.3 to +1.3 m/s^2)
  const normAccel = Math.max(-1, Math.min(1, snapshot.filteredAccelFwd / 1.3));
  const barWidthPct = Math.abs(normAccel) * 50;
  const barLeftPct = normAccel >= 0 ? 50 : 50 - barWidthPct;
  const barColor =
    normAccel >= 0.08
      ? 'var(--md-status-good)'
      : normAccel <= -0.08
      ? 'var(--md-sys-color-error)'
      : 'var(--md-sys-color-primary)';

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
  const phaseLabel = formatMotionPhaseLabel(
    snapshot.phase,
    snapshot.routeCompleted,
    snapshot.dwellCountdownSec
  );

  const phaseIcon =
    snapshot.phase === 'LAUNCHING'
      ? 'bolt'
      : snapshot.phase === 'CRUISING'
      ? 'speed'
      : snapshot.phase === 'BRAKING'
      ? 'compress'
      : snapshot.phase === 'HOLDING'
      ? 'pause_circle'
      : 'train';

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
              <MaterialSymbol name="directions_subway" size={14} filled />
              {pose.lineId} · {rollingStock.carCount}C
            </span>
            <span className={`mode-chip ${mode === 'live' ? 'live' : ''}`}>
              {mode === 'live' ? (
                <>
                  <MaterialSymbol name="sensors" size={13} filled />
                  LIVE IMU · NO GPS
                </>
              ) : (
                <>
                  <MaterialSymbol name="motion_photos_auto" size={13} filled />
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
              <MaterialSymbol
                name="arrow_forward"
                size={15}
                style={{ opacity: 0.6 }}
              />
              <span className="station-to">
                {pose.toStation.code} {pose.toStation.name}
              </span>
            </div>
            <span className="dist-countdown">{formatDistance(remainingM)}</span>
          </div>

          {/* Official Material 3 Expressive Wavy Linear Progress Indicator */}
          <M3WavyProgress
            progressPct={progressPct}
            active={isTrainMoving}
            color={pose.lineColor}
          />

          <div className="overhead-banner">
            <div className="overhead-main">
              <MaterialSymbol
                name="location_on"
                size={15}
                filled
                style={{ color: 'var(--md-sys-color-primary)' }}
              />
              <span className="overhead-label">Above</span>
              <span className="overhead-name" title={landmark.tagline}>
                {landmark.name}
              </span>
            </div>
            <span className="depth-tag">
              {pose.depthM > 0 ? `-${pose.depthM}m` : 'ELEVATED'}
            </span>
          </div>

          <div className="zone-banner hide-mobile">
            <MaterialSymbol
              name="location_city"
              size={14}
              style={{ color: districtZone.badgeColor }}
            />
            <span className="zone-name">{districtZone.name}</span>
          </div>
        </div>

        {/* MOBILE COMPACT TOP-RIGHT FLOATING PILL (ONLY 2 BUTTONS SO 3D VIEW STAYS OPEN!) */}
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
            <MaterialSymbol
              name="layers"
              size={17}
              filled={
                mapProvider === 'google-3d' || mapProvider === 'satellite-3d'
              }
            />
            <span>
              {mapProvider === 'google-3d'
                ? '3D'
                : mapProvider === 'satellite-3d'
                ? 'Sat'
                : mapProvider === 'onemap-hd'
                ? '1Map'
                : 'Vec'}
            </span>
          </button>
          <button
            className={`hud-btn icon-only ${mobileMenuOpen ? 'active' : ''}`}
            onClick={() => setMobileMenuOpen((o) => !o)}
            aria-label="Toggle controls menu"
          >
            <MaterialSymbol
              name={mobileMenuOpen ? 'close' : 'menu'}
              size={19}
            />
          </button>
        </div>

        {/* TOP-RIGHT M3 EXPRESSIVE FLOATING TOOLBAR */}
        <div className={`hud-toolbar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <button
            className="hud-btn"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenGuide();
            }}
            title="Quick Start Guide & 1-Shot Nearby MRT Detector"
          >
            <MaterialSymbol name="explore" size={17} />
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
            <MaterialSymbol name="alt_route" size={17} />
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
            <MaterialSymbol
              name={theme === 'cyber-night' ? 'dark_mode' : 'light_mode'}
              size={17}
              filled
            />
            <span>{theme === 'cyber-night' ? 'Night' : 'Daylight'}</span>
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
            <MaterialSymbol
              name="layers"
              size={17}
              filled={
                mapProvider === 'google-3d' || mapProvider === 'satellite-3d'
              }
            />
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
            <MaterialSymbol
              name={
                cameraMode === 'street' || cameraMode === 'chase'
                  ? 'navigation'
                  : '3d_rotation'
              }
              size={17}
              filled={cameraMode !== 'free'}
            />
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
            <MaterialSymbol name="tune" size={17} filled={debugOpen} />
            <span>IMU</span>
          </button>
        </div>
      </div>

      {/* LIVE SENSOR PERMISSION PROMPT BANNER */}
      {mode === 'live' && !sensorStatus.active && (
        <div className="hud-card sensor-alert-banner">
          <MaterialSymbol
            name="smartphone"
            size={22}
            filled
            style={{ color: 'var(--md-sys-color-primary)' }}
          />
          <div style={{ flex: 1 }}>
            <div
              style={{
                fontFamily: 'var(--md-ref-typeface-brand)',
                fontWeight: 750,
                marginBottom: 2,
              }}
            >
              Enable Phone Motion Sensors (Zero GPS)
            </div>
            <div style={{ opacity: 0.85, fontSize: 11.5 }}>
              {sensorStatus.errorMessage ||
                'Tap Enable to stream accelerometer & gyroscope data. Keep the phone steady as the train departs to auto-lock the track axis.'}
            </div>
          </div>
          <button className="hud-btn primary" onClick={onLiveStartSensors}>
            <MaterialSymbol name="sensors" size={16} filled />
            <span>Enable IMU</span>
          </button>
        </div>
      )}

      {/* BOTTOM ROW */}
      <div className="hud-bottom">
        {/* M3 EXPRESSIVE SPEEDOMETER & G-METER */}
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
                <MaterialSymbol name={phaseIcon} size={13} filled />
                <span>{phaseLabel}</span>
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

        {/* M3 EXPRESSIVE FLOATING ACTION DOCK */}
        <div className="controls-dock">
          {jumpOpen && (
            <div
              className="hud-card jump-popover"
              role="dialog"
              aria-label="Jump to Any MRT Station"
            >
              <div className="jump-popover-header">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <MaterialSymbol
                    name="pin_drop"
                    size={18}
                    filled
                    style={{ color: 'var(--md-sys-color-primary)' }}
                  />
                  Jump to Any SG MRT Station
                </span>
                <button
                  className="hud-btn icon-only tonal"
                  onClick={() => setJumpOpen(false)}
                  aria-label="Close station jump"
                >
                  <MaterialSymbol name="close" size={17} />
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
                    className={`jump-line-tab ${
                      jumpLineFilter === line.id ? 'active' : ''
                    }`}
                    style={
                      jumpLineFilter === line.id
                        ? {
                            backgroundColor: line.color,
                            color: '#fff',
                            borderColor: line.color,
                          }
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

              <div className="jump-search-wrap">
                <MaterialSymbol
                  name="search"
                  size={17}
                  className="jump-search-icon"
                />
                <input
                  type="text"
                  className="hud-input jump-search-input"
                  placeholder="Search station (e.g. Jurong, Changi, Orchard)…"
                  value={jumpQuery}
                  onChange={(e) => setJumpQuery(e.target.value)}
                />
              </div>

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
            <div className="m3-floating-dock">
              <button
                className={`hud-btn primary m3-fab-morph ${
                  !simPlaying ? 'is-paused' : ''
                }`}
                onClick={onSimTogglePlay}
              >
                <MaterialSymbol
                  name={simPlaying ? 'pause' : 'play_arrow'}
                  size={19}
                  filled
                />
                <span className="hide-sm">{simPlaying ? 'Pause' : 'Ride'}</span>
              </button>

              <div className="m3-connected-group">
                <button
                  className="hud-btn hide-mobile"
                  onClick={onSimCycleSpeed}
                  title="Cycle simulation speed (1x / 2x / 4x)"
                >
                  <MaterialSymbol name="fast_forward" size={17} filled />
                  <span>{simTimeScale}x</span>
                </button>
                <button
                  className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                  onClick={() => setJumpOpen((o) => !o)}
                  title="Jump directly to any MRT station on this line"
                >
                  <MaterialSymbol
                    name="pin_drop"
                    size={17}
                    filled={jumpOpen}
                  />
                  <span className="hide-sm">Jump Stn</span>
                </button>
                <button
                  className="hud-btn warn hide-mobile"
                  onClick={onSimShakeTest}
                  title="Inject 2 seconds of simulated hand-shake jitter to test outlier gating"
                >
                  <MaterialSymbol name="vibration" size={17} />
                  <span className="hide-sm">Shake</span>
                </button>
                <button
                  className="hud-btn"
                  onClick={onSimSkipStation}
                  title="Jump to next station platform"
                >
                  <MaterialSymbol name="skip_next" size={18} filled />
                  <span className="hide-sm">Next</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="m3-floating-dock">
              {snapshot.phase === 'DOCKED' && (
                <button
                  className="hud-btn primary m3-fab-morph"
                  onClick={onLiveDepart}
                >
                  <MaterialSymbol name="play_arrow" size={19} filled />
                  <span>Go</span>
                </button>
              )}

              <div className="m3-connected-group">
                <button
                  className={`hud-btn ${jumpOpen ? 'active' : ''}`}
                  onClick={() => setJumpOpen((o) => !o)}
                  title="Snap to any MRT station on this line"
                >
                  <MaterialSymbol
                    name="pin_drop"
                    size={17}
                    filled={jumpOpen}
                  />
                  <span className="hide-sm">Jump</span>
                </button>
                <button
                  className="hud-btn"
                  onClick={onLiveSnapStation}
                  title="Snap to next station"
                >
                  <MaterialSymbol name="skip_next" size={18} filled />
                  <span className="hide-sm">Snap Next</span>
                </button>
                <button
                  className={`hud-btn ${snapshot.manualHold ? 'warn' : ''}`}
                  onClick={onLiveToggleHold}
                  title="Pause/resume during tunnel signal hold"
                >
                  <MaterialSymbol
                    name={snapshot.manualHold ? 'play_arrow' : 'pause'}
                    size={17}
                    filled
                  />
                  <span className="hide-sm">
                    {snapshot.manualHold ? 'Resume' : 'Hold'}
                  </span>
                </button>
                <button
                  className="hud-btn hide-mobile"
                  onClick={onLiveRecalibrateAxis}
                  title="Re-learn phone orientation on next train acceleration"
                >
                  <MaterialSymbol name="restart_alt" size={17} />
                  <span className="hide-sm">Recal Axis</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
