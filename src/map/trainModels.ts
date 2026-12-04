/** Shared mapping from every Singapore MRT line to the user's personalized Blender `.glb` models */
export function getBlenderModelFilesForLine(lineId: string): {
  cab: string;
  mid: string;
} {
  switch (lineId) {
    case 'DTL':
      return { cab: 'mrt-c951-cab-v4.glb', mid: 'mrt-c951-mid-v4.glb' };
    case 'CCL':
    case 'CCE':
      return { cab: 'mrt-c851e-ccl-cab-v4.glb', mid: 'mrt-c851e-ccl-mid-v4.glb' };
    case 'NEL':
      return { cab: 'mrt-c851e-nel-cab-v4.glb', mid: 'mrt-c851e-nel-mid-v4.glb' };
    case 'TEL':
      return { cab: 'mrt-t251-cab-v4.glb', mid: 'mrt-t251-mid-v4.glb' };
    case 'NSL':
    case 'EWL':
    case 'CGL':
    default:
      return { cab: 'mrt-r151-cab-v4.glb', mid: 'mrt-r151-mid-v4.glb' };
  }
}

/** Return clean absolute `.glb` URL (NO query string — Google Model3DElement checks `.glb` suffix!) */
export function getAbsoluteModelUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return new URL(`${base}models/${fileName}`, window.location.href).href;
}

/**
 * Compute Google Maps `Model3DElement` heading (degrees CW from North).
 *
 * Our Blender `.glb` exports (`export_yup=False`, rotated -90° around Z) place
 * the sculpted front cab nose + headlights at `-Y` and the flat rubber gangway
 * coupling at `+Y` — matching MapLibre Mercator (`-Y = North`).
 * Google `Model3DElement` uses ENU (`+Y = North` at `heading = 0`), so offset
 * by +180° to point BOTH lead & tail cab noses outward and gangways inward!
 */
export function computeGoogle3DCarHeading(
  bearingDeg: number,
  isTail: boolean
): number {
  const norm = ((bearingDeg % 360) + 360) % 360;
  return isTail ? norm : (norm + 180) % 360;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Compute steady `RELATIVE_TO_GROUND` altitude (meters) for Google Maps 3D
 * trains and track polylines:
 *  - Smoothly ramps elevated viaducts (9.8 m) <-> underground AR overlay (2.8 m)
 *    across elevated/underground portals (NS16-NS17, EW10-EW11, EW17-EW18, CG1-CG2)
 *    instead of snapping 7 m in one frame.
 *  - Accounts for Singapore's iconic Bukit Batok Hill 136 m cut-and-cover tunnel
 *    on `NSL:NS2-NS3` (OSM ways 20062434 / 233926999, lat 1.35157..1.35271):
 *    lowers the train smoothly onto the at-grade ballasted portal tracks (0.3 m)
 *    and recesses it level beneath the hillock DTM (-19.7 m relative to crest)
 *    so carriages drive cleanly INTO the concrete tunnel instead of flying over
 *    the hilltop trees!
 */
export function computeGoogle3DRailAltitudeM(
  lineId: string,
  lat: number,
  lng: number,
  depthM: number,
  kind: 'train' | 'track' = 'train'
): number {
  const trackOffset = kind === 'track' ? -0.4 : 0;

  // Exact OSM Bukit Batok Hill cut-and-cover tunnel between NS2 Bukit Batok & NS3 Bukit Gombak
  if (
    lineId === 'NSL' &&
    lng >= 103.7495 &&
    lng <= 103.7535 &&
    lat >= 1.35065 &&
    lat <= 1.35345
  ) {
    const VIADUCT_ALT = 9.8;
    const PORTAL_RAIL_ALT = 0.3;
    const HILL_BURIAL_DEPTH = 20.0;

    let alt: number;
    if (lat < 1.35130) {
      // South viaduct abutment -> open at-grade approach cut (lat 1.35065 -> 1.35130)
      const t = smoothstep(1.35065, 1.35130, lat);
      alt = VIADUCT_ALT * (1 - t) + PORTAL_RAIL_ALT * t;
    } else if (lat <= 1.35157) {
      // Flat ballasted twin tracks entering south concrete portal mouth
      alt = PORTAL_RAIL_ALT;
    } else if (lat < 1.35271) {
      // Inside 136 m cut-and-cover hill tunnel (OSM way/20062434 & way/233926999)
      const u = (lat - 1.35157) / (1.35271 - 1.35157);
      const enter = smoothstep(0, 0.16, u);
      const exit = 1 - smoothstep(0.84, 1, u);
      const inHill = Math.min(enter, exit);
      alt = PORTAL_RAIL_ALT - HILL_BURIAL_DEPTH * inHill;
    } else if (lat <= 1.35286) {
      // Flat ballasted twin tracks exiting north concrete portal mouth
      alt = PORTAL_RAIL_ALT;
    } else {
      // North open cut -> Bukit Gombak elevated viaduct (lat 1.35286 -> 1.35345)
      const t = smoothstep(1.35286, 1.35345, lat);
      alt = PORTAL_RAIL_ALT * (1 - t) + VIADUCT_ALT * t;
    }
    return alt + trackOffset;
  }

  // Smooth transition across elevated <-> underground station portals
  const undergroundBlend = smoothstep(0, 6, Math.max(0, depthM));
  const baseAlt = 9.8 * (1 - undergroundBlend) + 2.8 * undergroundBlend;
  return baseAlt + trackOffset;
}
