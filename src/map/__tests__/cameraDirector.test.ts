import { describe, expect, it } from 'vitest';
import { lngLatToLocalXY } from '../../track/spline';
import {
  BuildingAvoidingCameraDirector,
  extractRoadSegmentsFromFeatures,
  type BuildingObstacle,
  type RoadSegment,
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

describe('BuildingAvoidingCameraDirector (Super-Low Road-Hugging Camera + Selective Translucency)', () => {
  const originLng = 103.855;
  const originLat = 1.285;
  const [ox, oy] = lngLatToLocalXY(originLng, originLat);

  it('trails super low behind the train when corridor is open (pitch ~81 deg, zoom ~18.5)', () => {
    const director = new BuildingAvoidingCameraDirector();
    director.evaluateObstacles(originLng, originLat, 0, 15, [], 'street');
    let out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    for (let i = 0; i < 180; i++) {
      out = director.step(originLng, originLat, 0, 15, 'street', 1 / 60);
    }

    expect(out.bearingDeg).toBeCloseTo(0, 1);
    expect(out.pitchDeg).toBeGreaterThan(79);
    expect(out.zoom).toBeGreaterThan(18.2);
    expect(out.blockingBuildingIds).toEqual([]);
    expect(out.xrayActive).toBe(false);
    expect(out.roadLocked).toBe(false);
  });

  it('snaps the camera eye onto the nearest parallel surface road while pointing straight at the MRT ahead', () => {
    const director = new BuildingAvoidingCameraDirector();
    // Parallel primary arterial road running north-south 38 m east (+X) of the underground MRT track
    const parallelRoad: RoadSegment = {
      ax: ox + 38,
      ay: oy - 260,
      bx: ox + 38,
      by: oy + 120,
      classPenaltyM: 0,
    };

    for (let step = 0; step < 16; step++) {
      director.evaluateObstacles(
        originLng,
        originLat,
        0,
        14,
        [],
        'street',
        [parallelRoad],
        720
      );
      for (let f = 0; f < 15; f++) {
        director.step(originLng, originLat, 0, 14, 'street', 1 / 60, 720);
      }
    }

    const out = director.step(originLng, originLat, 0, 14, 'street', 1 / 60, 720);
    expect(out.roadLocked).toBe(true);
    // Camera eye sits on the east road (+38 m) looking slightly west-of-north (~348-352 deg) right at the MRT!
    expect(out.bearingDeg).toBeGreaterThan(342);
    expect(out.bearingDeg).toBeLessThan(356);
    expect(out.pitchDeg).toBeGreaterThan(79.5);
  });

  it('skips underground road tunnels (OpenMapTiles brunnel=tunnel) when extracting surface streets', () => {
    const rawFeatures = [
      {
        properties: { class: 'motorway', brunnel: 'tunnel' },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [originLng, originLat - 0.001],
            [originLng, originLat + 0.001],
          ],
        },
      },
      {
        properties: { class: 'primary' },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [originLng + 0.0002, originLat - 0.001],
            [originLng + 0.0002, originLat + 0.001],
          ],
        },
      },
    ];

    const segs = extractRoadSegmentsFromFeatures(
      rawFeatures,
      originLng,
      originLat,
      290
    );
    expect(segs.length).toBe(1);
    expect(segs[0].classPenaltyM).toBe(0);
  });

  it('turns ONLY blocking sightline buildings translucent and lifts gently on Z-axis when no open road exists', () => {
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
    expect(out.bearingDeg).toBeCloseTo(0, 1);
    expect(out.blockingBuildingIds).toContain(101);
    expect(out.blockingBuildingIds).not.toContain(202);
    expect(out.xrayActive).toBe(true);
    // Z-axis gently lifts altitude (pitch eases down from 81.2 deg)
    expect(out.pitchDeg).toBeLessThan(77);
  });

  it('detects when the train is directly underneath a building and flags it translucent', () => {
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
    expect(out.bearingDeg).toBeCloseTo(45, 1);
    expect(out.pitchDeg).toBeLessThan(76);
  });
});
