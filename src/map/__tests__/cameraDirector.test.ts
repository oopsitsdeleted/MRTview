import { describe, expect, it } from 'vitest';
import { lngLatToLocalXY } from '../../track/spline';
import {
  BuildingAvoidingCameraDirector,
  type BuildingObstacle,
} from '../cameraDirector';

function makeBoxObstacle(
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

describe('BuildingAvoidingCameraDirector', () => {
  const originLng = 103.855;
  const originLat = 1.285;
  const [ox, oy] = lngLatToLocalXY(originLng, originLat);

  it('tracks cleanly behind the train at low street altitude when corridor is open', () => {
    const director = new BuildingAvoidingCameraDirector();
    director.evaluateObstacles(originLng, originLat, 0, 15, [], 'street');
    let out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    for (let i = 0; i < 180; i++) {
      out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    }

    expect(Math.abs(out.sideOffsetDeg)).toBeLessThan(2);
    expect(out.pitchDeg).toBeGreaterThan(77);
    expect(out.trainUnderBuilding).toBe(false);
    expect(out.avoidingBuilding).toBe(false);
  });

  it('smoothly orbits sideways away from a tall skyscraper blocking the sightline behind the train', () => {
    const director = new BuildingAvoidingCameraDirector();
    // Train heads North (bearing 0). Place a 180 m tower right behind the train AND another on the West/left side,
    // leaving the East/right side open!
    const obstacles: BuildingObstacle[] = [
      makeBoxObstacle(ox, oy - 85, 32, 32, 180), // Blocks dead-behind (0 deg)
      makeBoxObstacle(ox - 55, oy - 70, 35, 45, 160), // Blocks left (-26..-42 deg)
    ];

    for (let step = 0; step < 12; step++) {
      director.evaluateObstacles(originLng, originLat, 0, 14, obstacles, 'street');
      for (let f = 0; f < 15; f++) {
        director.step(originLng, originLat, 0, 14, 'street', 1 / 60);
      }
    }

    const out = director.step(originLng, originLat, 0, 14, 'street', 1 / 60);
    expect(out.avoidingBuilding).toBe(true);
    // Should smoothly swing to the clear side (negative bearing offset puts camera eye on the East/+X side!)
    expect(Math.abs(out.sideOffsetDeg)).toBeGreaterThan(20);
  });

  it('detects when the train passes directly underneath a building and smoothly shifts to a side vantage', () => {
    const director = new BuildingAvoidingCameraDirector();
    // Large 95 m shopping mall / tower directly over the train!
    const mall = makeBoxObstacle(ox, oy, 45, 45, 95);

    for (let step = 0; step < 15; step++) {
      director.evaluateObstacles(originLng, originLat, 0, 12, [mall], 'street');
      for (let f = 0; f < 15; f++) {
        director.step(originLng, originLat, 0, 12, 'street', 1 / 60);
      }
    }

    const out = director.step(originLng, originLat, 0, 12, 'street', 1 / 60);
    expect(out.trainUnderBuilding).toBe(true);
    expect(out.avoidingBuilding).toBe(true);
    expect(Math.abs(out.sideOffsetDeg)).toBeGreaterThan(22);
    // Should gently lift pitch slightly from 79.5 deg to peek cleanly around the tower
    expect(out.pitchDeg).toBeLessThan(76);
  });
});
