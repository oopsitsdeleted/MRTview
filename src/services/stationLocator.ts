import { distanceMeters } from '../track/spline';
import type { MrtNetworkData } from '../track/types';

export interface StationLineOption {
  lineId: string;
  shortName: string;
  lineName: string;
  color: string;
  stationCode: string;
  forwardLabel: string;
  reverseLabel: string;
}

export interface NearbyStationGroup {
  name: string;
  lng: number;
  lat: number;
  distanceM: number;
  lines: StationLineOption[];
}

export interface AveragedLocationFix {
  lng: number;
  lat: number;
  accuracyM: number;
  sampleCount: number;
  reportedSpeedMps: number | null;
}

export interface StationLockoutCheck {
  lockedOut: boolean;
  reason: 'none' | 'between-stations' | 'moving';
  message: string;
  nearestStation: NearbyStationGroup | null;
}

/**
 * Group all stations across the entire MRT network by physical station name
 * (combining interchanges like Bishan [NSL, CCL] or Marina Bay [NSL, CCL, TEL])
 * and sort by distance from (lng, lat).
 */
export function findNearbyStationGroups(
  network: MrtNetworkData,
  lng: number,
  lat: number,
  limit = 5
): NearbyStationGroup[] {
  const groups = new Map<string, NearbyStationGroup>();

  for (const line of network.lines) {
    const first = line.stations[0];
    const last = line.stations[line.stations.length - 1];
    const forwardLabel = line.isLoop
      ? 'Clockwise Loop'
      : `Towards ${last.name} (${last.code})`;
    const reverseLabel = line.isLoop
      ? 'Anticlockwise Loop'
      : `Towards ${first.name} (${first.code})`;

    for (const st of line.stations) {
      const dist = Math.round(distanceMeters([lng, lat], [st.lng, st.lat]));
      const key = st.name.toLowerCase();
      let grp = groups.get(key);
      if (!grp) {
        grp = {
          name: st.name,
          lng: st.lng,
          lat: st.lat,
          distanceM: dist,
          lines: [],
        };
        groups.set(key, grp);
      } else {
        grp.distanceM = Math.min(grp.distanceM, dist);
      }

      if (!grp.lines.some((l) => l.lineId === line.id)) {
        grp.lines.push({
          lineId: line.id,
          shortName: line.shortName,
          lineName: line.name,
          color: line.color,
          stationCode: st.code,
          forwardLabel,
          reverseLabel,
        });
      }
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, limit);
}

/**
 * Determine whether the user is stopped near an MRT station or currently
 * in-between stations / moving mid-tunnel (lockout check before live tracking).
 */
export function evaluateStationLockout(
  nearby: NearbyStationGroup[],
  fix: AveragedLocationFix
): StationLockoutCheck {
  const nearest = nearby[0] || null;
  if (!nearest) {
    return {
      lockedOut: true,
      reason: 'between-stations',
      message:
        'Could not match a nearby MRT station. Wait until stopped at a station and retry.',
      nearestStation: null,
    };
  }

  if (fix.reportedSpeedMps !== null && fix.reportedSpeedMps > 3.2) {
    return {
      lockedOut: true,
      reason: 'moving',
      message: `Train appears to be moving (${Math.round(
        fix.reportedSpeedMps * 3.6
      )} km/h). Wait until stopped at an MRT station, then tap Retry.`,
      nearestStation: nearest,
    };
  }

  // Allow generous station + underground cell/Wi-Fi accuracy envelope,
  // but lock out clearly mid-tunnel positions (e.g. > 380 m away with good fix)
  const maxAllowedDistM = Math.max(380, Math.min(900, fix.accuracyM * 1.15 + 160));
  if (nearest.distanceM > maxAllowedDistM) {
    return {
      lockedOut: true,
      reason: 'between-stations',
      message: `You appear to be between MRT stations (nearest: ${nearest.name}, ~${nearest.distanceM} m away). Retry once stopped at an MRT station.`,
      nearestStation: nearest,
    };
  }

  return {
    lockedOut: false,
    reason: 'none',
    message: `Detected near ${nearest.name} (~${nearest.distanceM} m, ±${Math.round(
      fix.accuracyM
    )} m from ${fix.sampleCount} sample${fix.sampleCount === 1 ? '' : 's'}).`,
    nearestStation: nearest,
  };
}

/**
 * One-shot inverse-variance weighted location averager.
 * Collects position readings over ~2.5 s (averaging out underground Wi-Fi/cell
 * jitter), then stops watching location completely so zero GPS is used during the ride!
 */
export function sampleAveragedLocationOnce(
  durationMs = 2500
): Promise<AveragedLocationFix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new Error('Geolocation is not supported on this browser.'));
      return;
    }

    const samples: Array<{
      lng: number;
      lat: number;
      accuracy: number;
      speed: number | null;
    }> = [];

    let finished = false;
    let watchId = -1;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (watchId !== -1) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (samples.length === 0) {
        reject(
          new Error(
            'Unable to get a location fix (underground signal may be blocked). Select your station manually once stopped at the platform.'
          )
        );
        return;
      }

      // Inverse-variance weighted average (weight = 1 / accuracy^2)
      let wSum = 0;
      let lngSum = 0;
      let latSum = 0;
      let accSum = 0;
      let maxSpeed: number | null = null;

      for (const s of samples) {
        const effAcc = Math.max(15, s.accuracy);
        const w = 1 / (effAcc * effAcc);
        wSum += w;
        lngSum += s.lng * w;
        latSum += s.lat * w;
        accSum += s.accuracy;
        if (s.speed !== null && Number.isFinite(s.speed)) {
          maxSpeed = maxSpeed === null ? s.speed : Math.max(maxSpeed, s.speed);
        }
      }

      resolve({
        lng: lngSum / wSum,
        lat: latSum / wSum,
        accuracyM: accSum / samples.length,
        sampleCount: samples.length,
        reportedSpeedMps: maxSpeed,
      });
    };

    const timer = window.setTimeout(finish, durationMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        samples.push({
          lng: pos.coords.longitude,
          lat: pos.coords.latitude,
          accuracy: pos.coords.accuracy || 120,
          speed: pos.coords.speed,
        });
        // If we already got 4 crisp fixes, finish early for snappy UX
        if (samples.length >= 4) {
          window.clearTimeout(timer);
          finish();
        }
      },
      (err) => {
        if (samples.length > 0) {
          window.clearTimeout(timer);
          finish();
        } else {
          window.clearTimeout(timer);
          finished = true;
          if (watchId !== -1) navigator.geolocation.clearWatch(watchId);
          reject(new Error(err.message || 'Location permission denied.'));
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 8000,
        timeout: Math.max(5000, durationMs + 2500),
      }
    );
  });
}
