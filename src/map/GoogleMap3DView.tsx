import { AlertTriangle, ExternalLink, KeyRound, Layers, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  buildTrainRenderGeoJSON,
  localXYToLngLat,
  lngLatToLocalXY,
  sampleRoutePose,
  sampleSmoothChordBearingDeg,
  wrapAngleDeg,
} from '../track/spline';
import type { ActiveRoute } from '../track/types';
import {
  loadGoogleMaps3DLibrary,
  type GoogleMaps3DLibrary,
} from './google3d';
import type { CameraMode, LiveMotionState } from './MRTMapView';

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
 * Renders real aerial photo-textured HDBs, malls, skyscrapers, trees, and viaducts with an
 * X-ray glowing MRT corridor (`drawsOccludedSegments: true`) and 60 FPS 3D train overlay!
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
  const trainNodesRef = useRef<
    Array<InstanceType<GoogleMaps3DLibrary['Polygon3DElement']>>
  >([]);

  const [draftKey, setDraftKey] = useState(apiKey);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const latestRef = useRef({ route, cameraMode, onUserDragFree });
  latestRef.current = { route, cameraMode, onUserDragFree };

  // Smooth camera state for butter-smooth 60 FPS tracking
  const camStateRef = useRef({
    initialized: false,
    lng: 103.855,
    lat: 1.285,
    heading: 0,
    tilt: 76,
    range: 205,
  });

  useEffect(() => {
    setDraftKey(apiKey);
  }, [apiKey]);

  // Reset camera smooth state on jump / route change
  useEffect(() => {
    camStateRef.current.initialized = false;
  }, [route, jumpNonce]);

  // Load Google Photorealistic 3D library & mount `<gmp-map-3d>` when API key is present
  useEffect(() => {
    const trimmed = apiKey.trim();
    if (!trimmed || !hostRef.current) {
      setReady(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setReady(false);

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
          center: { lat: pose.lat, lng: pose.lng, altitude: 14 },
          heading: pose.bearingDeg,
          tilt: 76,
          range: 210,
          mode: 'HYBRID',
          defaultUIHidden: true,
        });
        mapEl.style.width = '100%';
        mapEl.style.height = '100%';
        mapEl.style.display = 'block';

        // Switch cleanly to Free Cam if user drags/orbits the 3D globe manually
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

        host.appendChild(mapEl);
        mapElRef.current = mapEl;
        camStateRef.current.initialized = false;
        setReady(true);
        setLoading(false);

        return () => {
          mapEl.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
        };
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
      routeNodesRef.current = [];
      trainNodesRef.current = [];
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

    // Continuous X-ray MRT track polyline (`drawsOccludedSegments: true` glows right through real buildings!)
    const fullCoords: Array<{ lat: number; lng: number; altitude: number }> = [];
    for (const seg of route.segments) {
      for (let i = 0; i < seg.coordinates.length; i++) {
        if (fullCoords.length > 0 && i === 0) continue;
        const [lng, lat] = seg.coordinates[i];
        fullCoords.push({ lat, lng, altitude: 3 });
      }
    }

    if (fullCoords.length >= 2) {
      const trackLine = new lib.Polyline3DElement({
        strokeColor: route.line.color,
        strokeWidth: 9,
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

    // Station beacons along the active line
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

  // 60 FPS train polygon & smooth street-level camera follow loop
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

        // Update 3D extruded train carriages at ~30 Hz (smooth and lightweight for DOM 3D overlays)
        if (nowMs - lastTrainSyncMs >= 33) {
          lastTrainSyncMs = nowMs;
          const trainGeo = buildTrainRenderGeoJSON(
            activeRoute,
            motion.segmentIndex,
            motion.s,
            motion.velocityMps
          );
          const bodyPolys = trainGeo.carriages.features.filter(
            (f) => f.properties?.part === 'lower-body'
          );

          // Resize pool of Polygon3DElement carriages
          while (trainNodesRef.current.length > bodyPolys.length) {
            trainNodesRef.current.pop()?.remove();
          }
          while (trainNodesRef.current.length < bodyPolys.length) {
            const poly = new lib.Polygon3DElement({
              fillColor: activeRoute.line.color,
              strokeColor: '#ffffff',
              strokeWidth: 2,
              altitudeMode: 'RELATIVE_TO_GROUND',
              extruded: true,
              drawsOccludedSegments: true,
            });
            mapEl.append(poly);
            trainNodesRef.current.push(poly);
          }

          bodyPolys.forEach((feat, idx) => {
            const ring = (feat.geometry as GeoJSON.Polygon).coordinates[0];
            trainNodesRef.current[idx].outerCoordinates = ring.map(
              ([lng, lat]) => ({ lat, lng, altitude: 6 })
            );
          });
        }

        // Smooth camera follow in Street / Chase / Diorama modes
        if (mode !== 'free') {
          const [tx, ty] = lngLatToLocalXY(pose.lng, pose.lat);
          const rad = headingDeg * DEG2RAD;
          const fx = Math.sin(rad);
          const fy = Math.cos(rad);
          const leadM =
            mode === 'street'
              ? 36 + Math.min(24, motion.velocityMps * 1.1)
              : mode === 'chase'
              ? 46
              : 0;
          const [aimLng, aimLat] = localXYToLngLat(tx + fx * leadM, ty + fy * leadM);

          const targetTilt = mode === 'street' ? 76 : mode === 'chase' ? 64 : 52;
          const targetRange =
            mode === 'street'
              ? 195 + Math.min(35, motion.velocityMps * 1.4)
              : mode === 'chase'
              ? 340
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

          mapEl.center = { lat: cs.lat, lng: cs.lng, altitude: 14 };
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

  // No Google Maps API key configured yet -> clean 1-card setup prompt right in-app
  if (!apiKey.trim() || errorMsg) {
    return (
      <div className="g3d-setup-backdrop">
        <div className="hud-card g3d-setup-card">
          <div className="g3d-setup-header">
            <KeyRound size={18} style={{ color: 'var(--accent)' }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 15 }}>
                Google Photorealistic 3D Singapore
              </h3>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                Real aerial photo-textured HDBs, malls, Marina Bay &amp; streetscapes
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="lockout-box" style={{ marginTop: 10 }}>
              <AlertTriangle size={15} style={{ color: 'var(--warn)', flexShrink: 0 }} />
              <div style={{ fontSize: 11 }}>{errorMsg}</div>
            </div>
          )}

          <ol className="g3d-steps">
            <li>
              Enable <strong>Maps JavaScript API</strong> &amp;{' '}
              <strong>Map Tiles API</strong> in Google Cloud Console (includes{' '}
              <strong>1,000 free 3D loads/month</strong>).
            </li>
            <li>
              Set a daily quota cap (e.g. <strong>30/day</strong>) so it can never exceed
              the free tier, then paste your key below (stored locally in your browser only).
            </li>
          </ol>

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
              placeholder="Paste Google Maps API key (AIza...)"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
            />
            <button
              type="submit"
              className="hud-btn primary"
              disabled={!draftKey.trim()}
            >
              Load Real 3D
            </button>
          </form>

          <div className="g3d-footer-row">
            <a
              href="https://console.cloud.google.com/google/maps-apis/api-list"
              target="_blank"
              rel="noreferrer"
              className="g3d-link"
            >
              <span>Google Cloud Console</span>
              <ExternalLink size={12} />
            </a>
            <button className="hud-btn" onClick={onFallbackToFreeMap}>
              <Layers size={13} />
              <span>Use Free Satellite AR Instead</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mrt-map-canvas" style={{ position: 'relative' }}>
      <div
        ref={hostRef}
        className="mrt-map-canvas"
        aria-label="Google Photorealistic 3D Singapore MRT Map"
      />
      {loading && (
        <div className="g3d-loading-badge hud-card">
          <Loader2 size={14} className="spin" />
          <span>Streaming Photorealistic 3D Singapore…</span>
        </div>
      )}
    </div>
  );
}
