import { describe, expect, it } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import {
  buildActiveRoute,
  buildTrainRenderGeoJSON,
  compileSegment,
  lngLatToLocalXY,
  localXYToLngLat,
  sampleCompiledSegment,
} from '../spline';
import type { MrtNetworkData, Station } from '../types';

const NETWORK = networkRaw as MrtNetworkData;

describe('Track Spline & Curvature Engine', () => {
  it('projects Singapore WGS84 <-> local meters with sub-millimeter roundtrip precision', () => {
    const [lng, lat] = [103.8591, 1.2834]; // Marina Bay Sands
    const [x, y] = lngLatToLocalXY(lng, lat);
    const [lng2, lat2] = localXYToLngLat(x, y);
    expect(Math.abs(lng2 - lng)).toBeLessThan(1e-9);
    expect(Math.abs(lat2 - lat)).toBeLessThan(1e-9);
  });

  it('computes accurate positive curvature for a clockwise (right-turning) tunnel arc', () => {
    // 90-degree clockwise circular arc of radius R = 300 m heading North -> East
    const R = 300;
    const coords: [number, number][] = [];
    for (let i = 0; i <= 30; i++) {
      const theta = (i / 30) * (Math.PI / 2); // 0 -> PI/2 clockwise from West side of circle
      const x = R * (1 - Math.cos(theta));
      const y = R * Math.sin(theta);
      coords.push(localXYToLngLat(x, y));
    }

    const fromSt: Station = {
      code: 'T1',
      name: 'Start',
      lng: coords[0][0],
      lat: coords[0][1],
      depthM: 25,
      interchanges: [],
    };
    const toSt: Station = {
      code: 'T2',
      name: 'End',
      lng: coords[coords.length - 1][0],
      lat: coords[coords.length - 1][1],
      depthM: 25,
      interchanges: [],
    };

    const seg = compileSegment('arc-test', fromSt, toSt, coords, true);
    const mid = sampleCompiledSegment(seg, seg.lengthM * 0.5);

    // Expected arc length = (PI/2) * 300 ~= 471.2 m
    expect(seg.lengthM).toBeGreaterThan(460);
    expect(seg.lengthM).toBeLessThan(480);
    // Expected curvature kappa = +1/300 ~= +0.00333 rad/m (positive = right turn)
    expect(mid.curvatureRadPerM).toBeGreaterThan(0.0028);
    expect(mid.curvatureRadPerM).toBeLessThan(0.0039);
    // Midpoint bearing should be ~45 deg (Northeast)
    expect(mid.bearingDeg).toBeGreaterThan(38);
    expect(mid.bearingDeg).toBeLessThan(52);
  });

  it('builds complete closed orbital routes for Circle Line (including 2026 CCL6 stations)', () => {
    const ccl = NETWORK.lines.find((l) => l.id === 'CCL');
    expect(ccl).toBeDefined();
    expect(ccl!.isLoop).toBe(true);

    const codes = ccl!.stations.map((s) => s.code);
    expect(codes).toContain('CC30'); // Keppel
    expect(codes).toContain('CC31'); // Cantonment
    expect(codes).toContain('CC32'); // Prince Edward Road

    const cw = buildActiveRoute(ccl!, 'CC33', 'forward');
    const ccw = buildActiveRoute(ccl!, 'CC33', 'reverse');
    expect(cw.segments.length).toBe(ccl!.stations.length);
    expect(ccw.segments.length).toBe(ccl!.stations.length);
    expect(cw.segments[0].fromStation.code).toBe('CC33');
    expect(cw.segments[0].toStation.code).toBe('CC34');
    expect(ccw.segments[0].fromStation.code).toBe('CC33');
    expect(ccw.segments[0].toStation.code).toBe('CC32');
  });

  it('generates valid 3-car articulated 3D train, headlight, and beacon GeoJSON', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const route = buildActiveRoute(dtl, 'DT15', 'forward');
    const geo = buildTrainRenderGeoJSON(route, 0, 240, 16);

    // 3 cars x (body + roof) = 6 extrusion polygons
    expect(geo.carriages.features.length).toBe(6);
    expect(geo.headlight.features.length).toBe(1);
    expect(geo.beacon.features.length).toBe(2);
    expect(geo.activeSegment.features.length).toBe(2);
  });
});
