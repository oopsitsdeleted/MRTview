import { useState } from 'react';
import type { MrtNetworkData, RouteDirection } from '../track/types';
import type { TrackingMode } from './GameHud';
import { MaterialSymbol } from './M3Expressive';

interface RouteSelectorSheetProps {
  network: MrtNetworkData;
  currentLineId: string;
  currentStationCode: string;
  currentDirection: RouteDirection;
  currentMode: TrackingMode;
  onApply: (selection: {
    lineId: string;
    stationCode: string;
    direction: RouteDirection;
    mode: TrackingMode;
  }) => void;
  onClose: () => void;
}

const SCENIC_PRESETS: Array<{
  title: string;
  subtitle: string;
  lineId: string;
  stationCode: string;
  direction: RouteDirection;
  color: string;
}> = [
  {
    title: 'Marina Bay & CBD Skyline',
    subtitle: 'DTL · Promenade → Bayfront → Downtown → Chinatown',
    lineId: 'DTL',
    stationCode: 'DT15',
    direction: 'forward',
    color: '#005ec4',
  },
  {
    title: '2026 CCL6 Waterfront Loop',
    subtitle: 'CCL · Marina Bay → Cantonment → Keppel → HarbourFront',
    lineId: 'CCL',
    stationCode: 'CC33',
    direction: 'reverse',
    color: '#fa9e0d',
  },
  {
    title: 'Orchard to Raffles Place',
    subtitle: 'NSL · Newton → Orchard → Dhoby Ghaut → Marina Bay',
    lineId: 'NSL',
    stationCode: 'NS21',
    direction: 'forward',
    color: '#d42e12',
  },
  {
    title: 'East Coast to Marina Bay',
    subtitle: 'TEL · Tanjong Rhu → Gardens by the Bay → Shenton Way',
    lineId: 'TEL',
    stationCode: 'TE23',
    direction: 'reverse',
    color: '#9d5b25',
  },
];

export function RouteSelectorSheet({
  network,
  currentLineId,
  currentStationCode,
  currentDirection,
  currentMode,
  onApply,
  onClose,
}: RouteSelectorSheetProps) {
  const [lineId, setLineId] = useState(currentLineId);
  const [stationCode, setStationCode] = useState(currentStationCode);
  const [direction, setDirection] = useState<RouteDirection>(currentDirection);
  const [mode, setMode] = useState<TrackingMode>(currentMode);

  const selectedLine =
    network.lines.find((l) => l.id === lineId) || network.lines[0];

  const handleLineChange = (newLineId: string) => {
    setLineId(newLineId);
    const nextLine = network.lines.find((l) => l.id === newLineId);
    if (nextLine && nextLine.stations.length > 0) {
      setStationCode(nextLine.stations[0].code);
      setDirection('forward');
    }
  };

  const firstStation = selectedLine.stations[0];
  const lastStation = selectedLine.stations[selectedLine.stations.length - 1];

  const forwardLabel = selectedLine.isLoop
    ? 'Clockwise Loop (Outer)'
    : `Towards ${lastStation.name} (${lastStation.code})`;

  const reverseLabel = selectedLine.isLoop
    ? 'Anticlockwise Loop (Inner)'
    : `Towards ${firstStation.name} (${firstStation.code})`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="sheet-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Configure Underground MRT Trip"
      >
        <div className="m3-drag-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title">Configure MRT Trip</h2>
            <div className="sheet-subtitle">
              Pick a Singapore MRT line — the Material You palette adapts to your trainset
            </div>
          </div>
          <button
            className="hud-btn icon-only tonal"
            onClick={onClose}
            aria-label="Close"
          >
            <MaterialSymbol name="close" size={18} />
          </button>
        </div>

        {/* TRACKING MODE */}
        <div className="sheet-section">
          <span className="sheet-label">
            <MaterialSymbol name="sensors" size={14} />
            Tracking Input (Zero GPS)
          </span>
          <div className="segmented-toggle">
            <button
              className={`seg-option ${mode === 'simulator' ? 'selected' : ''}`}
              onClick={() => setMode('simulator')}
            >
              <div className="seg-option-title">
                <MaterialSymbol
                  name="motion_photos_auto"
                  size={18}
                  filled={mode === 'simulator'}
                  style={{ color: 'var(--md-sys-color-primary)' }}
                />
                Virtual Train Simulator
              </div>
              <div className="seg-option-sub">
                Synthetic 60 Hz IMU physics + noise + curves through the live filter
              </div>
            </button>
            <button
              className={`seg-option ${mode === 'live' ? 'selected' : ''}`}
              onClick={() => setMode('live')}
            >
              <div className="seg-option-title">
                <MaterialSymbol
                  name="sensors"
                  size={18}
                  filled={mode === 'live'}
                  style={{ color: 'var(--md-status-good)' }}
                />
                Live Phone Sensors
              </div>
              <div className="seg-option-sub">
                Uses phone accelerometer + gyro only (requires HTTPS on phone)
              </div>
            </button>
          </div>
        </div>

        {/* SCENIC ONE-TAP PRESETS */}
        <div className="sheet-section">
          <span className="sheet-label">
            <MaterialSymbol name="auto_awesome" size={14} filled />
            Quick Scenic Underground Runs
          </span>
          <div className="preset-grid">
            {SCENIC_PRESETS.map((p) => (
              <button
                key={p.title}
                className="preset-btn"
                onClick={() =>
                  onApply({
                    lineId: p.lineId,
                    stationCode: p.stationCode,
                    direction: p.direction,
                    mode,
                  })
                }
              >
                <div className="preset-btn-title">
                  <span
                    className="line-dot"
                    style={{ backgroundColor: p.color }}
                  />
                  {p.title}
                </div>
                <div className="preset-btn-sub">{p.subtitle}</div>
              </button>
            ))}
          </div>
        </div>

        {/* MRT LINE PICKER */}
        <div className="sheet-section">
          <span className="sheet-label">
            <MaterialSymbol name="directions_subway" size={14} filled />
            Singapore MRT Line
          </span>
          <div className="line-grid">
            {network.lines.map((line) => (
              <button
                key={line.id}
                className={`line-chip-btn ${
                  line.id === selectedLine.id ? 'selected' : ''
                }`}
                onClick={() => handleLineChange(line.id)}
              >
                <span
                  className="line-dot"
                  style={{ backgroundColor: line.color }}
                />
                <span>{line.shortName}</span>
                {line.id === selectedLine.id && (
                  <MaterialSymbol name="check" size={15} />
                )}
              </button>
            ))}
          </div>
          <div className="drawer-helper-text">
            {selectedLine.name} — {selectedLine.description}
          </div>
        </div>

        {/* STATION & DIRECTION */}
        <div className="sheet-section field-row">
          <div>
            <label className="sheet-label" htmlFor="boarding-select">
              Boarding Station
            </label>
            <select
              id="boarding-select"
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
          <div>
            <label className="sheet-label" htmlFor="direction-select">
              Direction
            </label>
            <select
              id="direction-select"
              className="hud-select"
              value={direction}
              onChange={(e) => setDirection(e.target.value as RouteDirection)}
            >
              <option value="forward">{forwardLabel}</option>
              <option value="reverse">{reverseLabel}</option>
            </select>
          </div>
        </div>

        <button
          className="hud-btn primary"
          style={{ width: '100%', padding: '13px 16px', fontSize: 14 }}
          onClick={() =>
            onApply({
              lineId: selectedLine.id,
              stationCode,
              direction,
              mode,
            })
          }
        >
          <MaterialSymbol name="rocket_launch" size={18} filled />
          <span>Launch 3D Underground Viewer</span>
        </button>
      </div>
    </div>
  );
}
