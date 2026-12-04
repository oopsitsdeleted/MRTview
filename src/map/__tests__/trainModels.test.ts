import { describe, expect, it } from 'vitest';
import {
  computeGoogle3DCarHeading,
  computeGoogle3DRailAltitudeM,
  getBlenderModelFilesForLine,
} from '../trainModels';

describe('Blender GLB model mapping & Google Real 3D orientation/elevation helpers', () => {
  it('maps each MRT line to its personalized cab & mid GLB files', () => {
    expect(getBlenderModelFilesForLine('NSL')).toEqual({
      cab: 'mrt-r151-cab-v4.glb',
      mid: 'mrt-r151-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('EWL')).toEqual({
      cab: 'mrt-r151-cab-v4.glb',
      mid: 'mrt-r151-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('CGL')).toEqual({
      cab: 'mrt-r151-cab-v4.glb',
      mid: 'mrt-r151-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('DTL')).toEqual({
      cab: 'mrt-c951-cab-v4.glb',
      mid: 'mrt-c951-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('CCL')).toEqual({
      cab: 'mrt-c851e-ccl-cab-v4.glb',
      mid: 'mrt-c851e-ccl-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('CCE')).toEqual({
      cab: 'mrt-c851e-ccl-cab-v4.glb',
      mid: 'mrt-c851e-ccl-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('NEL')).toEqual({
      cab: 'mrt-c851e-nel-cab-v4.glb',
      mid: 'mrt-c851e-nel-mid-v4.glb',
    });
    expect(getBlenderModelFilesForLine('TEL')).toEqual({
      cab: 'mrt-t251-cab-v4.glb',
      mid: 'mrt-t251-mid-v4.glb',
    });
  });

  it('offsets Google Model3DElement headings by +180 deg so -Y cab noses face outward on both lead and tail cars', () => {
    // Traveling North (0 deg): lead needs 180 deg so -Y nose points +Y (North); tail needs 0 deg so -Y points South
    expect(computeGoogle3DCarHeading(0, false)).toBe(180);
    expect(computeGoogle3DCarHeading(0, true)).toBe(0);

    // Traveling East (90 deg)
    expect(computeGoogle3DCarHeading(90, false)).toBe(270);
    expect(computeGoogle3DCarHeading(90, true)).toBe(90);

    // Traveling South (180 deg)
    expect(computeGoogle3DCarHeading(180, false)).toBe(0);
    expect(computeGoogle3DCarHeading(180, true)).toBe(180);

    // Traveling West (270 deg)
    expect(computeGoogle3DCarHeading(270, false)).toBe(90);
    expect(computeGoogle3DCarHeading(270, true)).toBe(270);
  });

  it('keeps elevated trains on viaducts, lowers cleanly into the Bukit Batok hill tunnel, and smooths portal transitions', () => {
    // Open elevated viaduct approaching Bukit Batok Hill
    expect(computeGoogle3DRailAltitudeM('NSL', 1.3502, 103.7505, 0, 'train')).toBeCloseTo(9.8, 2);

    // South at-grade approach portal mouth (wheels on ballasted rails)
    expect(computeGoogle3DRailAltitudeM('NSL', 1.3515, 103.7514, 0, 'train')).toBeCloseTo(0.3, 2);

    // Deep inside the 136 m Bukit Batok Hill cut-and-cover tunnel (recessed beneath hilltop DTM!)
    expect(computeGoogle3DRailAltitudeM('NSL', 1.3521, 103.7517, 0, 'train')).toBeLessThan(-15);

    // North portal exit & return to Bukit Gombak viaduct
    expect(computeGoogle3DRailAltitudeM('NSL', 1.3528, 103.7519, 0, 'train')).toBeCloseTo(0.3, 2);
    expect(computeGoogle3DRailAltitudeM('NSL', 1.3536, 103.7520, 0, 'train')).toBeCloseTo(9.8, 2);

    // Smooth elevated <-> underground portal interpolation (no sudden 7 m snap)
    const elevated = computeGoogle3DRailAltitudeM('EWL', 1.311, 103.871, 0, 'train');
    const midPortal = computeGoogle3DRailAltitudeM('EWL', 1.311, 103.871, 3, 'train');
    const underground = computeGoogle3DRailAltitudeM('EWL', 1.311, 103.871, 18, 'train');
    expect(elevated).toBeCloseTo(9.8, 2);
    expect(midPortal).toBeGreaterThan(4.5);
    expect(midPortal).toBeLessThan(8.0);
    expect(underground).toBeCloseTo(2.8, 2);
  });
});
