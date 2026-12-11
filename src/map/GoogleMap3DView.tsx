import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  M3ExpressiveBadge,
  M3LoadingIndicator,
  MaterialSymbol,
} from '../components/M3Expressive';
import {
  localXYToLngLat,
  lngLatToLocalXY,
  sampleRoutePose,
  sampleSmoothChordBearingDeg,
  sampleTrainCarPoses,
  wrapAngleDeg,
} from '../track/spline';
import type { ActiveRoute } from '../track/types';
import {
  loadGoogleMaps3DLibrary,
  type GoogleMaps3DLibrary,
} from './google3d';
import type { CameraMode, LiveMotionState } from './MRTMapView';
import {
  computeGoogle3DCarHeading,
  computeGoogle3DRailAltitudeM,
  getAbsoluteModelUrl,
  getBlenderModelFilesForLine,
} from './trainModels';

interface GoogleMap3DViewProps {
  route: ActiveRoute;
  liveMotionRef: MutableRefObject<LiveMotionState>;
  cameraMode: CameraMode;
  jumpNonce: number;
  apiKey: string;
  onSaveApiKey: (key: string) => void;
  onUserDragFree: () => void;
  onFallbackToFreeMap: () => void;
}

const DEG2RAD = Math.PI / 180;

/**
 * Photorealistic 3D Singapore Viewer powered by Google Maps `maps3d` (Photorealistic 3D Tiles).
 * - Host container stays permanently mounted so pasting an API key loads immediately (0 white screens!)
 * - Renders sleek Z-up daylight-lit 3D SMRT `.glb` articulated carriages (`Model3DElement`)
 *   sitting flush on real elevated viaducts (`RELATIVE_TO_MESH`) or street level underground
 * - Draws the glowing X-ray MRT track (`drawsOccludedSegments: true`) right through real buildings
 */
export function GoogleMap3DView({
  route,
  liveMotionRef,
  cameraMode,
  jumpNonce,
  apiKey,
  onSaveApiKey,
  onUserDragFree,
  onFallbackToFreeMap,
}: GoogleMap3DViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapElRef = useRef<InstanceType<GoogleMaps3DLibrary['Map3DElement']> | null>(
    null
  );
  const libRef = useRef<GoogleMaps3DLibrary | null>(null);
  const routeNodesRef = useRef<HTMLElement[]>([]);
  const trainModelNodesRef = useRef<
    Array<{
      el: InstanceType<NonNullable<GoogleMaps3DLibrary['Model3DElement']>>;
      src: string;
      altMode: string;
    }>
  >([]);

  const [draftKey, setDraftKey] = useState(apiKey);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const latestRef = useRef({ route, cameraMode, onUserDragFree });
  latestRef.current = { route, cameraMode, onUserDragFree };

  const camStateRef = useRef({
    initialized: false,
    lng: 103.855,
    lat: 1.285,
    heading: 0,
    tilt: 76,
    range: 190,
  });

  useEffect(() => {
    setDraftKey(apiKey);
  }, [apiKey]);

  useEffect(() => {
    camStateRef.current.initialized = false;
  }, [route, jumpNonce]);

  // Load Google Photorealistic 3D library & mount `<gmp-map-3d>` cleanly whenever apiKey is set
  useEffect(() => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setReady(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setReady(false);

    let detachListeners: (() => void) | null = null;

    void loadGoogleMaps3DLibrary(trimmed)
      .then((lib) => {
        if (cancelled || !hostRef.current) return;
        libRef.current = lib;

        const host = hostRef.current;
        host.innerHTML = '';

        const motion = liveMotionRef.current;
        const pose = sampleRoutePose(
          latestRef.current.route,
          motion.segmentIndex,
          motion.s
        );

        const mapEl = new lib.Map3DElement({
          center: {
            lat: pose.lat,
            lng: pose.lng,
            altitude: pose.depthM === 0 ? 16 : 12,
          },
          heading: pose.bearingDeg,
          tilt: 76,
          range: 190,
          mode: 'HYBRID',
          defaultUIHidden: true,
        });
        mapEl.style.width = '100%';
        mapEl.style.height = '100%';
        mapEl.style.display = 'block';

        let pointerDown = false;
        let startX = 0;
        let startY = 0;
        const onPointerDown = (e: PointerEvent) => {
          pointerDown = true;
          startX = e.clientX;
          startY = e.clientY;
        };
        const onPointerMove = (e: PointerEvent) => {
          if (!pointerDown) return;
          if (
            Math.hypot(e.clientX - startX, e.clientY - startY) > 10 &&
            latestRef.current.cameraMode !== 'free'
          ) {
            latestRef.current.onUserDragFree();
          }
        };
        const onPointerUp = () => {
          pointerDown = false;
        };
        mapEl.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        detachListeners = () => {
          mapEl.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
        };

        host.appendChild(mapEl);
        mapElRef.current = mapEl;
        camStateRef.current.initialized = false;
        setReady(true);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        setReady(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Could not initialize Google Photorealistic 3D Tiles.'
        );
      });

    return () => {
      cancelled = true;
      detachListeners?.();
      routeNodesRef.current = [];
      trainModelNodesRef.current = [];
      mapElRef.current = null;
      if (hostRef.current) hostRef.current.innerHTML = '';
    };
  }, [apiKey, liveMotionRef]);

  // Rebuild glowing X-ray MRT track & station markers whenever route changes
  useEffect(() => {
    const mapEl = mapElRef.current;
    const lib = libRef.current;
    if (!ready || !mapEl || !lib) return;

    for (const node of routeNodesRef.current) {
      node.remove();
    }
    routeNodesRef.current = [];

    for (const m of trainModelNodesRef.current) m.el.remove();
    trainModelNodesRef.current = [];

    const fullCoords: Array<{ lat: number; lng: number; altitude: number }> = [];
    for (const seg of route.segments) {
      const denom = Math.max(1, seg.coordinates.length - 1);
      for (let i = 0; i < seg.coordinates.length; i++) {
        if (fullCoords.length > 0 && i === 0) continue;
        const [lng, lat] = seg.coordinates[i];
        const frac = i / denom;
        const vDepthM =
          seg.fromStation.depthM +
          (seg.toStation.depthM - seg.fromStation.depthM) * frac;
        fullCoords.push({
          lat,
          lng,
          altitude: computeGoogle3DRailAltitudeM(
            route.line.id,
            lat,
            lng,
            seg.underground ? Math.max(vDepthM, 0) : 0,
            'track'
          ),
        });
      }
    }

    if (fullCoords.length >= 2) {
      const trackLine = new lib.Polyline3DElement({
        strokeColor: route.line.color,
        strokeWidth: 6.5,
        altitudeMode: 'RELATIVE_TO_GROUND',
        drawsOccludedSegments: true,
      });
      if ('path' in trackLine) {
        trackLine.path = fullCoords;
      } else {
        trackLine.coordinates = fullCoords;
      }
      mapEl.append(trackLine);
      routeNodesRef.current.push(trackLine);
    }

    if (lib.Marker3DElement) {
      const seen = new Set<string>();
      for (const seg of route.segments) {
        for (const st of [seg.fromStation, seg.toStation]) {
          if (seen.has(st.code)) continue;
          seen.add(st.code);
          const marker = new lib.Marker3DElement({
            position: { lat: st.lat, lng: st.lng, altitude: 18 },
            label: `${st.code} ${st.name}`,
            altitudeMode: 'RELATIVE_TO_GROUND',
            extruded: true,
          });
          mapEl.append(marker);
          routeNodesRef.current.push(marker);
        }
      }
    }
  }, [ready, route]);

  // 60 FPS articulated 3D SMRT GLB train models + smooth chase camera
  useEffect(() => {
    if (!ready) return;

    let rafId = 0;
    let lastMs = performance.now();
    let lastTrainSyncMs = 0;

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      const mapEl = mapElRef.current;
      const lib = libRef.current;
      if (mapEl && lib) {
        const { route: activeRoute, cameraMode: mode } = latestRef.current;
        const motion = liveMotionRef.current;
        const pose = sampleRoutePose(activeRoute, motion.segmentIndex, motion.s);
        const headingDeg = sampleSmoothChordBearingDeg(
          activeRoute,
          motion.segmentIndex,
          motion.s
        );

        // Sync articulated 3D SMRT GLB carriages (~30 Hz keeps DOM updates smooth & crisp)
        if (nowMs - lastTrainSyncMs >= 33 && lib.Model3DElement) {
          lastTrainSyncMs = nowMs;
          const ModelCtor = lib.Model3DElement;
          const cars = sampleTrainCarPoses(
            activeRoute,
            motion.segmentIndex,
            motion.s
          );
          const modelFiles = getBlenderModelFilesForLine(activeRoute.line.id);
          const cabUrl = getAbsoluteModelUrl(modelFiles.cab);
          const midUrl = getAbsoluteModelUrl(modelFiles.mid);

          // Strictly use `RELATIVE_TO_GROUND` (bare earth DTM) with per-car hill-tunnel
          // & smooth portal clearance so carriages ride dead-on viaducts, drive straight
          // into Bukit Batok Hill tunnel (never flying over hilltop trees!), and never
          // hop onto tree canopies or building rooftops.
          const altMode = 'RELATIVE_TO_GROUND';

          while (trainModelNodesRef.current.length > cars.length) {
            trainModelNodesRef.current.pop()?.el.remove();
          }

          for (let i = 0; i < cars.length; i++) {
            const car = cars[i];
            const desiredSrc = car.isLead || car.isTail ? cabUrl : midUrl;
            const carHeading = computeGoogle3DCarHeading(
              car.bearingDeg,
              car.isTail
            );
            const carAltM = computeGoogle3DRailAltitudeM(
              activeRoute.line.id,
              car.lat,
              car.lng,
              pose.depthM,
              'train'
            );

            let entry = trainModelNodesRef.current[i];
            if (!entry || entry.src !== desiredSrc || entry.altMode !== altMode) {
              entry?.el.remove();
              const el = new ModelCtor({
                src: desiredSrc,
                position: { lat: car.lat, lng: car.lng, altitude: carAltM },
                orientation: { heading: carHeading, tilt: 0, roll: 0 },
                scale: 1.0,
                altitudeMode: altMode,
              });
              mapEl.append(el);
              entry = { el, src: desiredSrc, altMode };
              trainModelNodesRef.current[i] = entry;
            } else {
              entry.el.position = {
                lat: car.lat,
                lng: car.lng,
                altitude: carAltM,
              };
              entry.el.orientation = {
                heading: carHeading,
                tilt: 0,
                roll: 0,
              };
            }
          }
        }

        // Smooth camera follow in Street / Chase / Diorama modes
        if (mode !== 'free') {
          const [tx, ty] = lngLatToLocalXY(pose.lng, pose.lat);
          const rad = headingDeg * DEG2RAD;
          const fx = Math.sin(rad);
          const fy = Math.cos(rad);
          const leadM =
            mode === 'street'
              ? 18 + Math.min(18, motion.velocityMps * 0.9)
              : mode === 'chase'
              ? 36
              : 0;
          const [aimLng, aimLat] = localXYToLngLat(
            tx + fx * leadM,
            ty + fy * leadM
          );

          const targetTilt = mode === 'street' ? 76 : mode === 'chase' ? 64 : 52;
          const targetRange =
            mode === 'street'
              ? 180 + Math.min(35, motion.velocityMps * 1.3)
              : mode === 'chase'
              ? 330
              : 540;
          const targetHeading = mode === 'isometric' ? -24 : headingDeg;

          const cs = camStateRef.current;
          if (!cs.initialized) {
            cs.lng = aimLng;
            cs.lat = aimLat;
            cs.heading = targetHeading;
            cs.tilt = targetTilt;
            cs.range = targetRange;
            cs.initialized = true;
          } else {
            const pAlpha = 1 - Math.exp(-7.0 * dt);
            const rAlpha = 1 - Math.exp(-2.8 * dt);
            cs.lng += (aimLng - cs.lng) * pAlpha;
            cs.lat += (aimLat - cs.lat) * pAlpha;
            cs.heading =
              (cs.heading + wrapAngleDeg(targetHeading - cs.heading) * rAlpha + 360) %
              360;
            cs.tilt += (targetTilt - cs.tilt) * rAlpha;
            cs.range += (targetRange - cs.range) * rAlpha;
          }

          mapEl.center = {
            lat: cs.lat,
            lng: cs.lng,
            altitude: pose.depthM === 0 ? 16 : 12,
          };
          mapEl.heading = cs.heading;
          mapEl.tilt = cs.tilt;
          mapEl.range = cs.range;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [ready, liveMotionRef]);

  const showSetupOverlay = !apiKey.trim() || Boolean(errorMsg);

  return (
    <div className="mrt-map-canvas" style={{ position: 'relative' }}>
      {/* Permanently mounted host container prevents first-key white-screen ref race */}
      <div
        ref={hostRef}
        className="mrt-map-canvas"
        aria-label="Google Photorealistic 3D Singapore MRT Map"
      />

      {loading && !showSetupOverlay && (
        <div className="g3d-loading-badge hud-card">
          <M3LoadingIndicator size={22} />
          <span>Streaming Photorealistic 3D Singapore…</span>
        </div>
      )}

      {showSetupOverlay && (
        <div className="g3d-setup-backdrop">
          <div className="hud-card g3d-setup-card">
            <div className="g3d-setup-header">
              <M3ExpressiveBadge
                variant="cookie12"
                size={40}
                fill="var(--md-sys-color-primary-container)"
                color="var(--md-sys-color-on-primary-container)"
              >
                <MaterialSymbol name="key" size={20} filled />
              </M3ExpressiveBadge>
              <div>
                <h3
                  style={{
                    margin: 0,
                    fontSize: 16,
                    fontFamily: 'var(--md-ref-typeface-brand)',
                  }}
                >
                  Google Photorealistic 3D Singapore (Real 3D)
                </h3>
                <div className="sheet-subtitle">
                  Real aerial photo-textured HDBs, malls, Marina Bay &amp; 3D SMRT trains
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="lockout-box" style={{ marginTop: 12 }}>
                <MaterialSymbol name="warning" size={18} filled />
                <div style={{ fontSize: 11.5 }}>
                  <strong>Could not load Real 3D:</strong> {errorMsg}
                  <div style={{ marginTop: 3, opacity: 0.9 }}>
                    If you used a <strong>Maps Demo Key</strong>, Google may restrict
                    Photorealistic 3D (<code>maps3d</code>) on some accounts to a standard
                    Google Cloud key with <strong>Map Tiles API</strong> enabled (1,000
                    free loads/month).
                  </div>
                </div>
              </div>
            )}

            <div className="g3d-options-box">
              <div className="g3d-option-item">
                <strong>Option A — Maps Demo Key (Fastest · No Credit Card)</strong>
                <p>
                  With a personal <code>@gmail.com</code> account, generate a free{' '}
                  <strong>Maps Demo Key</strong> for local testing/prototyping. Demo keys
                  carry dev-only quotas — never commit one to a public repo.
                </p>
              </div>
              <div className="g3d-option-item">
                <strong>Option B — Google Cloud Free Tier (1,000 Free Loads / Month)</strong>
                <p>
                  Enable <strong>Maps JavaScript API</strong> &amp;{' '}
                  <strong>Map Tiles API</strong>, then set a daily quota cap (e.g.{' '}
                  <strong>30 loads/day</strong>) in Cloud Console so it never charges.
                </p>
              </div>
            </div>

            <form
              className="g3d-key-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (draftKey.trim()) {
                  setErrorMsg(null);
                  onSaveApiKey(draftKey.trim());
                }
              }}
            >
              <input
                type="password"
                className="hud-input"
                placeholder="Paste Maps Demo Key or Cloud API Key (AIza...)"
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
              />
              <button
                type="submit"
                className="hud-btn primary"
                disabled={!draftKey.trim()}
              >
                <MaterialSymbol name="3d_rotation" size={17} filled />
                <span>Load Real 3D</span>
              </button>
            </form>

            <div className="g3d-privacy-note">
              <MaterialSymbol
                name="verified_user"
                size={15}
                filled
                style={{ color: 'var(--md-status-good)' }}
              />
              <span>
                Saved locally in your browser&apos;s <code>localStorage</code> only — never
                sent anywhere except Google Maps.
              </span>
            </div>

            <div className="g3d-footer-row">
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <a
                  href="https://developers.google.com/maps/get-started"
                  target="_blank"
                  rel="noreferrer"
                  className="g3d-link"
                >
                  <span>Maps Demo Key Docs</span>
                  <MaterialSymbol name="open_in_new" size={14} />
                </a>
                <a
                  href="https://console.cloud.google.com/google/maps-apis/api-list"
                  target="_blank"
                  rel="noreferrer"
                  className="g3d-link"
                >
                  <span>Google Cloud Console</span>
                  <MaterialSymbol name="open_in_new" size={14} />
                </a>
              </div>
              <button className="hud-btn tonal" onClick={onFallbackToFreeMap}>
                <MaterialSymbol name="layers" size={16} filled />
                <span>Use Free Satellite AR</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
