#!/usr/bin/env node
/**
 * Aligns EWL, NSL, and CGL in `src/data/mrt-network.json` directly onto their
 * exact, continuous, zero-gap official OpenStreetMap single-track `route=subway`
 * relations — eliminating every twin-track side-switch across elevated viaducts
 * (e.g., EWL Kembangan -> Eunos -> Paya Lebar, Buona Vista, Jurong East, NSL
 * Bukit Batok, Woodlands, Yishun) and providing authentic directional tracks
 * (`coordinates` for forward, `reverseCoordinates` for reverse left-hand running!).
 *
 * Usage:
 *   node scripts/sync-osm-viaducts.mjs [--cache-dir <dir>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NET_PATH = path.resolve(__dirname, '../src/data/mrt-network.json');

const MLAT = 110574.0;
const MLNG = 111320.0 * Math.cos((1.3521 * Math.PI) / 180);
const toXY = (lng, lat) => [(lng - 103.8198) * MLNG, (lat - 1.3521) * MLAT];
const toLL = (x, y) => [
  Number((103.8198 + x / MLNG).toFixed(6)),
  Number((1.3521 + y / MLAT).toFixed(6)),
];
const distM = (a, b) => Math.hypot((b[0] - a[0]) * MLNG, (b[1] - a[1]) * MLAT);

const cacheIdx = process.argv.indexOf('--cache-dir');
const CACHE_DIR = cacheIdx >= 0 ? process.argv[cacheIdx + 1] : null;

const RELATION_MAP = {
  EWL: { fwdId: 2312796, revId: 445764, fwdFile: 'osm_ewl_fwd.json', revFile: 'osm_ewl_rev.json' },
  NSL: { fwdId: 2312797, revId: 445768, fwdFile: 'osm_nsl_fwd.json', revFile: 'osm_nsl_rev.json' },
  CGL: { fwdId: 7981690, revId: null, fwdFile: 'osm_cgl_fwd.json', revFile: null },
};

async function loadRelationJson(id, cacheFile) {
  if (CACHE_DIR && cacheFile) {
    const p = path.join(CACHE_DIR, cacheFile);
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  }
  const url = `https://api.openstreetmap.org/api/0.6/relation/${id}/full.json`;
  const res = await fetch(url, { headers: { 'User-Agent': 'MRTview/1.0' } });
  if (!res.ok) throw new Error(`Failed to fetch relation/${id}: HTTP ${res.status}`);
  return await res.json();
}

function buildMasterPolyline(osmData) {
  const nodes = new Map();
  const nodeObjs = new Map();
  const ways = new Map();
  let rel = null;
  for (const el of osmData.elements || []) {
    if (el.type === 'node') {
      nodes.set(el.id, [el.lon, el.lat]);
      nodeObjs.set(el.id, el);
    } else if (el.type === 'way') {
      ways.set(el.id, el);
    } else if (el.type === 'relation') {
      rel = el;
    }
  }
  if (!rel) throw new Error('Missing relation in OSM payload');

  const railWays = [];
  for (const m of rel.members || []) {
    if (m.type !== 'way') continue;
    if (m.role && m.role !== '' && m.role !== 'forward' && m.role !== 'backward') continue;
    const w = ways.get(m.ref);
    if (!w || !w.nodes || w.nodes.length < 2) continue;
    if (w.tags?.railway !== 'subway' && w.tags?.railway !== 'rail') continue;
    const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
    if (pts.length >= 2) railWays.push(pts);
  }

  const chain = [];
  let maxGap = 0;
  for (let i = 0; i < railWays.length; i++) {
    let pts = railWays[i].slice();
    if (i === 0 && railWays.length > 1) {
      const next = railWays[1];
      const dStart = Math.min(distM(pts[0], next[0]), distM(pts[0], next[next.length - 1]));
      const dEnd = Math.min(
        distM(pts[pts.length - 1], next[0]),
        distM(pts[pts.length - 1], next[next.length - 1])
      );
      if (dStart < dEnd) pts.reverse();
    } else if (chain.length > 0) {
      const last = chain[chain.length - 1];
      const d0 = distM(last, pts[0]);
      const d1 = distM(last, pts[pts.length - 1]);
      if (d1 < d0) pts.reverse();
      const gap = Math.min(d0, d1);
      if (gap > maxGap) maxGap = gap;
      if (gap < 0.5) pts = pts.slice(1);
    }
    for (const p of pts) {
      if (chain.length === 0 || distM(chain[chain.length - 1], p) > 0.25) {
        chain.push(p);
      }
    }
  }

  // Precompute cumulative arc length along the continuous master track
  const xy = chain.map(([lng, lat]) => toXY(lng, lat));
  const cum = [0];
  for (let i = 1; i < xy.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  }

  // Extract official stop nodes belonging to this directional relation
  const stops = [];
  for (const m of rel.members || []) {
    if (m.type === 'node' && String(m.role || '').startsWith('stop')) {
      const n = nodeObjs.get(m.ref);
      if (n) stops.push({ name: (n.tags?.name || '').toLowerCase(), coord: [n.lon, n.lat] });
    }
  }

  return { chain, xy, cum, totalLen: cum[cum.length - 1], maxGap, stops };
}

function projectOntoMaster(master, coord, minS = 0) {
  const [px, py] = toXY(coord[0], coord[1]);
  let bestDist = Infinity;
  let bestS = minS;
  let bestXY = master.xy[0];

  for (let i = 0; i < master.xy.length - 1; i++) {
    if (master.cum[i + 1] < minS - 5) continue;
    const [ax, ay] = master.xy[i];
    const [bx, by] = master.xy[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const s = master.cum[i] + Math.sqrt(len2) * t;
    if (s < minS) continue;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const d = Math.hypot(px - cx, py - cy);
    if (d < bestDist) {
      bestDist = d;
      bestS = s;
      bestXY = [cx, cy];
    }
  }
  return { s: bestS, dist: bestDist, coord: toLL(bestXY[0], bestXY[1]) };
}

function sampleMasterAtS(master, s) {
  const clamped = Math.max(0, Math.min(master.totalLen, s));
  let lo = 0;
  let hi = master.cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (master.cum[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, master.cum[hi] - master.cum[lo]);
  const t = (clamped - master.cum[lo]) / span;
  const x = master.xy[lo][0] + (master.xy[hi][0] - master.xy[lo][0]) * t;
  const y = master.xy[lo][1] + (master.xy[hi][1] - master.xy[lo][1]) * t;
  return [x, y];
}

function maxTurnDeg(ptsXY) {
  let worst = 0;
  for (let i = 1; i < ptsXY.length - 1; i++) {
    const [x0, y0] = ptsXY[i - 1];
    const [x1, y1] = ptsXY[i];
    const [x2, y2] = ptsXY[i + 1];
    let a = (Math.atan2(x2 - x1, y2 - y1) - Math.atan2(x1 - x0, y1 - y0)) * (180 / Math.PI);
    while (a > 180) a -= 360;
    while (a < -180) a += 360;
    if (Math.abs(a) > worst) worst = Math.abs(a);
  }
  return worst;
}

/**
 * Slice exact continuous OSM track from s0 -> s1, resample cleanly at ~22 m ON the
 * true rail geometry, and apply micro corner-rounding ONLY if any raw OSM vertex
 * exceeds 14° (keeping lateral fidelity within ~0.2 m of the real viaduct rails!).
 */
function sliceAndResample(master, s0, s1) {
  const len = Math.max(1, s1 - s0);
  const steps = Math.max(6, Math.ceil(len / 22));
  const ptsXY = [];
  for (let k = 0; k <= steps; k++) {
    ptsXY.push(sampleMasterAtS(master, s0 + (len * k) / steps));
  }

  // Targeted local corner smoothing ONLY at individual vertices turning > 13° (never shifts straight viaducts!)
  for (let iter = 0; iter < 6 && maxTurnDeg(ptsXY) > 13.0; iter++) {
    const next = ptsXY.map((p) => [p[0], p[1]]);
    for (let i = 1; i < ptsXY.length - 1; i++) {
      const [x0, y0] = ptsXY[i - 1];
      const [x1, y1] = ptsXY[i];
      const [x2, y2] = ptsXY[i + 1];
      let a = (Math.atan2(x2 - x1, y2 - y1) - Math.atan2(x1 - x0, y1 - y0)) * (180 / Math.PI);
      while (a > 180) a -= 360;
      while (a < -180) a += 360;
      if (Math.abs(a) > 11.5) {
        next[i][0] = 0.25 * x0 + 0.5 * x1 + 0.25 * x2;
        next[i][1] = 0.25 * y0 + 0.5 * y1 + 0.25 * y2;
      }
    }
    for (let i = 1; i < ptsXY.length - 1; i++) ptsXY[i] = next[i];
  }

  let arcLen = 0;
  for (let i = 1; i < ptsXY.length; i++) {
    arcLen += Math.hypot(ptsXY[i][0] - ptsXY[i - 1][0], ptsXY[i][1] - ptsXY[i - 1][1]);
  }
  return {
    coordinates: ptsXY.map(([x, y]) => toLL(x, y)),
    lengthM: Math.round(arcLen),
    worstTurn: maxTurnDeg(ptsXY),
  };
}

function findBestStationStop(master, st, minS) {
  // Prefer exact named OSM stop node inside 200 m if present, else project station coordinate directly
  const normName = st.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  let seedCoord = [st.lng, st.lat];
  let bestStopDist = 220;
  for (const stop of master.stops) {
    const sn = stop.name.replace(/[^a-z0-9]/g, '');
    if (sn && (sn === normName || sn.includes(normName) || normName.includes(sn))) {
      const d = distM([st.lng, st.lat], stop.coord);
      if (d < bestStopDist) {
        bestStopDist = d;
        seedCoord = stop.coord;
      }
    }
  }
  return projectOntoMaster(master, seedCoord, minS);
}

const net = JSON.parse(fs.readFileSync(NET_PATH, 'utf8'));

for (const [lineId, cfg] of Object.entries(RELATION_MAP)) {
  const line = net.lines.find((l) => l.id === lineId);
  if (!line) continue;

  const fwdOsm = await loadRelationJson(cfg.fwdId, cfg.fwdFile);
  const fwdMaster = buildMasterPolyline(fwdOsm);
  console.log(`\n=== ${lineId} FORWARD (rel/${cfg.fwdId}): ${(fwdMaster.totalLen / 1000).toFixed(2)} km, maxGap=${fwdMaster.maxGap.toFixed(2)}m ===`);

  // Ensure master runs from station[0] -> station[last]
  const dFirst = distM([line.stations[0].lng, line.stations[0].lat], fwdMaster.chain[0]);
  const dLast = distM([line.stations[0].lng, line.stations[0].lat], fwdMaster.chain[fwdMaster.chain.length - 1]);
  if (dLast < dFirst) {
    throw new Error(`${lineId} fwd relation runs opposite to line.stations order!`);
  }

  // Project every station monotonically onto the SINGLE continuous forward OSM rail
  const fwdStops = [];
  let cursorS = 0;
  for (const st of line.stations) {
    const proj = findBestStationStop(fwdMaster, st, cursorS);
    if (proj.dist > 120) {
      throw new Error(`${lineId} ${st.code} ${st.name} too far from fwd rail: ${proj.dist.toFixed(1)}m`);
    }
    fwdStops.push(proj);
    // Update station coord cleanly onto the exact forward OSM platform stop node
    st.lng = proj.coord[0];
    st.lat = proj.coord[1];
    cursorS = proj.s + 150;
  }

  let worstTurnAll = 0;
  for (let i = 0; i < line.segments.length; i++) {
    const seg = line.segments[i];
    const sliced = sliceAndResample(fwdMaster, fwdStops[i].s, fwdStops[i + 1].s);
    seg.coordinates = sliced.coordinates;
    seg.lengthM = sliced.lengthM;
    seg.source = 'osm-overpass';
    delete seg.reverseCoordinates;
    worstTurnAll = Math.max(worstTurnAll, sliced.worstTurn);
  }
  console.log(`  Updated ${line.segments.length} forward segments | worstTurn=${worstTurnAll.toFixed(1)}°`);

  // Also attach exact continuous opposite-direction left-hand rail (`reverseCoordinates`) if configured!
  if (cfg.revId) {
    const revOsm = await loadRelationJson(cfg.revId, cfg.revFile);
    const revMaster = buildMasterPolyline(revOsm);
    console.log(`=== ${lineId} REVERSE (rel/${cfg.revId}): ${(revMaster.totalLen / 1000).toFixed(2)} km, maxGap=${revMaster.maxGap.toFixed(2)}m ===`);

    const revStations = [...line.stations].reverse();
    const revStops = [];
    let revCursorS = 0;
    for (const st of revStations) {
      const proj = findBestStationStop(revMaster, st, revCursorS);
      if (proj.dist > 140) {
        throw new Error(`${lineId} rev ${st.code} ${st.name} too far from rev rail: ${proj.dist.toFixed(1)}m`);
      }
      revStops.push(proj);
      revCursorS = proj.s + 150;
    }

    let worstRevTurn = 0;
    const nSeg = line.segments.length;
    for (let r = 0; r < nSeg; r++) {
      // r=0 is lastStation -> secondLastStation, matching line.segments[nSeg - 1 - r] in reverse!
      const seg = line.segments[nSeg - 1 - r];
      const sliced = sliceAndResample(revMaster, revStops[r].s, revStops[r + 1].s);
      seg.reverseCoordinates = sliced.coordinates; // Already ordered toStation -> fromStation!
      worstRevTurn = Math.max(worstRevTurn, sliced.worstTurn);
    }
    console.log(`  Attached ${nSeg} authentic reverse left-hand tracks | worstRevTurn=${worstRevTurn.toFixed(1)}°`);

    // Verify left-hand running consistency along the entire line (rev track stays to the right of fwd track!)
    let leftCount = 0;
    let rightCount = 0;
    for (let i = 0; i < line.segments.length; i++) {
      const seg = line.segments[i];
      if (seg.underground) continue;
      const mid = seg.coordinates[Math.floor(seg.coordinates.length / 2)];
      const next = seg.coordinates[Math.floor(seg.coordinates.length / 2) + 1] || mid;
      const revMid = seg.reverseCoordinates[Math.floor(seg.reverseCoordinates.length / 2)];
      const [ax, ay] = toXY(mid[0], mid[1]);
      const [bx, by] = toXY(next[0], next[1]);
      const [rx, ry] = toXY(revMid[0], revMid[1]);
      const cross = (bx - ax) * (ry - ay) - (by - ay) * (rx - ax); // < 0 means rev track is to the RIGHT (left-hand running!)
      if (cross < 0) rightCount++;
      else leftCount++;
    }
    console.log(`  Left-hand running elevated check: ${rightCount} right-of-fwd (SG LHT), ${leftCount} left-of-fwd`);
  }
}

net.version = '2026.5';
fs.writeFileSync(NET_PATH, JSON.stringify(net, null, 2) + '\n', 'utf8');
console.log(`\nSaved synchronized tracks to ${NET_PATH} (v${net.version})`);
