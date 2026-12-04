#!/usr/bin/env node
/**
 * MRTview IRL IMU Field Tester — Offline Replay & Diagnostic CLI
 *
 * Zero-dependency Node ESM tool for analyzing `mrtview-imu-log-v1` JSON logs.
 * Usage:
 *   node scripts/replay-imu-log.mjs <path-to-log.json>
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const STANDARD_GRAVITY = 9.80665;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const CODE_TO_PHASE = ['DOCKED', 'LAUNCHING', 'CRUISING', 'BRAKING', 'HOLDING'];
const GT_PHASE_ORDER = [
  'STATION_STOP',
  'DOORS_CLOSED',
  'ACCEL',
  'CRUISE',
  'BRAKE',
  'SIGNAL_STOP',
];

const DEFAULT_COLUMNS = [
  'tMs',
  'intervalMs',
  'linAx',
  'linAy',
  'linAz',
  'gravAx',
  'gravAy',
  'gravAz',
  'rotAlpha',
  'rotBeta',
  'rotGamma',
  'oriAlpha',
  'oriBeta',
  'oriGamma',
  'oriAbsolute',
  'compassDeg',
  'screenAngle',
  'fSegIdx',
  'fS',
  'fV',
  'fRawAFwd',
  'fFiltAFwd',
  'fBiasFwd',
  'fRumble',
  'fAxisDeg',
  'fFlags',
];

function printUsage() {
  console.log('Usage: node scripts/replay-imu-log.mjs <path-to-log.json>');
  console.log('');
  console.log('Analyzes a mrtview-imu-log-v1 JSON log captured by tester.html and prints:');
  console.log('  - Session, route, holding style, and device metadata');
  console.log('  - Sample rate, evt.interval stats, and dropout gaps (> 100 ms)');
  console.log('  - Sensor channel population, |g| sanity, tilt drift, gyro units check');
  console.log('  - Ground-truth phase breakdown (ACCEL / CRUISE / BRAKE / STATION_STOP)');
  console.log('  - Per-leg distance & deceleration analysis (DEPART -> BRAKE -> ARRIVE)');
  console.log('  - Automated root-cause diagnostic flags');
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function fmt(v, dec = 2) {
  return isNum(v) ? v.toFixed(dec) : 'n/a';
}

function fmtSigned(v, dec = 3) {
  if (!isNum(v)) return 'n/a';
  return `${v >= 0 ? '+' : ''}${v.toFixed(dec)}`;
}

function fmtPct(count, total) {
  if (total <= 0) return '0.0%';
  return `${((count / total) * 100).toFixed(1)}%`;
}

function fmtClock(ms) {
  const sec = Math.max(0, ms / 1000);
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function wrapDeg(deg) {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLng = (lng2 - lng1) * DEG2RAD;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const a = s1 * s1 + Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * s2 * s2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function computeStats(values) {
  const n = values.length;
  if (n === 0) return null;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  let sq = 0;
  let sqRaw = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sq += d * d;
    sqRaw += values[i] * values[i];
  }
  const std = Math.sqrt(sq / n);
  const rms = Math.sqrt(sqRaw / n);
  return { n, mean, std, rms, min, max };
}

function quantileSorted(sorted, q) {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function unpackFlags(bits) {
  const safe = isNum(bits) ? bits | 0 : 0;
  return {
    phase: CODE_TO_PHASE[safe & 0x7] ?? 'DOCKED',
    axisLocked: (safe & 8) !== 0,
    handJitterGated: (safe & 16) !== 0,
    curveLockActive: (safe & 32) !== 0,
  };
}

function buildColumnIndex(columns) {
  const list = Array.isArray(columns) && columns.length > 0 ? columns : DEFAULT_COLUMNS;
  const map = {};
  for (let i = 0; i < DEFAULT_COLUMNS.length; i++) {
    map[DEFAULT_COLUMNS[i]] = i;
  }
  for (let i = 0; i < list.length; i++) {
    map[String(list[i])] = i;
  }
  return map;
}

function nextGtPhaseForMarker(type, currentPhase) {
  switch (type) {
    case 'DOORS_CLOSED':
      return 'DOORS_CLOSED';
    case 'DEPART':
      return 'ACCEL';
    case 'CRUISE':
      return 'CRUISE';
    case 'BRAKE_START':
      return 'BRAKE';
    case 'ARRIVE_STATION':
      return 'STATION_STOP';
    case 'SIGNAL_STOP':
      return 'SIGNAL_STOP';
    case 'SIGNAL_RESUME':
      return 'ACCEL';
    default:
      return currentPhase;
  }
}

function cosine3(a, b) {
  const na = Math.hypot(a[0], a[1], a[2]);
  const nb = Math.hypot(b[0], b[1], b[2]);
  if (na < 1e-6 || nb < 1e-6) return null;
  return (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb);
}

function computeFusionDistanceBetween(samples, col, startIdx, endIdx, routeSegments) {
  if (endIdx <= startIdx || samples.length === 0) return 0;
  let dist = 0;
  let prevSeg = samples[startIdx][col.fSegIdx];
  let prevS = samples[startIdx][col.fS];
  for (let i = startIdx + 1; i <= endIdx; i++) {
    const seg = samples[i][col.fSegIdx];
    const s = samples[i][col.fS];
    if (!isNum(seg) || !isNum(s) || !isNum(prevSeg) || !isNum(prevS)) {
      prevSeg = seg;
      prevS = s;
      continue;
    }
    if (seg === prevSeg) {
      if (s > prevS) dist += s - prevS;
    } else {
      const prevLen = routeSegments[prevSeg]?.lengthM ?? prevS;
      dist += Math.max(0, prevLen - prevS);
      // Account for any skipped intermediate segments (rare)
      if (seg > prevSeg + 1) {
        for (let k = prevSeg + 1; k < seg; k++) {
          dist += routeSegments[k]?.lengthM ?? 0;
        }
      }
      dist += Math.max(0, s);
    }
    prevSeg = seg;
    prevS = s;
  }
  return dist;
}

function hr(title) {
  const pad = Math.max(2, 68 - title.length);
  console.log(`\n== ${title} ${'='.repeat(pad)}`);
}

function analyzeLog(log, filePath) {
  const meta = log.meta ?? {};
  const samples = Array.isArray(log.samples) ? log.samples : [];
  const markers = Array.isArray(log.markers)
    ? [...log.markers].sort((a, b) => (a.tMs ?? 0) - (b.tMs ?? 0))
    : [];
  const gps = Array.isArray(log.gps)
    ? [...log.gps].sort((a, b) => (a.tMs ?? 0) - (b.tMs ?? 0))
    : [];
  const routeSegments = Array.isArray(meta.routeSegments) ? meta.routeSegments : [];
  const col = buildColumnIndex(log.columns);

  const n = samples.length;
  const firstT = n > 0 && isNum(samples[0][col.tMs]) ? samples[0][col.tMs] : 0;
  const lastT = n > 0 && isNum(samples[n - 1][col.tMs]) ? samples[n - 1][col.tMs] : 0;
  const spanMs = Math.max(0, lastT - firstT);
  const effectiveHz = n >= 2 && spanMs > 0 ? ((n - 1) * 1000) / spanMs : 0;
  const totalRouteM = routeSegments.reduce((acc, s) => acc + (s.lengthM ?? 0), 0);

  const flags = []; // { level: 'WARN' | 'INFO' | 'OK', msg: string }

  // ---------------------------------------------------------------------------
  // 1. Metadata
  // ---------------------------------------------------------------------------
  hr('SESSION & DEVICE METADATA');
  console.log(`File          : ${filePath}`);
  console.log(`Schema        : ${meta.schema ?? 'unknown'}`);
  console.log(`Session ID    : ${meta.id ?? 'unknown'} [${meta.source ?? 'unknown'}]`);
  console.log(
    `Timestamps    : ${meta.createdAtIso ?? 'n/a'} -> ${meta.endedAtIso ?? '(no end / crash checkpoint)'}`
  );
  console.log(
    `Route         : ${meta.lineId ?? '?'} (${meta.lineName ?? '?'}) | ${meta.startStationCode ?? '?'} -> ${meta.destinationName ?? '?'} (${meta.direction ?? '?'})`
  );
  console.log(
    `Route Length  : ${routeSegments.length} segments, ${Math.round(totalRouteM)} m total`
  );
  console.log(
    `Mounting      : holding=${meta.holdingStyle ?? '?'}, facing=${meta.facingDirection ?? '?'}, gpsEnabled=${Boolean(meta.gpsEnabled)}`
  );
  if (meta.notes && String(meta.notes).trim()) {
    console.log(`Notes         : ${String(meta.notes).trim()}`);
  }
  console.log(
    `Device        : platform=${meta.platform ?? '?'} | dpr=${meta.devicePixelRatio ?? '?'}`
  );
  console.log(`User-Agent    : ${meta.userAgent ?? '?'}`);

  if (n === 0) {
    console.log('\n[WARN] Log contains 0 IMU samples. Cannot compute sensor statistics.');
    if (markers.length > 0) {
      hr(`GROUND-TRUTH MARKERS (${markers.length})`);
      for (const m of markers) {
        console.log(
          `  [${fmtClock(m.tMs ?? 0)}] ${String(m.type).padEnd(15)} ${m.stationCode ?? ''} ${m.stationName ?? ''}${m.note ? `  "${m.note}"` : ''}`
        );
      }
    }
    return;
  }

  // ---------------------------------------------------------------------------
  // 2. Sample Rate & Timing Health
  // ---------------------------------------------------------------------------
  hr('SAMPLE RATE & TIMING');
  const dts = [];
  const intervals = [];
  const dropouts = [];
  let nonMonotonic = 0;
  const screenAngles = new Set();

  for (let i = 0; i < n; i++) {
    const r = samples[i];
    const iv = r[col.intervalMs];
    if (isNum(iv) && iv > 0) intervals.push(iv);
    if (isNum(r[col.screenAngle])) screenAngles.add(r[col.screenAngle]);

    if (i > 0) {
      const dt = r[col.tMs] - samples[i - 1][col.tMs];
      if (dt <= 0) {
        nonMonotonic++;
      } else {
        dts.push(dt);
        if (dt > 100) {
          dropouts.push({ tMs: r[col.tMs], dtMs: dt });
        }
      }
    }
  }

  const dtsSorted = [...dts].sort((a, b) => a - b);
  const ivSorted = [...intervals].sort((a, b) => a - b);

  console.log(
    `Samples       : ${n} over ${fmtClock(lastT)} (${(spanMs / 1000).toFixed(2)} s span) | effective ${fmt(effectiveHz, 1)} Hz (meta est: ${fmt(meta.sampleRateHzEstimate, 1)} Hz)`
  );
  if (dtsSorted.length > 0) {
    console.log(
      `dtMs (actual) : min=${fmt(dtsSorted[0], 2)}  med=${fmt(quantileSorted(dtsSorted, 0.5), 2)}  p95=${fmt(quantileSorted(dtsSorted, 0.95), 2)}  max=${fmt(dtsSorted[dtsSorted.length - 1], 2)} ms`
    );
  }
  if (ivSorted.length > 0) {
    const medIv = quantileSorted(ivSorted, 0.5);
    console.log(
      `evt.interval  : ${intervals.length}/${n} (${fmtPct(intervals.length, n)}) | min=${fmt(ivSorted[0], medIv < 1 ? 4 : 2)}  med=${fmt(medIv, medIv < 1 ? 4 : 2)}  max=${fmt(ivSorted[ivSorted.length - 1], medIv < 1 ? 4 : 2)}`
    );
    if (medIv > 0 && medIv < 1) {
      flags.push({
        level: 'INFO',
        msg: `Safari-style evt.interval detected (median=${medIv.toFixed(4)} s instead of ms). Live fusion uses performance.now() dt, which is unaffected, but any interval-based logic must normalize units.`,
      });
    }
  } else {
    console.log(`evt.interval  : 0/${n} (0.0%)`);
  }

  if (dropouts.length > 0) {
    const worst = dropouts.reduce((a, b) => (b.dtMs > a.dtMs ? b : a));
    console.log(
      `Dropouts >100m: ${dropouts.length} gaps | worst=${fmt(worst.dtMs, 1)} ms at [${fmtClock(worst.tMs)}]`
    );
    const severe = dropouts.filter((d) => d.dtMs > 250).length;
    if (severe > 0) {
      flags.push({
        level: 'WARN',
        msg: `${severe} severe sensor dropout gap(s) > 250 ms (worst ${worst.dtMs.toFixed(0)} ms at ${fmtClock(worst.tMs)}). RailFusionEngine skips dt >= 0.25 s, causing lost distance integration during tab sleep/throttling.`,
      });
    }
  } else {
    console.log('Dropouts >100m: 0 (clean continuous stream)');
  }
  if (nonMonotonic > 0) {
    console.log(`Non-monotonic : ${nonMonotonic} duplicate/backward timestamps`);
  }
  console.log(
    `Screen Angles : ${screenAngles.size > 0 ? Array.from(screenAngles).join('°, ') + '°' : 'n/a'}`
  );
  if (screenAngles.size > 1) {
    flags.push({
      level: 'WARN',
      msg: `Screen orientation changed mid-ride (${Array.from(screenAngles).join('° -> ')}°). Verify whether device axis orientation rotated without re-locking forward axis.`,
    });
  }
  if (effectiveHz > 0 && effectiveHz < 25) {
    flags.push({
      level: 'WARN',
      msg: `Low effective sample rate (${effectiveHz.toFixed(1)} Hz < 25 Hz). Rail rumble & low-pass filter dynamics assume ~50-60 Hz.`,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Sensor Channel Population & Gravity / Gyro Sanity
  // ---------------------------------------------------------------------------
  hr('SENSOR CHANNELS & SANITY');
  const linXs = [];
  const linYs = [];
  const linZs = [];
  const linMags = [];
  const gravXs = [];
  const gravYs = [];
  const gravZs = [];
  const gravMags = [];
  const gravTiltDegs = [];
  const rotAlphas = [];
  const rotBetas = [];
  const rotGammas = [];
  const oriBetas = [];
  const oriGammas = [];
  let oriCount = 0;
  let oriAbsCount = 0;
  let compassCount = 0;
  const gyroRatios = [];
  const gyroSigns = [];

  for (let i = 0; i < n; i++) {
    const r = samples[i];
    const lx = r[col.linAx];
    const ly = r[col.linAy];
    const lz = r[col.linAz];
    if (isNum(lx) && isNum(ly) && isNum(lz)) {
      linXs.push(lx);
      linYs.push(ly);
      linZs.push(lz);
      linMags.push(Math.hypot(lx, ly, lz));
    }

    const gx = r[col.gravAx];
    const gy = r[col.gravAy];
    const gz = r[col.gravAz];
    if (isNum(gx) && isNum(gy) && isNum(gz)) {
      const mag = Math.hypot(gx, gy, gz);
      gravXs.push(gx);
      gravYs.push(gy);
      gravZs.push(gz);
      gravMags.push(mag);
      if (mag > 0.5) {
        const clamped = Math.max(-1, Math.min(1, gz / mag));
        gravTiltDegs.push(Math.acos(clamped) * RAD2DEG);
      }
    }

    const ra = r[col.rotAlpha];
    const rb = r[col.rotBeta];
    const rg = r[col.rotGamma];
    if (isNum(ra)) rotAlphas.push(ra);
    if (isNum(rb)) rotBetas.push(rb);
    if (isNum(rg)) rotGammas.push(rg);

    const oa = r[col.oriAlpha];
    const ob = r[col.oriBeta];
    const og = r[col.oriGamma];
    if (isNum(oa) || isNum(ob) || isNum(og)) oriCount++;
    if (isNum(ob)) oriBetas.push(ob);
    if (isNum(og)) oriGammas.push(og);
    if (r[col.oriAbsolute] === 1) oriAbsCount++;
    if (isNum(r[col.compassDeg])) compassCount++;

    // Compare numerical d(oriAlpha)/dt against projected rotationRate to catch rad/s vs deg/s mismatch
    if (i > 0 && isNum(oa) && isNum(samples[i - 1][col.oriAlpha]) && isNum(ra)) {
      const dtSec = (r[col.tMs] - samples[i - 1][col.tMs]) / 1000;
      if (dtSec >= 0.005 && dtSec <= 0.08) {
        const dAlphaDegPerS = wrapDeg(oa - samples[i - 1][col.oriAlpha]) / dtSec;
        if (Math.abs(dAlphaDegPerS) >= 12 && Math.abs(dAlphaDegPerS) <= 360) {
          const bRad = (isNum(ob) ? ob : 0) * DEG2RAD;
          const gRad = (isNum(og) ? og : 0) * DEG2RAD;
          const rbVal = isNum(rb) ? rb : 0;
          const rgVal = isNum(rg) ? rg : 0;
          const z1 = -rbVal * Math.sin(gRad) + ra * Math.cos(gRad);
          const omegaUp = rgVal * Math.sin(bRad) + z1 * Math.cos(bRad);
          if (Math.abs(omegaUp) > 0.05) {
            gyroRatios.push(Math.abs(dAlphaDegPerS) / Math.abs(omegaUp));
            gyroSigns.push(Math.sign(dAlphaDegPerS * omegaUp));
          }
        }
      }
    }
  }

  const linFrac = linMags.length / n;
  const gravFrac = gravMags.length / n;
  const gyroFrac = rotAlphas.length / n;

  console.log(
    `linAccel      : ${linMags.length}/${n} (${fmtPct(linMags.length, n)})` +
      (linMags.length > 0
        ? ` | |a| mean=${fmt(computeStats(linMags).mean, 3)} max=${fmt(computeStats(linMags).max, 3)} m/s²`
        : ' [MISSING]')
  );
  if (linMags.length > 0) {
    const sx = computeStats(linXs);
    const sy = computeStats(linYs);
    const sz = computeStats(linZs);
    console.log(
      `  axes (m/s²) : x=${fmtSigned(sx.mean, 3)}±${fmt(sx.std, 3)}  y=${fmtSigned(sy.mean, 3)}±${fmt(sy.std, 3)}  z=${fmtSigned(sz.mean, 3)}±${fmt(sz.std, 3)}`
    );
  }

  console.log(
    `gravAccel     : ${gravMags.length}/${n} (${fmtPct(gravMags.length, n)})` +
      (gravMags.length > 0
        ? ` | |g| mean=${fmt(computeStats(gravMags).mean, 3)} (min=${fmt(computeStats(gravMags).min, 2)}, max=${fmt(computeStats(gravMags).max, 2)}, std=${fmt(computeStats(gravMags).std, 3)}) m/s²`
        : ' [MISSING]')
  );
  if (gravMags.length > 0) {
    const gxS = computeStats(gravXs);
    const gyS = computeStats(gravYs);
    const gzS = computeStats(gravZs);
    const tiltS = computeStats(gravTiltDegs);
    console.log(
      `  axes (m/s²) : x=${fmtSigned(gxS.mean, 2)}  y=${fmtSigned(gyS.mean, 2)}  z=${fmtSigned(gzS.mean, 2)} | tilt from +Z: mean=${fmt(tiltS?.mean, 1)}° range=${fmt((tiltS?.max ?? 0) - (tiltS?.min ?? 0), 1)}°`
    );

    const gMagMean = computeStats(gravMags).mean;
    if (gMagMean > 0.5 && gMagMean < 2.0) {
      flags.push({
        level: 'WARN',
        msg: `|accelerationIncludingGravity| mean is ${gMagMean.toFixed(3)} (~1 G instead of 9.81 m/s²). Device appears to report normalized Gs!`,
      });
    } else if (Math.abs(gMagMean - STANDARD_GRAVITY) > 1.0) {
      flags.push({
        level: 'WARN',
        msg: `|accelerationIncludingGravity| mean is ${gMagMean.toFixed(2)} m/s² (expected ~9.81 m/s²). Check accelerometer calibration or scale.`,
      });
    }

    if (gzS.mean < -2.0 && oriBetas.length > 0) {
      const bMean = computeStats(oriBetas).mean;
      const gMean = oriGammas.length > 0 ? computeStats(oriGammas).mean : 0;
      if (Math.abs(bMean) < 75 && Math.abs(gMean) < 75) {
        flags.push({
          level: 'WARN',
          msg: `gravAz mean is NEGATIVE (${gzS.mean.toFixed(2)} m/s²) while orientation looks face-up (beta=${bMean.toFixed(1)}°, gamma=${gMean.toFixed(1)}°). Classic iOS Safari negated accelerometer sign convention!`,
        });
      }
    }
  }

  console.log(
    `gyro (deg/s)  : ${rotAlphas.length}/${n} (${fmtPct(rotAlphas.length, n)})` +
      (rotAlphas.length > 0
        ? ` | α rms=${fmt(computeStats(rotAlphas).rms, 2)}  β rms=${fmt(computeStats(rotBetas)?.rms, 2)}  γ rms=${fmt(computeStats(rotGammas)?.rms, 2)}`
        : ' [MISSING]')
  );

  console.log(
    `orientation   : ${oriCount}/${n} (${fmtPct(oriCount, n)}) | absolute=${fmtPct(oriAbsCount, n)} | compass=${fmtPct(compassCount, n)}`
  );
  if (oriBetas.length > 0 || oriGammas.length > 0) {
    const bS = computeStats(oriBetas);
    const gS = computeStats(oriGammas);
    const bDrift =
      oriBetas.length >= 2 ? oriBetas[oriBetas.length - 1] - oriBetas[0] : 0;
    const gDrift =
      oriGammas.length >= 2 ? oriGammas[oriGammas.length - 1] - oriGammas[0] : 0;
    console.log(
      `  tilt (deg)  : beta=${fmt(bS?.mean, 1)}° [${fmt(bS?.min, 1)}..${fmt(bS?.max, 1)}, Δ=${fmtSigned(bDrift, 1)}°] | gamma=${fmt(gS?.mean, 1)}° [${fmt(gS?.min, 1)}..${fmt(gS?.max, 1)}, Δ=${fmtSigned(gDrift, 1)}°]`
    );
    const maxTiltRange = Math.max(
      bS ? bS.max - bS.min : 0,
      gS ? gS.max - gS.min : 0
    );
    const hadPhoneMoved = markers.some((m) => m.type === 'PHONE_MOVED');
    if (maxTiltRange > 25 && !hadPhoneMoved) {
      flags.push({
        level: 'INFO',
        msg: `Large phone tilt excursion (${maxTiltRange.toFixed(1)}° range) without a PHONE_MOVED marker. Check for gravity-tilt leakage into horizontal acceleration.`,
      });
    }
  }

  if (linFrac < 0.5) {
    flags.push({
      level: 'WARN',
      msg: `OS linear acceleration (evt.acceleration) was missing on ${fmtPct(n - linMags.length, n)} of samples! OrientationProcessor falls back to a 0.8 s high-pass filter on raw gravity, which destroys sustained 10-20 s MRT accel & braking pulses!`,
    });
  }
  if (gravFrac < 0.5) {
    flags.push({
      level: 'INFO',
      msg: `accelerationIncludingGravity missing on ${fmtPct(n - gravMags.length, n)} of samples.`,
    });
  }
  if (gyroFrac < 0.5) {
    flags.push({
      level: 'INFO',
      msg: `Gyroscope (rotationRate) missing on ${fmtPct(n - rotAlphas.length, n)} of samples (tunnel curvature matching disabled).`,
    });
  }
  if (oriCount / n < 0.5) {
    flags.push({
      level: 'WARN',
      msg: `DeviceOrientation (beta/gamma) missing on ${fmtPct(n - oriCount, n)} of samples! Tilt compensation defaults to 0° (flat phone), attenuating forward acceleration by cos(tilt).`,
    });
  }

  if (gyroRatios.length >= 10) {
    gyroRatios.sort((a, b) => a - b);
    const medRatio = quantileSorted(gyroRatios, 0.5);
    const signSum = gyroSigns.reduce((a, b) => a + b, 0);
    console.log(
      `  gyro check  : |d(oriAlpha)/dt| / |omegaUp| median=${fmt(medRatio, 2)} (n=${gyroRatios.length}, expected ~1.00)`
    );
    if (medRatio > 35 && medRatio < 90) {
      flags.push({
        level: 'WARN',
        msg: `Gyro unit mismatch! |d(oriAlpha)/dt| / |rotationRate| median = ${medRatio.toFixed(1)} (~57.3 = rad/s reported instead of deg/s). Multiplying again by DEG2RAD shrinks yaw 57x!`,
      });
    } else if (medRatio > 0.008 && medRatio < 0.03) {
      flags.push({
        level: 'WARN',
        msg: `Gyro scale mismatch! |d(oriAlpha)/dt| / |rotationRate| median = ${medRatio.toFixed(4)} (~1/57.3).`,
      });
    }
    if (signSum < -gyroSigns.length * 0.5) {
      flags.push({
        level: 'INFO',
        msg: `Gyro yaw sign appears opposite to d(oriAlpha)/dt across ${gyroSigns.length} turning samples.`,
      });
    }
  }

  if (gps.length > 0) {
    let gpsDistM = 0;
    let maxGpsSpeedKmh = 0;
    for (let i = 0; i < gps.length; i++) {
      if (isNum(gps[i].speedMps)) {
        maxGpsSpeedKmh = Math.max(maxGpsSpeedKmh, gps[i].speedMps * 3.6);
      }
      if (i > 0) {
        gpsDistM += haversineM(gps[i - 1].lat, gps[i - 1].lng, gps[i].lat, gps[i].lng);
      }
    }
    console.log(
      `GPS ref       : ${gps.length} fixes | haversine=${Math.round(gpsDistM)} m | maxSpeed=${fmt(maxGpsSpeedKmh, 1)} km/h`
    );
  } else {
    console.log('GPS ref       : 0 fixes');
  }

  // ---------------------------------------------------------------------------
  // 4. Ground-Truth Marker Timeline
  // ---------------------------------------------------------------------------
  hr(`GROUND-TRUTH MARKERS (${markers.length})`);
  if (markers.length === 0) {
    console.log('  (no ground-truth markers logged — all samples analyzed under STATION_STOP)');
  } else {
    for (const m of markers) {
      const dest = m.nextStationCode ? ` -> ${m.nextStationCode}` : '';
      const seg = routeSegments[m.segmentIndex];
      const segLenStr = seg ? `/${Math.round(seg.lengthM)}m` : '';
      const noteStr = m.note ? `  "${m.note}"` : '';
      console.log(
        `  [${fmtClock(m.tMs ?? 0)}] ${String(m.type).padEnd(14)} seg=${m.segmentIndex} ${m.stationCode ?? ''} ${m.stationName ?? ''}${dest} | app s=${fmt(m.fusionS, 1)}${segLenStr}, ${fmt(m.fusionSpeedKmh, 1)} km/h, ${m.fusionPhase ?? '?'}${noteStr}`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Phase-by-Phase Sensor & Fusion Breakdown
  // ---------------------------------------------------------------------------
  const buckets = new Map();
  for (const p of GT_PHASE_ORDER) {
    buckets.set(p, {
      count: 0,
      durSec: 0,
      linMag: [],
      linX: [],
      linY: [],
      linZ: [],
      gravDev: [],
      rawAFwd: [],
      filtAFwd: [],
      biasFwd: [],
      rumble: [],
      velKmh: [],
      axisLocked: 0,
      jitterGated: 0,
      curveLocked: 0,
      deadbandClipped: 0,
      intRawDv: 0,
      intFiltDv: 0,
      intDistM: 0,
      fusionPhases: {},
    });
  }

  let mCursor = 0;
  let activeGtPhase = 'STATION_STOP';
  const sampleGtPhases = new Array(n);

  for (let i = 0; i < n; i++) {
    const r = samples[i];
    const tMs = r[col.tMs];
    while (mCursor < markers.length && markers[mCursor].tMs <= tMs) {
      activeGtPhase = nextGtPhaseForMarker(markers[mCursor].type, activeGtPhase);
      mCursor++;
    }
    sampleGtPhases[i] = activeGtPhase;

    const b = buckets.get(activeGtPhase);
    const dtSec =
      i > 0
        ? Math.min(0.25, Math.max(0, (tMs - samples[i - 1][col.tMs]) / 1000))
        : 1 / 60;
    b.count++;
    b.durSec += dtSec;

    const lx = r[col.linAx];
    const ly = r[col.linAy];
    const lz = r[col.linAz];
    if (isNum(lx) && isNum(ly) && isNum(lz)) {
      b.linX.push(lx);
      b.linY.push(ly);
      b.linZ.push(lz);
      b.linMag.push(Math.hypot(lx, ly, lz));
    }

    const gx = r[col.gravAx];
    const gy = r[col.gravAy];
    const gz = r[col.gravAz];
    if (isNum(gx) && isNum(gy) && isNum(gz)) {
      b.gravDev.push(Math.hypot(gx, gy, gz) - STANDARD_GRAVITY);
    }

    const rawA = r[col.fRawAFwd];
    const filtA = r[col.fFiltAFwd];
    const bias = r[col.fBiasFwd];
    const rumble = r[col.fRumble];
    const vel = r[col.fV];

    if (isNum(rawA)) {
      b.rawAFwd.push(rawA);
      b.intRawDv += rawA * dtSec;
    }
    if (isNum(filtA)) {
      b.filtAFwd.push(filtA);
      b.intFiltDv += filtA * dtSec;
      const absA = Math.abs(filtA);
      if (absA > 0.005 && absA < 0.055) b.deadbandClipped++;
    }
    if (isNum(bias)) b.biasFwd.push(bias);
    if (isNum(rumble)) b.rumble.push(rumble);
    if (isNum(vel)) {
      b.velKmh.push(vel * 3.6);
      b.intDistM += vel * dtSec;
    }

    const uf = unpackFlags(r[col.fFlags]);
    if (uf.axisLocked) b.axisLocked++;
    if (uf.handJitterGated) b.jitterGated++;
    if (uf.curveLockActive) b.curveLocked++;
    b.fusionPhases[uf.phase] = (b.fusionPhases[uf.phase] ?? 0) + 1;
  }

  hr('GROUND-TRUTH PHASE BREAKDOWN');
  for (const p of GT_PHASE_ORDER) {
    const b = buckets.get(p);
    if (b.count === 0) continue;
    const linMS = computeStats(b.linMag);
    const gDevS = computeStats(b.gravDev);
    const rawS = computeStats(b.rawAFwd);
    const filtS = computeStats(b.filtAFwd);
    const biasS = computeStats(b.biasFwd);
    const rumS = computeStats(b.rumble);
    const velS = computeStats(b.velKmh);
    const phaseDist = Object.entries(b.fusionPhases)
      .sort((a, c) => c[1] - a[1])
      .map(([k, v]) => `${k}:${Math.round((v / b.count) * 100)}%`)
      .join(' ');

    console.log(
      `\n[${p}]  n=${b.count}  dur=${b.durSec.toFixed(1)} s  | locked=${fmtPct(b.axisLocked, b.count)}  gated=${fmtPct(b.jitterGated, b.count)}  curve=${fmtPct(b.curveLocked, b.count)}`
    );
    if (linMS) {
      const mx = computeStats(b.linX).mean;
      const my = computeStats(b.linY).mean;
      const mz = computeStats(b.linZ).mean;
      console.log(
        `  linAccel    : |a| mean=${fmt(linMS.mean, 3)} min=${fmt(linMS.min, 3)} max=${fmt(linMS.max, 3)} | vec=(${fmtSigned(mx, 3)}, ${fmtSigned(my, 3)}, ${fmtSigned(mz, 3)}) m/s²`
      );
    }
    if (gDevS) {
      console.log(
        `  |grav|-g    : mean=${fmtSigned(gDevS.mean, 3)}  min=${fmtSigned(gDevS.min, 3)}  max=${fmtSigned(gDevS.max, 3)} m/s²`
      );
    }
    if (rawS && filtS) {
      console.log(
        `  fRawAFwd    : mean=${fmtSigned(rawS.mean, 3)}  min=${fmtSigned(rawS.min, 3)}  max=${fmtSigned(rawS.max, 3)} | ∫dt=${fmtSigned(b.intRawDv, 2)} m/s`
      );
      console.log(
        `  fFiltAFwd   : mean=${fmtSigned(filtS.mean, 3)}  min=${fmtSigned(filtS.min, 3)}  max=${fmtSigned(filtS.max, 3)} | ∫dt=${fmtSigned(b.intFiltDv, 2)} m/s`
      );
    }
    console.log(
      `  fusion      : v mean=${fmt(velS?.mean, 1)} max=${fmt(velS?.max, 1)} km/h | ∫v dt=${fmt(b.intDistM, 1)} m | bias=${fmtSigned(biasS?.mean, 4)} | rumble=${fmt(rumS?.mean, 4)}`
    );
    console.log(`  app phases  : ${phaseDist}`);
  }

  // Global phase-level root-cause checks
  const accelB = buckets.get('ACCEL');
  const cruiseB = buckets.get('CRUISE');
  const brakeB = buckets.get('BRAKE');
  const stopB = buckets.get('STATION_STOP');

  const movingSamples = accelB.count + cruiseB.count + brakeB.count;
  const movingGated = accelB.jitterGated + cruiseB.jitterGated + brakeB.jitterGated;
  const movingLocked = accelB.axisLocked + cruiseB.axisLocked + brakeB.axisLocked;

  if (movingSamples > 30 && movingGated / movingSamples > 0.15) {
    flags.push({
      level: 'WARN',
      msg: `Excessive hand-jitter gating during motion: ${fmtPct(movingGated, movingSamples)} of ACCEL/CRUISE/BRAKE samples were gated (damping lpf2 toward 0)!`,
    });
  }
  if (movingSamples > 90 && movingLocked === 0) {
    flags.push({
      level: 'WARN',
      msg: 'Forward axis lock NEVER engaged during recorded motion! Without axis lock, braking uses unprojected or magnitude signal instead of signed negative deceleration.',
    });
  }
  if (stopB.biasFwd.length > 10) {
    const absBias = Math.abs(computeStats(stopB.biasFwd).mean);
    if (absBias > 0.12) {
      flags.push({
        level: 'WARN',
        msg: `Large resting forward bias estimate (${fmtSigned(computeStats(stopB.biasFwd).mean, 3)} m/s²). Check for tilt drift or bias contamination during departure.`,
      });
    }
  }
  if (cruiseB.count > 30 && cruiseB.filtAFwd.length > 0) {
    const cMean = computeStats(cruiseB.filtAFwd).mean;
    if (cMean < -0.08) {
      flags.push({
        level: 'WARN',
        msg: `CRUISE mean fFiltAFwd is strongly negative (${fmtSigned(cMean, 3)} m/s², ∫dv=${fmtSigned(cruiseB.intFiltDv, 1)} m/s) — classic OS gravity-filter rebound/droop tail draining speed mid-tunnel!`,
      });
    }
  }
  if (accelB.count > 20 && brakeB.count > 20) {
    const aMean = computeStats(accelB.filtAFwd).mean;
    const bMean = computeStats(brakeB.filtAFwd).mean;
    const bMin = computeStats(brakeB.filtAFwd).min;

    if (aMean < -0.15 && bMean > 0.15) {
      flags.push({
        level: 'WARN',
        msg: `Inverted forward acceleration sign! ACCEL mean=${fmtSigned(aMean, 3)} m/s² while BRAKE mean=${fmtSigned(bMean, 3)} m/s² (likely inverted phone accel convention or backward axis lock).`,
      });
    }
    if (bMin > -0.22) {
      flags.push({
        level: 'WARN',
        msg: `Missing negative braking pulse! During ground-truth BRAKE (${brakeB.durSec.toFixed(1)} s), min fFiltAFwd was ${fmtSigned(bMin, 3)} m/s² — never crossed RailFusionEngine's -0.22 m/s² BRAKING threshold!`,
      });
    } else if (bMean > -0.1) {
      flags.push({
        level: 'WARN',
        msg: `Weak/drooping braking signal: BRAKE mean fFiltAFwd was only ${fmtSigned(bMean, 3)} m/s² (min ${fmtSigned(bMin, 3)} m/s², expected ~-0.4 to -0.8 m/s²).`,
      });
    }
    if (accelB.linX.length > 10 && brakeB.linX.length > 10) {
      const aVec = [
        computeStats(accelB.linX).mean,
        computeStats(accelB.linY).mean,
        computeStats(accelB.linZ).mean,
      ];
      const bVec = [
        computeStats(brakeB.linX).mean,
        computeStats(brakeB.linY).mean,
        computeStats(brakeB.linZ).mean,
      ];
      const cos = cosine3(aVec, bVec);
      if (cos !== null && cos > -0.4) {
        flags.push({
          level: 'WARN',
          msg: `ACCEL vs BRAKE mean 3D linAccel vectors are NOT opposite (cos=${cos.toFixed(2)}, expected near -1.0). Suggests phone rotation mid-leg, gravity-filter droop, or dominant tilt leakage.`,
        });
      }
    }
    if (
      accelB.deadbandClipped / accelB.count > 0.45 &&
      Math.abs(aMean) < 0.15
    ) {
      flags.push({
        level: 'WARN',
        msg: `Heavy deadband/attenuation during ACCEL: ${fmtPct(accelB.deadbandClipped, accelB.count)} of samples had |fFiltAFwd| < 0.055 m/s² (mean=${fmtSigned(aMean, 3)}).`,
      });
    }
  } else if (brakeB.count > 20) {
    const bMin = computeStats(brakeB.filtAFwd).min;
    if (bMin > -0.22) {
      flags.push({
        level: 'WARN',
        msg: `Missing negative braking pulse! During BRAKE, min fFiltAFwd=${fmtSigned(bMin, 3)} m/s² (threshold is -0.22 m/s²).`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Per-Leg Breakdown (DEPART -> BRAKE_START -> ARRIVE_STATION)
  // ---------------------------------------------------------------------------
  const legs = [];
  let curLeg = null;
  for (const m of markers) {
    if (m.type === 'DEPART') {
      if (curLeg) legs.push(curLeg);
      curLeg = {
        depart: m,
        cruise: null,
        brake: null,
        arrive: null,
        segmentIndex: m.segmentIndex,
      };
    } else if (curLeg && m.type === 'CRUISE' && !curLeg.cruise) {
      curLeg.cruise = m;
    } else if (curLeg && m.type === 'BRAKE_START' && !curLeg.brake) {
      curLeg.brake = m;
    } else if (m.type === 'ARRIVE_STATION') {
      if (curLeg) {
        curLeg.arrive = m;
        curLeg.segmentIndex = m.segmentIndex;
        legs.push(curLeg);
        curLeg = null;
      }
    }
  }
  if (curLeg) legs.push(curLeg);

  hr(`PER-LEG BREAKDOWN (${legs.length})`);
  if (legs.length === 0) {
    console.log('  (no DEPART markers logged)');
  } else {
    for (let li = 0; li < legs.length; li++) {
      const leg = legs[li];
      const seg = routeSegments[leg.segmentIndex];
      const trueLen = seg?.lengthM ?? 0;
      const tStart = leg.depart.tMs;
      const tEnd = leg.arrive ? leg.arrive.tMs : lastT;
      const label = seg
        ? `${seg.fromCode} ${seg.fromName} -> ${seg.toCode} ${seg.toName} (${Math.round(trueLen)} m)`
        : `seg#${leg.segmentIndex} (${leg.depart.stationCode} -> ${leg.arrive?.stationCode ?? '?'})`;

      // Find sample index range [i0..i1]
      let i0 = samples.findIndex((r) => r[col.tMs] >= tStart);
      if (i0 < 0) i0 = 0;
      let i1 = n - 1;
      for (let i = i0; i < n; i++) {
        if (samples[i][col.tMs] <= tEnd) i1 = i;
        else break;
      }

      const travelSec = Math.max(0.01, (tEnd - tStart) / 1000);
      const avgTrueKmh = trueLen > 0 ? (trueLen / travelSec) * 3.6 : NaN;
      const fusionDistM = computeFusionDistanceBetween(
        samples,
        col,
        i0,
        i1,
        routeSegments
      );

      let peakV = 0;
      const seenPhases = new Set();
      const legAccelA = [];
      const legCruiseA = [];
      const legBrakeA = [];
      const legAccelLin = [];
      const legBrakeLin = [];
      let intFiltDist = 0;
      let intRawV = 0;
      let intFiltV = 0;
      let legTiltMin = Infinity;
      let legTiltMax = -Infinity;

      for (let i = i0; i <= i1; i++) {
        const r = samples[i];
        const dtSec =
          i > i0
            ? Math.min(0.25, Math.max(0, (r[col.tMs] - samples[i - 1][col.tMs]) / 1000))
            : 1 / 60;
        const v = r[col.fV];
        if (isNum(v) && v > peakV) peakV = v;
        const uf = unpackFlags(r[col.fFlags]);
        seenPhases.add(uf.phase);

        const fa = r[col.fFiltAFwd];
        const ra = r[col.fRawAFwd];
        if (isNum(ra)) intRawV += ra * dtSec;
        if (isNum(fa)) {
          intFiltV = Math.max(0, intFiltV + fa * dtSec);
          intFiltDist += intFiltV * dtSec;
        }
        if (isNum(r[col.oriBeta])) {
          legTiltMin = Math.min(legTiltMin, r[col.oriBeta]);
          legTiltMax = Math.max(legTiltMax, r[col.oriBeta]);
        }

        const gt = sampleGtPhases[i];
        const hasLin = isNum(r[col.linAx]) && isNum(r[col.linAy]) && isNum(r[col.linAz]);
        if (gt === 'ACCEL') {
          if (isNum(fa)) legAccelA.push(fa);
          if (hasLin) legAccelLin.push([r[col.linAx], r[col.linAy], r[col.linAz]]);
        } else if (gt === 'CRUISE') {
          if (isNum(fa)) legCruiseA.push(fa);
        } else if (gt === 'BRAKE') {
          if (isNum(fa)) legBrakeA.push(fa);
          if (hasLin) legBrakeLin.push([r[col.linAx], r[col.linAy], r[col.linAz]]);
        }
      }

      const ratioPct = trueLen > 0 ? (fusionDistM / trueLen) * 100 : NaN;
      const errM = trueLen > 0 ? fusionDistM - trueLen : NaN;
      const statusTag = leg.arrive ? '' : ' [INCOMPLETE - NO ARRIVE MARKER]';

      console.log(`\nLeg ${li + 1}: ${label}${statusTag}`);
      console.log(
        `  Window      : [${fmtClock(tStart)} -> ${fmtClock(tEnd)}] (${travelSec.toFixed(1)} s) | true avg=${fmt(avgTrueKmh, 1)} km/h`
      );
      console.log(
        `  Distance    : app=${fmt(fusionDistM, 1)} m vs true=${fmt(trueLen, 1)} m (${fmt(ratioPct, 1)}%, err=${fmtSigned(errM, 1)} m) | naive ∫∫filtA=${fmt(intFiltDist, 1)} m`
      );
      console.log(
        `  Speed/Phase : peak app=${fmt(peakV * 3.6, 1)} km/h | seen=${Array.from(seenPhases).join(', ')} | end ∫rawA dt=${fmtSigned(intRawV, 2)} m/s`
      );

      if (legAccelA.length > 0) {
        const sA = computeStats(legAccelA);
        // Check first third vs last third of ACCEL to diagnose OS gravity-filter droop
        let droopStr = '';
        if (legAccelA.length >= 90) {
          const third = Math.floor(legAccelA.length / 3);
          const firstMean = computeStats(legAccelA.slice(0, third)).mean;
          const lastMean = computeStats(legAccelA.slice(legAccelA.length - third)).mean;
          droopStr = ` (first 1/3=${fmtSigned(firstMean, 3)}, last 1/3=${fmtSigned(lastMean, 3)})`;
          if (firstMean > 0.2 && lastMean < firstMean * 0.4) {
            flags.push({
              level: 'WARN',
              msg: `Leg ${li + 1} (${seg?.fromCode ?? '?'}->${seg?.toCode ?? '?'}): OS gravity-filter DROOP during ACCEL! First-third fFiltAFwd=${fmtSigned(firstMean, 3)} dropped to ${fmtSigned(lastMean, 3)} m/s² while train was still accelerating.`,
            });
          }
        }
        console.log(
          `  ACCEL aFwd  : mean=${fmtSigned(sA.mean, 3)}  max=${fmtSigned(sA.max, 3)} m/s²${droopStr}`
        );
      }
      if (legCruiseA.length > 0) {
        const sC = computeStats(legCruiseA);
        console.log(
          `  CRUISE aFwd : mean=${fmtSigned(sC.mean, 3)}  min=${fmtSigned(sC.min, 3)}  max=${fmtSigned(sC.max, 3)} m/s²`
        );
      }
      if (legBrakeA.length > 0) {
        const sB = computeStats(legBrakeA);
        console.log(
          `  BRAKE aFwd  : mean=${fmtSigned(sB.mean, 3)}  min=${fmtSigned(sB.min, 3)}  max=${fmtSigned(sB.max, 3)} m/s²`
        );
      }
      if (legAccelLin.length >= 10 && legBrakeLin.length >= 10) {
        const meanVec = (arr) => {
          let x = 0;
          let y = 0;
          let z = 0;
          for (const v of arr) {
            x += v[0];
            y += v[1];
            z += v[2];
          }
          return [x / arr.length, y / arr.length, z / arr.length];
        };
        const cos = cosine3(meanVec(legAccelLin), meanVec(legBrakeLin));
        if (cos !== null) {
          console.log(
            `  Vec Align   : cos(ACCEL, BRAKE) = ${fmtSigned(cos, 3)} (ideal = -1.000)`
          );
        }
      }
      if (Number.isFinite(legTiltMin) && Number.isFinite(legTiltMax)) {
        console.log(
          `  Tilt Beta   : ${fmt(legTiltMin, 1)}° .. ${fmt(legTiltMax, 1)}° (span ${fmt(legTiltMax - legTiltMin, 1)}°)`
        );
      }

      // Per-leg GPS haversine reference if available
      const legGps = gps.filter((g) => g.tMs >= tStart && g.tMs <= tEnd);
      if (legGps.length >= 2) {
        let gDist = 0;
        for (let k = 1; k < legGps.length; k++) {
          gDist += haversineM(
            legGps[k - 1].lat,
            legGps[k - 1].lng,
            legGps[k].lat,
            legGps[k].lng
          );
        }
        console.log(
          `  GPS Ref     : ${legGps.length} fixes, haversine=${Math.round(gDist)} m`
        );
      }

      if (leg.arrive && trueLen > 100) {
        if (fusionDistM / trueLen < 0.55) {
          flags.push({
            level: 'WARN',
            msg: `Leg ${li + 1} (${seg?.fromCode ?? '?'}->${seg?.toCode ?? '?'}): severe distance UNDER-reporting (${fusionDistM.toFixed(0)} m vs ${trueLen.toFixed(0)} m = ${ratioPct.toFixed(0)}%).`,
          });
        } else if (fusionDistM / trueLen > 1.35) {
          flags.push({
            level: 'WARN',
            msg: `Leg ${li + 1} (${seg?.fromCode ?? '?'}->${seg?.toCode ?? '?'}): distance OVER-reporting (${fusionDistM.toFixed(0)} m vs ${trueLen.toFixed(0)} m = ${ratioPct.toFixed(0)}%).`,
          });
        }
        if (leg.brake && !seenPhases.has('BRAKING')) {
          flags.push({
            level: 'WARN',
            msg: `Leg ${li + 1} (${seg?.fromCode ?? '?'}->${seg?.toCode ?? '?'}): user tapped BRAKE_START but live RailFusionEngine NEVER entered BRAKING phase!`,
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Automated Root-Cause Diagnostic Flags
  // ---------------------------------------------------------------------------
  hr('AUTOMATED DIAGNOSTIC FLAGS');
  if (flags.length === 0) {
    console.log('  [OK] No obvious sensor, sign, droop, gating, or distance anomalies flagged.');
  } else {
    for (const f of flags) {
      console.log(`  [${f.level}] ${f.msg}`);
    }
  }
  console.log('');
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    printUsage();
    process.exit(args.length === 0 ? 1 : 0);
  }

  const filePath = resolve(process.cwd(), args[0]);
  let rawText;
  try {
    rawText = readFileSync(filePath, 'utf8');
  } catch (err) {
    console.error(`Error: cannot read file "${filePath}": ${err.message}`);
    process.exit(1);
  }

  let log;
  try {
    log = JSON.parse(rawText);
  } catch (err) {
    console.error(`Error: invalid JSON in "${filePath}": ${err.message}`);
    process.exit(1);
  }

  if (!log || typeof log !== 'object' || !log.meta || !Array.isArray(log.samples)) {
    console.error(
      `Error: "${filePath}" does not look like a mrtview-imu-log-v1 log (missing meta or samples array).`
    );
    process.exit(1);
  }

  if (log.meta.schema && log.meta.schema !== 'mrtview-imu-log-v1') {
    console.warn(
      `Warning: expected schema "mrtview-imu-log-v1", got "${log.meta.schema}". Proceeding anyway.`
    );
  }

  analyzeLog(log, filePath);
}

main();
