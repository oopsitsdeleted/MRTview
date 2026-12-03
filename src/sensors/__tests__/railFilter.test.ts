import { describe, expect, it } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import {
  buildActiveRoute,
  compileSegment,
  distanceMeters,
  localXYToLngLat,
  sampleTrainCarPoses,
} from '../../track/spline';
import type { ActiveRoute, MrtNetworkData, Station } from '../../track/types';
import { OrientationProcessor } from '../orientation';
import { RailFusionEngine } from '../railFilter';
import { VirtualMrtSimulator } from '../simulator';

const NETWORK = networkRaw as MrtNetworkData;

describe('1D Rail-Constrained Sensor Fusion Engine (No GPS)', () => {
  it('strips phone tilt accurately and matches right-turn gyro sign convention', () => {
    const orient = new OrientationProcessor();
    const beta = 45;
    const rad = (beta * Math.PI) / 180;

    // Horizontal forward accel (0, +1.0, 0) rotated into a phone tilted 45 deg up:
    // ay = cos(45), az = -sin(45)
    // Right turn (clockwise, omegaUp = -0.05 rad/s): gy = omegaUp*sin(45), gz = omegaUp*cos(45)
    const omegaUp = -0.05;
    const frame = orient.process(
      {
        timestampMs: 16,
        ax: 0,
        ay: Math.cos(rad),
        az: -Math.sin(rad),
        gx: 0,
        gy: omegaUp * Math.sin(rad),
        gz: omegaUp * Math.cos(rad),
        betaDeg: beta,
        gammaDeg: 0,
      },
      1 / 60
    );

    expect(frame.hx).toBeCloseTo(0, 4);
    expect(frame.hy).toBeCloseTo(1.0, 4);
    expect(frame.hz).toBeCloseTo(0, 4);
    expect(frame.yawRightRadPerS).toBeCloseTo(0.05, 4);
  });

  it('auto-locks forward axis when passenger sits sideways (90 deg) and tilted (40 deg) with MEMS bias & noise', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const route = buildActiveRoute(dtl, 'DT15', 'forward');
    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(
      route,
      {
        phoneYawOffsetDeg: 90, // Sitting completely sideways!
        phoneTiltDeg: 40,
        accelBiasMps2: 0.04,
        accelNoiseStd: 0.045,
        dwellSeconds: 3.0,
      },
      42
    );

    // Run 120 seconds of simulated 60 Hz IMU across Promenade -> Bayfront
    let maxSpeedKmh = 0;
    let lockedAxis = false;
    for (let i = 0; i < 120 * 60; i++) {
      const sample = sim.step(1 / 60);
      const snap = engine.step(sample);
      if (snap.speedKmh > maxSpeedKmh) maxSpeedKmh = snap.speedKmh;
      if (snap.axisLock.locked) lockedAxis = true;
    }

    const finalSnap = engine.getSnapshot();
    expect(lockedAxis).toBe(true);
    expect(maxSpeedKmh).toBeGreaterThan(45);
    expect(maxSpeedKmh).toBeLessThan(85);
    // Should have cleanly snapped arrival at Bayfront (and advanced onto segment 1+)
    expect(finalSnap.stationArrivals).toBeGreaterThanOrEqual(1);
    // Learned forward vector for 90 deg clockwise phone yaw points along -hx (angle ~270 deg)
    expect(finalSnap.axisLock.angleDeg).toBeGreaterThan(245);
    expect(finalSnap.axisLock.angleDeg).toBeLessThan(295);
  });

  it('resets cumulative drift via ZUPT across a multi-station Marina Bay run (3+ stations)', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const route = buildActiveRoute(dtl, 'DT15', 'forward');
    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(
      route,
      {
        phoneYawOffsetDeg: 180, // Facing backwards!
        phoneTiltDeg: 35,
        accelBiasMps2: -0.05,
        accelNoiseStd: 0.05,
        dwellSeconds: 3.5,
      },
      99
    );

    // Simulate 5.5 minutes of underground travel (Promenade -> Bayfront -> Downtown -> Telok Ayer -> Chinatown)
    for (let i = 0; i < 330 * 60; i++) {
      const sample = sim.step(1 / 60);
      engine.step(sample);
    }

    const gt = sim.getGroundTruth();
    const snap = engine.getSnapshot();
    expect(snap.stationArrivals).toBeGreaterThanOrEqual(3);
    // Fusion segment should stay synchronized with ground-truth station sequence!
    expect(Math.abs(snap.segmentIndex - gt.segmentIndex)).toBeLessThanOrEqual(1);
  });

  it('gates violent hand-shake bursts without destabilizing train velocity', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const route = buildActiveRoute(dtl, 'DT15', 'forward');
    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(
      route,
      { phoneYawOffsetDeg: 30, phoneTiltDeg: 30, dwellSeconds: 2.0 },
      7
    );

    // Run 30 seconds until cruising smoothly
    for (let i = 0; i < 30 * 60; i++) {
      engine.step(sim.step(1 / 60));
    }
    const speedBeforeShake = engine.getSnapshot().speedKmh;
    expect(speedBeforeShake).toBeGreaterThan(35);

    // Inject 2 seconds of violent hand shaking
    sim.triggerHandShake(2.0);
    let gatedCount = 0;
    for (let i = 0; i < 2 * 60; i++) {
      const snap = engine.step(sim.step(1 / 60));
      if (snap.handJitterGated) gatedCount++;
    }
    const speedAfterShake = engine.getSnapshot().speedKmh;

    expect(gatedCount).toBeGreaterThan(30);
    // Train speed should remain smooth & physically realistic during hand shake
    expect(Math.abs(speedAfterShake - speedBeforeShake)).toBeLessThan(20);
  });

  it('uses gyroscope tunnel curvature matching to reduce mid-tunnel position error on curved track', () => {
    // Build a 1,400 m tunnel with a sharp S-bend in the middle (straight -> right curve -> straight)
    const coords: [number, number][] = [];
    let x = 0;
    let y = 0;
    let heading = 0; // North
    const ds = 20;
    for (let i = 0; i <= 70; i++) {
      coords.push(localXYToLngLat(x, y));
      const s = i * ds;
      // Distinct right turn between s=400m and s=900m (kappa = +0.0026 rad/m)
      const kappa = s >= 400 && s <= 900 ? 0.0026 : 0;
      heading += kappa * ds;
      x += Math.sin(heading) * ds;
      y += Math.cos(heading) * ds;
    }

    const fromSt: Station = {
      code: 'C1',
      name: 'CurveStart',
      lng: coords[0][0],
      lat: coords[0][1],
      depthM: 25,
      interchanges: [],
    };
    const toSt: Station = {
      code: 'C2',
      name: 'CurveEnd',
      lng: coords[coords.length - 1][0],
      lat: coords[coords.length - 1][1],
      depthM: 25,
      interchanges: [],
    };
    const seg = compileSegment('curve-seg', fromSt, toSt, coords, true);
    const route: ActiveRoute = {
      line: {
        id: 'TEST',
        name: 'Test Curve',
        shortName: 'TST',
        color: '#fa9e0d',
        accentColor: '#fbbf24',
        isLoop: false,
        description: '',
        stations: [fromSt, toSt],
        segments: [],
      },
      direction: 'forward',
      startStationCode: 'C1',
      destinationName: 'CurveEnd',
      segments: [seg],
      totalLengthM: seg.lengthM,
      isLoop: false,
    };

    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(
      route,
      {
        phoneYawOffsetDeg: 0,
        phoneTiltDeg: 25,
        accelBiasMps2: 0.0,
        accelNoiseStd: 0.02,
        gyroNoiseStd: 0.003,
        dwellSeconds: 1.5,
      },
      123
    );

    // Run until approaching the curve (~320 m)
    for (let i = 0; i < 28 * 60; i++) {
      engine.step(sim.step(1 / 60));
    }

    // Artificially inject a -90 m lag error right before entering the tunnel curve
    engine.nudgePosition(-90);
    const errBeforeCurve = Math.abs(engine.getSnapshot().s - sim.getGroundTruth().s);

    // Ride through the curve (next 28 seconds)
    let curveLockTriggered = false;
    for (let i = 0; i < 28 * 60; i++) {
      const snap = engine.step(sim.step(1 / 60));
      if (snap.curveLockActive) curveLockTriggered = true;
    }

    const errAfterCurve = Math.abs(engine.getSnapshot().s - sim.getGroundTruth().s);
    expect(curveLockTriggered).toBe(true);
    expect(errAfterCurve).toBeLessThan(errBeforeCurve);
  });

  it('never moves backwards and never exhibits random -1 m/s^2 braking mid-tunnel', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const route = buildActiveRoute(nsl, 'NS17', 'forward'); // Bishan -> Braddell -> Toa Payoh -> Novena -> Newton -> Orchard
    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(
      route,
      {
        phoneYawOffsetDeg: 68,
        phoneTiltDeg: 38,
        accelBiasMps2: 0.035,
        accelNoiseStd: 0.045,
        dwellSeconds: 3.0,
      },
      2026
    );

    let prevSeg = 0;
    let prevS = 0;
    let backwardsFrames = 0;
    let midTunnelHardBrakes = 0;

    for (let i = 0; i < 240 * 60; i++) {
      const snap = engine.step(sim.step(1 / 60));
      if (snap.segmentIndex === prevSeg && snap.s < prevS - 1e-4) {
        backwardsFrames++;
      }
      const progress = snap.s / Math.max(1, snap.segmentLengthM);
      if (progress > 0.15 && progress < 0.62 && snap.filteredAccelFwd < -0.5) {
        midTunnelHardBrakes++;
      }
      prevSeg = snap.segmentIndex;
      prevS = snap.s;
    }

    expect(backwardsFrames).toBe(0);
    expect(midTunnelHardBrakes).toBe(0);
  });

  it('teleports cleanly via jumpToSegment without desync or inverted braking', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const route = buildActiveRoute(dtl, 'DT15', 'forward');
    const engine = new RailFusionEngine(route);
    const sim = new VirtualMrtSimulator(route, { phoneYawOffsetDeg: 75 }, 77);

    // Run briefly then jump directly to segment 3 (Telok Ayer -> Chinatown)
    for (let i = 0; i < 600; i++) engine.step(sim.step(1 / 60));

    engine.jumpToSegment(3, 0);
    sim.jumpToSegment(3, 0.8);

    let maxSpeedAfterJump = 0;
    let minMidAccel = 0;
    for (let i = 0; i < 25 * 60; i++) {
      const snap = engine.step(sim.step(1 / 60));
      if (snap.speedKmh > maxSpeedAfterJump) maxSpeedAfterJump = snap.speedKmh;
      if (snap.s > 80 && snap.s < snap.segmentLengthM * 0.5) {
        minMidAccel = Math.min(minMidAccel, snap.filteredAccelFwd);
      }
    }

    expect(engine.getSnapshot().segmentIndex).toBe(3);
    expect(maxSpeedAfterJump).toBeGreaterThan(45);
    expect(minMidAccel).toBeGreaterThan(-0.35);
  });

  it('glides smoothly to a perfect stop right on each station platform (< 1 m shortfall) and centers the trainset on the station', () => {
    const cases: Array<[string, string]> = [
      ['DTL', 'DT15'],
      ['NSL', 'NS18'],
      ['CCL', 'CC29'],
      ['NEL', 'NE12'],
    ];

    for (const [lineId, startCode] of cases) {
      const line = NETWORK.lines.find((l) => l.id === lineId)!;
      const route = buildActiveRoute(line, startCode, 'forward');
      const sim = new VirtualMrtSimulator(route);
      const engine = new RailFusionEngine(route);

      let prevEngSeg = 0;
      let maxEngS = 0;
      let prevSimSeg = 0;
      let maxSimS = 0;
      let arrivedCount = 0;

      for (let i = 0; i < 60 * 240; i++) {
        const sample = sim.step(1 / 60);
        const gt = sim.getGroundTruth();
        const snap = engine.step(sample);

        if (gt.segmentIndex === prevSimSeg) {
          maxSimS = Math.max(maxSimS, gt.s);
        } else {
          const seg = route.segments[prevSimSeg];
          expect(seg.lengthM - maxSimS).toBeLessThan(0.5);
          prevSimSeg = gt.segmentIndex;
          maxSimS = 0;
        }

        if (snap.segmentIndex === prevEngSeg) {
          maxEngS = Math.max(maxEngS, snap.s);
        } else {
          const seg = route.segments[prevEngSeg];
          expect(seg.lengthM - maxEngS).toBeLessThan(1.0);
          arrivedCount++;
          prevEngSeg = snap.segmentIndex;
          maxEngS = 0;
        }
      }

      expect(arrivedCount).toBeGreaterThanOrEqual(2);

      // Verify trainset is centered symmetrically on the station platform when docked (s = 0)
      const dockedSeg = route.segments[1];
      const cars = sampleTrainCarPoses(route, 1, 0);
      const avgLng = cars.reduce((sum, c) => sum + c.lng, 0) / cars.length;
      const avgLat = cars.reduce((sum, c) => sum + c.lat, 0) / cars.length;
      const centerErrM = distanceMeters(
        [avgLng, avgLat],
        [dockedSeg.fromStation.lng, dockedSeg.fromStation.lat]
      );
      expect(centerErrM).toBeLessThan(5.0);
    }
  });
});
