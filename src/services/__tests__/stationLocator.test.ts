import { describe, expect, it } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import type { MrtNetworkData } from '../../track/types';
import {
  evaluateStationLockout,
  findNearbyStationGroups,
} from '../stationLocator';

const NETWORK = networkRaw as MrtNetworkData;

describe('stationLocator (One-Shot Averaged Location & Mid-Tunnel Lockout)', () => {
  it('ranks Braddell MRT nearest when positioned at Braddell platform', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const braddell = nsl.stations.find((s) => s.code === 'NS18')!;

    // Simulate slight ~45 m GPS offset near Braddell platform
    const nearby = findNearbyStationGroups(
      NETWORK,
      braddell.lng + 0.0003,
      braddell.lat - 0.0002,
      5
    );

    expect(nearby.length).toBe(5);
    expect(nearby[0].name).toBe('Braddell');
    expect(nearby[0].distanceM).toBeLessThan(80);
    expect(nearby[0].lines[0].lineId).toBe('NSL');
    expect(nearby[0].lines[0].stationCode).toBe('NS18');
  });

  it('groups interchange stations across all serving MRT lines (Bishan -> NSL & CCL, Marina Bay -> NSL, CCL & TEL)', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const bishan = nsl.stations.find((s) => s.code === 'NS17')!;
    const marinaBay = nsl.stations.find((s) => s.code === 'NS27')!;

    const nearBishan = findNearbyStationGroups(
      NETWORK,
      bishan.lng,
      bishan.lat,
      3
    );
    expect(nearBishan[0].name).toBe('Bishan');
    const bishanLineIds = nearBishan[0].lines.map((l) => l.lineId);
    expect(bishanLineIds).toContain('NSL');
    expect(bishanLineIds).toContain('CCL');

    const nearMarinaBay = findNearbyStationGroups(
      NETWORK,
      marinaBay.lng,
      marinaBay.lat,
      3
    );
    expect(nearMarinaBay[0].name).toBe('Marina Bay');
    const mbLineIds = nearMarinaBay[0].lines.map((l) => l.lineId);
    expect(mbLineIds).toContain('NSL');
    expect(mbLineIds).toContain('CCL');
    expect(mbLineIds).toContain('TEL');
  });

  it('allows starting when stopped near an MRT station platform', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const braddell = nsl.stations.find((s) => s.code === 'NS18')!;

    const nearby = findNearbyStationGroups(
      NETWORK,
      braddell.lng + 0.0004,
      braddell.lat,
      5
    );
    const check = evaluateStationLockout(nearby, {
      lng: braddell.lng + 0.0004,
      lat: braddell.lat,
      accuracyM: 65,
      sampleCount: 3,
      reportedSpeedMps: 0.2,
    });

    expect(check.lockedOut).toBe(false);
    expect(check.reason).toBe('none');
    expect(check.nearestStation?.name).toBe('Braddell');
  });

  it('locks out user when between MRT stations (mid-tunnel) with clear retry message', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const bishan = nsl.stations.find((s) => s.code === 'NS17')!;
    const amk = nsl.stations.find((s) => s.code === 'NS16')!;

    // Midpoint between Bishan and Ang Mo Kio (~1.1 km from both stations!)
    const midLng = (bishan.lng + amk.lng) / 2;
    const midLat = (bishan.lat + amk.lat) / 2;

    const nearby = findNearbyStationGroups(NETWORK, midLng, midLat, 5);
    const check = evaluateStationLockout(nearby, {
      lng: midLng,
      lat: midLat,
      accuracyM: 80,
      sampleCount: 3,
      reportedSpeedMps: null,
    });

    expect(check.lockedOut).toBe(true);
    expect(check.reason).toBe('between-stations');
    expect(check.message).toMatch(/between MRT stations/i);
  });

  it('locks out user when GPS reports train is already moving', () => {
    const nsl = NETWORK.lines.find((l) => l.id === 'NSL')!;
    const braddell = nsl.stations.find((s) => s.code === 'NS18')!;

    const nearby = findNearbyStationGroups(
      NETWORK,
      braddell.lng,
      braddell.lat,
      5
    );
    const check = evaluateStationLockout(nearby, {
      lng: braddell.lng,
      lat: braddell.lat,
      accuracyM: 40,
      sampleCount: 4,
      reportedSpeedMps: 14.5,
    });

    expect(check.lockedOut).toBe(true);
    expect(check.reason).toBe('moving');
    expect(check.message).toMatch(/moving/i);
  });
});
