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
        const revCoords = [...raw.coordinates].reverse();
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
      const revCoords = [...raw.coordinates].reverse();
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
    pos -= route.segments[idx].lengthM;
    if (idx + 1 < route.segments.length) {
      idx += 1;
    } else if (route.isLoop) {
      idx = 0;
    } else {
      pos = route.segments[idx].lengthM;
      break;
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
  carLengthM: number;
  carWidthM: number;
  bodyColor: string;
  stripePrimary: string;
  stripeSecondary: string;
  roofColor: string;
  hvacColor: string;
  textureId: string;
}

/** Authentic Singapore MRT rolling stock specs per line */
export const MRT_ROLLING_STOCK: Record<string, RollingStockSpec> = {
  // Bombardier MOVIA C951 (3-car, white/silver + royal blue & cyan stripe)
  DTL: {
    model: 'Bombardier MOVIA C951',
    carCount: 3,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#f1f5f9',
    stripePrimary: '#005ec4',
    stripeSecondary: '#38bdf8',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-DTL',
  },
  // Alstom Metropolis C830C / C851E (3-car, metallic silver + SMRT amber-orange)
  CCL: {
    model: 'Alstom Metropolis C830C',
    carCount: 3,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#eef2f6',
    stripePrimary: '#fa9e0d',
    stripeSecondary: '#ea580c',
    roofColor: '#dde3ea',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-CCL',
  },
  // Kawasaki-CRRC CT251 (4-car, 5-door, brushed silver + LTA brown & gold)
  TEL: {
    model: 'Kawasaki-CRRC CT251',
    carCount: 4,
    carLengthM: 22.5,
    carWidthM: 5.8,
    bodyColor: '#e8edf2',
    stripePrimary: '#9d5b25',
    stripeSecondary: '#f59e0b',
    roofColor: '#dce2e8',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-TEL',
  },
  // Alstom Metropolis C751C / C851E (6-car, pearl white + SBS purple & crimson)
  NEL: {
    model: 'Alstom Metropolis C751C',
    carCount: 6,
    carLengthM: 22.5,
    carWidthM: 5.8,
    bodyColor: '#f8fafc',
    stripePrimary: '#9900aa',
    stripeSecondary: '#e11d48',
    roofColor: '#e2e8f0',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-NEL',
  },
  // Alstom Movia R151 (6-car, white/silver + crimson red & emerald green stripes)
  NSL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#f3f4f6',
    stripePrimary: '#d42e12',
    stripeSecondary: '#009645',
    roofColor: '#e5e7eb',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-NSL',
  },
  // Alstom Movia R151 (6-car, white/silver + emerald green & crimson red stripes)
  EWL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#f3f4f6',
    stripePrimary: '#009645',
    stripeSecondary: '#d42e12',
    roofColor: '#e5e7eb',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-EWL',
  },
  // Changi Airport Branch (EWL Alstom Movia R151)
  CGL: {
    model: 'Alstom Movia R151',
    carCount: 6,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#f3f4f6',
    stripePrimary: '#009645',
    stripeSecondary: '#d42e12',
    roofColor: '#e5e7eb',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-EWL',
  },
  // Circle Line Dhoby Ghaut Branch (Alstom Metropolis C830C)
  CCE: {
    model: 'Alstom Metropolis C830C',
    carCount: 3,
    carLengthM: 22.8,
    carWidthM: 5.8,
    bodyColor: '#eef2f6',
    stripePrimary: '#fa9e0d',
    stripeSecondary: '#ea580c',
    roofColor: '#dde3ea',
    hvacColor: '#cbd5e1',
    textureId: 'train-side-CCL',
  },
};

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
  const carSpacingM = carLengthM + 2.2;

  const carriageFeatures: GeoJSON.Feature[] = [];
  const windowFeatures: GeoJSON.Feature[] = [];

  for (let c = 0; c < carCount; c++) {
    const offset = -c * carSpacingM;
    const sample = sampleWithOffset(route, segmentIndex, s, offset);
    const rad = (sample.bearingDeg * Math.PI) / 180;
    const fx = Math.sin(rad);
    const fy = Math.cos(rad);

    // 1. Dark steel bogie underframe / skirt
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'chassis',
        color: '#1e293b',
        base: 1.0,
        height: 2.8,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.94,
            carWidthM * 0.88
          ),
        ],
      },
    });

    // 2. Primary line-colored lower livery band
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'livery-primary',
        color: stock.stripePrimary,
        base: 2.8,
        height: 4.9,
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

    // 3. Secondary accent livery pinstripe (strictly non-overlapping vertical span!)
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'livery-secondary',
        color: stock.stripeSecondary,
        base: 4.9,
        height: 5.65,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM,
            carWidthM * 1.005
          ),
        ],
      },
    });

    // 4. Textured passenger window & sliding door cabin belt (strictly [5.65, 9.7]!)
    windowFeatures.push({
      type: 'Feature',
      properties: {
        role: 'windows',
        textureId: stock.textureId,
        base: 5.65,
        height: 9.7,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.995,
            carWidthM * 0.995
          ),
        ],
      },
    });

    // 5. Sleek metallic silver/white upper roof shell (strictly [9.7, 11.1]!)
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'roof',
        color: stock.roofColor,
        base: 9.7,
        height: 11.1,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          orientedBoxRing(
            sample.x,
            sample.y,
            sample.bearingDeg,
            carLengthM * 0.99,
            carWidthM * 0.97
          ),
        ],
      },
    });

    // 6. Twin rooftop HVAC air-conditioning pods per carriage
    for (const podSign of [-1, 1]) {
      const podShift = podSign * (carLengthM * 0.25);
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'hvac',
          color: stock.hvacColor,
          base: 11.1,
          height: 12.2,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * podShift,
              sample.y + fy * podShift,
              sample.bearingDeg,
              carLengthM * 0.27,
              carWidthM * 0.62
            ),
          ],
        },
      });
    }

    // 7. Inter-car articulated dark rubber gangway bellows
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
          color: '#334155',
          base: 2.8,
          height: 10.2,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              gangSample.x,
              gangSample.y,
              gangSample.bearingDeg,
              2.6,
              carWidthM * 0.78
            ),
          ],
        },
      });
    }

    // 8. Front driverless cab black windshield + twin LED headlights on Car 0
    if (c === 0) {
      const noseShift = carLengthM * 0.505;
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'windshield',
          color: '#090e1a',
          base: 5.5,
          height: 9.8,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * noseShift,
              sample.y + fy * noseShift,
              sample.bearingDeg,
              1.1,
              carWidthM * 0.86
            ),
          ],
        },
      });
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'headlight-lamp',
          color: '#fef9c3',
          base: 3.5,
          height: 4.8,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * (noseShift + 0.2),
              sample.y + fy * (noseShift + 0.2),
              sample.bearingDeg,
              0.8,
              carWidthM * 0.82
            ),
          ],
        },
      });
    }

    // 9. Rear cab windshield + glowing red LED taillights on tail carriage
    if (c === carCount - 1) {
      const tailShift = -carLengthM * 0.505;
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'windshield',
          color: '#090e1a',
          base: 5.5,
          height: 9.8,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * tailShift,
              sample.y + fy * tailShift,
              sample.bearingDeg,
              1.1,
              carWidthM * 0.86
            ),
          ],
        },
      });
      carriageFeatures.push({
        type: 'Feature',
        properties: {
          role: 'taillight-lamp',
          color: '#ef4444',
          base: 3.5,
          height: 4.8,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedBoxRing(
              sample.x + fx * (tailShift - 0.2),
              sample.y + fy * (tailShift - 0.2),
              sample.bearingDeg,
              0.8,
              carWidthM * 0.82
            ),
          ],
        },
      });
    }
  }

  // Headlight beam stretching ahead of the lead car (scales gently with speed)
  const lead = sampleWithOffset(route, segmentIndex, s, 0);
  const beamLen = 40 + Math.min(72, speedMps * 3.3);
  const rad = (lead.bearingDeg * Math.PI) / 180;
  const fx = Math.sin(rad);
  const fy = Math.cos(rad);
  const rx = fy;
  const ry = -fx;

  const noseX = lead.x + fx * (carLengthM * 0.52);
  const noseY = lead.y + fy * (carLengthM * 0.52);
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
