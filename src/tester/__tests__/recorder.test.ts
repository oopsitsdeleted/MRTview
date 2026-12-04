import { afterEach, describe, expect, it, vi } from 'vitest';
import networkRaw from '../../data/mrt-network.json';
import type { MotionPhase } from '../../sensors/types';
import { buildActiveRoute } from '../../track/spline';
import type { ActiveRoute, MrtNetworkData } from '../../track/types';
import {
  buildExportFilename,
  buildTextSummary,
  ImuFieldRecorder,
  serializeLogCsv,
  serializeLogJson,
} from '../recorder';
import {
  deleteSessionLog,
  estimateLogBytes,
  listSessionSummaries,
  loadSessionLog,
  saveSessionLog,
} from '../storage';
import {
  CODE_TO_PHASE,
  packFusionFlags,
  SAMPLE_COLUMNS,
  unpackFusionFlags,
  type RawSampleRow,
  type RideSessionLog,
} from '../types';

const NETWORK = networkRaw as MrtNetworkData;

function getDtlRoute(startCode = 'DT15'): ActiveRoute {
  const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
  return buildActiveRoute(dtl, startCode, 'forward');
}

function getCclLoopRoute(): ActiveRoute {
  const ccl = NETWORK.lines.find((l) => l.isLoop)!;
  return buildActiveRoute(ccl, ccl.stations[0].code, 'forward');
}

function makeDummyRow(tMs: number, linAx: number | null = 0.1234): RawSampleRow {
  return [
    tMs,
    16.67,
    linAx,
    -0.0567,
    0.0123,
    0.1234,
    6.0123,
    7.7456,
    0.456,
    -0.123,
    0.089,
    120.5,
    38.0,
    -1.25,
    0,
    null,
    0,
    0,
    42.5,
    12.345,
    0.4567,
    0.4123,
    0.0123,
    0.0678,
    270.1,
    packFusionFlags({
      phase: 'LAUNCHING',
      axisLocked: true,
      handJitterGated: false,
      curveLockActive: false,
    }),
  ];
}

function makeDummyLog(id: string, createdAtIso: string, sampleCount = 5): RideSessionLog {
  const samples: RawSampleRow[] = [];
  for (let i = 0; i < sampleCount; i++) {
    samples.push(makeDummyRow(Math.round(i * 16.67 * 10) / 10, i === 2 ? null : 0.25));
  }
  return {
    meta: {
      schema: 'mrtview-imu-log-v1',
      id,
      createdAtIso,
      endedAtIso: createdAtIso,
      source: 'live',
      lineId: 'NSL',
      lineName: 'North South Line',
      startStationCode: 'NS18',
      direction: 'forward',
      destinationName: 'Marina South Pier',
      holdingStyle: 'hand',
      facingDirection: 'sideways_left',
      gpsEnabled: false,
      notes: `test note ${id}`,
      userAgent: 'Vitest/3.0',
      platform: 'node',
      devicePixelRatio: 2,
      sampleRateHzEstimate: 60,
      routeSegments: [
        {
          id: 'ns18-ns19',
          fromCode: 'NS18',
          fromName: 'Braddell',
          toCode: 'NS19',
          toName: 'Toa Payoh',
          lengthM: 949.2,
          underground: true,
        },
      ],
    },
    columns: [...SAMPLE_COLUMNS],
    samples,
    markers: [],
    gps: [],
  };
}

const createdSessionIds: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  while (createdSessionIds.length > 0) {
    const id = createdSessionIds.pop()!;
    await deleteSessionLog(id);
  }
});

describe('tester/types contract & fusion flags bitmask', () => {
  it('defines exact 26 SAMPLE_COLUMNS matching RawSampleRow indices', () => {
    expect(SAMPLE_COLUMNS).toHaveLength(26);
    expect(SAMPLE_COLUMNS[0]).toBe('tMs');
    expect(SAMPLE_COLUMNS[1]).toBe('intervalMs');
    expect(SAMPLE_COLUMNS[2]).toBe('linAx');
    expect(SAMPLE_COLUMNS[5]).toBe('gravAx');
    expect(SAMPLE_COLUMNS[8]).toBe('rotAlpha');
    expect(SAMPLE_COLUMNS[11]).toBe('oriAlpha');
    expect(SAMPLE_COLUMNS[14]).toBe('oriAbsolute');
    expect(SAMPLE_COLUMNS[15]).toBe('compassDeg');
    expect(SAMPLE_COLUMNS[16]).toBe('screenAngle');
    expect(SAMPLE_COLUMNS[17]).toBe('fSegIdx');
    expect(SAMPLE_COLUMNS[18]).toBe('fS');
    expect(SAMPLE_COLUMNS[19]).toBe('fV');
    expect(SAMPLE_COLUMNS[20]).toBe('fRawAFwd');
    expect(SAMPLE_COLUMNS[21]).toBe('fFiltAFwd');
    expect(SAMPLE_COLUMNS[22]).toBe('fBiasFwd');
    expect(SAMPLE_COLUMNS[23]).toBe('fRumble');
    expect(SAMPLE_COLUMNS[24]).toBe('fAxisDeg');
    expect(SAMPLE_COLUMNS[25]).toBe('fFlags');
  });

  it('round-trips all 40 MotionPhase x boolean flag combinations without bit overlap', () => {
    const phases: MotionPhase[] = [...CODE_TO_PHASE];
    const bools = [false, true];
    const seenMasks = new Set<number>();

    for (let pi = 0; pi < phases.length; pi++) {
      const phase = phases[pi];
      for (const axisLocked of bools) {
        for (const handJitterGated of bools) {
          for (const curveLockActive of bools) {
            const packed = packFusionFlags({
              phase,
              axisLocked,
              handJitterGated,
              curveLockActive,
            });
            expect(seenMasks.has(packed)).toBe(false);
            seenMasks.add(packed);

            expect(packed & 0x7).toBe(pi);
            expect((packed & 8) !== 0).toBe(axisLocked);
            expect((packed & 16) !== 0).toBe(handJitterGated);
            expect((packed & 32) !== 0).toBe(curveLockActive);

            expect(unpackFusionFlags(packed)).toEqual({
              phase,
              axisLocked,
              handJitterGated,
              curveLockActive,
            });
          }
        }
      }
    }
    expect(seenMasks.size).toBe(40);
  });

  it('safely defaults unknown phase codes and NaN when unpacking flags', () => {
    expect(unpackFusionFlags(5 | 8).phase).toBe('DOCKED');
    expect(unpackFusionFlags(5 | 8).axisLocked).toBe(true);
    expect(unpackFusionFlags(Number.NaN)).toEqual({
      phase: 'DOCKED',
      axisLocked: false,
      handJitterGated: false,
      curveLockActive: false,
    });
  });
});

describe('tester/storage IndexedDB fallback', () => {
  it('saves, loads, lists newest-first, overwrites, clones, and deletes sessions', async () => {
    const oldLog = makeDummyLog('sess-old', '2026-12-01T08:00:00.000Z', 4);
    const midLog = makeDummyLog('sess-mid', '2026-12-02T09:30:00.000Z', 8);
    const newLog = makeDummyLog('sess-new', '2026-12-04T11:15:00.000Z', 12);
    createdSessionIds.push(oldLog.meta.id, midLog.meta.id, newLog.meta.id);

    await saveSessionLog(midLog);
    await saveSessionLog(oldLog);
    await saveSessionLog(newLog);

    // Mutate caller object after saving to confirm deep-clone isolation
    newLog.meta.notes = 'mutated locally';

    const loaded = await loadSessionLog('sess-new');
    expect(loaded).not.toBeNull();
    expect(loaded!.meta.notes).toBe('test note sess-new');
    expect(loaded!.samples).toHaveLength(12);

    const summaries = await listSessionSummaries();
    const ours = summaries.filter((s) =>
      ['sess-old', 'sess-mid', 'sess-new'].includes(s.id)
    );
    expect(ours.map((s) => s.id)).toEqual(['sess-new', 'sess-mid', 'sess-old']);
    expect(ours[0].sampleCount).toBe(12);
    expect(ours[0].approxBytes).toBeGreaterThan(200);

    // Overwrite existing session
    midLog.meta.notes = 'updated note';
    midLog.samples.push(makeDummyRow(200));
    await saveSessionLog(midLog);
    const reloadedMid = await loadSessionLog('sess-mid');
    expect(reloadedMid!.meta.notes).toBe('updated note');
    expect(reloadedMid!.samples).toHaveLength(9);

    // Delete & verify removal
    await deleteSessionLog('sess-mid');
    expect(await loadSessionLog('sess-mid')).toBeNull();
    const afterDelete = await listSessionSummaries();
    expect(afterDelete.some((s) => s.id === 'sess-mid')).toBe(false);
  });

  it('estimates byte size accurately for small and large logs', () => {
    const encoder = new TextEncoder();
    const small = makeDummyLog('size-small', '2026-12-04T00:00:00.000Z', 10);
    const smallActual = encoder.encode(JSON.stringify(small)).byteLength;
    expect(estimateLogBytes(small)).toBe(smallActual);

    const large = makeDummyLog('size-large', '2026-12-04T00:00:00.000Z', 1000);
    const largeActual = encoder.encode(JSON.stringify(large)).byteLength;
    const largeEst = estimateLogBytes(large);
    expect(Math.abs(largeEst - largeActual) / largeActual).toBeLessThan(0.08);
  });
});

describe('ImuFieldRecorder (simulator mode, markers, checkpoints)', () => {
  it('returns safe idle defaults before start()', async () => {
    const recorder = new ImuFieldRecorder();
    const r = recorder.getReadout();
    expect(r.recording).toBe(false);
    expect(r.sensorActive).toBe(false);
    expect(r.sampleCount).toBe(0);
    expect(r.fusion.phase).toBe('DOCKED');
    expect(r.lastRaw.linAx).toBeNull();
    expect(r.markers).toEqual([]);
    expect(recorder.getCurrentLog()).toBeNull();
    expect(recorder.addMarker('DEPART')).toBeNull();
    expect(recorder.undoLastMarker()).toBeNull();
    expect(await recorder.stop()).toBeNull();
    recorder.dispose();
  });

  it('records ~60 Hz simulated IMU + live fusion, auto-checkpoints every 5s, and saves on stop()', async () => {
    vi.useFakeTimers();
    const route = getDtlRoute('DT15');
    const updates: number[] = [];
    const recorder = new ImuFieldRecorder((ro) => {
      updates.push(ro.sampleCount);
    });

    const ok = await recorder.start({
      route,
      source: 'simulator',
      holdingStyle: 'hand',
      facingDirection: 'sideways_right',
      gpsEnabled: false,
      notes: 'C951 dry run',
    });
    expect(ok).toBe(true);

    const activeId = recorder.getCurrentLog()!.meta.id;
    createdSessionIds.push(activeId);

    // Advance 6 seconds -> ~360 samples and 1 auto-checkpoint at t=5s
    await vi.advanceTimersByTimeAsync(6000);

    const midReadout = recorder.getReadout();
    expect(midReadout.recording).toBe(true);
    expect(midReadout.sensorActive).toBe(true);
    expect(midReadout.hasLinearAccel).toBe(true);
    expect(midReadout.hasRawAccel).toBe(true);
    expect(midReadout.hasGyro).toBe(true);
    expect(midReadout.hasOrientation).toBe(true);
    expect(midReadout.sampleCount).toBeGreaterThan(330);
    expect(midReadout.sampleCount).toBeLessThan(380);
    expect(midReadout.sampleRateHz).toBeGreaterThanOrEqual(55);
    expect(midReadout.sampleRateHz).toBeLessThanOrEqual(65);
    expect(midReadout.lastSavedIso).not.toBeNull();
    expect(midReadout.sparkline.length).toBeGreaterThan(60);
    expect(updates.length).toBeGreaterThan(5);

    // Verify 5s checkpoint landed in storage mid-recording
    const checkpointed = await loadSessionLog(activeId);
    expect(checkpointed).not.toBeNull();
    expect(checkpointed!.meta.endedAtIso).toBeNull();
    expect(checkpointed!.samples.length).toBeGreaterThan(250);

    // Advance another 9 seconds so simulated train clearly launches & accelerates
    await vi.advanceTimersByTimeAsync(9000);
    const fastReadout = recorder.getReadout();
    expect(fastReadout.fusion.speedKmh).toBeGreaterThan(15);
    expect(['LAUNCHING', 'CRUISING']).toContain(fastReadout.fusion.phase);

    // Verify row structure, realistic |g| ≈ 9.81, and flag bitmask consistency
    const finalLog = await recorder.stop();
    expect(finalLog).not.toBeNull();
    expect(finalLog!.meta.schema).toBe('mrtview-imu-log-v1');
    expect(finalLog!.meta.endedAtIso).not.toBeNull();
    expect(finalLog!.meta.sampleRateHzEstimate).toBeCloseTo(60, 0);
    expect(finalLog!.columns).toEqual([...SAMPLE_COLUMNS]);

    const firstRow = finalLog!.samples[0];
    expect(firstRow).toHaveLength(26);
    const gMag = Math.hypot(firstRow[5]!, firstRow[6]!, firstRow[7]!);
    expect(gMag).toBeGreaterThan(9.3);
    expect(gMag).toBeLessThan(10.3);

    const lastRow = finalLog!.samples[finalLog!.samples.length - 1];
    const unpacked = unpackFusionFlags(lastRow[25]);
    expect(unpacked.phase).toBe(fastReadout.fusion.phase);

    // Final persisted log has endedAtIso populated
    const storedFinal = await loadSessionLog(activeId);
    expect(storedFinal!.meta.endedAtIso).toBe(finalLog!.meta.endedAtIso);
    expect(storedFinal!.samples.length).toBe(finalLog!.samples.length);

    // Stopping a second time returns null
    expect(await recorder.stop()).toBeNull();
    recorder.dispose();
  });

  it('tracks ground-truth markers, auto-advances on ARRIVE_STATION, clamps terminus, and undoes cleanly', async () => {
    vi.useFakeTimers();
    const dtl = NETWORK.lines.find((l) => l.id === 'DTL')!;
    // Pick 2 stops before the final terminus so we can test both advance AND terminus clamp
    const startStn = dtl.stations[dtl.stations.length - 3];
    const route = buildActiveRoute(dtl, startStn.code, 'forward');
    expect(route.segments.length).toBe(2);

    const recorder = new ImuFieldRecorder();
    await recorder.start({
      route,
      source: 'simulator',
      holdingStyle: 'lap',
      facingDirection: 'forward',
      gpsEnabled: false,
      notes: '',
    });
    createdSessionIds.push(recorder.getCurrentLog()!.meta.id);

    await vi.advanceTimersByTimeAsync(100);
    recorder.updateNotes('Updated mid-ride');
    expect(recorder.getCurrentLog()!.meta.notes).toBe('Updated mid-ride');

    recorder.addMarker('DOORS_CLOSED');
    expect(recorder.getReadout().currentGtPhase).toBe('DOORS_CLOSED');

    recorder.addMarker('DEPART');
    expect(recorder.getReadout().currentGtPhase).toBe('ACCEL');

    recorder.addMarker('SIGNAL_STOP');
    expect(recorder.getReadout().currentGtPhase).toBe('SIGNAL_STOP');

    recorder.addMarker('SIGNAL_RESUME');
    expect(recorder.getReadout().currentGtPhase).toBe('ACCEL');

    recorder.addMarker('CRUISE');
    expect(recorder.getReadout().currentGtPhase).toBe('CRUISE');

    const noteMarker = recorder.addMarker('NOTE', '  mild curve sway  ');
    expect(noteMarker!.note).toBe('mild curve sway');
    expect(recorder.getReadout().currentGtPhase).toBe('CRUISE'); // unchanged

    recorder.addMarker('PHONE_MOVED');
    expect(recorder.getReadout().currentGtPhase).toBe('CRUISE'); // unchanged

    recorder.addMarker('BRAKE_START');
    expect(recorder.getReadout().currentGtPhase).toBe('BRAKE');

    // Arrive at end of segment 0 -> logs toStation and advances segmentIndex to 1
    const arr1 = recorder.addMarker('ARRIVE_STATION')!;
    expect(arr1.segmentIndex).toBe(0);
    expect(arr1.stationCode).toBe(route.segments[0].toStation.code);
    expect(arr1.stationName).toBe(route.segments[0].toStation.name);
    expect(arr1.nextStationCode).toBe(route.segments[1].toStation.code);
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(1);
    expect(recorder.getReadout().currentGtPhase).toBe('STATION_STOP');

    // Depart & arrive at terminus (segment 1) -> clamps segmentIndex to 1, nextStationCode ''
    recorder.addMarker('DEPART');
    const arr2 = recorder.addMarker('ARRIVE_STATION')!;
    expect(arr2.segmentIndex).toBe(1);
    expect(arr2.stationCode).toBe(route.segments[1].toStation.code);
    expect(arr2.nextStationCode).toBe('');
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(1);
    expect(recorder.getReadout().currentGtPhase).toBe('STATION_STOP');

    // Undo terminus arrival -> back to segment 1 ACCEL
    expect(recorder.undoLastMarker()!.id).toBe(arr2.id);
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(1);
    expect(recorder.getReadout().currentGtPhase).toBe('ACCEL');

    // Undo DEPART -> back to segment 1 STATION_STOP
    recorder.undoLastMarker();
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(1);
    expect(recorder.getReadout().currentGtPhase).toBe('STATION_STOP');

    // Undo first ARRIVE_STATION -> reverts segmentIndex back to 0 and phase back to BRAKE!
    expect(recorder.undoLastMarker()!.id).toBe(arr1.id);
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(0);
    expect(recorder.getReadout().currentGtPhase).toBe('BRAKE');
    expect(recorder.getReadout().markerTicks).toHaveLength(
      recorder.getReadout().markerCount
    );

    await recorder.stop();
    recorder.dispose();
  });

  it('wraps currentGtSegmentIndex back to 0 on loop routes and reverts wrap on undo', async () => {
    vi.useFakeTimers();
    const loopRoute = getCclLoopRoute();
    const lastIdx = loopRoute.segments.length - 1;

    const recorder = new ImuFieldRecorder();
    await recorder.start({
      route: loopRoute,
      source: 'simulator',
      holdingStyle: 'standing_pole',
      facingDirection: 'backward',
      gpsEnabled: false,
      notes: 'CCL loop test',
    });
    createdSessionIds.push(recorder.getCurrentLog()!.meta.id);

    recorder.setGroundTruthSegmentIndex(lastIdx);
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(lastIdx);

    recorder.addMarker('BRAKE_START');
    const arr = recorder.addMarker('ARRIVE_STATION')!;
    expect(arr.segmentIndex).toBe(lastIdx);
    expect(arr.stationCode).toBe(loopRoute.segments[lastIdx].toStation.code);
    expect(arr.nextStationCode).toBe(loopRoute.segments[0].toStation.code);
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(0);
    expect(recorder.getReadout().currentGtPhase).toBe('STATION_STOP');

    recorder.undoLastMarker();
    expect(recorder.getReadout().currentGtSegmentIndex).toBe(lastIdx);
    expect(recorder.getReadout().currentGtPhase).toBe('BRAKE');

    await recorder.stop();
    recorder.dispose();
  });
});

describe('ImuFieldRecorder (live sensor mode with mocked browser events)', () => {
  it('fails gracefully when DeviceMotionEvent is unavailable in Node', async () => {
    const recorder = new ImuFieldRecorder();
    const ok = await recorder.start({
      route: getDtlRoute(),
      source: 'live',
      holdingStyle: 'hand',
      facingDirection: 'unsure',
      gpsEnabled: false,
      notes: '',
    });
    expect(ok).toBe(false);
    expect(recorder.getReadout().permissionError).toMatch(/DeviceMotion/i);
    recorder.dispose();
  });

  it('handles iOS permission denial cleanly', async () => {
    const mockWin = new EventTarget() as EventTarget & {
      isSecureContext: boolean;
      devicePixelRatio: number;
      DeviceMotionEvent: { requestPermission: () => Promise<'granted' | 'denied'> };
    };
    mockWin.isSecureContext = true;
    mockWin.devicePixelRatio = 3;
    const dmCtor = { requestPermission: vi.fn().mockResolvedValue('denied') };
    mockWin.DeviceMotionEvent = dmCtor;
    vi.stubGlobal('window', mockWin);
    vi.stubGlobal('DeviceMotionEvent', dmCtor);

    const recorder = new ImuFieldRecorder();
    const ok = await recorder.start({
      route: getDtlRoute(),
      source: 'live',
      holdingStyle: 'hand',
      facingDirection: 'forward',
      gpsEnabled: false,
      notes: '',
    });
    expect(ok).toBe(false);
    expect(dmCtor.requestPermission).toHaveBeenCalledTimes(1);
    expect(recorder.getReadout().permissionError).toMatch(/denied/i);
    recorder.dispose();
  });

  it('logs untouched raw deg/s gyro, Safari sub-1 interval, compass, null linAccel, and separate GPS', async () => {
    const mockWin = new EventTarget() as EventTarget & {
      isSecureContext: boolean;
      devicePixelRatio: number;
      DeviceMotionEvent: { requestPermission: () => Promise<'granted' | 'denied'> };
    };
    mockWin.isSecureContext = true;
    mockWin.devicePixelRatio = 3;
    const dmCtor = { requestPermission: vi.fn().mockResolvedValue('granted') };
    const doCtor = { requestPermission: vi.fn().mockResolvedValue('granted') };
    mockWin.DeviceMotionEvent = dmCtor;

    let gpsCb: ((pos: GeolocationPosition) => void) | null = null;
    const clearWatch = vi.fn();
    vi.stubGlobal('window', mockWin);
    vi.stubGlobal('DeviceMotionEvent', dmCtor);
    vi.stubGlobal('DeviceOrientationEvent', doCtor);
    vi.stubGlobal('screen', { orientation: { angle: 90 } });
    vi.stubGlobal('navigator', {
      userAgent: 'MockSafari/17',
      platform: 'iPhone',
      geolocation: {
        watchPosition: vi.fn((cb: (pos: GeolocationPosition) => void) => {
          gpsCb = cb;
          return 77;
        }),
        clearWatch,
      },
    });

    const recorder = new ImuFieldRecorder();
    const ok = await recorder.start({
      route: getDtlRoute(),
      source: 'live',
      holdingStyle: 'hand',
      facingDirection: 'forward',
      gpsEnabled: true,
      notes: 'iPhone check',
    });
    expect(ok).toBe(true);
    createdSessionIds.push(recorder.getCurrentLog()!.meta.id);

    // Emit deviceorientation with iOS webkitCompassHeading
    const oriEvt = Object.assign(new Event('deviceorientation'), {
      alpha: 112.345,
      beta: 35.5,
      gamma: -4.25,
      absolute: false,
      webkitCompassHeading: 247.89,
    });
    mockWin.dispatchEvent(oriEvt);

    // Emit Safari-style devicemotion (interval in seconds = 0.01667, raw deg/s rotationRate)
    const motEvt1 = Object.assign(new Event('devicemotion'), {
      interval: 0.01667,
      acceleration: { x: 0.1, y: 0.85, z: -0.2 },
      accelerationIncludingGravity: { x: 0.1, y: 6.5, z: 7.8 },
      rotationRate: { alpha: 57.2958, beta: 10.5, gamma: -5.25 },
    });
    mockWin.dispatchEvent(motEvt1);

    // Emit second sample with null linear acceleration (fallback test)
    const motEvt2 = Object.assign(new Event('devicemotion'), {
      interval: 16.666,
      acceleration: { x: null, y: null, z: null },
      accelerationIncludingGravity: { x: 0, y: 5.7, z: 7.9 },
      rotationRate: { alpha: null, beta: null, gamma: null },
    });
    mockWin.dispatchEvent(motEvt2);

    // Emit GPS fix (must be logged strictly to gps[], never moving docked fusion s)
    expect(gpsCb).not.toBeNull();
    gpsCb!({
      coords: {
        latitude: 1.2931234,
        longitude: 103.8558123,
        accuracy: 12.4,
        speed: 18.5,
        heading: 182.3,
        altitude: 21.7,
        altitudeAccuracy: null,
        toJSON: () => ({}),
      },
      timestamp: Date.now(),
      toJSON: () => ({}),
    });

    const log = await recorder.stop();
    expect(clearWatch).toHaveBeenCalledWith(77);
    expect(log!.samples).toHaveLength(2);

    const r0 = log!.samples[0];
    expect(r0[1]).toBe(0.0167); // Safari sub-1 interval precision preserved!
    expect(r0[8]).toBe(57.296); // RAW deg/s preserved before DEG2RAD conversion!
    expect(r0[9]).toBe(10.5);
    expect(r0[10]).toBe(-5.25);
    expect(r0[11]).toBe(112.35);
    expect(r0[12]).toBe(35.5);
    expect(r0[13]).toBe(-4.25);
    expect(r0[14]).toBe(0);
    expect(r0[15]).toBe(247.89); // webkitCompassHeading
    expect(r0[16]).toBe(90); // screenAngle

    const r1 = log!.samples[1];
    expect(r1[1]).toBe(16.67);
    expect(r1[2]).toBeNull();
    expect(r1[3]).toBeNull();
    expect(r1[4]).toBeNull();
    expect(r1[6]).toBe(5.7);
    expect(r1[8]).toBeNull();

    // GPS captured without altering docked RailFusionEngine s
    expect(log!.gps).toHaveLength(1);
    expect(log!.gps[0].lat).toBeCloseTo(1.293123, 5);
    expect(log!.gps[0].speedMps).toBe(18.5);
    expect(recorder.getReadout().fusion.s).toBe(0);

    recorder.dispose();
  });

  it('captures Android deviceorientationabsolute.alpha and auto-checkpoints on visibilitychange hidden / pagehide', async () => {
    const mockWin = new EventTarget() as EventTarget & {
      isSecureContext: boolean;
      devicePixelRatio: number;
      DeviceMotionEvent: Record<string, unknown>;
    };
    const mockDoc = new EventTarget() as EventTarget & { visibilityState: string };
    mockDoc.visibilityState = 'visible';
    mockWin.isSecureContext = true;
    mockWin.devicePixelRatio = 2.5;
    mockWin.DeviceMotionEvent = {};

    vi.stubGlobal('window', mockWin);
    vi.stubGlobal('document', mockDoc);
    vi.stubGlobal('DeviceMotionEvent', mockWin.DeviceMotionEvent);
    vi.stubGlobal('DeviceOrientationEvent', {});

    const recorder = new ImuFieldRecorder();
    expect(
      await recorder.start({
        route: getDtlRoute(),
        source: 'live',
        holdingStyle: 'flat_seat',
        facingDirection: 'sideways_left',
        gpsEnabled: false,
        notes: 'Android check',
      })
    ).toBe(true);
    const id = recorder.getCurrentLog()!.meta.id;
    createdSessionIds.push(id);

    mockWin.dispatchEvent(
      Object.assign(new Event('deviceorientationabsolute'), {
        alpha: 301.75,
        beta: 12.25,
        gamma: 1.5,
        absolute: true,
      })
    );
    mockWin.dispatchEvent(
      Object.assign(new Event('devicemotion'), {
        interval: 16.67,
        acceleration: { x: 0.2, y: 0.3, z: 0.0 },
        accelerationIncludingGravity: { x: 0.2, y: 2.4, z: 9.5 },
        rotationRate: { alpha: 1.2, beta: -0.3, gamma: 0.4 },
      })
    );

    // Backgrounding tab triggers immediate IndexedDB/fallback checkpoint
    mockDoc.visibilityState = 'hidden';
    mockDoc.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    await Promise.resolve();

    const saved = await loadSessionLog(id);
    expect(saved).not.toBeNull();
    expect(saved!.samples).toHaveLength(1);
    expect(saved!.samples[0][14]).toBe(1); // oriAbsolute
    expect(saved!.samples[0][15]).toBe(301.75); // deviceorientationabsolute.alpha

    // Add a marker, then fire pagehide immediately (even if previous checkpoint is settling)
    recorder.addMarker('DEPART');
    mockWin.dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    const savedAfterHide = await loadSessionLog(id);
    expect(savedAfterHide!.markers).toHaveLength(1);
    expect(savedAfterHide!.markers[0].type).toBe('DEPART');

    await recorder.stop();
    recorder.dispose();
  });
});

describe('serialization & export helpers', () => {
  it('round-trips compact JSON via serializeLogJson', () => {
    const log = makeDummyLog('json-1', '2026-12-04T11:22:33.000Z', 3);
    const serialized = serializeLogJson(log);
    expect(serialized).not.toContain('\n');
    expect(JSON.parse(serialized)).toEqual(log);
  });

  it('formats exact 26-column CSV with empty cells for nulls', () => {
    const log = makeDummyLog('csv-1', '2026-12-04T11:22:33.000Z', 4);
    const csv = serializeLogCsv(log);
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(5); // header + 4 rows
    expect(lines[0].split(',')).toEqual([...SAMPLE_COLUMNS]);

    const rowWithNull = lines[3].split(','); // sample index 2 had linAx = null, compassDeg = null
    expect(rowWithNull).toHaveLength(26);
    expect(rowWithNull[2]).toBe('');
    expect(rowWithNull[15]).toBe('');

    const emptyLog = makeDummyLog('csv-empty', '2026-12-04T11:22:33.000Z', 0);
    expect(serializeLogCsv(emptyLog)).toBe(`${SAMPLE_COLUMNS.join(',')}\n`);
  });

  it('builds informative text summary including markers and per-leg distances', () => {
    const log = makeDummyLog('sum-1', '2026-12-04T11:22:33.000Z', 10);
    log.markers.push(
      {
        id: 'm-1-0',
        tMs: 1000,
        epochMs: 1700000001000,
        type: 'DEPART',
        segmentIndex: 0,
        stationCode: 'NS18',
        stationName: 'Braddell',
        nextStationCode: 'NS19',
        fusionS: 0,
        fusionSpeedKmh: 0,
        fusionPhase: 'DOCKED',
      },
      {
        id: 'm-2-65000',
        tMs: 65000,
        epochMs: 1700000065000,
        type: 'ARRIVE_STATION',
        segmentIndex: 0,
        stationCode: 'NS19',
        stationName: 'Toa Payoh',
        nextStationCode: '',
        note: 'barely moved in app',
        fusionS: 112.4,
        fusionSpeedKmh: 0,
        fusionPhase: 'HOLDING',
      }
    );

    const text = buildTextSummary(log);
    expect(text).toContain('mrtview-imu-log-v1');
    expect(text).toContain('sum-1');
    expect(text).toContain('NSL');
    expect(text).toContain('NS18->NS19 (949m)');
    expect(text).toContain('s=112.4m');
    expect(text).toContain('DEPART NS18 Braddell -> NS19');
    expect(text).toContain('barely moved in app');
    expect(text).toContain('linAccel=90%'); // 9 of 10 non-null
  });

  it('builds filesystem-safe export filenames for live/sim and fwd/rev', () => {
    const liveLog = makeDummyLog('fn-1', '2026-12-04T19:15:02.456Z', 1);
    const liveName = buildExportFilename(liveLog, 'json');
    expect(liveName).toBe('mrtview-imu-NSL-NS18-fwd-20261204-191502.json');
    expect(liveName).not.toMatch(/[:/\\ ]/);

    const simRevLog = makeDummyLog('fn-2', '2026-12-04T07:08:09.000Z', 1);
    simRevLog.meta.source = 'simulator';
    simRevLog.meta.direction = 'reverse';
    expect(buildExportFilename(simRevLog, 'csv')).toBe(
      'mrtview-imu-NSL-NS18-rev-sim-20261204-070809.csv'
    );
  });
});
