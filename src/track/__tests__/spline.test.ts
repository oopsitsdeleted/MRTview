import { describe, expect, it } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import {
  buildActiveRoute,
  buildTrainRenderGeoJSON,
  compileSegment,
  computeTrainCarCenterOffsets,
  getRollingStockForLine,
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

    // Verify full Singapore MRT network (all lines excluding LRT)
    const lineIds = NETWORK.lines.map((l) => l.id);
    expect(lineIds).toEqual(
      expect.arrayContaining(['DTL', 'CCL', 'CCE', 'NEL', 'TEL', 'NSL', 'EWL', 'CGL'])
    );
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const ewl = NETWORK.lines.find((l) => l.id === 'EWL')!;
    expect(nsl.stations[0].code).toBe('NS1');
    expect(nsl.stations[nsl.stations.length - 1].code).toBe('NS28');
    expect(ewl.stations[0].code).toBe('EW1');
    expect(ewl.stations[ewl.stations.length - 1].code).toBe('EW33');
  });

  it('generates line-authentic sculpted MRT rolling stock, textured windows, headlights, and beacon GeoJSON', () => {
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    const dtlRoute = buildActiveRoute(dtl, 'DT15', 'forward');
    const dtlGeo = buildTrainRenderGeoJSON(dtlRoute, 0, 240, 16);

    // DTL C951 is a 3-car trainset with 3 textured window bands + multi-part chassis/livery/roof/HVAC/gangways/lights
    expect(dtlGeo.carriageWindows.features.length).toBe(3);
    expect(dtlGeo.carriageWindows.features[0].properties?.textureId).toBe('train-side-DTL');
    expect(dtlGeo.carriages.features.length).toBeGreaterThanOrEqual(20);
    expect(dtlGeo.headlight.features.length).toBe(1);
    expect(dtlGeo.beacon.features.length).toBe(2);
    expect(dtlGeo.activeSegment.features.length).toBe(2);

    // NSL R151 is a 6-car trainset
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const nslRoute = buildActiveRoute(nsl, 'NS21', 'forward');
    const nslGeo = buildTrainRenderGeoJSON(nslRoute, 0, 260, 15);
    expect(nslGeo.carriageWindows.features.length).toBe(6);
    expect(nslGeo.carriageWindows.features[0].properties?.textureId).toBe('train-side-NSL');
  });

  it('uses real ordered OpenStreetMap route=subway geometry across all 169 segments with zero kinks or harpoon spikes', () => {
    let totalSegs = 0;
    let osmSegs = 0;
    for (const line of NETWORK.lines) {
      for (const seg of line.segments) {
        totalSegs++;
        if (seg.source === 'osm-overpass') osmSegs++;
        expect(seg.coordinates.length).toBeGreaterThanOrEqual(4);
        expect(seg.lengthM).toBeGreaterThan(250);
        expect(seg.lengthM).toBeLessThan(5500);

        // Assert smooth curves with zero sharp station-snap switchbacks or 200 m endpoint spikes
        for (let i = 1; i < seg.coordinates.length - 1; i++) {
          const [x0, y0] = lngLatToLocalXY(seg.coordinates[i - 1][0], seg.coordinates[i - 1][1]);
          const [x1, y1] = lngLatToLocalXY(seg.coordinates[i][0], seg.coordinates[i][1]);
          const [x2, y2] = lngLatToLocalXY(seg.coordinates[i + 1][0], seg.coordinates[i + 1][1]);
          const d1 = Math.hypot(x1 - x0, y1 - y0);
          const d2 = Math.hypot(x2 - x1, y2 - y1);
          expect(d1).toBeLessThan(40);
          expect(d2).toBeLessThan(40);
          let a = (Math.atan2(x2 - x1, y2 - y1) - Math.atan2(x1 - x0, y1 - y0)) * (180 / Math.PI);
          while (a > 180) a -= 360;
          while (a < -180) a += 360;
          expect(Math.abs(a)).toBeLessThan(18);
        }
      }
    }
    expect(totalSegs).toBe(169);
    expect(osmSegs).toBe(169);
  });

  it('maintains 100% consistent continuous Singapore left-hand running across all EWL & NSL elevated viaducts (zero side-switching) and exact 1:1 trainset lengths', () => {
    for (const lineId of ['EWL', 'NSL']) {
      const line = NETWORK.lines.find((l) => l.id === lineId)!;
      for (let i = 0; i < line.segments.length; i++) {
        const seg = line.segments[i];
        expect(seg.reverseCoordinates?.length).toBeGreaterThanOrEqual(4);

        // Verify exact junction continuity (0 m gap) between consecutive forward segments
        if (i + 1 < line.segments.length) {
          const next = line.segments[i + 1];
          const [ax, ay] = lngLatToLocalXY(
            seg.coordinates[seg.coordinates.length - 1][0],
            seg.coordinates[seg.coordinates.length - 1][1]
          );
          const [bx, by] = lngLatToLocalXY(next.coordinates[0][0], next.coordinates[0][1]);
          expect(Math.hypot(bx - ax, by - ay)).toBeLessThan(0.5);
        }

        // Verify left-hand running on EVERY elevated viaduct segment (opposite track stays right of forward track)
        if (!seg.underground && seg.reverseCoordinates) {
          const midIdx = Math.floor(seg.coordinates.length / 2);
          const [ax, ay] = lngLatToLocalXY(seg.coordinates[midIdx][0], seg.coordinates[midIdx][1]);
          const [bx, by] = lngLatToLocalXY(
            seg.coordinates[midIdx + 1][0],
            seg.coordinates[midIdx + 1][1]
          );
          const revMid = seg.reverseCoordinates[Math.floor(seg.reverseCoordinates.length / 2)];
          const [rx, ry] = lngLatToLocalXY(revMid[0], revMid[1]);
          const cross = (bx - ax) * (ry - ay) - (by - ay) * (rx - ax);
          expect(cross).toBeLessThan(0);
        }

        // Also enforce strict < 18 deg turn limit on authentic reverse track geometry
        if (seg.reverseCoordinates) {
          for (let k = 1; k < seg.reverseCoordinates.length - 1; k++) {
            const [x0, y0] = lngLatToLocalXY(seg.reverseCoordinates[k - 1][0], seg.reverseCoordinates[k - 1][1]);
            const [x1, y1] = lngLatToLocalXY(seg.reverseCoordinates[k][0], seg.reverseCoordinates[k][1]);
            const [x2, y2] = lngLatToLocalXY(seg.reverseCoordinates[k + 1][0], seg.reverseCoordinates[k + 1][1]);
            let a = (Math.atan2(x2 - x1, y2 - y1) - Math.atan2(x1 - x0, y1 - y0)) * (180 / Math.PI);
            while (a > 180) a -= 360;
            while (a < -180) a += 360;
            expect(Math.abs(a)).toBeLessThan(18);
          }
        }
      }

      // Reverse route uses exact authentic reverseCoordinates instead of mirroring forward track
      const revRoute = buildActiveRoute(line, line.stations[line.stations.length - 1].code, 'reverse');
      expect(revRoute.segments[0].coordinates[0]).toEqual(
        line.segments[line.segments.length - 1].reverseCoordinates![0]
      );
    }

    // Verify exact official real-life Singapore MRT rolling stock lengths & 3.20 m width
    expect(getRollingStockForLine('NSL').carWidthM).toBe(3.2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('NSL')).totalLengthM).toBeCloseTo(138.86, 2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('EWL')).totalLengthM).toBeCloseTo(138.86, 2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('NEL')).totalLengthM).toBeCloseTo(138.5, 2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('TEL')).totalLengthM).toBeCloseTo(92.9, 2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('DTL')).totalLengthM).toBeCloseTo(70.1, 2);
    expect(computeTrainCarCenterOffsets(getRollingStockForLine('CCL')).totalLengthM).toBeCloseTo(70.1, 2);
  });
});
