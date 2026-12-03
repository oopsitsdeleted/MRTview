import { lngLatToLocalXY, localXYToLngLat, wrapAngleDeg } from '../track/spline';

export interface BuildingObstacle {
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
  /** Desired smooth center point to aim camera at */
  targetLng: number;
  targetLat: number;
  /** Desired compass bearing (includes natural building-avoidance side swing!) */
  bearingDeg: number;
  /** Desired pitch (low street-level, lifts gently when boxed in by tall towers) */
  pitchDeg: number;
  /** Desired zoom (pulls back subtly when passing beneath dense CBD complexes) */
  zoom: number;
  /** Current smoothed side orbit offset in degrees (-56..+56) */
  sideOffsetDeg: number;
  /** True when the train is passing directly underneath a building footprint */
  trainUnderBuilding: boolean;
  /** True when the camera actively swung sideways or lifted to avoid a skyscraper */
  avoidingBuilding: boolean;
}

const DEG2RAD = Math.PI / 180;
const CANDIDATE_OFFSETS_DEG = [-58, -42, -26, -12, 0, 12, 26, 42, 58];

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

  // If padded, also accept proximity within padM of the AABB when small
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

  // Quick proximity check to polygon edges for smooth buffer clearance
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

/** Max building height at a local XY point across nearby obstacles */
function maxHeightAtPoint(
  x: number,
  y: number,
  obstacles: BuildingObstacle[],
  padM = 0
): number {
  let maxH = 0;
  for (let i = 0; i < obstacles.length; i++) {
    const b = obstacles[i];
    if (b.heightM <= maxH) continue;
    if (pointInObstacle(x, y, b, padM)) {
      maxH = b.heightM;
    }
  }
  return maxH;
}

/** Extract simplified local-meter BuildingObstacle list from MapLibre vector features */
export function extractObstaclesFromFeatures(
  features: Array<{
    geometry?: GeoJSON.Geometry | null;
    properties?: Record<string, unknown> | null;
  }>,
  trainLng: number,
  trainLat: number,
  maxRadiusM = 280
): BuildingObstacle[] {
  const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
  const maxR2 = maxRadiusM * maxRadiusM;
  const out: BuildingObstacle[] = [];
  const seenKeys = new Set<string>();

  const pushPolygonRing = (coords: GeoJSON.Position[], heightM: number) => {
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

    // Deduplicate across vector tile boundaries by rounded centroid + height
    const dedupeKey = `${Math.round(cx / 4)}:${Math.round(cy / 4)}:${Math.round(heightM)}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    out.push({ minX, maxX, minY, maxY, cx, cy, heightM, ring });
  };

  for (const f of features) {
    if (!f.geometry || !f.properties) continue;
    if (f.properties.hide_3d === true) continue;
    const rawH =
      typeof f.properties.render_height === 'number'
        ? f.properties.render_height
        : typeof f.properties.height === 'number'
        ? f.properties.height
        : 14;
    if (rawH < 8) continue;

    if (f.geometry.type === 'Polygon') {
      pushPolygonRing(f.geometry.coordinates[0], rawH);
    } else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates) {
        if (poly[0]) pushPolygonRing(poly[0], rawH);
      }
    }
  }

  return out;
}

/**
 * Smart Building-Avoiding Cinematic Camera Director.
 *
 * Instead of rigidly trailing dead-behind the MRT (which blindly clips through
 * CBD skyscrapers and shopping malls), this director inspects nearby 3D
 * Singapore buildings in real time:
 * - Evaluates a fan of natural side-orbit angles (-58 deg .. +58 deg)
 * - Detects when the train is passing (or about to pass) underneath a building
 *   and gracefully swings out to the clearest street canyon / open plaza side
 * - Lifts pitch and shifts focus subtly only when boxed in on both sides
 * - Uses strong continuity hysteresis + critically-damped springs so every
 *   dodge feels effortless, intentional, and film-like.
 */
export class BuildingAvoidingCameraDirector {
  private targetOffsetDeg = 0;
  private smoothOffsetDeg = 0;

  private targetPitchLiftDeg = 0;
  private smoothPitchLiftDeg = 0;

  private targetZoomOut = 0;
  private smoothZoomOut = 0;

  private targetLateralShiftM = 0;
  private smoothLateralShiftM = 0;

  private trainUnderBuilding = false;
  private avoidingBuilding = false;
  private preferredSideSign = 1; // Remembers open side (+1 right, -1 left) for natural continuity

  private smoothLng = 0;
  private smoothLat = 0;
  private smoothBearing = 0;
  private smoothPitch = 79;
  private smoothZoom = 17.7;
  private initialized = false;

  reset(lng?: number, lat?: number, bearingDeg?: number): void {
    this.targetOffsetDeg = 0;
    this.smoothOffsetDeg = 0;
    this.targetPitchLiftDeg = 0;
    this.smoothPitchLiftDeg = 0;
    this.targetZoomOut = 0;
    this.smoothZoomOut = 0;
    this.targetLateralShiftM = 0;
    this.smoothLateralShiftM = 0;
    this.trainUnderBuilding = false;
    this.avoidingBuilding = false;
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
   * Re-evaluate the optimal cinematic camera angle against nearby 3D buildings.
   * Call at ~4–6 Hz (or whenever obstacles are refreshed).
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
    const trainRad = trainBearingDeg * DEG2RAD;
    const tfx = Math.sin(trainRad);
    const tfy = Math.cos(trainRad);

    // Check if train is currently under a building or about to dive under one within 40 m
    const heightAtTrain = maxHeightAtPoint(tx, ty, obstacles, 4);
    const heightAhead = maxHeightAtPoint(
      tx + tfx * 38,
      ty + tfy * 38,
      obstacles,
      4
    );
    const underNow = heightAtTrain >= 10;
    const underSoon = heightAhead >= 12;
    this.trainUnderBuilding = underNow;

    const basePitch = mode === 'street' ? 79.5 : 64;
    const camDistM = mode === 'street' ? 145 : 195;
    const baseEyeAltM = Math.max(24, camDistM * Math.cos(basePitch * DEG2RAD));
    const lookLeadM = mode === 'street' ? 58 + Math.min(50, speedMps * 2.0) : 45;

    let bestOffset = this.targetOffsetDeg;
    let bestCost = Infinity;
    let bestOcclusion = 0;

    for (const offsetDeg of CANDIDATE_OFFSETS_DEG) {
      const camBearingRad = (trainBearingDeg + offsetDeg) * DEG2RAD;
      const cfx = Math.sin(camBearingRad);
      const cfy = Math.cos(camBearingRad);

      // Look point ahead along camera sight axis; eye sits camDistM behind look point
      const lookX = tx + tfx * lookLeadM * 0.65;
      const lookY = ty + tfy * lookLeadM * 0.65;
      const eyeX = lookX - cfx * camDistM;
      const eyeY = lookY - cfy * camDistM;

      // 1. Direct camera-eye collision check (strongest penalty: never clip inside a skyscraper!)
      const eyeHeight = maxHeightAtPoint(eyeX, eyeY, obstacles, 14);
      let occlusion = 0;
      if (eyeHeight > baseEyeAltM - 6) {
        occlusion += (eyeHeight - (baseEyeAltM - 6)) * 3.8;
      }

      // 2. Sightline occlusion samples from camera eye -> train focus point
      const sampleFractions = [0.16, 0.32, 0.48, 0.64, 0.80];
      for (const frac of sampleFractions) {
        const sx = eyeX + (tx - eyeX) * frac;
        const sy = eyeY + (ty - eyeY) * frac;
        const rayAlt = baseEyeAltM * (1 - frac) + 12 * frac;
        const bh = maxHeightAtPoint(sx, sy, obstacles, 8);
        if (bh > rayAlt) {
          // Middle of sightline blocks screen the worst
          const midWeight = frac > 0.25 && frac < 0.72 ? 2.4 : 1.4;
          occlusion += (bh - rayAlt) * midWeight;
        }
      }

      // 3. When train goes under a building, actively encourage a natural side-angle view!
      let underBonusPenalty = 0;
      if (underNow || underSoon) {
        const absOff = Math.abs(offsetDeg);
        if (absOff < 20) {
          underBonusPenalty = underNow ? 42 : 24;
        } else if (absOff >= 26 && absOff <= 50) {
          underBonusPenalty = -10; // Sweet spot 3/4 street-side vantage!
        }
      }

      // 4. Gentle center bias when open + strong continuity hysteresis to avoid left-right flip-flopping
      const centerBias = underNow || underSoon ? 0.05 * Math.abs(offsetDeg) : 0.22 * Math.abs(offsetDeg);
      const continuityPenalty =
        0.48 * Math.abs(offsetDeg - this.targetOffsetDeg);
      // Slight tie-breaker toward our already-chosen open side
      const sideBias =
        offsetDeg !== 0 && Math.sign(offsetDeg) === this.preferredSideSign
          ? -3.5
          : 0;

      const totalCost =
        occlusion + underBonusPenalty + centerBias + continuityPenalty + sideBias;

      if (totalCost < bestCost) {
        bestCost = totalCost;
        bestOffset = offsetDeg;
        bestOcclusion = occlusion;
      }
    }

    if (Math.abs(bestOffset) >= 12) {
      this.preferredSideSign = Math.sign(bestOffset);
    }

    this.targetOffsetDeg = bestOffset;

    // If even the clearest angle still has tall foreground towers (dense CBD canyon)
    // or the train is under a wide building, gently breathe altitude & lateral framing!
    const occlusionSeverity = Math.min(1, bestOcclusion / 160);
    const underLift = underNow ? 5.5 : underSoon ? 2.5 : 0;
    this.targetPitchLiftDeg = Math.min(
      12.5,
      underLift + occlusionSeverity * 9.5
    );
    this.targetZoomOut = Math.min(
      0.65,
      (underNow ? 0.28 : underSoon ? 0.12 : 0) + occlusionSeverity * 0.42
    );

    // Subtle lateral frame shift toward the open side when passing underneath a building
    this.targetLateralShiftM =
      underNow || Math.abs(bestOffset) >= 24
        ? Math.sign(bestOffset || this.preferredSideSign) *
          (underNow ? 26 : 14)
        : 0;

    this.avoidingBuilding =
      Math.abs(bestOffset) >= 18 ||
      this.targetPitchLiftDeg >= 3.5 ||
      underNow;
  }

  /** Advance smooth spring-damped camera state at 60 FPS */
  step(
    trainLng: number,
    trainLat: number,
    trainBearingDeg: number,
    speedMps: number,
    mode: 'street' | 'chase' | 'isometric',
    dt: number
  ): CameraDirectorOutput {
    if (mode === 'isometric') {
      this.targetOffsetDeg = 0;
      this.targetPitchLiftDeg = 0;
      this.targetZoomOut = 0;
      this.targetLateralShiftM = 0;
      this.avoidingBuilding = false;
    }

    // Ultra-smooth organic drone-like springs for avoidance offsets
    const avoidAlpha = 1 - Math.exp(-1.15 * dt);
    this.smoothOffsetDeg +=
      (this.targetOffsetDeg - this.smoothOffsetDeg) * avoidAlpha;
    this.smoothPitchLiftDeg +=
      (this.targetPitchLiftDeg - this.smoothPitchLiftDeg) * avoidAlpha;
    this.smoothZoomOut +=
      (this.targetZoomOut - this.smoothZoomOut) * avoidAlpha;
    this.smoothLateralShiftM +=
      (this.targetLateralShiftM - this.smoothLateralShiftM) * avoidAlpha;

    const desiredBearing =
      mode === 'isometric'
        ? -24
        : (trainBearingDeg + this.smoothOffsetDeg + 360) % 360;

    const basePitch =
      mode === 'street' ? 79.5 : mode === 'chase' ? 63.5 : 54;
    const desiredPitch = Math.max(48, basePitch - this.smoothPitchLiftDeg);

    const baseZoom =
      mode === 'street'
        ? 17.85 - Math.min(0.4, (speedMps / 22) * 0.4)
        : mode === 'chase'
        ? 16.45 - Math.min(0.55, (speedMps / 22) * 0.55)
        : 15.75;
    const desiredZoom = baseZoom - this.smoothZoomOut;

    // Look point: smoothly leads forward along track + subtle shift into open side corridor
    const leadMeters =
      mode === 'street'
        ? 62 + Math.min(54, speedMps * 2.2)
        : mode === 'chase'
        ? 48 + Math.min(48, speedMps * 2.2)
        : 0;

    const [tx, ty] = lngLatToLocalXY(trainLng, trainLat);
    const tRad = trainBearingDeg * DEG2RAD;
    const fx = Math.sin(tRad);
    const fy = Math.cos(tRad);
    const rx = fy;
    const ry = -fx;

    const [desiredLng, desiredLat] = localXYToLngLat(
      tx + fx * leadMeters + rx * this.smoothLateralShiftM,
      ty + fy * leadMeters + ry * this.smoothLateralShiftM
    );

    if (!this.initialized) {
      this.smoothLng = desiredLng;
      this.smoothLat = desiredLat;
      this.smoothBearing = desiredBearing;
      this.smoothPitch = desiredPitch;
      this.smoothZoom = desiredZoom;
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-5.4 * dt);
      const rotAlpha = 1 - Math.exp(-2.1 * dt);
      this.smoothLng += (desiredLng - this.smoothLng) * posAlpha;
      this.smoothLat += (desiredLat - this.smoothLat) * posAlpha;
      // Cap maximum camera angular slew rate (36 deg/s) so tight curves & building dodges feel ultra-composed
      const rawDeltaBearing = wrapAngleDeg(desiredBearing - this.smoothBearing) * rotAlpha;
      const maxStepDeg = 36 * dt;
      const clampedDelta = Math.max(-maxStepDeg, Math.min(maxStepDeg, rawDeltaBearing));
      this.smoothBearing = (this.smoothBearing + clampedDelta + 360) % 360;
      this.smoothPitch += (desiredPitch - this.smoothPitch) * rotAlpha;
      this.smoothZoom += (desiredZoom - this.smoothZoom) * rotAlpha;
    }

    return {
      targetLng: this.smoothLng,
      targetLat: this.smoothLat,
      bearingDeg: this.smoothBearing,
      pitchDeg: this.smoothPitch,
      zoom: this.smoothZoom,
      sideOffsetDeg: this.smoothOffsetDeg,
      trainUnderBuilding: this.trainUnderBuilding,
      avoidingBuilding: this.avoidingBuilding,
    };
  }
}
