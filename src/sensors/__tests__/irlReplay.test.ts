import { describe, expect, it } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import { buildActiveRoute, distanceMeters } from '../../track/spline';
import type { MrtNetworkData } from '../../track/types';
import {
  isFirefoxAndroidUserAgent,
  normalizeDeviceMotionRotationRate,
} from '../deviceSensors';
import { OrientationProcessor } from '../orientation';
import { RailFusionEngine } from '../railFilter';
import type { ImuSample } from '../types';

interface NodeFsLike {
  existsSync(path: URL): boolean;
  readFileSync(path: URL, encoding: 'utf8'): string;
}

const NETWORK = networkRaw as MrtNetworkData;
const DEG2RAD = Math.PI / 180;
const IRL_LOG_URL = new URL(
  '../../../mrtview-imu-NSL-NS15-fwd-20261207-085324.json',
  import.meta.url
);

async function loadOptionalIrlLog(): Promise<string | null> {
  try {
    const fsMod = (await import(
      /* @vite-ignore */ 'node:' + 'fs'
    )) as unknown as NodeFsLike;
    if (!fsMod.existsSync(IRL_LOG_URL)) return null;
    return fsMod.readFileSync(IRL_LOG_URL, 'utf8');
  } catch {
    return null;
  }
}

type Vec3 = [number, number, number];

function rotNeg(v: Vec3, wx: number, wy: number, wz: number, dt: number): Vec3 {
  const th = Math.hypot(wx, wy, wz) * dt;
  if (th < 1e-9) return v;
  const kx = (-wx * dt) / th;
  const ky = (-wy * dt) / th;
  const kz = (-wz * dt) / th;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const kxv: Vec3 = [
    ky * v[2] - kz * v[1],
    kz * v[0] - kx * v[2],
    kx * v[1] - ky * v[0],
  ];
  const kdv = kx * v[0] + ky * v[1] + kz * v[2];
  return [
    v[0] * c + kxv[0] * s + kx * kdv * (1 - c),
    v[1] * c + kxv[1] * s + ky * kdv * (1 - c),
    v[2] * c + kxv[2] * s + kz * kdv * (1 - c),
  ];
}

describe('Real-World Smartphone IMU Normalization & Gravity Tracking', () => {
  it('normalizes Firefox Android cyclic-shifted rotationRate vs W3C spec browsers', () => {
    const rot = { alpha: 10, beta: 20, gamma: 30 } as DeviceMotionEventRotationRate;
    const fxAndroidUa =
      'Mozilla/5.0 (Android 17; Mobile; rv:161.0) Gecko/161.0 Firefox/161.0';
    const chromeAndroidUa =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/134.0 Mobile Safari/537.36';
    const safariIosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1';

    expect(isFirefoxAndroidUserAgent(fxAndroidUa)).toBe(true);
    expect(isFirefoxAndroidUserAgent(chromeAndroidUa)).toBe(false);
    expect(isFirefoxAndroidUserAgent(safariIosUa)).toBe(false);

    const fx = normalizeDeviceMotionRotationRate(rot, fxAndroidUa);
    expect(fx.hasGyro).toBe(true);
    expect(fx.gx).toBeCloseTo(10 * DEG2RAD, 6);
    expect(fx.gy).toBeCloseTo(20 * DEG2RAD, 6);
    expect(fx.gz).toBeCloseTo(30 * DEG2RAD, 6);

    const ch = normalizeDeviceMotionRotationRate(rot, chromeAndroidUa);
    expect(ch.hasGyro).toBe(true);
    expect(ch.gx).toBeCloseTo(20 * DEG2RAD, 6);
    expect(ch.gy).toBeCloseTo(30 * DEG2RAD, 6);
    expect(ch.gz).toBeCloseTo(10 * DEG2RAD, 6);
  });

  it('auto-detects cyclic-shifted gyroscope axes online in SO(3) within < 1 second', () => {
    const orient = new OrientationProcessor();
    const dt = 1 / 60;
    let gBody: Vec3 = [0, 6.2, 7.6];
    const gNorm = Math.hypot(...gBody);
    gBody = [
      (gBody[0] / gNorm) * 9.78,
      (gBody[1] / gNorm) * 9.78,
      (gBody[2] / gNorm) * 9.78,
    ];

    for (let i = 0; i < 60; i++) {
      const t = i * dt;
      // True smooth hand tilt motion in body frame (wx, wy, wz)
      const wx = 0.65 * Math.cos(t * 5.0);
      const wy = 0.45 * Math.sin(t * 4.2);
      const wz = 0.35 * Math.sin(t * 3.1);
      gBody = rotNeg(gBody, wx, wy, wz, dt);

      // Feed W3C-mapped Gecko stream where (gx, gy, gz) = (wy, wz, wx)
      orient.process(
        {
          timestampMs: (i + 1) * dt * 1000,
          ax: 0,
          ay: 0,
          az: 0,
          gx: wy,
          gy: wz,
          gz: wx,
          betaDeg: 40,
          gammaDeg: 0,
          rawAx: gBody[0],
          rawAy: gBody[1],
          rawAz: gBody[2],
        },
        dt,
        { isDocked: true, isStationary: true }
      );
    }

    expect(orient.getGyroAxisPermutation()).toBe('gecko_from_w3c');
  });

  it('preserves sustained +1.0 m/s^2 launch and -0.45 m/s^2 braking despite 4.84 s OS gravity droop', () => {
    const orient = new OrientationProcessor();
    const dt = 1 / 55;
    const gTrue = 9.7805;
    const beta = 42 * DEG2RAD;
    // Phone tilted 42 deg up, held sideways_right (train forward = -X)
    let gBody: Vec3 = [0, gTrue * Math.sin(beta), gTrue * Math.cos(beta)];
    let osGrav: Vec3 = [...gBody];
    const tauOs = 4.84;

    let sumLaunchGyro = 0;
    let sumLaunchOs = 0;
    let launchN = 0;
    let sumBrakeGyro = 0;
    let sumBrakeOs = 0;
    let brakeN = 0;

    for (let i = 0; i < Math.round(55 * 62); i++) {
      const t = i * dt;
      // 0..4s docked, 4..20s launch (+1.0), 20..34s cruise (0), 34..60s brake (-0.45)
      const aFwd =
        t >= 4 && t < 20 ? 1.0 : t >= 34 && t < 60 ? -0.45 : 0;
      // Gentle hand tilt wobble throughout the ride
      const wx = 0.08 * Math.sin(t * 0.7);
      const wy = 0.06 * Math.cos(t * 0.5);
      const wz = 0.005;
      gBody = rotNeg(gBody, wx, wy, wz, dt);
      osGrav = rotNeg(osGrav, wx, wy, wz, dt);

      // Train acceleration in level frame is (-aFwd, 0, 0); approximate body X
      const raw: Vec3 = [gBody[0] - aFwd, gBody[1], gBody[2]];
      // Android OS gravity tracker absorbs sustained acceleration with tau = 4.84 s
      const aOs = dt / (tauOs + dt);
      osGrav = [
        osGrav[0] + aOs * (raw[0] - osGrav[0]),
        osGrav[1] + aOs * (raw[1] - osGrav[1]),
        osGrav[2] + aOs * (raw[2] - osGrav[2]),
      ];
      const osLin: Vec3 = [
        raw[0] - osGrav[0],
        raw[1] - osGrav[1],
        raw[2] - osGrav[2],
      ];

      const frame = orient.process(
        {
          timestampMs: (i + 1) * dt * 1000,
          ax: osLin[0],
          ay: osLin[1],
          az: osLin[2],
          gx: wx,
          gy: wy,
          gz: wz,
          betaDeg: 42,
          gammaDeg: 0,
          rawAx: raw[0],
          rawAy: raw[1],
          rawAz: raw[2],
        },
        dt,
        { isDocked: t < 4, isStationary: t < 4 }
      );

      // Measure late-phase launch (12..19s) and sustained braking (44..58s)
      if (t >= 12 && t <= 19) {
        sumLaunchGyro += -frame.hx;
        sumLaunchOs += -frame.osHx;
        launchN++;
      } else if (t >= 44 && t <= 58) {
        sumBrakeGyro += -frame.hx;
        sumBrakeOs += -frame.osHx;
        brakeN++;
      }
    }

    // Android OS linear accel has almost completely drooped to ~0!
    expect(sumLaunchOs / launchN).toBeLessThan(0.22);
    expect(Math.abs(sumBrakeOs / brakeN)).toBeLessThan(0.1);
    // Our midpoint Rodrigues gravity tracker retains almost the full real physical plateau!
    expect(sumLaunchGyro / launchN).toBeGreaterThan(0.8);
    expect(sumBrakeGyro / brakeN).toBeLessThan(-0.34);
  });

  it('recovers cleanly from a mid-tunnel HOLDING stop without deadlocking at 0 km/h and ignores duplicate timestamps', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const route = buildActiveRoute(nsl, 'NS15', 'forward');
    const engine = new RailFusionEngine(route);
    const dt = 1 / 60;
    let tMs = 0;

    const push = (ay: number, stepMs = dt * 1000) => {
      tMs += stepMs;
      return engine.step({
        timestampMs: tMs,
        ax: 0,
        ay,
        az: 0,
        gx: 0,
        gy: 0,
        gz: 0,
        betaDeg: 0,
        gammaDeg: 0,
      });
    };

    // 1. Depart and reach ~8 m/s inside first 25% of segment
    for (let i = 0; i < 60; i++) push(0);
    for (let i = 0; i < 8 * 60; i++) push(1.0);
    const beforeDupS = engine.getSnapshot().s;
    const beforeDupV = engine.getSnapshot().velocityMps;
    // Duplicate timestamps (dt = 0) must NOT double-integrate velocity or distance
    for (let i = 0; i < 10; i++) push(1.0, 0);
    expect(engine.getSnapshot().s).toBe(beforeDupS);
    expect(engine.getSnapshot().velocityMps).toBe(beforeDupV);

    // 2. Brake to a complete mid-tunnel signal stop well before station (s < 30%)
    for (let i = 0; i < 12 * 60; i++) push(-0.85);
    for (let i = 0; i < 3 * 60; i++) push(0);
    const heldSnap = engine.getSnapshot();
    expect(heldSnap.phase).toBe('HOLDING');
    expect(heldSnap.segmentIndex).toBe(0);
    expect(heldSnap.velocityMps).toBe(0);
    const heldS = heldSnap.s;

    // 3. Signal clears — train accelerates again at +0.9 m/s^2! Must leave HOLDING!
    for (let i = 0; i < 6 * 60; i++) push(0.9);
    const resumedSnap = engine.getSnapshot();
    expect(resumedSnap.phase).toBe('LAUNCHING');
    expect(resumedSnap.speedKmh).toBeGreaterThan(15);
    expect(resumedSnap.s).toBeGreaterThan(heldS + 10);
  });

  it(
    'replays the real 9.5-min handheld NSL R151 recording (NS15 -> NS18) end-to-end with zero GPS',
    async () => {
      const rawJson = await loadOptionalIrlLog();
      if (!rawJson) return; // Optional local IRL recording not committed to repo
      const log = JSON.parse(rawJson) as {
        meta: { device?: { userAgent?: string } };
        columns: string[];
        samples: Array<Array<number | null>>;
        gps?: Array<{ tMs: number; lat: number; lng: number; accuracyM: number }>;
      };
      const cols: Record<string, number> = {};
      log.columns.forEach((c, idx) => {
        cols[c] = idx;
      });

      const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
      const route = buildActiveRoute(nsl, 'NS15', 'forward');
      const engine = new RailFusionEngine(route);

      const arrivals: Array<{ tSec: number; segIdx: number }> = [];
      const departures: Array<{ tSec: number; segIdx: number }> = [];
      let prevPhase = 'DOCKED';
      let prevArrivals = 0;
      let lockedAngleDeg = -1;
      let backwardFrames = 0;
      let prevSeg = 0;
      let prevS = 0;

      const trueBrakeWindows: Array<[number, number]> = [
        [101300, 131800],
        [346000, 360600],
        [371700, 399000],
        [531400, 556400],
      ];
      let brakeFrames = 0;
      let totalBrakeFrames = 0;

      // Subsampled 1 Hz trajectory for GPS reference comparison
      const trace: Array<{ tSec: number; totalS: number }> = [];
      let nextTraceMs = 0;

      // Feed with standard W3C mapping (ignoring UA) to verify online SO(3) auto-detection!
      for (const row of log.samples) {
        const tMs = row[cols.tMs];
        const gravAx = row[cols.gravAx];
        const gravAy = row[cols.gravAy];
        const gravAz = row[cols.gravAz];
        const rotAlpha = row[cols.rotAlpha];
        const rotBeta = row[cols.rotBeta];
        const rotGamma = row[cols.rotGamma];
        if (tMs === null || gravAx === null || gravAy === null || gravAz === null) {
          continue;
        }
        const linAx = row[cols.linAx];
        const linAy = row[cols.linAy];
        const linAz = row[cols.linAz];
        const hasLin = linAx !== null && linAy !== null && linAz !== null;

        const sample: ImuSample = {
          timestampMs: tMs,
          ax: hasLin ? linAx : Number.NaN,
          ay: hasLin ? linAy : Number.NaN,
          az: hasLin ? linAz : Number.NaN,
          gx: (rotBeta ?? 0) * DEG2RAD,
          gy: (rotGamma ?? 0) * DEG2RAD,
          gz: (rotAlpha ?? 0) * DEG2RAD,
          betaDeg: row[cols.oriBeta] ?? 0,
          gammaDeg: row[cols.oriGamma] ?? 0,
          rawAx: gravAx,
          rawAy: gravAy,
          rawAz: gravAz,
        };

        const snap = engine.step(sample);
        if (snap.segmentIndex === prevSeg && snap.s < prevS - 1e-4) {
          backwardFrames++;
        }
        prevSeg = snap.segmentIndex;
        prevS = snap.s;

        if (lockedAngleDeg < 0 && snap.axisLock.locked) {
          lockedAngleDeg = snap.axisLock.angleDeg;
        }
        if (prevPhase === 'DOCKED' && snap.phase === 'LAUNCHING') {
          departures.push({ tSec: tMs / 1000, segIdx: snap.segmentIndex });
        }
        if (snap.stationArrivals > prevArrivals) {
          arrivals.push({ tSec: tMs / 1000, segIdx: snap.segmentIndex - 1 });
          prevArrivals = snap.stationArrivals;
        }
        prevPhase = snap.phase;

        for (const [b0, b1] of trueBrakeWindows) {
          if (tMs >= b0 && tMs <= b1) {
            totalBrakeFrames++;
            if (snap.phase === 'BRAKING') brakeFrames++;
          }
        }

        if (tMs >= nextTraceMs) {
          let base = 0;
          for (let k = 0; k < snap.segmentIndex; k++) {
            base += route.segments[k].lengthM;
          }
          trace.push({ tSec: tMs / 1000, totalS: base + snap.s });
          nextTraceMs += 1000;
        }
      }

      // Compute MAE vs accurate GPS reference fixes (<= 100 m accuracy)
      const gpsErrors: number[] = [];
      for (const fix of log.gps ?? []) {
        if (fix.accuracyM > 100) continue;
        const gSeg =
          fix.tMs >= 405000 ? 2 : fix.tMs >= 145000 ? 1 : 0;
        const seg = route.segments[gSeg];
        let bestD = Infinity;
        let bestS = 0;
        for (let i = 0; i < seg.coordinates.length; i++) {
          const d = distanceMeters(
            [fix.lng, fix.lat],
            seg.coordinates[i]
          );
          if (d < bestD) {
            bestD = d;
            bestS = seg.cumDistM[i];
          }
        }
        let base = 0;
        for (let k = 0; k < gSeg; k++) base += route.segments[k].lengthM;
        const trueTotalS = base + bestS;
        const nearest = trace.reduce(
          (best, pt) =>
            Math.abs(pt.tSec - fix.tMs / 1000) <
            Math.abs(best.tSec - fix.tMs / 1000)
              ? pt
              : best,
          trace[0]
        );
        gpsErrors.push(Math.abs(nearest.totalS - trueTotalS));
      }
      const maeM =
        gpsErrors.reduce((sum, e) => sum + e, 0) / Math.max(1, gpsErrors.length);
      const brakeRecall = brakeFrames / Math.max(1, totalBrakeFrames);

      // 1. Train never drives backwards on the 3D track
      expect(backwardFrames).toBe(0);
      // 2. Correctly auto-locks sideways_right seating (~270 deg)
      expect(lockedAngleDeg).toBeGreaterThan(255);
      expect(lockedAngleDeg).toBeLessThan(285);
      // 3. Cleanly detects all 3 departures & all 3 station arrivals (NS16, NS17, NS18)
      expect(departures.length).toBe(3);
      expect(arrivals.length).toBe(3);
      expect(Math.abs(departures[0].tSec - 8.3)).toBeLessThan(3.0);
      expect(Math.abs(arrivals[0].tSec - 131.8)).toBeLessThan(5.0);
      expect(Math.abs(departures[1].tSec - 174.4)).toBeLessThan(3.0);
      expect(Math.abs(arrivals[1].tSec - 399.0)).toBeLessThan(5.0);
      expect(Math.abs(departures[2].tSec - 443.2)).toBeLessThan(3.0);
      expect(Math.abs(arrivals[2].tSec - 556.4)).toBeLessThan(6.0);
      // 4. Detects real braking (was 0% before!)
      expect(brakeRecall).toBeGreaterThan(0.7);
      // 5. Massive accuracy improvement vs 1545 m baseline MAE over 4,960 m ride!
      expect(maeM).toBeLessThan(150);
    }
  );
});
