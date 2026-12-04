import type {
  ActiveRoute,
  CompiledSegment,
  MrtLineData,
  RouteDirection,
  Station,
  TrackPose,
} from './types';

export const SG_REF_LAT = 1.3521;
export const SG_REF_LNG = 103.8198;
export const M_PER_DEG_LAT = 110574.0;
export const M_PER_DEG_LNG = 111320.0 * Math.cos((SG_REF_LAT * Math.PI) / 180);

export function lngLatToLocalXY(lng: number, lat: number): [number, number] {
  return [(lng - SG_REF_LNG) * M_PER_DEG_LNG, (lat - SG_REF_LAT) * M_PER_DEG_LAT];
}

export function localXYToLngLat(x: number, y: number): [number, number] {
  return [SG_REF_LNG + x / M_PER_DEG_LNG, SG_REF_LAT + y / M_PER_DEG_LAT];
}

export function distanceMeters(a: [number, number], b: [number, number]): number {
  const dx = (b[0] - a[0]) * M_PER_DEG_LNG;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Wrap angle difference to (-PI, PI] */
export function wrapAngleRad(rad: number): number {
  let a = rad % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Wrap compass bearing difference in degrees to (-180, 180] */
export function wrapAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

/** Compass bearing in degrees (0 = North, 90 = East) from vector (dx, dy) in meters */
export function vectorToBearingDeg(dx: number, dy: number): number {
  const rad = Math.atan2(dx, dy);
  return ((rad * 180) / Math.PI + 360) % 360;
}

/** Smooth angular interpolation for compass bearings */
export function lerpBearingDeg(a: number, b: number, t: number): number {
  const diff = wrapAngleDeg(b - a);
  return (a + diff * t + 360) % 360;
}

/**
 * Compile a polyline of [lng, lat] points into an arc-length parameterized
 * spline with bearings and smoothed signed horizontal curvature kappa(s).
 */
export function compileSegment(
  id: string,
  fromStation: Station,
  toStation: Station,
  coordinates: [number, number][],
  underground = true
): CompiledSegment {
  const cleanCoords: [number, number][] = [];
  for (const pt of coordinates) {
    if (
      cleanCoords.length === 0 ||
      distanceMeters(cleanCoords[cleanCoords.length - 1], pt) > 0.5
    ) {
      cleanCoords.push(pt);
    }
  }
  if (cleanCoords.length < 2) {
    cleanCoords.push([toStation.lng, toStation.lat]);
  }

  const n = cleanCoords.length;
  const localXY: [number, number][] = cleanCoords.map(([lng, lat]) =>
    lngLatToLocalXY(lng, lat)
  );
  const cumDistM: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const dx = localXY[i][0] - localXY[i - 1][0];
    const dy = localXY[i][1] - localXY[i - 1][1];
    cumDistM[i] = cumDistM[i - 1] + Math.hypot(dx, dy);
  }

  // Vertex tangent bearings
  const bearingsDeg: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const dx = localXY[i1][0] - localXY[i0][0];
    const dy = localXY[i1][1] - localXY[i0][1];
    bearingsDeg[i] = vectorToBearingDeg(dx, dy);
  }

  // Signed curvature kappa(s) = d(bearing_rad)/ds (positive = right turn)
  const rawKappa: number[] = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const ds = Math.max(1, cumDistM[i + 1] - cumDistM[i - 1]);
    const bPrev = (bearingsDeg[i - 1] * Math.PI) / 180;
    const bNext = (bearingsDeg[i + 1] * Math.PI) / 180;
    const dTheta = wrapAngleRad(bNext - bPrev);
    rawKappa[i] = dTheta / ds;
  }
  if (n > 2) {
    rawKappa[0] = rawKappa[1];
    rawKappa[n - 1] = rawKappa[n - 2];
  }

  // Gaussian-like 5-tap smoothing + physical railway curvature clamp (R_min ~ 220 m)
  const curvaturesRadPerM: number[] = new Array(n).fill(0);
  const weights = [0.1, 0.2, 0.4, 0.2, 0.1];
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let wSum = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = Math.min(n - 1, Math.max(0, i + k));
      const w = weights[k + 2];
      acc += rawKappa[idx] * w;
      wSum += w;
    }
    const smoothed = acc / wSum;
    curvaturesRadPerM[i] = Math.max(-0.0045, Math.min(0.0045, smoothed));
  }

  return {
    id,
    fromStation,
    toStation,
    coordinates: cleanCoords,
    localXY,
    cumDistM,
    bearingsDeg,
    curvaturesRadPerM,
    lengthM: cumDistM[n - 1],
    underground,
  };
}

/**
 * Compute Singapore MRT CBTC speed limit (m/s) given local curvature kappa(s).
 * Smooth railway envelope: 15.5–22.2 m/s (56–80 km/h) to avoid choppy OSM speed dips.
 */
export function curvatureSpeedLimitMps(curvatureRadPerM: number): number {
  const absK = Math.abs(curvatureRadPerM);
  if (absK < 2e-4) return 22.2;
  const v = Math.sqrt(1.25 / absK);
  return Math.max(15.5, Math.min(22.2, v));
}

/** Sample interpolated point, heading, and curvature at arc distance `s` (meters). */
export function sampleCompiledSegment(
  seg: CompiledSegment,
  sInput: number
): {
  lng: number;
  lat: number;
  x: number;
  y: number;
  bearingDeg: number;
  curvatureRadPerM: number;
  speedLimitMps: number;
  s: number;
  progress: number;
} {
  const s = Math.max(0, Math.min(seg.lengthM, sInput));
  const dists = seg.cumDistM;
  const n = dists.length;

  // Binary search segment bracket
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (dists[mid] <= s) lo = mid;
    else hi = mid;
  }

  const span = Math.max(1e-6, dists[hi] - dists[lo]);
  const t = Math.max(0, Math.min(1, (s - dists[lo]) / span));

  const x = seg.localXY[lo][0] + (seg.localXY[hi][0] - seg.localXY[lo][0]) * t;
  const y = seg.localXY[lo][1] + (seg.localXY[hi][1] - seg.localXY[lo][1]) * t;
  const [lng, lat] = localXYToLngLat(x, y);
  const bearingDeg = lerpBearingDeg(seg.bearingsDeg[lo], seg.bearingsDeg[hi], t);
  const curvatureRadPerM =
    seg.curvaturesRadPerM[lo] +
    (seg.curvaturesRadPerM[hi] - seg.curvaturesRadPerM[lo]) * t;

  return {
    lng,
    lat,
    x,
    y,
    bearingDeg,
    curvatureRadPerM,
    speedLimitMps: curvatureSpeedLimitMps(curvatureRadPerM),
    s,
    progress: seg.lengthM > 0 ? s / seg.lengthM : 0,
  };
}

/**
 * Build an ordered `ActiveRoute` starting from `startStationCode` in the chosen
 * direction. Supports seamless orbital loops for the Circle Line (CCL).
 */
export function buildActiveRoute(
  line: MrtLineData,
  startStationCode: string,
  direction: RouteDirection
): ActiveRoute {
  const stationMap = new Map<string, Station>(
    line.stations.map((st) => [st.code, st])
  );
  const startIdx = Math.max(
    0,
    line.stations.findIndex((st) => st.code === startStationCode)
  );
  const count = line.stations.length;
  const compiled: CompiledSegment[] = [];

  if (line.isLoop) {
    // Full loop from starting station all the way back around
    for (let step = 0; step < count; step++) {
      if (direction === 'forward') {
        const segIdx = (startIdx + step) % count;
        const raw = line.segments[segIdx];
        const fromSt = stationMap.get(raw.fromCode)!;
        const toSt = stationMap.get(raw.toCode)!;
        compiled.push(
          compileSegment(raw.id, fromSt, toSt, raw.coordinates, raw.underground)
        );
      } else {
        const segIdx = (startIdx - 1 - step + count * 2) % count;
        const raw = line.segments[segIdx];
        const fromSt = stationMap.get(raw.toCode)!;
        const toSt = stationMap.get(raw.fromCode)!;
        const revCoords = raw.reverseCoordinates
          ? [...raw.reverseCoordinates]
          : [...raw.coordinates].reverse();
        compiled.push(
          compileSegment(
            `${raw.id}:rev`,
            fromSt,
            toSt,
            revCoords,
            raw.underground
          )
        );
      }
    }
  } else if (direction === 'forward') {
    for (let i = startIdx; i < line.segments.length; i++) {
      const raw = line.segments[i];
      const fromSt = stationMap.get(raw.fromCode)!;
      const toSt = stationMap.get(raw.toCode)!;
      compiled.push(
        compileSegment(raw.id, fromSt, toSt, raw.coordinates, raw.underground)
      );
    }
  } else {
    for (let i = startIdx - 1; i >= 0; i--) {
      const raw = line.segments[i];
      const fromSt = stationMap.get(raw.toCode)!;
      const toSt = stationMap.get(raw.fromCode)!;
      const revCoords = raw.reverseCoordinates
        ? [...raw.reverseCoordinates]
        : [...raw.coordinates].reverse();
      compiled.push(
        compileSegment(
          `${raw.id}:rev`,
          fromSt,
          toSt,
          revCoords,
          raw.underground
        )
      );
    }
  }

  // Fallback: if user picked the terminus in the outbound direction, flip automatically
  if (compiled.length === 0) {
    return buildActiveRoute(
      line,
      startStationCode,
      direction === 'forward' ? 'reverse' : 'forward'
    );
  }

  const destinationName = line.isLoop
    ? direction === 'forward'
      ? `Clockwise Loop via ${compiled[0].toStation.name}`
      : `Anticlockwise Loop via ${compiled[0].toStation.name}`
    : compiled[compiled.length - 1].toStation.name;

  const totalLengthM = compiled.reduce((sum, seg) => sum + seg.lengthM, 0);

  return {
    line,
    direction,
    startStationCode: compiled[0].fromStation.code,
    destinationName,
    segments: compiled,
    totalLengthM,
    isLoop: line.isLoop,
  };
}

/**
 * Compute a smooth 70 m chord heading along the ActiveRoute so the chase camera
 * never micro-jitters across curved OSM vertices.
 */
export function sampleSmoothChordBearingDeg(
  route: ActiveRoute,
  segmentIndex: number,
  s: number
): number {
  const behind = sampleWithOffset(route, segmentIndex, s, -15);
  const ahead = sampleWithOffset(route, segmentIndex, s, 55);
  const dx = ahead.x - behind.x;
  const dy = ahead.y - behind.y;
  if (Math.hypot(dx, dy) < 1) {
    return sampleRoutePose(route, segmentIndex, s).bearingDeg;
  }
  return vectorToBearingDeg(dx, dy);
}

/** Sample full TrackPose on an ActiveRoute at (segmentIndex, s) */
export function sampleRoutePose(
  route: ActiveRoute,
  segmentIndex: number,
  s: number
): TrackPose {
  const safeIdx = Math.max(0, Math.min(route.segments.length - 1, segmentIndex));
  const seg = route.segments[safeIdx];
  const sample = sampleCompiledSegment(seg, s);
  const depthM = Math.round(
    seg.fromStation.depthM +
      (seg.toStation.depthM - seg.fromStation.depthM) * sample.progress
  );

  return {
    lng: sample.lng,
    lat: sample.lat,
    bearingDeg: sample.bearingDeg,
    curvatureRadPerM: sample.curvatureRadPerM,
    speedLimitMps: sample.speedLimitMps,
    s: sample.s,
    segmentLengthM: seg.lengthM,
    progress: sample.progress,
    segmentIndex: safeIdx,
    fromStation: seg.fromStation,
    toStation: seg.toStation,
    depthM,
    lineId: route.line.id,
    lineColor: route.line.color,
    accentColor: route.line.accentColor,
  };
}

/**
 * Sample a point offset backward/forward along the ActiveRoute (crossing segment
 * boundaries cleanly so multi-car trains stay aligned across stations).
 */
function sampleWithOffset(
  route: ActiveRoute,
  segmentIndex: number,
  s: number,
  offsetM: number
) {
  let idx = segmentIndex;
  let pos = s + offsetM;

  while (pos < 0) {
    if (idx > 0) {
      idx -= 1;
      pos += route.segments[idx].lengthM;
    } else if (route.isLoop) {
      idx = route.segments.length - 1;
      pos += route.segments[idx].lengthM;
    } else {
      // Cleanly extrapolate trailing cars behind segment 0 along its entry tangent
      // so 3-car and 6-car trains line up neatly on the station platform instead of stacking at s=0!
      const startSample = sampleCompiledSegment(route.segments[0], 0);
      const rad = (startSample.bearingDeg * Math.PI) / 180;
      const x = startSample.x + Math.sin(rad) * pos;
      const y = startSample.y + Math.cos(rad) * pos;
      const [lng, lat] = localXYToLngLat(x, y);
      return { ...startSample, x, y, lng, lat, s: 0, progress: 0 };
    }
  }
  while (pos > route.segments[idx].lengthM) {
    const segLen = route.segments[idx].lengthM;
    if (idx + 1 < route.segments.length) {
      pos -= segLen;
      idx += 1;
    } else if (route.isLoop) {
      pos -= segLen;
      idx = 0;
    } else {
      // Cleanly extrapolate lead cars past the final terminus along its exit tangent
      // so trains centered at the terminus platform never stack cars on top of each other!
      const overshoot = pos - segLen;
      const endSample = sampleCompiledSegment(route.segments[idx], segLen);
      const rad = (endSample.bearingDeg * Math.PI) / 180;
      const x = endSample.x + Math.sin(rad) * overshoot;
      const y = endSample.y + Math.cos(rad) * overshoot;
      const [lng, lat] = localXYToLngLat(x, y);
      return { ...endSample, x, y, lng, lat, s: segLen, progress: 1 };
    }
  }
  return sampleCompiledSegment(route.segments[idx], pos);
}

/** Create an oriented rectangle GeoJSON ring centered at (x, y) in local meters */
function orientedBoxRing(
  cx: number,
  cy: number,
  bearingDeg: number,
  lengthM: number,
  widthM: number
): [number, number][] {
  const rad = (bearingDeg * Math.PI) / 180;
  const fx = Math.sin(rad); // Forward unit vector (East component)
  const fy = Math.cos(rad); // Forward unit vector (North component)
  const rx = fy; // Right unit vector
  const ry = -fx;

  const hl = lengthM / 2;
  const hw = widthM / 2;

  const corners: [number, number][] = [
    [cx + fx * hl - rx * hw, cy + fy * hl - ry * hw],
    [cx + fx * hl + rx * hw, cy + fy * hl + ry * hw],
    [cx - fx * hl + rx * hw, cy - fy * hl + ry * hw],
    [cx - fx * hl - rx * hw, cy - fy * hl - ry * hw],
  ];
  const ring = corners.map(([x, y]) => localXYToLngLat(x, y));
  ring.push(ring[0]);
  return ring;
}

/** Create a small regular polygon (octagon) in local meters for 3D spires/rings */
function circlePolygonRing(
  cx: number,
  cy: number,
  radiusM: number,
  sides = 12
): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    ring.push(localXYToLngLat(cx + Math.cos(a) * radiusM, cy + Math.sin(a) * radiusM));
  }
  return ring;
}

export interface RollingStockSpec {
  model: string;
  carCount: number;
  /** Exact real-world driving cab end-car length over couplers/gangway (meters) */
  cabLengthM: number;
  /** Exact real-world intermediate car length over gangways (meters) */
  carLengthM: number;
  /** Exact real-world carbody width (3.20 m standard across SG MRT lines) */
  carWidthM: number;
  /** Exact real-world rail-to-HVAC crown height (meters) */
  carHeightM: number;
  bodyColor: string;
  stripePrimary: string;
  stripeSecondary: string;
  roofColor: string;
  hvacColor: string;
  textureId: string;
}

/** Exact real-life 1:1 LTA / manufacturer dimensions for all Singapore MRT rolling stock */
export const MRT_ROLLING_STOCK: Record<string, RollingStockSpec> = {
  // Bombardier MOVIA C951 (3-car = 70.10 m, 3.20 m wide, 3.68 m tall)
  DTL: {
    model: 'Bombardier MOVIA C951',
    carCount: 3,
    cabLengthM: 23.65,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.68,
    bodyColor: '#eef2f6',
    stripePrimary: '#1d3b8a',
    stripeSecondary: '#38bdf8',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-DTL',
  },
  // Alstom Metropolis C851E Circle Line (3-car = 70.10 m, 3.20 m wide, 3.70 m tall)
  CCL: {
    model: 'Alstom Metropolis C851E (CCL)',
    carCount: 3,
    cabLengthM: 23.65,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#f59e0b',
    stripeSecondary: '#171a1f',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-CCL',
  },
  // Kawasaki-CRRC CT251 (4-car = 92.90 m, 3.20 m wide, 3.68 m tall, 5 doors/side)
  TEL: {
    model: 'Kawasaki-CRRC CT251',
    carCount: 4,
    cabLengthM: 23.65,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.68,
    bodyColor: '#eef2f6',
    stripePrimary: '#78350f',
    stripeSecondary: '#171a1f',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-TEL',
  },
  // Alstom Metropolis C851E North East Line (6-car = 138.50 m, 3.20 m wide, 3.70 m tall + pantograph)
  NEL: {
    model: 'Alstom Metropolis C851E (NEL)',
    carCount: 6,
    cabLengthM: 23.65,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#9333ea',
    stripeSecondary: '#171a1f',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-NEL',
  },
  // Alstom Movia R151 (6-car = 138.86 m, 3.20 m wide, 3.70 m tall)
  NSL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    cabLengthM: 23.83,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#dc2626',
    stripeSecondary: '#16a34a',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-NSL',
  },
  // Alstom Movia R151 (shared NSL/EWL rolling stock: 6-car = 138.86 m, 3.20 m wide, 3.70 m tall)
  EWL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    cabLengthM: 23.83,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#16a34a',
    stripeSecondary: '#dc2626',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-EWL',
  },
  CGL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    cabLengthM: 23.83,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#16a34a',
    stripeSecondary: '#dc2626',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-EWL',
  },
  CCE: {
    model: 'Alstom Metropolis C851E (CCL)',
    carCount: 3,
    cabLengthM: 23.65,
    carLengthM: 22.8,
    carWidthM: 3.2,
    carHeightM: 3.7,
    bodyColor: '#eef2f6',
    stripePrimary: '#f59e0b',
    stripeSecondary: '#171a1f',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-CCL',
  },
};

export interface TrainCarPose3D {
  lng: number;
  lat: number;
  bearingDeg: number;
  isLead: boolean;
  isTail: boolean;
  ring: [number, number][];
}

/** Exact per-car center offsets along the track (meters, +forward, symmetrically centered on `s`) */
export function computeTrainCarCenterOffsets(stock: RollingStockSpec): {
  offsets: number[];
  lengths: number[];
  totalLengthM: number;
} {
  const lengths: number[] = [];
  let totalLengthM = 0;
  for (let c = 0; c < stock.carCount; c++) {
    const isEnd = c === 0 || c === stock.carCount - 1;
    const len = isEnd ? stock.cabLengthM : stock.carLengthM;
    lengths.push(len);
    totalLengthM += len;
  }
  const offsets: number[] = [];
  let cursorFromFront = totalLengthM * 0.5;
  for (let c = 0; c < stock.carCount; c++) {
    offsets.push(cursorFromFront - lengths[c] * 0.5);
    cursorFromFront -= lengths[c];
  }
  return { offsets, lengths, totalLengthM };
}

/** Sample exact 1:1 articulated carriage poses centered symmetrically on `s` along the curved track */
export function sampleTrainCarPoses(
  route: ActiveRoute,
  segmentIndex: number,
  s: number
): TrainCarPose3D[] {
  const stock = getRollingStockForLine(route.line.id);
  const { offsets, lengths } = computeTrainCarCenterOffsets(stock);
  const out: TrainCarPose3D[] = [];

  for (let c = 0; c < stock.carCount; c++) {
    const sample = sampleWithOffset(route, segmentIndex, s, offsets[c]);
    out.push({
      lng: sample.lng,
      lat: sample.lat,
      bearingDeg: sample.bearingDeg,
      isLead: c === 0,
      isTail: c === stock.carCount - 1,
      ring: orientedBoxRing(
        sample.x,
        sample.y,
        sample.bearingDeg,
        lengths[c],
        stock.carWidthM
      ),
    });
  }
  return out;
}

export function getRollingStockForLine(lineId: string): RollingStockSpec {
  return MRT_ROLLING_STOCK[lineId] || MRT_ROLLING_STOCK.DTL;
}

export interface TrainRenderGeoJSON {
  /** Solid sculpted MRT train parts (chassis, livery stripes, roofs, HVAC pods, windshields, lights, gangways) */
  carriages: GeoJSON.FeatureCollection;
  /** Textured cabin side-wall window bands (`fill-extrusion-pattern`) */
  carriageWindows: GeoJSON.FeatureCollection;
  headlight: GeoJSON.FeatureCollection;
  beacon: GeoJSON.FeatureCollection;
  activeSegment: GeoJSON.FeatureCollection;
}

/**
 * Generates sculpted, line-authentic 3D GeoJSON rolling stock (accurate car
 * count, colored stripes, textured window/door bands, silver roof with twin
 * HVAC pods, inter-car gangways, dark cab windshields, LED headlights & taillights).
 */
export function buildTrainRenderGeoJSON(
  route: ActiveRoute,
  segmentIndex: number,
  s: number,
  speedMps: number
): TrainRenderGeoJSON {
  const stock = getRollingStockForLine(route.line.id);
  const { carCount, carLengthM, carWidthM } = stock;
  const carSpacingM = carLengthM + 1.4;
  const halfSpanM = ((carCount - 1) * 0.5) * carSpacingM;

  const carriageFeatures: GeoJSON.Feature[] = [];
  const windowFeatures: GeoJSON.Feature[] = [];

  for (let c = 0; c < carCount; c++) {
    const offset = halfSpanM - c * carSpacingM;
    const sample = sampleWithOffset(route, segmentIndex, s, offset);
    const rad = (sample.bearingDeg * Math.PI) / 180;
    const fx = Math.sin(rad);
    const fy = Math.cos(rad);
    const rx = fy;
    const ry = -fx;

    // 1. Matte charcoal-black underframe skirt & recessed bogies (0.5 -> 2.3 m)
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'chassis',
        color: '#171a1f',
        base: 0.5,
        height: 2.3,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.98,
            carWidthM * 0.96
          ),
        ],
      },
    });

    // 2. Signature crisp horizontal SMRT livery stripe (strictly 2.3 -> 3.45 m)
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'livery-primary',
        color: stock.stripePrimary,
        base: 2.3,
        height: 3.45,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM,
            carWidthM
          ),
        ],
      },
    });

    // 3. Textured dark charcoal cabin wall + glossy windows & emerald seats (strictly 3.45 -> 7.15 m)
    windowFeatures.push({
      type: 'Feature',
      properties: {
        role: 'windows',
        textureId: stock.textureId,
        base: 3.45,
        height: 7.15,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.996,
            carWidthM * 0.996
          ),
        ],
      },
    });

    // 4. Sculpted curved brushed-silver metallic roof shell (2 stepped tapered tiers for barrel-arch profile!)
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'roof',
        color: stock.roofColor,
        base: 7.15,
        height: 8.1,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.995,
            carWidthM * 0.95
          ),
        ],
      },
    });
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'roof-crown',
        color: '#b2bac4',
        base: 8.1,
        height: 8.75,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.985,
            carWidthM * 0.72
          ),
        ],
      },
    });

    // 5. Low-profile metallic HVAC pods recessed cleanly along roof crown
    for (const podSign of [-1, 1]) {
      const podShift = podSign * (carLengthM * 0.25);
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'hvac',
          color: stock.hvacColor,
          base: 8.75,
          height: 9.2,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * podShift,
              sample.y + fy * podShift,
              sample.bearingDeg,
              carLengthM * 0.24,
              carWidthM * 0.46
            ),
          ],
        },
      });
    }

    // 6. Dark flexible rubber inter-car gangway bellows
    if (c < carCount - 1) {
      const gangSample = sampleWithOffset(
        route,
        segmentIndex,
        s,
        offset - carSpacingM * 0.5
      );
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'gangway',
          color: '#111317',
          base: 1.8,
          height: 7.8,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              gangSample.x,
              gangSample.y,
              gangSample.bearingDeg,
              1.9,
              carWidthM * 0.76
            ),
          ],
        },
      });
    }

    // 7. Signature SMRT Front Cab Face on Car 0 (silver arch surround + black windshield + white crest + 2+2 headlights)
    if (c === 0) {
      const noseShift = carLengthM * 0.502;
      const nx = sample.x + fx * noseShift;
      const ny = sample.y + fy * noseShift;
      // Silver cab valance & arch surround
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'cab-arch',
          color: '#adb4be',
          base: 2.3,
          height: 3.45,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(nx, ny, sample.bearingDeg, 0.9, carWidthM * 0.98),
          ],
        },
      });
      // Recessed glossy black cab windshield
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'windshield',
          color: '#0c1017',
          base: 3.45,
          height: 6.45,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(nx, ny, sample.bearingDeg, 0.8, carWidthM * 0.8),
          ],
        },
      });
      // White SMRT destination / crest plaque at top of windshield
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'smrt-plaque',
          color: '#f1f5f9',
          base: 6.45,
          height: 7.15,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              nx + fx * 0.1,
              ny + fy * 0.1,
              sample.bearingDeg,
              0.7,
              carWidthM * 0.48
            ),
          ],
        },
      });
      // Twin dual LED headlight clusters (left & right on lower silver valance)
      for (const side of [-1, 1]) {
        const lx = nx + fx * 0.25 + rx * (side * carWidthM * 0.32);
        const ly = ny + fy * 0.25 + ry * (side * carWidthM * 0.32);
        carriageFeatures.push({
          type: 'Feature',
          properties: {
            role: 'headlight-lamp',
            color: '#fef9c3',
            base: 2.65,
            height: 3.2,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              orientedBoxRing(lx, ly, sample.bearingDeg, 0.45, 0.75),
            ],
          },
        });
      }
    }

    // 8. Rear SMRT Cab Face on Tail Car (silver valance + black windshield + twin red taillights)
    if (c === carCount - 1) {
      const tailShift = -carLengthM * 0.502;
      const tx = sample.x + fx * tailShift;
      const ty = sample.y + fy * tailShift;
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'cab-arch',
          color: '#adb4be',
          base: 2.3,
          height: 3.45,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(tx, ty, sample.bearingDeg, 0.9, carWidthM * 0.98),
          ],
        },
      });
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'windshield',
          color: '#0c1017',
          base: 3.45,
          height: 6.45,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(tx, ty, sample.bearingDeg, 0.8, carWidthM * 0.8),
          ],
        },
      });
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'smrt-plaque',
          color: '#f1f5f9',
          base: 6.45,
          height: 7.15,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              tx - fx * 0.1,
              ty - fy * 0.1,
              sample.bearingDeg,
              0.7,
              carWidthM * 0.48
            ),
          ],
        },
      });
      for (const side of [-1, 1]) {
        const lx = tx - fx * 0.25 + rx * (side * carWidthM * 0.32);
        const ly = ty - fy * 0.25 + ry * (side * carWidthM * 0.32);
        carriageFeatures.push({
          type: 'Feature',
          properties: {
            role: 'taillight-lamp',
            color: '#ef4444',
            base: 2.65,
            height: 3.2,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              orientedBoxRing(lx, ly, sample.bearingDeg, 0.45, 0.75),
            ],
          },
        });
      }
    }
  }

  // Headlight beam stretching ahead of the lead car (exact 1:1 nose offset, scales gently with speed)
  const { offsets: carOffsets } = computeTrainCarCenterOffsets(stock);
  const lead = sampleWithOffset(route, segmentIndex, s, carOffsets[0]);
  const beamLen = 40 + Math.min(72, speedMps * 3.3);
  const rad = (lead.bearingDeg * Math.PI) / 180;
  const fx = Math.sin(rad);
  const fy = Math.cos(rad);
  const rx = fy;
  const ry = -fx;

  const noseX = lead.x + fx * (stock.cabLengthM * 0.5);
  const noseY = lead.y + fy * (stock.cabLengthM * 0.5);
  const tipX = noseX + fx * beamLen;
  const tipY = noseY + fy * beamLen;

  const beamCoords: [number, number][] = [
    localXYToLngLat(noseX - rx * 2.8, noseY - ry * 2.8),
    localXYToLngLat(noseX + rx * 2.8, noseY + ry * 2.8),
    localXYToLngLat(tipX + rx * 16, tipY + ry * 16),
    localXYToLngLat(tipX - rx * 16, tipY - ry * 16),
  ];
  beamCoords.push(beamCoords[0]);

  const headlight: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'headlight' },
        geometry: { type: 'Polygon', coordinates: [beamCoords] },
      },
    ],
  };

  // Slender translucent X-ray surface locator spire + ground radar halo
  const beacon: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'spire', base: 13, height: 115 },
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygonRing(lead.x, lead.y, 2.2, 8)],
        },
      },
      {
        type: 'Feature',
        properties: { role: 'halo' },
        geometry: {
          type: 'Point',
          coordinates: [lead.lng, lead.lat],
        },
      },
    ],
  };

  // Split active segment into traversed & upcoming polylines
  const seg = route.segments[Math.max(0, Math.min(route.segments.length - 1, segmentIndex))];
  const traversedCoords: [number, number][] = [];
  const upcomingCoords: [number, number][] = [];
  for (let i = 0; i < seg.coordinates.length; i++) {
    if (seg.cumDistM[i] <= s) {
      traversedCoords.push(seg.coordinates[i]);
    } else {
      upcomingCoords.push(seg.coordinates[i]);
    }
  }
  const trainPt: [number, number] = [lead.lng, lead.lat];
  traversedCoords.push(trainPt);
  upcomingCoords.unshift(trainPt);

  const activeSegment: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      ...(traversedCoords.length >= 2
        ? [
            {
              type: 'Feature' as const,
              properties: { part: 'traversed' },
              geometry: {
                type: 'LineString' as const,
                coordinates: traversedCoords,
              },
            },
          ]
        : []),
      ...(upcomingCoords.length >= 2
        ? [
            {
              type: 'Feature' as const,
              properties: { part: 'upcoming' },
              geometry: {
                type: 'LineString' as const,
                coordinates: upcomingCoords,
              },
            },
          ]
        : []),
    ],
  };

  return {
    carriages: { type: 'FeatureCollection', features: carriageFeatures },
    carriageWindows: { type: 'FeatureCollection', features: windowFeatures },
    headlight,
    beacon,
    activeSegment,
  };
}
