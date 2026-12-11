import { useMemo, useState } from 'react';
import {
  evaluateStationLockout,
  findNearbyStationGroups,
  sampleAveragedLocationOnce,
  type NearbyStationGroup,
  type StationLockoutCheck,
} from '../services/stationLocator';
import type { MrtNetworkData, RouteDirection } from '../track/types';
import type { TrackingMode } from './GameHud';
import {
  M3ExpressiveBadge,
  M3LoadingIndicator,
  MaterialSymbol,
} from './M3Expressive';

interface LaunchGuideModalProps {
  network: MrtNetworkData;
  initialLineId: string;
  initialStationCode: string;
  initialDirection: RouteDirection;
  onStart: (selection: {
    lineId: string;
    stationCode: string;
    direction: RouteDirection;
    mode: TrackingMode;
  }) => void;
  onDismiss: () => void;
}

/**
 * Single-page first-launch guide + one-shot averaged location station detector,
 * styled with Material 3 Expressive shapes, tonal containers, and Material Symbols Rounded.
 */
export function LaunchGuideModal({
  network,
  initialLineId,
  initialStationCode,
  initialDirection,
  onStart,
  onDismiss,
}: LaunchGuideModalProps) {
  const [lineId, setLineId] = useState(initialLineId);
  const [stationCode, setStationCode] = useState(initialStationCode);
  const [direction, setDirection] = useState<RouteDirection>(initialDirection);

  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [nearbyStations, setNearbyStations] = useState<NearbyStationGroup[]>([]);
  const [lockout, setLockout] = useState<StationLockoutCheck | null>(null);

  const selectedLine = useMemo(
    () => network.lines.find((l) => l.id === lineId) || network.lines[0],
    [network, lineId]
  );

  // Check if the currently chosen station is an interchange served by multiple MRT lines
  const interchangeOptions = useMemo(() => {
    const st = selectedLine.stations.find((s) => s.code === stationCode);
    if (!st) return [];
    const targetName = st.name.toLowerCase();
    const matches: Array<{
      lineId: string;
      shortName: string;
      color: string;
      code: string;
    }> = [];
    for (const l of network.lines) {
      const found = l.stations.find((x) => x.name.toLowerCase() === targetName);
      if (found) {
        matches.push({
          lineId: l.id,
          shortName: l.shortName,
          color: l.color,
          code: found.code,
        });
      }
    }
    return matches;
  }, [network, selectedLine, stationCode]);

  const firstSt = selectedLine.stations[0];
  const lastSt = selectedLine.stations[selectedLine.stations.length - 1];
  const forwardLabel = selectedLine.isLoop
    ? 'Clockwise Loop'
    : `Towards ${lastSt.name} (${lastSt.code})`;
  const reverseLabel = selectedLine.isLoop
    ? 'Anticlockwise Loop'
    : `Towards ${firstSt.name} (${firstSt.code})`;

  const handleDetectLocationOnce = async () => {
    setLocating(true);
    setLocateError(null);
    setLockout(null);
    try {
      const fix = await sampleAveragedLocationOnce(2500);
      const nearby = findNearbyStationGroups(network, fix.lng, fix.lat, 5);
      const check = evaluateStationLockout(nearby, fix);
      setNearbyStations(nearby);
      setLockout(check);

      if (!check.lockedOut && nearby.length > 0) {
        const top = nearby[0].lines[0];
        if (top) {
          setLineId(top.lineId);
          setStationCode(top.stationCode);
          setDirection('forward');
        }
      }
    } catch (err) {
      setLocateError(
        err instanceof Error
          ? err.message
          : 'Could not read location. Pick your station manually below.'
      );
    } finally {
      setLocating(false);
    }
  };

  const handleSelectNearbyGroup = (group: NearbyStationGroup) => {
    const firstLine = group.lines[0];
    if (!firstLine) return;
    setLineId(firstLine.lineId);
    setStationCode(firstLine.stationCode);
    setDirection('forward');
    if (lockout?.lockedOut) {
      setLockout(null);
    }
  };

  const isLockedOut = Boolean(lockout?.lockedOut);

  return (
    <div className="modal-backdrop" onClick={onDismiss}>
      <div
        className="sheet-panel launch-guide-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="MRTview Quick Start Guide"
      >
        <div className="m3-drag-handle" aria-hidden="true" />
        <div className="sheet-header" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <M3ExpressiveBadge
              variant="cookie12"
              size={40}
              fill="var(--md-sys-color-primary-container)"
              color="var(--md-sys-color-on-primary-container)"
            >
              <MaterialSymbol name="directions_subway" size={20} filled />
            </M3ExpressiveBadge>
            <div>
              <h2 className="sheet-title">MRTview · Underground 3D</h2>
              <div className="sheet-subtitle">
                Zero-GPS live tracking using phone motion sensors along Singapore MRT tracks
              </div>
            </div>
          </div>
          <button
            className="hud-btn icon-only tonal"
            onClick={onDismiss}
            aria-label="Close guide"
          >
            <MaterialSymbol name="close" size={18} />
          </button>
        </div>

        {/* COMPACT 3-STEP INSTRUCTIONS WITH M3 EXPRESSIVE SHAPE BADGES */}
        <div className="guide-steps-strip">
          <div className="guide-step">
            <M3ExpressiveBadge
              variant="cookie12"
              size={26}
              fill="var(--md-sys-color-primary)"
              color="var(--md-sys-color-on-primary)"
            >
              <span style={{ fontSize: 12 }}>1</span>
            </M3ExpressiveBadge>
            <span>
              <strong>Start when stopped</strong> at an MRT station platform &amp; hold phone steady
            </span>
          </div>
          <div className="guide-step">
            <M3ExpressiveBadge
              variant="softBurst"
              size={26}
              fill="var(--md-sys-color-secondary-container)"
              color="var(--md-sys-color-on-secondary-container)"
            >
              <span style={{ fontSize: 12 }}>2</span>
            </M3ExpressiveBadge>
            <span>
              <strong>Pick your station</strong> (1-shot location check or manual list)
            </span>
          </div>
          <div className="guide-step">
            <M3ExpressiveBadge
              variant="clover4"
              size={26}
              fill="var(--md-sys-color-tertiary-container)"
              color="var(--md-sys-color-on-tertiary-container)"
            >
              <span style={{ fontSize: 12 }}>3</span>
            </M3ExpressiveBadge>
            <span>
              <strong>Choose line</strong> (if interchange) &amp; <strong>direction</strong>, then ride!
            </span>
          </div>
        </div>

        <div className="guide-tip-box">
          <MaterialSymbol
            name="tips_and_updates"
            size={16}
            filled
            style={{ color: 'var(--md-sys-color-primary)', marginTop: 1 }}
          />
          <span>
            <strong>Satellite AR</strong> runs 100% free with zero API key. Tap{' '}
            <strong>Satellite AR → Real 3D</strong> in the top bar for photo-textured
            Google 3D Singapore using a free <strong>Maps Demo Key</strong> or Google Cloud
            key (1,000 free loads/mo).
          </span>
        </div>

        {/* ONE-SHOT AVERAGED LOCATION CHECK */}
        <div className="sheet-section" style={{ marginTop: 14 }}>
          <div className="detect-row">
            <button
              className="hud-btn tonal"
              style={{ flex: 1, padding: '11px 14px', fontSize: 13 }}
              onClick={() => void handleDetectLocationOnce()}
              disabled={locating}
            >
              {locating ? (
                <>
                  <M3LoadingIndicator size={20} />
                  <span>Averaging Location (~2.5s)…</span>
                </>
              ) : (
                <>
                  <MaterialSymbol name="my_location" size={18} filled />
                  <span>Detect Nearby MRT (1-Shot Location)</span>
                </>
              )}
            </button>
          </div>

          {/* LOCKOUT NOTICE WHEN IN-BETWEEN STATIONS OR MOVING */}
          {lockout && lockout.lockedOut && (
            <div className="lockout-box">
              <MaterialSymbol name="warning" size={20} filled />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 750, fontSize: 12.5 }}>
                  Wait Until Stopped at an MRT Station
                </div>
                <div style={{ fontSize: 11.5, opacity: 0.9, marginTop: 2 }}>
                  {lockout.message}
                </div>
              </div>
              <button
                className="hud-btn primary"
                style={{ padding: '7px 11px' }}
                onClick={() => void handleDetectLocationOnce()}
              >
                <MaterialSymbol name="refresh" size={15} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {lockout && !lockout.lockedOut && (
            <div className="detect-ok-box">
              <MaterialSymbol name="check_circle" size={18} filled />
              <span>{lockout.message}</span>
            </div>
          )}

          {locateError && (
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--md-status-warn)',
                marginTop: 7,
                fontWeight: 600,
              }}
            >
              {locateError}
            </div>
          )}

          {/* NEARBY MRT QUICK-SELECT LIST (WHEN LOCATION DETECTED) */}
          {nearbyStations.length > 0 && !isLockedOut && (
            <div className="nearby-list">
              <span className="sheet-label" style={{ marginBottom: 4 }}>
                Nearest MRT Stations (Tap Yours)
              </span>
              {nearbyStations.map((grp) => {
                const isSelected = grp.lines.some(
                  (l) => l.lineId === lineId && l.stationCode === stationCode
                );
                return (
                  <button
                    key={grp.name}
                    className={`nearby-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => handleSelectNearbyGroup(grp)}
                  >
                    <MaterialSymbol
                      name="location_on"
                      size={17}
                      filled={isSelected}
                      style={{ color: 'var(--md-sys-color-primary)' }}
                    />
                    <span style={{ fontWeight: 700, flex: 1 }}>{grp.name}</span>
                    <span className="nearby-lines">
                      {grp.lines.map((l) => (
                        <span
                          key={l.lineId}
                          className="nearby-line-dot"
                          style={{ backgroundColor: l.color }}
                        >
                          {l.shortName}
                        </span>
                      ))}
                    </span>
                    <span className="nearby-dist">{grp.distanceM} m</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* STATION, INTERCHANGE LINE & DIRECTION SELECTORS */}
        <div className="sheet-section">
          <div className="field-row">
            <div>
              <label className="sheet-label" htmlFor="guide-line-select">
                MRT Line
              </label>
              <select
                id="guide-line-select"
                className="hud-select"
                value={lineId}
                onChange={(e) => {
                  const nl =
                    network.lines.find((l) => l.id === e.target.value) ||
                    network.lines[0];
                  setLineId(nl.id);
                  setStationCode(nl.stations[0].code);
                  setDirection('forward');
                }}
              >
                {network.lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.shortName} — {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="sheet-label" htmlFor="guide-station-select">
                Your Station (Stopped)
              </label>
              <select
                id="guide-station-select"
                className="hud-select"
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value)}
              >
                {selectedLine.stations.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* INTERCHANGE LINE PICKER PILLS */}
          {interchangeOptions.length > 1 && (
            <div style={{ marginTop: 10 }}>
              <span className="sheet-label" style={{ marginBottom: 5 }}>
                Interchange Station — Which Line Are You Boarding?
              </span>
              <div className="interchange-row">
                {interchangeOptions.map((opt) => (
                  <button
                    key={opt.lineId}
                    className={`jump-line-tab ${
                      opt.lineId === lineId ? 'active' : ''
                    }`}
                    style={
                      opt.lineId === lineId
                        ? {
                            backgroundColor: opt.color,
                            borderColor: opt.color,
                            color: '#fff',
                          }
                        : { borderColor: opt.color, color: opt.color }
                    }
                    onClick={() => {
                      setLineId(opt.lineId);
                      setStationCode(opt.code);
                      setDirection('forward');
                    }}
                  >
                    {opt.shortName} ({opt.code})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* DIRECTION PICKER */}
          <div style={{ marginTop: 11 }}>
            <span className="sheet-label" style={{ marginBottom: 6 }}>
              Train Direction
            </span>
            <div className="segmented-toggle">
              <button
                className={`seg-option ${direction === 'forward' ? 'selected' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setDirection('forward')}
              >
                <div className="seg-option-title" style={{ fontSize: 12.5 }}>
                  <MaterialSymbol
                    name="arrow_forward"
                    size={16}
                    filled={direction === 'forward'}
                  />
                  {forwardLabel}
                </div>
              </button>
              <button
                className={`seg-option ${direction === 'reverse' ? 'selected' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setDirection('reverse')}
              >
                <div className="seg-option-title" style={{ fontSize: 12.5 }}>
                  <MaterialSymbol
                    name="arrow_back"
                    size={16}
                    filled={direction === 'reverse'}
                  />
                  {reverseLabel}
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* LAUNCH BUTTONS */}
        <div className="guide-actions-row">
          <button
            className="hud-btn primary"
            style={{ flex: 1, padding: '12px 16px', fontSize: 13.5 }}
            disabled={isLockedOut}
            onClick={() =>
              onStart({
                lineId,
                stationCode,
                direction,
                mode: 'live',
              })
            }
          >
            <MaterialSymbol name="sensors" size={18} filled />
            <span>
              {isLockedOut
                ? 'Locked (Wait for Station Stop)'
                : 'Start Live Ride (IMU Only)'}
            </span>
          </button>

          <button
            className="hud-btn tonal"
            style={{ padding: '12px 16px', fontSize: 13.5 }}
            onClick={() =>
              onStart({
                lineId,
                stationCode,
                direction,
                mode: 'simulator',
              })
            }
          >
            <MaterialSymbol name="play_arrow" size={18} filled />
            <span>Try Simulator</span>
          </button>
        </div>
      </div>
    </div>
  );
}
