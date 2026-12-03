import { describe, expect, it } from 'vitest';
import { lngLatToLocalXY } from '../../track/spline';
import {
  BuildingAvoidingCameraDirector,
  type BuildingObstacle,
} from '../cameraDirector';

function makeBoxObstacle(
  featureId: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  heightM: number
): BuildingObstacle {
  const minX = cx - halfW;
  const maxX = cx + halfW;
  const minY = cy - halfH;
  const maxY = cy + halfH;
  return {
    featureId,
    minX,
    maxX,
    minY,
    maxY,
    cx,
    cy,
    heightM,
    ring: [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
      [minX, minY],
    ],
  };
}

describe('BuildingAvoidingCameraDirector (Behind-Train Z-Axis + Selective Translucency)', () => {
  const originLng = 103.855;
  const originLat = 1.285;
  const [ox, oy] = lngLatToLocalXY(originLng, originLat);

  it('trails smoothly behind the train at low street altitude when corridor is open', () => {
    const director = new BuildingAvoidingCameraDirector();
    director.evaluateObstacles(originLng, originLat, 0, 15, [], 'street');
    let out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    for (let i = 0; i < 180; i++) {
      out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    }

    expect(out.bearingDeg).toBeCloseTo(0, 1);
    expect(out.pitchDeg).toBeGreaterThan(70);
    expect(out.blockingBuildingIds).toEqual([]);
    expect(out.xrayActive).toBe(false);
  });

  it('turns ONLY blocking sightline buildings translucent and lifts strictly on Z-axis without swinging sideways', () => {
    const director = new BuildingAvoidingCameraDirector();
    const obstacles: BuildingObstacle[] = [
      makeBoxObstacle(101, ox, oy - 75, 22, 22, 160), // Directly between camera and train -> MUST turn translucent
      makeBoxObstacle(202, ox + 120, oy - 40, 20, 20, 140), // Far off to the right -> MUST stay solid opaque
    ];

    for (let step = 0; step < 12; step++) {
      director.evaluateObstacles(originLng, originLat, 0, 14, obstacles, 'street');
      for (let f = 0; f < 15; f++) {
        director.step(originLng, originLat, 0, 14, 'street', 1 / 60);
      }
    }

    const out = director.step(originLng, originLat, 0, 14, 'street', 1 / 60);
    // Bearing stays locked straight behind train (0 deg) — ZERO sideways camera jump!
    expect(out.bearingDeg).toBeCloseTo(0, 1);
    // Blocking tower 101 flagged for translucency; off-axis tower 202 stays opaque!
    expect(out.blockingBuildingIds).toContain(101);
    expect(out.blockingBuildingIds).not.toContain(202);
    expect(out.xrayActive).toBe(true);
    // Z-axis gently lifts altitude (pitch eases down from 72 deg)
    expect(out.pitchDeg).toBeLessThan(69);
  });

  it('detects when the train is directly underneath a building and flags it translucent while lifting on Z-axis', () => {
    const director = new BuildingAvoidingCameraDirector();
    const mall = makeBoxObstacle(555, ox, oy, 40, 40, 90);

    for (let step = 0; step < 12; step++) {
      director.evaluateObstacles(originLng, originLat, 45, 12, [mall], 'street');
      for (let f = 0; f < 15; f++) {
        director.step(originLng, originLat, 45, 12, 'street', 1 / 60);
      }
    }

    const out = director.step(originLng, originLat, 45, 12, 'street', 1 / 60);
    expect(out.trainUnderBuilding).toBe(true);
    expect(out.blockingBuildingIds).toContain(555);
    // Still follows strictly behind 45 deg heading (no sideways jump!)
    expect(out.bearingDeg).toBeCloseTo(45, 1);
    expect(out.pitchDeg).toBeLessThan(68);
  });
});
