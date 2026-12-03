import zonesRaw from '../data/sg-zoning.json';
import { distanceMeters } from '../track/spline';

export type SgZoneType =
  | 'cbd-financial'
  | 'orchard-civic'
  | 'heritage-conservation'
  | 'hdb-heartland'
  | 'condo-greenbelt'
  | 'tech-business';

export interface SgDistrictZone {
  id: string;
  name: string;
  zoneType: SgZoneType;
  lng: number;
  lat: number;
  radiusM: number;
  badgeColor: string;
}

const SG_ZONES = zonesRaw as SgDistrictZone[];

const DEFAULT_ZONE: SgDistrictZone = {
  id: 'sg-urban-mixed',
  name: 'Singapore Urban Corridor',
  zoneType: 'hdb-heartland',
  lng: 103.8198,
  lat: 1.3521,
  radiusM: 25000,
  badgeColor: '#059669',
};

/**
 * Resolve the authentic URA-inspired Singapore district zone for any coordinate
 * along the underground MRT network (O(N) < 0.01 ms, 100% offline).
 *
 * Uses normalized radius scoring (distance / radius) so tight heritage enclaves
 * like Chinatown or Little India win cleanly inside broader surrounding districts.
 */
export function resolveSingaporeZone(lng: number, lat: number): SgDistrictZone {
  let best: SgDistrictZone | null = null;
  let bestScore = Infinity;

  for (const z of SG_ZONES) {
    const d = distanceMeters([lng, lat], [z.lng, z.lat]);
    if (d <= z.radiusM) {
      const normalized = d / z.radiusM;
      if (normalized < bestScore) {
        bestScore = normalized;
        best = z;
      }
    }
  }

  if (best) return best;

  // Fallback to closest zone if slightly outside radius bounds
  let nearest = DEFAULT_ZONE;
  let nearestDist = Infinity;
  for (const z of SG_ZONES) {
    const d = distanceMeters([lng, lat], [z.lng, z.lat]);
    if (d < nearestDist) {
      nearestDist = d;
      nearest = z;
    }
  }
  return nearest;
}

export function getAllSingaporeZones(): SgDistrictZone[] {
  return SG_ZONES;
}
