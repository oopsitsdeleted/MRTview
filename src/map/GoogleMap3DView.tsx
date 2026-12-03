import {
  AlertTriangle,
  ExternalLink,
  KeyRound,
  Layers,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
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

function getGlbLineKey(lineId: string): string {
  if (lineId === 'CGL') return 'EWL';
  if (lineId === 'CCE') return 'CCL';
  if (['NSL', 'EWL', 'DTL', 'CCL', 'NEL', 'TEL'].includes(lineId)) {
    return lineId;
  }
  return 'NSL';
}

function getAbsoluteModelUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return new URL(`${base}models/${fileName}`, window.location.href).href;
}

/**
 * Photorealistic 3D Singapore Viewer powered by Google Maps `maps3d` (Photorealistic 3D Tiles).
 * Renders real aerial photo-textured HDBs, malls, skyscrapers, trees, and viaducts with:
 * - Articulated 3D SMRT GLB train models (`Model3DElement`) bending along real curved OSM tracks
 * - X-ray glowing route & train silhouette (`drawsOccludedSegments: true`) visible even beneath skyscrapers
 * - Smooth 60 FPS street-level chase camera & in-app Maps Demo Key / Free-Tier setup documentation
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
    }>
  >([]);
  const trainXrayNodesRef = useRef<
    Array<InstanceType<GoogleMaps3DLibrary['Polygon3DElement']>>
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
    range: 195,
  });

  useEffect(() => {
    setDraftKey(apiKey);
  }, [apiKey]);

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
          center: { lat: pose.lat, lng: pose.lng, altitude: 14 },
          heading: pose.bearingDeg,
          tilt: 76,
          range: 195,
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
      trainXrayNodesRef.current = [];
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

    // Clear train carriage pools when switching lines so GLB livery swaps cleanly
    for (const m of trainModelNodesRef.current) m.el.remove();
    trainModelNodesRef.current = [];
    for (const p of trainXrayNodesRef.current) p.remove();
    trainXrayNodesRef.current = [];

    const fullCoords: Array<{ lat: number; lng: number; altitude: number }> = [];
    for (const seg of route.segments) {
      for (let i = 0; i < seg.coordinates.length; i++) {
        if (fullCoords.length > 0 && i === 0) continue;
        const [lng, lat] = seg.coordinates[i];
        fullCoords.push({
          lat,
          lng,
          altitude: seg.underground ? 3 : 9,
        });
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

  // 60 FPS articulated 3D SMRT GLB train models + X-ray Polygon3D silhouette + smooth chase camera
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

        // Sync articulated 3D SMRT carriages (~30 Hz keeps DOM updates crisp and silky)
        if (nowMs - lastTrainSyncMs >= 33) {
          lastTrainSyncMs = nowMs;
          const cars = sampleTrainCarPoses(
            activeRoute,
            motion.segmentIndex,
            motion.s
          );
          const glbLine = getGlbLineKey(activeRoute.line.id);
          const cabUrl = getAbsoluteModelUrl(`mrt-cab-${glbLine}.glb`);
          const midUrl = getAbsoluteModelUrl(`mrt-mid-${glbLine}.glb`);
          const baseAltM = pose.depthM === 0 ? 8.5 : 2.2;

          // 1. Real 3D SMRT GLB train models (`Model3DElement`)
          if (lib.Model3DElement) {
            const ModelCtor = lib.Model3DElement;
            while (trainModelNodesRef.current.length > cars.length) {
              trainModelNodesRef.current.pop()?.el.remove();
            }
            for (let i = 0; i < cars.length; i++) {
              const car = cars[i];
              const desiredSrc = car.isLead || car.isTail ? cabUrl : midUrl;
              const carHeading = car.isTail
                ? (car.bearingDeg + 180) % 360
                : car.bearingDeg;

              let entry = trainModelNodesRef.current[i];
              if (!entry || entry.src !== desiredSrc) {
                entry?.el.remove();
                const el = new ModelCtor({
                  src: desiredSrc,
                  position: { lat: car.lat, lng: car.lng, altitude: baseAltM },
                  orientation: { heading: carHeading, tilt: 0, roll: 0 },
                  scale: 1.15,
                  altitudeMode: 'RELATIVE_TO_GROUND',
                });
                mapEl.append(el);
                entry = { el, src: desiredSrc };
                trainModelNodesRef.current[i] = entry;
              } else {
                entry.el.position = {
                  lat: car.lat,
                  lng: car.lng,
                  altitude: baseAltM,
                };
                entry.el.orientation = {
                  heading: carHeading,
                  tilt: 0,
                  roll: 0,
                };
              }
            }
          }

          // 2. Crisp X-ray carriage silhouette (`Polygon3DElement` using modern `path`!)
          // Always visible right through photo-textured skyscrapers when underground!
          while (trainXrayNodesRef.current.length > cars.length) {
            trainXrayNodesRef.current.pop()?.remove();
          }
          while (trainXrayNodesRef.current.length < cars.length) {
            const poly = new lib.Polygon3DElement({
              fillColor: 'rgba(24, 27, 32, 0.55)',
              strokeColor: activeRoute.line.color,
              strokeWidth: 3,
              altitudeMode: 'RELATIVE_TO_GROUND',
              extruded: true,
              drawsOccludedSegments: true,
            });
            mapEl.append(poly);
            trainXrayNodesRef.current.push(poly);
          }

          for (let i = 0; i < cars.length; i++) {
            const pts = cars[i].ring.map(([lng, lat]) => ({
              lat,
              lng,
              altitude: baseAltM + 4.4,
            }));
            const poly = trainXrayNodesRef.current[i];
            if ('path' in poly) {
              poly.path = pts;
            } else {
              poly.outerCoordinates = pts;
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
              ? 32 + Math.min(22, motion.velocityMps * 1.1)
              : mode === 'chase'
              ? 46
              : 0;
          const [aimLng, aimLat] = localXYToLngLat(
            tx + fx * leadM,
            ty + fy * leadM
          );

          const targetTilt = mode === 'street' ? 76 : mode === 'chase' ? 64 : 52;
          const targetRange =
            mode === 'street'
              ? 185 + Math.min(35, motion.velocityMps * 1.3)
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
            altitude: pose.depthM === 0 ? 18 : 12,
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

  // No Google Maps API key configured yet (or auth failure) -> complete 1-card setup & Demo Key docs
  if (!apiKey.trim() || errorMsg) {
    return (
      <div className="g3d-setup-backdrop">
        <div className="hud-card g3d-setup-card">
          <div className="g3d-setup-header">
            <KeyRound size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 15 }}>
                Google Photorealistic 3D Singapore (Real 3D)
              </h3>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  marginTop: 2,
                }}
              >
                Real aerial photo-textured HDBs, malls, Marina Bay &amp; articulated 3D SMRT GLB trains
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="lockout-box" style={{ marginTop: 10 }}>
              <AlertTriangle
                size={15}
                style={{ color: 'var(--warn)', flexShrink: 0 }}
              />
              <div style={{ fontSize: 11 }}>
                <strong>Could not load Real 3D:</strong> {errorMsg}
                <div style={{ marginTop: 3, opacity: 0.9 }}>
                  If you used a <strong>Maps Demo Key</strong>, Google may restrict
                  Photorealistic 3D (<code>maps3d</code>) to a standard Google Cloud key
                  with <strong>Map Tiles API</strong> enabled (still 1,000 free loads/month).
                </div>
              </div>
            </div>
          )}

          <div className="g3d-options-box">
            <div className="g3d-option-item">
              <strong>Option A — Maps Demo Key (Fastest · No Credit Card)</strong>
              <p>
                With a personal <code>@gmail.com</code> account, generate a free{' '}
                <strong>Maps Demo Key</strong> for local testing/prototyping. Note: demo
                keys carry tight dev-only quotas and Google may restrict the{' '}
                <code>maps3d</code> Enterprise SKU on some accounts — never commit a
                demo key to a public repo.
              </p>
            </div>
            <div className="g3d-option-item">
              <strong>Option B — Google Cloud Free Tier (1,000 Free Loads / Month)</strong>
              <p>
                Enable <strong>Maps JavaScript API</strong> &amp;{' '}
                <strong>Map Tiles API</strong>, then set a hard daily quota cap (e.g.{' '}
                <strong>30 loads/day</strong>) in Cloud Console so it can never charge
                past the free tier.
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
              Load Real 3D
            </button>
          </form>

          <div className="g3d-privacy-note">
            <ShieldCheck size={12} style={{ color: 'var(--good)', flexShrink: 0 }} />
            <span>
              Saved locally in your browser&apos;s <code>localStorage</code> only — never
              sent to any server except Google Maps.
            </span>
          </div>

          <div className="g3d-footer-row">
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <a
                href="https://developers.google.com/maps/get-started"
                target="_blank"
                rel="noreferrer"
                className="g3d-link"
              >
                <span>Maps Demo Key Docs</span>
                <ExternalLink size={12} />
              </a>
              <a
                href="https://console.cloud.google.com/google/maps-apis/api-list"
                target="_blank"
                rel="noreferrer"
                className="g3d-link"
              >
                <span>Google Cloud Console</span>
                <ExternalLink size={12} />
              </a>
            </div>
            <button className="hud-btn" onClick={onFallbackToFreeMap}>
              <Layers size={13} />
              <span>Use Free Satellite AR</span>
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
