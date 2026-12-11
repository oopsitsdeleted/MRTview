import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GameHud, type TrackingMode } from './components/GameHud';
import { LaunchGuideModal } from './components/LaunchGuideModal';
import { RouteSelectorSheet } from './components/RouteSelectorSheet';
import { SensorDebugDrawer } from './components/SensorDebugDrawer';
import networkRaw from './data/mrt-network.json';
import {
  getStoredGoogleMapsKey,
  setStoredGoogleMapsKey,
} from './map/google3d';
import { GoogleMap3DView } from './map/GoogleMap3DView';
import {
  MRTMapView,
  type CameraDirectorStatus,
  type CameraMode,
  type LiveMotionState,
} from './map/MRTMapView';
import type { MapProvider, VisualTheme } from './map/styles';
import { resolveSingaporeZone } from './map/zoning';
import { LiveDeviceSensorManager } from './sensors/deviceSensors';
import { RailFusionEngine } from './sensors/railFilter';
import {
  VirtualMrtSimulator,
  type GroundTruthState,
} from './sensors/simulator';
import type {
  DeviceSensorStatus,
  FusionSnapshot,
  SimulatorConfig,
  TelemetryPoint,
} from './sensors/types';
import {
  getStoredOneMapToken,
  OverheadLandmarkResolver,
  setStoredOneMapToken,
  type OverheadLandmarkResult,
} from './services/onemap';
import { buildM3ExpressiveTheme } from './styles/m3Theme';
import { buildActiveRoute, sampleRoutePose } from './track/spline';
import type { MrtNetworkData, RouteDirection } from './track/types';

const NETWORK = networkRaw as MrtNetworkData;
const GUIDE_SEEN_KEY = 'mrtview_seen_launch_guide_v1';

// Default flagship showcase: DTL Promenade -> Bayfront -> Downtown -> Telok Ayer -> Chinatown
const DEFAULT_LINE_ID = 'DTL';
const DEFAULT_STATION_CODE = 'DT15';
const DEFAULT_DIRECTION: RouteDirection = 'forward';

function shouldShowGuideOnLaunch(): boolean {
  try {
    return localStorage.getItem(GUIDE_SEEN_KEY) !== '1';
  } catch {
    return true;
  }
}

function markGuideSeen(): void {
  try {
    localStorage.setItem(GUIDE_SEEN_KEY, '1');
  } catch {
    // Ignore storage failures
  }
}

export function App() {
  const [lineId, setLineId] = useState(DEFAULT_LINE_ID);
  const [stationCode, setStationCode] = useState(DEFAULT_STATION_CODE);
  const [direction, setDirection] = useState<RouteDirection>(DEFAULT_DIRECTION);
  const [mode, setMode] = useState<TrackingMode>('simulator');

  const [googleMapsKey, setGoogleMapsKey] = useState<string>(() =>
    getStoredGoogleMapsKey()
  );
  const [theme, setTheme] = useState<VisualTheme>('daylight-diorama');
  const [mapProvider, setMapProvider] = useState<MapProvider>(() =>
    getStoredGoogleMapsKey() ? 'google-3d' : 'satellite-3d'
  );
  const [cameraMode, setCameraMode] = useState<CameraMode>('street');
  const [cameraStatus, setCameraStatus] = useState<CameraDirectorStatus>({
    blockingCount: 0,
    trainUnderBuilding: false,
    xrayActive: false,
    roadLocked: false,
  });

  const [guideOpen, setGuideOpen] = useState<boolean>(() =>
    shouldShowGuideOnLaunch()
  );
  const [routeSheetOpen, setRouteSheetOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);

  const [simPlaying, setSimPlaying] = useState(true);
  const [simTimeScale, setSimTimeScale] = useState(1);
  const [jumpNonce, setJumpNonce] = useState(0);
  const [oneMapToken, setOneMapToken] = useState<string>(() =>
    getStoredOneMapToken()
  );

  const activeRoute = useMemo(() => {
    const line = NETWORK.lines.find((l) => l.id === lineId) || NETWORK.lines[0];
    return buildActiveRoute(line, stationCode, direction);
  }, [lineId, stationCode, direction]);

  const m3Theme = useMemo(
    () =>
      buildM3ExpressiveTheme(
        activeRoute.line.color,
        theme === 'cyber-night'
      ),
    [activeRoute.line.color, theme]
  );

  // Sync mobile browser status bar / PWA chrome color with active M3 tonal surface
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', m3Theme.surfaceContainerHex);
    }
  }, [m3Theme.surfaceContainerHex]);

  // Persistent engine, simulator, landmark resolver, 60 Hz motion ref, and sensor manager refs
  const fusionRef = useRef<RailFusionEngine | null>(null);
  const simRef = useRef<VirtualMrtSimulator | null>(null);
  const liveMotionRef = useRef<LiveMotionState>({
    segmentIndex: 0,
    s: 0,
    velocityMps: 0,
  });
  const landmarkResolverRef = useRef<OverheadLandmarkResolver>(
    new OverheadLandmarkResolver()
  );
  const deviceSensorRef = useRef<LiveDeviceSensorManager | null>(null);

  if (!fusionRef.current) {
    fusionRef.current = new RailFusionEngine(activeRoute);
  }
  if (!simRef.current) {
    simRef.current = new VirtualMrtSimulator(activeRoute);
  }

  const [simConfig, setSimConfig] = useState<SimulatorConfig>(() =>
    simRef.current!.getConfig()
  );
  const [snapshot, setSnapshot] = useState<FusionSnapshot>(() =>
    fusionRef.current!.getSnapshot()
  );
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [groundTruth, setGroundTruth] = useState<GroundTruthState | null>(() =>
    simRef.current!.getGroundTruth()
  );

  const initialPose = useMemo(
    () => sampleRoutePose(activeRoute, 0, 0),
    [activeRoute]
  );
  const [landmark, setLandmark] = useState<OverheadLandmarkResult>(() =>
    landmarkResolverRef.current.resolveSync(initialPose.lng, initialPose.lat)
  );

  const [sensorStatus, setSensorStatus] = useState<DeviceSensorStatus>({
    supported: typeof window !== 'undefined' && 'DeviceMotionEvent' in window,
    isSecureContext:
      typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
    permissionState: 'unknown',
    active: false,
    sampleRateHz: 0,
    hasLinearAccel: false,
    hasGyro: false,
    wakeLockActive: false,
    errorMessage: null,
  });

  // Reset engine & simulator whenever active route changes
  useEffect(() => {
    fusionRef.current?.setRoute(activeRoute);
    simRef.current?.setRoute(activeRoute);
    landmarkResolverRef.current.reset();
    liveMotionRef.current = { segmentIndex: 0, s: 0, velocityMps: 0 };
    if (fusionRef.current) {
      setSnapshot(fusionRef.current.getSnapshot());
      setTelemetry([]);
    }
    if (simRef.current) {
      setGroundTruth(simRef.current.getGroundTruth());
    }
    const p = sampleRoutePose(activeRoute, 0, 0);
    setLandmark(landmarkResolverRef.current.resolveSync(p.lng, p.lat));
  }, [activeRoute]);

  // Setup live Web IMU sensor manager
  useEffect(() => {
    const manager = new LiveDeviceSensorManager(
      (sample) => {
        if (!fusionRef.current) return;
        const snap = fusionRef.current.step(sample);
        liveMotionRef.current.segmentIndex = snap.segmentIndex;
        liveMotionRef.current.s = snap.s;
        liveMotionRef.current.velocityMps = snap.velocityMps;
      },
      (status) => setSensorStatus(status)
    );
    deviceSensorRef.current = manager;
    setSensorStatus(manager.getStatus());

    return () => {
      manager.stop();
      deviceSensorRef.current = null;
    };
  }, []);

  // Stop live sensors when switching back to simulator mode
  useEffect(() => {
    if (mode === 'simulator') {
      deviceSensorRef.current?.stop();
    }
  }, [mode]);

  // Main 60 Hz simulation + UI snapshot loop
  const simPlayingRef = useRef(simPlaying);
  simPlayingRef.current = simPlaying;
  const simTimeScaleRef = useRef(simTimeScale);
  simTimeScaleRef.current = simTimeScale;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const oneMapTokenRef = useRef(oneMapToken);
  oneMapTokenRef.current = oneMapToken;

  useEffect(() => {
    let rafId = 0;
    let lastFrameMs = performance.now();
    let accumSec = 0;
    let lastUiSyncMs = 0;
    const FIXED_DT = 1 / 60;

    const loop = (nowMs: number) => {
      const frameDt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const engine = fusionRef.current;
      const sim = simRef.current;

      if (engine && sim && modeRef.current === 'simulator' && simPlayingRef.current) {
        accumSec += frameDt * simTimeScaleRef.current;
        let subSteps = 0;
        while (accumSec >= FIXED_DT && subSteps < 10) {
          const sample = sim.step(FIXED_DT);
          const gt = sim.getGroundTruth();
          engine.setDwellCountdown(gt.isDwelling ? gt.dwellRemainingSec : null);
          const snap = engine.step(sample);
          // Push continuous 60 Hz position directly to MapLibre ref (eliminates 20 Hz ground judder!)
          liveMotionRef.current.segmentIndex = snap.segmentIndex;
          liveMotionRef.current.s = snap.s;
          liveMotionRef.current.velocityMps = snap.velocityMps;
          accumSec -= FIXED_DT;
          subSteps++;
        }
      }

      // Sync React HUD at ~20 Hz (MapLibre renders smoothly at 60 FPS independently)
      if (engine && nowMs - lastUiSyncMs >= 50) {
        lastUiSyncMs = nowMs;
        const snap = engine.getSnapshot();
        setSnapshot(snap);
        setTelemetry([...engine.getTelemetry()]);

        if (sim && modeRef.current === 'simulator') {
          setGroundTruth(sim.getGroundTruth());
        } else {
          setGroundTruth(null);
        }

        const currentPose = sampleRoutePose(
          activeRoute,
          snap.segmentIndex,
          snap.s
        );
        const syncLm = landmarkResolverRef.current.resolveSync(
          currentPose.lng,
          currentPose.lat
        );
        setLandmark(syncLm);

        if (oneMapTokenRef.current.trim()) {
          void landmarkResolverRef.current.refreshIfNeeded(
            currentPose.lng,
            currentPose.lat,
            oneMapTokenRef.current,
            (liveLm) => setLandmark(liveLm)
          );
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [activeRoute]);

  const currentPose = useMemo(
    () => sampleRoutePose(activeRoute, snapshot.segmentIndex, snapshot.s),
    [activeRoute, snapshot.segmentIndex, snapshot.s]
  );

  const districtZone = useMemo(
    () => resolveSingaporeZone(currentPose.lng, currentPose.lat),
    [currentPose.lng, currentPose.lat]
  );

  // Handlers
  const handleToggleTheme = useCallback(() => {
    setTheme((prev) =>
      prev === 'cyber-night' ? 'daylight-diorama' : 'cyber-night'
    );
  }, []);

  const handleToggleMapProvider = useCallback(() => {
    setMapProvider((prev) =>
      prev === 'satellite-3d'
        ? 'google-3d'
        : prev === 'google-3d'
        ? 'onemap-hd'
        : prev === 'onemap-hd'
        ? 'osm-vector'
        : 'satellite-3d'
    );
  }, []);

  const handleChangeGoogleMapsKey = useCallback((val: string) => {
    setGoogleMapsKey(val);
    setStoredGoogleMapsKey(val);
    if (val.trim()) {
      setMapProvider('google-3d');
    }
  }, []);

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) =>
      prev === 'street'
        ? 'chase'
        : prev === 'chase'
        ? 'isometric'
        : prev === 'isometric'
        ? 'free'
        : 'street'
    );
  }, []);

  const handleUserDragFree = useCallback(() => {
    setCameraMode('free');
  }, []);

  const handleApplyRoute = useCallback(
    (sel: {
      lineId: string;
      stationCode: string;
      direction: RouteDirection;
      mode: TrackingMode;
    }) => {
      setLineId(sel.lineId);
      setStationCode(sel.stationCode);
      setDirection(sel.direction);
      setMode(sel.mode);
      setRouteSheetOpen(false);
      setGuideOpen(false);
      markGuideSeen();
      setCameraMode('street');

      // Always reset engine & motion cleanly to s=0, v=0 (even if route stayed identical)
      const nextLine =
        NETWORK.lines.find((l) => l.id === sel.lineId) || NETWORK.lines[0];
      const nextRoute = buildActiveRoute(
        nextLine,
        sel.stationCode,
        sel.direction
      );
      fusionRef.current?.setRoute(nextRoute);
      fusionRef.current?.setDwellCountdown(null);
      simRef.current?.setRoute(nextRoute);
      liveMotionRef.current = { segmentIndex: 0, s: 0, velocityMps: 0 };
      if (fusionRef.current) {
        setSnapshot(fusionRef.current.getSnapshot());
        setTelemetry([]);
      }
      setJumpNonce((n) => n + 1);

      if (sel.mode === 'simulator') {
        setSimPlaying(true);
      } else {
        void deviceSensorRef.current?.start();
      }
    },
    []
  );

  const handleDismissGuide = useCallback(() => {
    setGuideOpen(false);
    markGuideSeen();
  }, []);

  const handleSimCycleSpeed = useCallback(() => {
    setSimTimeScale((prev) => (prev === 1 ? 2 : prev === 2 ? 4 : 1));
  }, []);

  const handleSimShakeTest = useCallback(() => {
    simRef.current?.triggerHandShake(2.2);
  }, []);

  const handleJumpToSegment = useCallback(
    (targetIdx: number) => {
      const safeIdx = Math.max(
        0,
        Math.min(activeRoute.segments.length - 1, targetIdx)
      );
      const sim = simRef.current;
      const engine = fusionRef.current;
      if (!engine) return;

      engine.jumpToSegment(safeIdx, 0);
      liveMotionRef.current = { segmentIndex: safeIdx, s: 0, velocityMps: 0 };
      if (sim && modeRef.current === 'simulator') {
        sim.jumpToSegment(safeIdx, 1.0);
        engine.setDwellCountdown(1.0);
        setGroundTruth(sim.getGroundTruth());
      }
      setSnapshot(engine.getSnapshot());
      const p = sampleRoutePose(activeRoute, safeIdx, 0);
      setLandmark(landmarkResolverRef.current.resolveSync(p.lng, p.lat));
      setJumpNonce((n) => n + 1);
    },
    [activeRoute]
  );

  /** Jump directly to ANY station on ANY Singapore MRT line! */
  const handleJumpToAnyStation = useCallback(
    (targetLineId: string, targetStationCode: string) => {
      if (targetLineId === activeRoute.line.id) {
        const existingSegIdx = activeRoute.segments.findIndex(
          (seg) => seg.fromStation.code === targetStationCode
        );
        if (existingSegIdx >= 0) {
          handleJumpToSegment(existingSegIdx);
          return;
        }
      }
      // Switch line / starting station cleanly (buildActiveRoute flips automatically if terminus)
      setLineId(targetLineId);
      setStationCode(targetStationCode);
      setDirection('forward');
      setCameraMode('street');
      setJumpNonce((n) => n + 1);
      if (modeRef.current === 'simulator') {
        setSimPlaying(true);
      }
    },
    [activeRoute, handleJumpToSegment]
  );

  const handleSimSkipStation = useCallback(() => {
    const engine = fusionRef.current;
    if (!engine) return;
    const curIdx = engine.getSnapshot().segmentIndex;
    const nextIdx =
      curIdx + 1 < activeRoute.segments.length
        ? curIdx + 1
        : activeRoute.isLoop
        ? 0
        : curIdx;
    handleJumpToSegment(nextIdx);
  }, [activeRoute, handleJumpToSegment]);

  const handleUpdateSimConfig = useCallback((patch: Partial<SimulatorConfig>) => {
    simRef.current?.updateConfig(patch);
    if (patch.phoneYawOffsetDeg !== undefined) {
      fusionRef.current?.recalibrateAxis();
    }
    if (simRef.current) {
      setSimConfig(simRef.current.getConfig());
    }
  }, []);

  const handleChangeOneMapToken = useCallback((val: string) => {
    setOneMapToken(val);
    setStoredOneMapToken(val);
  }, []);

  return (
    <div className="app-shell" data-theme={theme} style={m3Theme.cssVars}>
      {mapProvider === 'google-3d' ? (
        <GoogleMap3DView
          route={activeRoute}
          liveMotionRef={liveMotionRef}
          cameraMode={cameraMode}
          jumpNonce={jumpNonce}
          apiKey={googleMapsKey}
          onSaveApiKey={handleChangeGoogleMapsKey}
          onUserDragFree={handleUserDragFree}
          onFallbackToFreeMap={() => setMapProvider('satellite-3d')}
        />
      ) : (
        <MRTMapView
          network={NETWORK}
          route={activeRoute}
          liveMotionRef={liveMotionRef}
          theme={theme}
          mapProvider={mapProvider}
          zoneType={districtZone.zoneType}
          cameraMode={cameraMode}
          jumpNonce={jumpNonce}
          onUserDragFree={handleUserDragFree}
          onCameraStatusChange={setCameraStatus}
        />
      )}

      <GameHud
        mode={mode}
        network={NETWORK}
        route={activeRoute}
        pose={currentPose}
        snapshot={snapshot}
        landmark={landmark}
        districtZone={districtZone}
        theme={theme}
        mapProvider={mapProvider}
        cameraMode={cameraMode}
        cameraStatus={cameraStatus}
        simPlaying={simPlaying}
        simTimeScale={simTimeScale}
        sensorStatus={sensorStatus}
        debugOpen={debugOpen}
        onToggleTheme={handleToggleTheme}
        onToggleMapProvider={handleToggleMapProvider}
        onCycleCamera={handleCycleCamera}
        onOpenGuide={() => setGuideOpen(true)}
        onOpenRouteSheet={() => setRouteSheetOpen(true)}
        onToggleDebug={() => setDebugOpen((o) => !o)}
        onSimTogglePlay={() => setSimPlaying((p) => !p)}
        onSimCycleSpeed={handleSimCycleSpeed}
        onSimShakeTest={handleSimShakeTest}
        onSimSkipStation={handleSimSkipStation}
        onJumpToAnyStation={handleJumpToAnyStation}
        onLiveStartSensors={() => {
          void deviceSensorRef.current?.start();
        }}
        onLiveDepart={() => fusionRef.current?.triggerDepart()}
        onLiveSnapStation={() => fusionRef.current?.snapToNextStation()}
        onLiveToggleHold={() => fusionRef.current?.toggleHold()}
        onLiveRecalibrateAxis={() => fusionRef.current?.recalibrateAxis()}
      />

      {debugOpen && (
        <SensorDebugDrawer
          mode={mode}
          snapshot={snapshot}
          telemetry={telemetry}
          sensorStatus={sensorStatus}
          groundTruth={groundTruth}
          simConfig={simConfig}
          oneMapToken={oneMapToken}
          googleMapsKey={googleMapsKey}
          onUpdateSimConfig={handleUpdateSimConfig}
          onChangeOneMapToken={handleChangeOneMapToken}
          onChangeGoogleMapsKey={handleChangeGoogleMapsKey}
          onClose={() => setDebugOpen(false)}
        />
      )}

      {guideOpen && (
        <LaunchGuideModal
          network={NETWORK}
          initialLineId={lineId}
          initialStationCode={stationCode}
          initialDirection={direction}
          onStart={handleApplyRoute}
          onDismiss={handleDismissGuide}
        />
      )}

      {routeSheetOpen && (
        <RouteSelectorSheet
          network={NETWORK}
          currentLineId={lineId}
          currentStationCode={stationCode}
          currentDirection={direction}
          currentMode={mode}
          onApply={handleApplyRoute}
          onClose={() => setRouteSheetOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
