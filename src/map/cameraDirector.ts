import {
  lngLatToLocalXY,
  localXYToLngLat,
  vectorToBearingDeg,
  wrapAngleDeg,
} from '../track/spline';

export interface BuildingObstacle {
  featureId?: string | number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  heightM: number;
  ring: [number, number][];
}

export interface RoadSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Lower penalty = wider/better arterial road for clean sightlines */
  classPenaltyM: number;
}

export interface CameraDirectorOutput {
  targetLng: number;
  targetLat: number;
  bearingDeg: number;
  pitchDeg: number;
  zoom: number;
  blockingBuildingIds: (string | number)[];
  trainUnderBuilding: boolean;
  xrayActive: boolean;
  roadLocked: boolean;
}

const DEG2RAD = Math.PI / 180;

const ROAD_CLASS_PENALTY: Record<string, number> = {
  primary: 0,
  secondary: 2,
  trunk: 3,
  tertiary: 4,
  minor: 7,
  motorway: 10,
  service: 14,
};

/**
 * Exact MapLibre GL JS WebGL camera-to-eye geometry at Singapore latitude (~1.35N).
 * MapLibre default vertical FOV is 2*atan(1/3) (~36.87 deg), giving cameraToCenter = 1.5 * H px.
 */
export function computeMapLibreEyeGeom(
  zoom: number,
  pitchDeg: number,
  viewportHeightPx = 720
): { horizDistM: number; eyeAltM: number } {
  const clampedH = Math.max(480, Math.min(1080, viewportHeightPx));
  const mpp = 78250 / Math.pow(2, zoom);
  const camDistM = 1.5 * clampedH * mpp;
  const pitchRad = pitchDeg * DEG2RAD;
  return {
    horizDistM: camDistM * Math.sin(pitchRad),
    eyeAltM: Math.max(12, camDistM * Math.cos(pitchRad)),
  };
}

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

/** Extract surface drivable road segments near the train from MapLibre `transportation` vector layer */
export function extractRoadSegmentsFromFeatures(
  features: Array<{
    geometry?: GeoJSON.Geometry | null;
    properties?: Record<string, unknown> | null;
  }>,
  trainLng: number,
  trainLat: number,
  maxRadiusM = 290
): RoadSegment[] {
  const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
  const maxR2 = maxRadiusM * maxRadiusM;
  const segments: RoadSegment[] = [];

  const pushLine = (coords: GeoJSON.Position[], classPenaltyM: number) => {
    if (coords.length < 2) return;
    let [px, py] = lngLatToLocalXY(coords[0][0], coords[0][1]);
    for (let i = 1; i < coords.length; i++) {
      const [cx, cy] = lngLatToLocalXY(coords[i][0], coords[i][1]);
      const mx = (px + cx) * 0.5;
      const my = (py + cy) * 0.5;
      const dx = mx - tx;
      const dy = my - ty;
      if (dx * dx + dy * dy <= maxR2 && Math.hypot(cx - px, cy - py) >= 2) {
        segments.push({ ax: px, ay: py, bx: cx, by: cy, classPenaltyM });
      }
      px = cx;
      py = cy;
    }
  };

  for (const f of features) {
    if (!f.geometry || !f.properties) continue;
    // Skip underground road tunnels (OpenMapTiles v3 uses `brunnel: 'tunnel'`)
    if (
      f.properties.brunnel === 'tunnel' ||
      f.properties.tunnel === 1 ||
      f.properties.tunnel === true
    ) {
      continue;
    }
    const cls = String(f.properties.class || '');
    if (!(cls in ROAD_CLASS_PENALTY)) continue;
    const penalty = ROAD_CLASS_PENALTY[cls];

    if (f.geometry.type === 'LineString') {
      pushLine(f.geometry.coordinates, penalty);
    } else if (f.geometry.type === 'MultiLineString') {
      for (const line of f.geometry.coordinates) {
        pushLine(line, penalty);
      }
    }
  }

  return segments;
}

/** Extract local-meter BuildingObstacle list (preserving vector tile feature.id) */
export function extractObstaclesFromFeatures(
  features: Array<{
    id?: string | number;
    geometry?: GeoJSON.Geometry | null;
    properties?: Record<string, unknown> | null;
  }>,
  trainLng: number,
  trainLat: number,
  maxRadiusM = 240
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

/** Closest point on line segment AB to point P */
function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): [number, number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy + 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return [cx, cy, Math.hypot(px - cx, py - cy)];
}

/**
 * Super-Low Street-Level Road-Hugging Camera Director.
 *
 * Key insight: roads are already the building-free corridors across Singapore!
 * - Places the virtual camera eye super low right above the nearest open surface
 *   road behind the train (`pitch ~80.5 deg`, `zoom ~17.9`), while keeping the
 *   camera continuously pointed at the MRT train ahead!
 * - Smooths the lateral road-offset vector gently (with continuity hysteresis)
 *   so the camera glides along streets effortlessly without jumping.
 * - Any building still sitting between the road camera and an underground MRT
 *   train (e.g. under a mall) is flagged translucent (`blockingBuildingIds`),
 *   paired with subtle Z-axis-only (up/down) altitude breathing.
 */
export class BuildingAvoidingCameraDirector {
  // Smooth lateral/longitudinal offset of camera eye relative to ideal behind-train eye
  private targetEyeLatOffsetM = 0;
  private smoothEyeLatOffsetM = 0;

  private targetPitchLiftDeg = 0;
  private smoothPitchLiftDeg = 0;

  private targetZoomOut = 0;
  private smoothZoomOut = 0;

  private blockingIds: (string | number)[] = [];
  private trainUnderBuilding = false;
  private xrayActive = false;
  private roadLocked = false;

  private smoothLng = 0;
  private smoothLat = 0;
  private smoothBearing = 0;
  private smoothPitch = 81.2;
  private smoothZoom = 18.65;
  private initialized = false;

  reset(lng?: number, lat?: number, bearingDeg?: number): void {
    this.targetEyeLatOffsetM = 0;
    this.smoothEyeLatOffsetM = 0;
    this.targetPitchLiftDeg = 0;
    this.smoothPitchLiftDeg = 0;
    this.targetZoomOut = 0;
    this.smoothZoomOut = 0;
    this.blockingIds = [];
    this.trainUnderBuilding = false;
    this.xrayActive = false;
    this.roadLocked = false;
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
   * Find the nearest open surface road behind the train for the camera eye,
   * detect any building still blocking the road-eye -> train sightline (to turn
   * translucent), and compute gentle Z-axis altitude lift if needed.
   */
  evaluateObstacles(
    trainLng: number,
    trainLat: number,
    trainBearingDeg: number,
    speedMps: number,
    obstacles: BuildingObstacle[],
    mode: 'street' | 'chase',
    roads: RoadSegment[] = [],
    viewportHeightPx = 720
  ): void {
    const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
    const rad = trainBearingDeg * DEG2RAD;
    const fx = Math.sin(rad);
    const fy = Math.cos(rad);
    const rx = fy; // Right unit vector relative to train forward
    const ry = -fx;

    const basePitch = mode === 'street' ? 81.2 : 63;
    const baseZoom =
      mode === 'street'
        ? 18.65 - Math.min(0.24, (speedMps / 22) * 0.24)
        : 16.4 - Math.min(0.42, (speedMps / 22) * 0.42);
    const { horizDistM, eyeAltM } = computeMapLibreEyeGeom(
      baseZoom,
      basePitch,
      viewportHeightPx
    );

    const lookAheadM = mode === 'street' ? 28 + Math.min(22, speedMps * 1.0) : 42;
    const aimX = tx + fx * lookAheadM;
    const aimY = ty + fy * lookAheadM;

    // Exact WebGL camera eye location directly behind aim at distance `horizDistM`
    const idealEyeX = aimX - fx * horizDistM;
    const idealEyeY = aimY - fy * horizDistM;

    // 1. Snap camera eye onto the nearest open surface road behind the train!
    // Because MapLibre puts its camera eye at distance `horizDistM` behind `aim`,
    // finding the road right at `idealEye` places the actual 3D camera down inside the road corridor!
    let bestRoadLatOffset = 0;
    let foundRoad = false;
    if (mode === 'street' && roads.length > 0) {
      let bestScore = Infinity;
      const midCorridorX = aimX - fx * (horizDistM * 0.55);
      const midCorridorY = aimY - fy * (horizDistM * 0.55);

      for (const seg of roads) {
        const [cx, cy, distToIdeal] = closestPointOnSegment(
          idealEyeX,
          idealEyeY,
          seg.ax,
          seg.ay,
          seg.bx,
          seg.by
        );
        if (distToIdeal > 90) continue;

        // Decompose candidate road point relative to train
        const relX = cx - tx;
        const relY = cy - ty;
        const relFwd = relX * fx + relY * fy;
        const relRight = relX * rx + relY * ry;

        // Must remain clearly behind the train and within +-68 m laterally
        if (relFwd > -35 || Math.abs(relRight) > 68) continue;

        // Also reward roads aligned with the mid-corridor between eye and train
        const [, , distToMid] = closestPointOnSegment(
          midCorridorX,
          midCorridorY,
          seg.ax,
          seg.ay,
          seg.bx,
          seg.by
        );

        // Continuity bonus ensures the camera glides down ONE road smoothly without jitter
        const continuityCost = Math.abs(relRight - this.targetEyeLatOffsetM) * 0.48;
        const score =
          distToIdeal +
          Math.min(40, distToMid * 0.18) +
          seg.classPenaltyM +
          continuityCost;

        if (score < bestScore) {
          bestScore = score;
          bestRoadLatOffset = relRight;
          foundRoad = true;
        }
      }
    }

    this.roadLocked = foundRoad;
    this.targetEyeLatOffsetM = foundRoad
      ? Math.max(-64, Math.min(64, bestRoadLatOffset))
      : 0;

    // Actual smoothed WebGL camera eye position (hugging the nearest open street!)
    const eyeX = idealEyeX + rx * this.smoothEyeLatOffsetM;
    const eyeY = idealEyeY + ry * this.smoothEyeLatOffsetM;

    // 2. Identify any buildings sitting directly along the road-eye -> train sightline
    const blockingSet = new Set<string | number>();
    let maxBlockingHeight = 0;
    let underTrain = false;
    let hasCorridorBlocker = false;

    const rayDx = aimX - eyeX;
    const rayDy = aimY - eyeY;
    const rayLen = Math.hypot(rayDx, rayDy) || 1;
    const uRayX = rayDx / rayLen;
    const uRayY = rayDy / rayLen;
    const uRayRightX = uRayY;
    const uRayRightY = -uRayX;

    for (const b of obstacles) {
      if (pointInObstacle(tx, ty, b, 6)) {
        underTrain = true;
        maxBlockingHeight = Math.max(maxBlockingHeight, b.heightM);
        if (b.featureId !== undefined) blockingSet.add(b.featureId);
        continue;
      }

      let hitsCorridor = false;
      for (let dist = 12; dist <= rayLen; dist += 18) {
        const frac = dist / rayLen;
        const rayHeight = eyeAltM * (1 - frac * 0.72) + 8 * frac;
        if (b.heightM < rayHeight - 3 && frac < 0.72) continue;

        const sx = eyeX + uRayX * dist;
        const sy = eyeY + uRayY * dist;
        const halfW = frac < 0.6 ? 18 : 14;

        if (
          pointInObstacle(sx, sy, b, 6) ||
          pointInObstacle(sx - uRayRightX * halfW, sy - uRayRightY * halfW, b, 3) ||
          pointInObstacle(sx + uRayRightX * halfW, sy + uRayRightY * halfW, b, 3)
        ) {
          hitsCorridor = true;
          maxBlockingHeight = Math.max(maxBlockingHeight, b.heightM);
          break;
        }
      }

      if (hitsCorridor) {
        hasCorridorBlocker = true;
        if (b.featureId !== undefined) blockingSet.add(b.featureId);
      }
    }

    this.blockingIds = Array.from(blockingSet);
    this.trainUnderBuilding = underTrain;
    this.xrayActive =
      this.blockingIds.length > 0 || underTrain || hasCorridorBlocker;

    // 3. Gentle Z-axis-only (up/down) lift ONLY when boxed in without a clear open road
    if (!foundRoad && (maxBlockingHeight > 38 || underTrain)) {
      const severity = Math.min(1, Math.max(0, (maxBlockingHeight - 25) / 140));
      this.targetPitchLiftDeg = (underTrain ? 4.2 : 2.0) + severity * 5.8;
      this.targetZoomOut = (underTrain ? 0.24 : 0.1) + severity * 0.42;
    } else if (underTrain) {
      this.targetPitchLiftDeg = 2.6;
      this.targetZoomOut = 0.16;
    } else {
      this.targetPitchLiftDeg = 0;
      this.targetZoomOut = 0;
    }
  }

  /** Advance butter-smooth 60 FPS low street-level road-hugging camera */
  step(
    trainLng: number,
    trainLat: number,
    trainBearingDeg: number,
    speedMps: number,
    mode: 'street' | 'chase' | 'isometric',
    dt: number,
    viewportHeightPx = 720
  ): CameraDirectorOutput {
    if (mode === 'isometric') {
      this.targetEyeLatOffsetM = 0;
      this.targetPitchLiftDeg = 0;
      this.targetZoomOut = 0;
      this.blockingIds = [];
      this.xrayActive = false;
      this.roadLocked = false;
    }

    // Smooth road-hugging glide & gentle Z-axis breathing
    const roadAlpha = 1 - Math.exp(-1.5 * dt);
    const zAlpha = 1 - Math.exp(-1.1 * dt);
    this.smoothEyeLatOffsetM +=
      (this.targetEyeLatOffsetM - this.smoothEyeLatOffsetM) * roadAlpha;
    this.smoothPitchLiftDeg +=
      (this.targetPitchLiftDeg - this.smoothPitchLiftDeg) * zAlpha;
    this.smoothZoomOut += (this.targetZoomOut - this.smoothZoomOut) * zAlpha;

    const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
    const trainRad = trainBearingDeg * DEG2RAD;
    const fx = Math.sin(trainRad);
    const fy = Math.cos(trainRad);
    const rx = fy;
    const ry = -fx;

    // Super-low street-level road canyon view (pitch ~81.2 deg, zoom ~18.65, eye ~30m off tarmac!)
    const basePitch = mode === 'street' ? 81.2 : mode === 'chase' ? 63 : 53;
    const desiredPitch = Math.max(50, basePitch - this.smoothPitchLiftDeg);

    const baseZoom =
      mode === 'street'
        ? 18.65 - Math.min(0.24, (speedMps / 22) * 0.24)
        : mode === 'chase'
        ? 16.4 - Math.min(0.42, (speedMps / 22) * 0.42)
        : 15.7;
    const desiredZoom = baseZoom - this.smoothZoomOut;

    let desiredBearing =
      mode === 'isometric' ? -24 : ((trainBearingDeg % 360) + 360) % 360;
    let desiredX = tx;
    let desiredY = ty;

    if (mode === 'street') {
      // Exact MapLibre eye-to-center distance so the ACTUAL WebGL camera sits right on the road,
      // pointing straight down the street at the MRT train ahead!
      const { horizDistM } = computeMapLibreEyeGeom(
        desiredZoom,
        desiredPitch,
        viewportHeightPx
      );
      const lookAheadM = 28 + Math.min(22, speedMps * 1.0);
      const aimX = tx + fx * lookAheadM;
      const aimY = ty + fy * lookAheadM;

      const eyeX = aimX - fx * horizDistM + rx * this.smoothEyeLatOffsetM;
      const eyeY = aimY - fy * horizDistM + ry * this.smoothEyeLatOffsetM;

      desiredBearing = vectorToBearingDeg(aimX - eyeX, aimY - eyeY);
      desiredX = aimX;
      desiredY = aimY;
    } else if (mode === 'chase') {
      const leadM = 42 + Math.min(36, speedMps * 1.6);
      desiredX = tx + fx * leadM;
      desiredY = ty + fy * leadM;
    }

    const [desiredLng, desiredLat] = localXYToLngLat(desiredX, desiredY);

    if (!this.initialized) {
      this.smoothLng = desiredLng;
      this.smoothLat = desiredLat;
      this.smoothBearing = desiredBearing;
      this.smoothPitch = desiredPitch;
      this.smoothZoom = desiredZoom;
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-7.5 * dt);
      const rotAlpha = 1 - Math.exp(-2.8 * dt);
      this.smoothLng += (desiredLng - this.smoothLng) * posAlpha;
      this.smoothLat += (desiredLat - this.smoothLat) * posAlpha;
      const rawDeltaBearing = wrapAngleDeg(desiredBearing - this.smoothBearing) * rotAlpha;
      const maxStepDeg = 34 * dt;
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
      roadLocked: this.roadLocked,
    };
  }
}
