import { lngLatToLocalXY, localXYToLngLat, wrapAngleDeg } from '../track/spline';

export interface BuildingObstacle {
  featureId?: string | number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  heightM: number;
  /** Simplified closed local XY polygon ring in meters */
  ring: [number, number][];
}

export interface CameraDirectorOutput {
  targetLng: number;
  targetLat: number;
  /** Pure smooth behind-train heading (zero sideways swinging!) */
  bearingDeg: number;
  /** Low street pitch with smooth Z-axis-only (up/down) lift over tall foreground buildings */
  pitchDeg: number;
  /** Adaptive Z-axis altitude via smooth zoom adjustment */
  zoom: number;
  /** Feature IDs of buildings currently blocking the camera -> train sightline (turned translucent) */
  blockingBuildingIds: (string | number)[];
  /** True when the train is passing directly underneath a building footprint */
  trainUnderBuilding: boolean;
  /** True when buildings in camera view are currently turned translucent / camera lifted on Z */
  xrayActive: boolean;
}

const DEG2RAD = Math.PI / 180;

/** Ray-casting point-in-polygon check with AABB fast reject */
export function pointInObstacle(
  x: number,
  y: number,
  b: BuildingObstacle,
  padM = 0
): boolean {
  if (
    x < b.minX - padM ||
    x > b.maxX + padM ||
    y < b.minY - padM ||
    y > b.maxY + padM
  ) {
    return false;
  }

  const ring = b.ring;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }

  if (inside || padM <= 0) return inside;

  const padSq = padM * padM;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = ring[i][0];
    const ay = ring[i][1];
    const bx = ring[i + 1][0];
    const by = ring[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy + 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lenSq));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const dSq = (x - px) * (x - px) + (y - py) * (y - py);
    if (dSq <= padSq) return true;
  }
  return false;
}

/** Extract local-meter BuildingObstacle list (preserving vector tile feature.id!) */
export function extractObstaclesFromFeatures(
  features: Array<{
    id?: string | number;
    geometry?: GeoJSON.Geometry | null;
    properties?: Record<string, unknown> | null;
  }>,
  trainLng: number,
  trainLat: number,
  maxRadiusM = 250
): BuildingObstacle[] {
  const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
  const maxR2 = maxRadiusM * maxRadiusM;
  const out: BuildingObstacle[] = [];
  const seenKeys = new Set<string>();

  const pushPolygonRing = (
    coords: GeoJSON.Position[],
    heightM: number,
    featureId?: string | number
  ) => {
    if (coords.length < 3) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const ring: [number, number][] = [];

    for (let i = 0; i < coords.length; i++) {
      const [lx, ly] = lngLatToLocalXY(coords[i][0], coords[i][1]);
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
      ring.push([lx, ly]);
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const dx = cx - tx;
    const dy = cy - ty;
    if (dx * dx + dy * dy > maxR2) return;

    const dedupeKey =
      featureId !== undefined
        ? `id:${featureId}`
        : `${Math.round(cx / 4)}:${Math.round(cy / 4)}:${Math.round(heightM)}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    out.push({ featureId, minX, maxX, minY, maxY, cx, cy, heightM, ring });
  };

  for (const f of features) {
    if (!f.geometry || !f.properties) continue;
    if (f.properties.hide_3d === true) continue;
    const rawH =
      typeof f.properties.render_height === 'number'
        ? f.properties.render_height
        : typeof f.properties.height === 'number'
        ? f.properties.height
        : 12;
    if (rawH < 6) continue;

    const fid =
      f.id !== undefined
        ? f.id
        : typeof f.properties.osm_id === 'number' ||
          typeof f.properties.osm_id === 'string'
        ? f.properties.osm_id
        : undefined;

    if (f.geometry.type === 'Polygon') {
      pushPolygonRing(f.geometry.coordinates[0], rawH, fid);
    } else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates) {
        if (poly[0]) pushPolygonRing(poly[0], rawH, fid);
      }
    }
  }

  return out;
}

/**
 * Pure Behind-Train Chase Camera Director with Z-Axis-Only (Up/Down) Altitude
 * Adaptation + Selective Sightline Building Translucency.
 *
 * - Strictly trails smoothly behind the train's filtered heading (ZERO sideways jumping!)
 * - Detects any building sitting in the camera -> train sightline corridor and
 *   returns their vector tile IDs so ONLY those buildings turn ghostly translucent!
 * - Gently adapts camera altitude ONLY on the Z-axis (up/down pitch & zoom) when
 *   passing beneath tall towers, keeping downtown views rock-steady and unobstructed.
 */
export class BuildingAvoidingCameraDirector {
  private targetPitchLiftDeg = 0;
  private smoothPitchLiftDeg = 0;

  private targetZoomOut = 0;
  private smoothZoomOut = 0;

  private blockingIds: (string | number)[] = [];
  private trainUnderBuilding = false;
  private xrayActive = false;

  private smoothLng = 0;
  private smoothLat = 0;
  private smoothBearing = 0;
  private smoothPitch = 72;
  private smoothZoom = 17.2;
  private initialized = false;

  reset(lng?: number, lat?: number, bearingDeg?: number): void {
    this.targetPitchLiftDeg = 0;
    this.smoothPitchLiftDeg = 0;
    this.targetZoomOut = 0;
    this.smoothZoomOut = 0;
    this.blockingIds = [];
    this.trainUnderBuilding = false;
    this.xrayActive = false;
    if (lng !== undefined && lat !== undefined && bearingDeg !== undefined) {
      this.smoothLng = lng;
      this.smoothLat = lat;
      this.smoothBearing = bearingDeg;
      this.initialized = true;
    } else {
      this.initialized = false;
    }
  }

  syncFromMap(
    lng: number,
    lat: number,
    bearing: number,
    pitch: number,
    zoom: number
  ): void {
    this.smoothLng = lng;
    this.smoothLat = lat;
    this.smoothBearing = ((bearing % 360) + 360) % 360;
    this.smoothPitch = pitch;
    this.smoothZoom = zoom;
    this.initialized = true;
  }

  /**
   * Scan the behind-train sightline corridor to identify blocking buildings
   * (to turn translucent) and compute smooth Z-axis-only (up/down) altitude lift.
   */
  evaluateObstacles(
    trainLng: number,
    trainLat: number,
    trainBearingDeg: number,
    speedMps: number,
    obstacles: BuildingObstacle[],
    mode: 'street' | 'chase'
  ): void {
    const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
    const rad = trainBearingDeg * DEG2RAD;
    const fx = Math.sin(rad);
    const fy = Math.cos(rad);
    const rx = fy;
    const ry = -fx;

    const basePitch = mode === 'street' ? 72 : 62;
    const camDistM = mode === 'street' ? 140 : 185;
    const eyeAltM = Math.max(36, camDistM * Math.cos(basePitch * DEG2RAD));
    const lookAheadM = mode === 'street' ? 45 + Math.min(35, speedMps * 1.4) : 40;

    // Sample a clean corridor from camera eye behind the train -> train -> 45 m ahead
    // (3 parallel lanes: center, left -16 m, right +16 m)
    const blockingSet = new Set<string | number>();
    let maxBlockingHeight = 0;
    let underTrain = false;
    let hasCorridorBlocker = false;

    for (const b of obstacles) {
      // Quick train-under-building test
      if (pointInObstacle(tx, ty, b, 6)) {
        underTrain = true;
        maxBlockingHeight = Math.max(maxBlockingHeight, b.heightM);
        if (b.featureId !== undefined) blockingSet.add(b.featureId);
        continue;
      }

      // Check sightline samples from behind camera eye (-camDistM) to ahead (+lookAheadM)
      let hitsCorridor = false;
      for (let dist = -camDistM; dist <= lookAheadM; dist += 22) {
        const progress = (dist + camDistM) / (camDistM + lookAheadM);
        // Sightline height descends from camera eyeAltM down toward track level (12 m)
        const rayHeight =
          dist <= 0
            ? eyeAltM * (1 - progress * 0.85)
            : 14;

        // Only consider buildings tall enough to obstruct the ray (or sitting right on top of the route ahead)
        if (b.heightM < rayHeight - 4 && dist < -18) continue;

        const cx = tx + fx * dist;
        const cy = ty + fy * dist;
        const halfCorridorW = dist < 0 ? 22 : 16;

        if (
          pointInObstacle(cx, cy, b, 8) ||
          pointInObstacle(cx - rx * halfCorridorW, cy - ry * halfCorridorW, b, 4) ||
          pointInObstacle(cx + rx * halfCorridorW, cy + ry * halfCorridorW, b, 4)
        ) {
          hitsCorridor = true;
          maxBlockingHeight = Math.max(maxBlockingHeight, b.heightM);
          break;
        }
      }

      if (hitsCorridor) {
        hasCorridorBlocker = true;
        if (b.featureId !== undefined) {
          blockingSet.add(b.featureId);
        }
      }
    }

    this.blockingIds = Array.from(blockingSet);
    this.trainUnderBuilding = underTrain;
    this.xrayActive =
      this.blockingIds.length > 0 || underTrain || hasCorridorBlocker;

    // Adaptive Z-axis ONLY (up/down altitude via pitch & zoom) — ZERO sideways shift!
    if (maxBlockingHeight > 35 || underTrain) {
      const severity = Math.min(1, Math.max(0, (maxBlockingHeight - 25) / 140));
      this.targetPitchLiftDeg = (underTrain ? 4.5 : 2.0) + severity * 7.5;
      this.targetZoomOut = (underTrain ? 0.25 : 0.1) + severity * 0.55;
    } else {
      this.targetPitchLiftDeg = 0;
      this.targetZoomOut = 0;
    }
  }

  /** Advance butter-smooth 60 FPS behind-train camera state */
  step(
    trainLng: number,
    trainLat: number,
    trainBearingDeg: number,
    speedMps: number,
    mode: 'street' | 'chase' | 'isometric',
    dt: number
  ): CameraDirectorOutput {
    if (mode === 'isometric') {
      this.targetPitchLiftDeg = 0;
      this.targetZoomOut = 0;
      this.blockingIds = [];
      this.xrayActive = false;
    }

    // Smooth vertical Z-axis breathing (never sudden!)
    const zAlpha = 1 - Math.exp(-1.1 * dt);
    this.smoothPitchLiftDeg +=
      (this.targetPitchLiftDeg - this.smoothPitchLiftDeg) * zAlpha;
    this.smoothZoomOut += (this.targetZoomOut - this.smoothZoomOut) * zAlpha;

    const desiredBearing =
      mode === 'isometric' ? -24 : ((trainBearingDeg % 360) + 360) % 360;

    // Pitch 72 deg in Street mode: low street-canyon feel with ZERO grazing-angle ground shimmer!
    const basePitch = mode === 'street' ? 72 : mode === 'chase' ? 61 : 53;
    const desiredPitch = Math.max(50, basePitch - this.smoothPitchLiftDeg);

    const baseZoom =
      mode === 'street'
        ? 17.2 - Math.min(0.35, (speedMps / 22) * 0.35)
        : mode === 'chase'
        ? 16.3 - Math.min(0.45, (speedMps / 22) * 0.45)
        : 15.7;
    const desiredZoom = baseZoom - this.smoothZoomOut;

    // Look cleanly ahead along the train's travel path (ZERO lateral sideways shift)
    const leadMeters =
      mode === 'street'
        ? 50 + Math.min(42, speedMps * 1.8)
        : mode === 'chase'
        ? 42 + Math.min(40, speedMps * 1.8)
        : 0;

    const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
    const tRad = desiredBearing * DEG2RAD;
    const [desiredLng, desiredLat] = localXYToLngLat(
      tx + Math.sin(tRad) * leadMeters,
      ty + Math.cos(tRad) * leadMeters
    );

    if (!this.initialized) {
      this.smoothLng = desiredLng;
      this.smoothLat = desiredLat;
      this.smoothBearing = desiredBearing;
      this.smoothPitch = desiredPitch;
      this.smoothZoom = desiredZoom;
      this.initialized = true;
    } else {
      // Silky critically-damped tracking (eliminates ground judder completely!)
      const posAlpha = 1 - Math.exp(-7.5 * dt);
      const rotAlpha = 1 - Math.exp(-2.6 * dt);
      this.smoothLng += (desiredLng - this.smoothLng) * posAlpha;
      this.smoothLat += (desiredLat - this.smoothLat) * posAlpha;
      const rawDeltaBearing = wrapAngleDeg(desiredBearing - this.smoothBearing) * rotAlpha;
      const maxStepDeg = 32 * dt;
      const clampedDelta = Math.max(-maxStepDeg, Math.min(maxStepDeg, rawDeltaBearing));
      this.smoothBearing = (this.smoothBearing + clampedDelta + 360) % 360;
      this.smoothPitch += (desiredPitch - this.smoothPitch) * zAlpha;
      this.smoothZoom += (desiredZoom - this.smoothZoom) * zAlpha;
    }

    return {
      targetLng: this.smoothLng,
      targetLat: this.smoothLat,
      bearingDeg: this.smoothBearing,
      pitchDeg: this.smoothPitch,
      zoom: this.smoothZoom,
      blockingBuildingIds: this.blockingIds,
      trainUnderBuilding: this.trainUnderBuilding,
      xrayActive: this.xrayActive,
    };
  }
}
