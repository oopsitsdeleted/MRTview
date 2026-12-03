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

  // Gaussian-like 5-tap smoothing for clean curvature matching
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
    curvaturesRadPerM[i] = acc / wSum;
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
 * Comfortable lateral acceleration ~1.1 m/s^2, capped at 22.2 m/s (80 km/h).
 */
export function curvatureSpeedLimitMps(curvatureRadPerM: number): number {
  const absK = Math.abs(curvatureRadPerM);
  if (absK < 1e-4) return 22.2;
  const v = Math.sqrt(1.15 / absK);
  return Math.max(10.5, Math.min(22.2, v));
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
      pos = 0;
      break;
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

export interface TrainRenderGeoJSON {
  carriages: GeoJSON.FeatureCollection;
  headlight: GeoJSON.FeatureCollection;
  beacon: GeoJSON.FeatureCollection;
  activeSegment: GeoJSON.FeatureCollection;
}

/**
 * Generates live 3D GeoJSON features for the articulated 3-car MRT train,
 * directional tunnel headlight cone, vertical X-ray surface beacon, and
 * active traversed/remaining segment progress lines.
 */
export function buildTrainRenderGeoJSON(
  route: ActiveRoute,
  segmentIndex: number,
  s: number,
  speedMps: number
): TrainRenderGeoJSON {
  const carCount = 3;
  const carLengthM = 24;
  const carWidthM = 6.5; // Slightly widened for dramatic 3D bird's-eye readability
  const carSpacingM = 27;

  const carriageFeatures: GeoJSON.Feature[] = [];
  for (let c = 0; c < carCount; c++) {
    const offset = -c * carSpacingM;
    const sample = sampleWithOffset(route, segmentIndex, s, offset);
    const bodyRing = orientedBoxRing(
      sample.x,
      sample.y,
      sample.bearingDeg,
      carLengthM,
      carWidthM
    );
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: c === 0 ? 'lead' : 'car',
        height: 14,
        base: 2,
      },
      geometry: { type: 'Polygon', coordinates: [bodyRing] },
    });

    // Illuminated roof stripe on each carriage
    const roofRing = orientedBoxRing(
      sample.x,
      sample.y,
      sample.bearingDeg,
      carLengthM * 0.72,
      carWidthM * 0.42
    );
    carriageFeatures.push({
      type: 'Feature',
      properties: {
        role: 'roof',
        height: 17.5,
        base: 14,
      },
      geometry: { type: 'Polygon', coordinates: [roofRing] },
    });
  }

  // Headlight beam stretching ahead of the lead car (scales gently with speed)
  const lead = sampleWithOffset(route, segmentIndex, s, 0);
  const beamLen = 45 + Math.min(75, speedMps * 3.5);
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
    localXYToLngLat(noseX - rx * 3.0, noseY - ry * 3.0),
    localXYToLngLat(noseX + rx * 3.0, noseY + ry * 3.0),
    localXYToLngLat(tipX + rx * 18, tipY + ry * 18),
    localXYToLngLat(tipX - rx * 18, tipY - ry * 18),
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

  // Vertical X-ray surface locator spire + surface radar ring
  const beacon: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'spire', base: 18, height: 145 },
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygonRing(lead.x, lead.y, 3.8, 8)],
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
    headlight,
    beacon,
    activeSegment,
  };
}
