import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  Play,
  Radio,
  RefreshCw,
  X,
} from 'lucide-react';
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
 * Single-page first-launch guide + one-shot averaged location station detector.
 * All instructions, nearby MRT station selection, interchange line choice,
 * direction choice, and mid-tunnel lockout live on ONE clean page.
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
        <div className="sheet-header" style={{ marginBottom: 10 }}>
          <div>
            <h2 className="sheet-title">MRTview · Underground 3D Tracker</h2>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              Zero-GPS live tracking using phone motion sensors along Singapore MRT tracks
            </div>
          </div>
          <button className="hud-btn" onClick={onDismiss} aria-label="Close guide">
            <X size={16} />
          </button>
        </div>

        {/* COMPACT 3-STEP INSTRUCTIONS (ALL ON ONE PAGE) */}
        <div className="guide-steps-strip">
          <div className="guide-step">
            <span className="guide-step-num">1</span>
            <span>
              <strong>Start when stopped</strong> at an MRT station platform & hold phone steady
            </span>
          </div>
          <div className="guide-step">
            <span className="guide-step-num">2</span>
            <span>
              <strong>Pick your station</strong> (1-shot location check or manual list)
            </span>
          </div>
          <div className="guide-step">
            <span className="guide-step-num">3</span>
            <span>
              <strong>Choose line</strong> (if interchange) &amp; <strong>direction</strong>, then ride!
            </span>
          </div>
        </div>
        <div
          style={{
            fontSize: 10.5,
            color: 'var(--text-muted)',
            marginTop: 6,
            lineHeight: 1.4,
          }}
        >
          Tip: <strong>Satellite AR</strong> runs 100% free with zero API key. Tap{' '}
          <strong>Satellite AR → Real 3D</strong> in the top bar to enable photo-textured
          Google 3D Singapore using a free <strong>Maps Demo Key</strong> or Google Cloud
          key (1,000 free loads/mo).
        </div>

        {/* ONE-SHOT AVERAGED LOCATION CHECK */}
        <div className="sheet-section" style={{ marginTop: 12 }}>
          <div className="detect-row">
            <button
              className="hud-btn primary"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => void handleDetectLocationOnce()}
              disabled={locating}
            >
              {locating ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Averaging Location (~2.5s)…</span>
                </>
              ) : (
                <>
                  <Compass size={14} />
                  <span>Detect Nearby MRT (1-Shot Location)</span>
                </>
              )}
            </button>
          </div>

          {/* LOCKOUT NOTICE WHEN IN-BETWEEN STATIONS OR MOVING */}
          {lockout && lockout.lockedOut && (
            <div className="lockout-box">
              <AlertTriangle size={16} style={{ flexShrink: 0, color: 'var(--warn)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 12 }}>
                  Wait Until Stopped at an MRT Station
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {lockout.message}
                </div>
              </div>
              <button
                className="hud-btn warn"
                style={{ padding: '6px 9px' }}
                onClick={() => void handleDetectLocationOnce()}
              >
                <RefreshCw size={12} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {lockout && !lockout.lockedOut && (
            <div className="detect-ok-box">
              <CheckCircle2 size={14} style={{ flexShrink: 0, color: 'var(--good)' }} />
              <span>{lockout.message}</span>
            </div>
          )}

          {locateError && (
            <div style={{ fontSize: 11, color: 'var(--warn)', marginTop: 6 }}>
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
                    <MapPin size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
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

        {/* STATION, INTERCHANGE LINE & DIRECTION SELECTORS (SAME PAGE!) */}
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
            <div style={{ marginTop: 8 }}>
              <span className="sheet-label" style={{ marginBottom: 4 }}>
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
          <div style={{ marginTop: 9 }}>
            <span className="sheet-label" style={{ marginBottom: 5 }}>
              Train Direction
            </span>
            <div className="segmented-toggle">
              <button
                className={`seg-option ${direction === 'forward' ? 'selected' : ''}`}
                style={{ padding: '8px 10px' }}
                onClick={() => setDirection('forward')}
              >
                <div className="seg-option-title" style={{ fontSize: 12 }}>
                  {forwardLabel}
                </div>
              </button>
              <button
                className={`seg-option ${direction === 'reverse' ? 'selected' : ''}`}
                style={{ padding: '8px 10px' }}
                onClick={() => setDirection('reverse')}
              >
                <div className="seg-option-title" style={{ fontSize: 12 }}>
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
            style={{
              flex: 1,
              justifyContent: 'center',
              padding: '11px',
              opacity: isLockedOut ? 0.45 : 1,
              cursor: isLockedOut ? 'not-allowed' : 'pointer',
            }}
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
            <Radio size={15} />
            <span>
              {isLockedOut
                ? 'Locked (Wait for Station Stop)'
                : 'Start Live Ride (IMU Only)'}
            </span>
          </button>

          <button
            className="hud-btn"
            style={{ justifyContent: 'center', padding: '11px 14px' }}
            onClick={() =>
              onStart({
                lineId,
                stationCode,
                direction,
                mode: 'simulator',
              })
            }
          >
            <Play size={14} />
            <span>Try Simulator</span>
          </button>
        </div>
      </div>
    </div>
  );
}
