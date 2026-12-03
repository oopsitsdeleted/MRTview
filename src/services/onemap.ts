import landmarksRaw from '../data/sg-landmarks.json';
import { distanceMeters } from '../track/spline';
import type { Landmark } from '../track/types';

const LANDMARKS = landmarksRaw as Landmark[];
const TOKEN_STORAGE_KEY = 'mrtview_onemap_token';

export interface OverheadLandmarkResult {
  name: string;
  category: string;
  tagline: string;
  distanceM: number;
  source: 'offline-sg' | 'onemap-api';
}

export function getStoredOneMapToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredOneMapToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
}

/**
 * Offline-first Singapore overhead landmark matcher.
 * Always works underground with zero network dependency.
 */
export function findOfflineOverheadLandmark(
  lng: number,
  lat: number
): OverheadLandmarkResult {
  let best = LANDMARKS[0];
  let bestDist = Infinity;

  for (const lm of LANDMARKS) {
    const d = distanceMeters([lng, lat], [lm.lng, lm.lat]);
    if (d < bestDist) {
      bestDist = d;
      best = lm;
    }
  }

  return {
    name: best.name,
    category: best.category,
    tagline: best.tagline,
    distanceM: Math.round(bestDist),
    source: 'offline-sg',
  };
}

/**
 * Optional OneMap REST Reverse Geocoder (`/api/public/revgeocode`) with
 * spatial caching & rate throttling, falling back cleanly to offline landmarks
 * whenever no token is set or the train is in a signal dead zone.
 */
export class OverheadLandmarkResolver {
  private lastQueryPt: [number, number] | null = null;
  private lastQueryTimeMs = 0;
  private cachedOneMapResult: OverheadLandmarkResult | null = null;
  private inFlight = false;

  reset(): void {
    this.lastQueryPt = null;
    this.cachedOneMapResult = null;
  }

  resolveSync(lng: number, lat: number): OverheadLandmarkResult {
    const offline = findOfflineOverheadLandmark(lng, lat);
    // Prefer iconic SG landmark if very close (< 280 m), else show cached OneMap street/building if available
    if (offline.distanceM <= 280 || !this.cachedOneMapResult) {
      return offline;
    }
    return this.cachedOneMapResult;
  }

  async refreshIfNeeded(
    lng: number,
    lat: number,
    oneMapToken: string,
    onUpdate: (result: OverheadLandmarkResult) => void
  ): Promise<void> {
    const token = oneMapToken.trim();
    if (!token || this.inFlight) return;

    const now = Date.now();
    if (now - this.lastQueryTimeMs < 5000) return;
    if (
      this.lastQueryPt &&
      distanceMeters(this.lastQueryPt, [lng, lat]) < 120
    ) {
      return;
    }

    this.inFlight = true;
    this.lastQueryTimeMs = now;
    this.lastQueryPt = [lng, lat];

    try {
      const url = `https://www.onemap.gov.sg/api/public/revgeocode?location=${lat.toFixed(
        6
      )},${lng.toFixed(6)}&buffer=80&addressType=All&otherFeatures=N`;
      const res = await fetch(url, {
        headers: { Authorization: token },
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        GeocodeInfo?: Array<{
          BUILDINGNAME?: string;
          ROAD?: string;
          BLOCK?: string;
          POSTALCODE?: string;
        }>;
      };
      const first = json?.GeocodeInfo?.[0];
      if (!first) return;

      const building =
        first.BUILDINGNAME && first.BUILDINGNAME !== 'NIL'
          ? first.BUILDINGNAME
          : '';
      const road =
        first.ROAD && first.ROAD !== 'NIL' ? first.ROAD : '';
      const label = building || road;
      if (!label) return;

      const result: OverheadLandmarkResult = {
        name: toTitleCase(label),
        category: 'OneMap Live',
        tagline:
          building && road
            ? `${toTitleCase(road)}${first.POSTALCODE ? ` · S(${first.POSTALCODE})` : ''}`
            : 'Live OneMap reverse-geocoded surface address',
        distanceM: 0,
        source: 'onemap-api',
      };
      this.cachedOneMapResult = result;
      onUpdate(result);
    } catch {
      // Silently stay on offline landmarks during underground dead spots
    } finally {
      this.inFlight = false;
    }
  }
}

function toTitleCase(str: string): string {
  return str
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
