#!/usr/bin/env node
/**
 * Generates authentic, sleek binary glTF 2.0 (.glb) 3D Singapore MRT train models
 * matching the classic SMRT dark-charcoal + brushed-silver curved roof + crisp
 * horizontal livery stripe + recessed cab arch + twin dual headlights + tinted
 * windows with emerald interior seats.
 *
 * Outputs into `public/models/`:
 *   - mrt-cab-<LINE>.glb  (Lead / tail cab car with rounded silver arch, SMRT header plaque & 2+2 headlights)
 *   - mrt-mid-<LINE>.glb  (Intermediate passenger car with gangways & sliding doors)
 *
 * Coordinate convention: Standard Khronos glTF 2.0 Y-up
 *   - +X = Right (width ~3.2 m)
 *   - +Y = Up (height ~3.75 m, base at y = 0)
 *   - -Z = Forward (length ~22.6 m, nose at -11.3 m, tail at +11.3 m)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/models');

function hexToLinearRgb(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [toLin(r), toLin(g), toLin(b)];
}

/** Minimal zero-dependency glTF 2.0 (.glb) PBR mesh builder */
class GlbBuilder {
  constructor() {
    this.materials = [];
    this.primitives = [];
  }

  addMaterial({
    name,
    colorHex,
    alpha = 1.0,
    metallic = 0.1,
    roughness = 0.6,
    emissiveHex = null,
    doubleSided = false,
  }) {
    const rgb = hexToLinearRgb(colorHex);
    const mat = {
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [rgb[0], rgb[1], rgb[2], alpha],
        metallicFactor: metallic,
        roughnessFactor: roughness,
      },
      doubleSided,
    };
    if (alpha < 0.999) {
      mat.alphaMode = 'BLEND';
    }
    if (emissiveHex) {
      mat.emissiveFactor = hexToLinearRgb(emissiveHex);
    }
    const idx = this.materials.length;
    this.materials.push(mat);
    return idx;
  }

  _getOrCreatePrim(matIdx) {
    let prim = this.primitives.find((p) => p.matIdx === matIdx);
    if (!prim) {
      prim = { matIdx, positions: [], normals: [], indices: [] };
      this.primitives.push(prim);
    }
    return prim;
  }

  addQuad(matIdx, p0, p1, p2, p3, nx, ny, nz) {
    const prim = this._getOrCreatePrim(matIdx);
    const base = prim.positions.length / 3;
    prim.positions.push(...p0, ...p1, ...p2, ...p3);
    prim.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    prim.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addTri(matIdx, p0, p1, p2, nx, ny, nz) {
    const prim = this._getOrCreatePrim(matIdx);
    const base = prim.positions.length / 3;
    prim.positions.push(...p0, ...p1, ...p2);
    prim.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    prim.indices.push(base, base + 1, base + 2);
  }

  /** Axis-aligned box from [x0..x1], [y0..y1], [z0..z1] */
  addBox(matIdx, x0, y0, z0, x1, y1, z1) {
    // +Z (rear)
    this.addQuad(matIdx, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1);
    // -Z (front)
    this.addQuad(matIdx, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1);
    // +X (right)
    this.addQuad(matIdx, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0);
    // -X (left)
    this.addQuad(matIdx, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0);
    // +Y (top)
    this.addQuad(matIdx, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0);
    // -Y (bottom)
    this.addQuad(matIdx, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0);
  }

  /** Extruded rounded roof barrel vault along Z from z0 (front) to z1 (rear) */
  addCurvedRoof(matIdx, halfW, yBase, archHeight, z0, z1, segs = 10) {
    const profile = [];
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI * (1 - i / segs); // pi (left -X) -> 0 (right +X)
      const x = Math.cos(a) * halfW;
      const y = yBase + Math.sin(a) * archHeight;
      const nx = Math.cos(a) * (archHeight / halfW);
      const ny = Math.sin(a);
      const nl = Math.hypot(nx, ny) || 1;
      profile.push({ x, y, nx: nx / nl, ny: ny / nl });
    }

    const prim = this._getOrCreatePrim(matIdx);
    // Curved skin
    for (let i = 0; i < segs; i++) {
      const a = profile[i];
      const b = profile[i + 1];
      const base = prim.positions.length / 3;
      prim.positions.push(
        a.x, a.y, z0,
        a.x, a.y, z1,
        b.x, b.y, z1,
        b.x, b.y, z0
      );
      prim.normals.push(
        a.nx, a.ny, 0,
        a.nx, a.ny, 0,
        b.nx, b.ny, 0,
        b.nx, b.ny, 0
      );
      prim.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    // Front (-Z) and rear (+Z) arch end-caps
    const cFront = [0, yBase, z0];
    const cRear = [0, yBase, z1];
    for (let i = 0; i < segs; i++) {
      const a = profile[i];
      const b = profile[i + 1];
      this.addTri(matIdx, cFront, [b.x, b.y, z0], [a.x, a.y, z0], 0, 0, -1);
      this.addTri(matIdx, cRear, [a.x, a.y, z1], [b.x, b.y, z1], 0, 0, 1);
    }
  }

  /** Build binary glTF 2.0 (.glb) Buffer */
  toGlbBuffer() {
    const chunks = [];
    const bufferViews = [];
    const accessors = [];
    const gltfPrimitives = [];
    let byteOffset = 0;

    const appendTypedArray = (arr, target, componentType, type, includeMinMax) => {
      const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
      const pad = (4 - (buf.length % 4)) % 4;
      const padded = pad > 0 ? Buffer.concat([buf, Buffer.alloc(pad)]) : buf;

      const bvIdx = bufferViews.length;
      bufferViews.push({
        buffer: 0,
        byteOffset,
        byteLength: buf.length,
        target,
      });
      chunks.push(padded);
      byteOffset += padded.length;

      const compCount = type === 'VEC3' ? 3 : 1;
      const count = arr.length / compCount;
      const acc = {
        bufferView: bvIdx,
        componentType,
        count,
        type,
      };
      if (includeMinMax && type === 'VEC3') {
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < arr.length; i += 3) {
          if (arr[i] < min[0]) min[0] = arr[i];
          if (arr[i + 1] < min[1]) min[1] = arr[i + 1];
          if (arr[i + 2] < min[2]) min[2] = arr[i + 2];
          if (arr[i] > max[0]) max[0] = arr[i];
          if (arr[i + 1] > max[1]) max[1] = arr[i + 1];
          if (arr[i + 2] > max[2]) max[2] = arr[i + 2];
        }
        acc.min = min;
        acc.max = max;
      }
      const accIdx = accessors.length;
      accessors.push(acc);
      return accIdx;
    };

    for (const p of this.primitives) {
      if (p.indices.length === 0) continue;
      const posAcc = appendTypedArray(
        new Float32Array(p.positions),
        34962,
        5126,
        'VEC3',
        true
      );
      const normAcc = appendTypedArray(
        new Float32Array(p.normals),
        34962,
        5126,
        'VEC3',
        false
      );
      const idxAcc = appendTypedArray(
        new Uint16Array(p.indices),
        34963,
        5123,
        'SCALAR',
        false
      );
      gltfPrimitives.push({
        attributes: { POSITION: posAcc, NORMAL: normAcc },
        indices: idxAcc,
        material: p.matIdx,
      });
    }

    const binBuf = Buffer.concat(chunks);
    const gltf = {
      asset: { version: '2.0', generator: 'MRTview-SMRT-Train-GLB-Builder' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'SMRT_Carriage', mesh: 0 }],
      meshes: [{ name: 'SMRT_Carriage_Mesh', primitives: gltfPrimitives }],
      materials: this.materials,
      buffers: [{ byteLength: binBuf.length }],
      bufferViews,
      accessors,
    };

    const jsonStr = JSON.stringify(gltf);
    let jsonBuf = Buffer.from(jsonStr, 'utf8');
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    if (jsonPad > 0) {
      jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
    }

    const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0); // "glTF"
    header.writeUInt32LE(2, 4); // version 2
    header.writeUInt32LE(totalLength, 8);

    const jsonChunkHdr = Buffer.alloc(8);
    jsonChunkHdr.writeUInt32LE(jsonBuf.length, 0);
    jsonChunkHdr.writeUInt32LE(0x4e4f534a, 4); // "JSON"

    const binChunkHdr = Buffer.alloc(8);
    binChunkHdr.writeUInt32LE(binBuf.length, 0);
    binChunkHdr.writeUInt32LE(0x004e4942, 4); // "BIN\0"

    return Buffer.concat([header, jsonChunkHdr, jsonBuf, binChunkHdr, binBuf]);
  }
}

/**
 * Build one sleek SMRT carriage (cab or intermediate) matching the dark-charcoal,
 * brushed-silver curved roof, crimson/line-color stripe, recessed cab arch,
 * SMRT front crest banner, twin dual round headlights & tinted windows w/ green seats!
 */
function buildSmrtCarGlb(stripeHex, isCab) {
  const b = new GlbBuilder();

  const matSkirt = b.addMaterial({ name: 'SkirtCharcoal', colorHex: '#181b20', metallic: 0.25, roughness: 0.72 });
  const matBody = b.addMaterial({ name: 'UpperCharcoal', colorHex: '#252a32', metallic: 0.2, roughness: 0.55 });
  const matStripe = b.addMaterial({ name: 'LiveryStripe', colorHex: stripeHex, metallic: 0.15, roughness: 0.42 });
  const matSilver = b.addMaterial({ name: 'BrushedSilver', colorHex: '#adb4be', metallic: 0.55, roughness: 0.36 });
  const matGlass = b.addMaterial({ name: 'TintedGlass', colorHex: '#0b121c', alpha: 0.86, metallic: 0.4, roughness: 0.15 });
  const matSeat = b.addMaterial({ name: 'InteriorSeatTeal', colorHex: '#127a61', metallic: 0.05, roughness: 0.75 });
  const matGangway = b.addMaterial({ name: 'GangwayRubber', colorHex: '#111317', metallic: 0.05, roughness: 0.9 });
  const matPlaque = b.addMaterial({ name: 'SmrtWhitePlaque', colorHex: '#f1f5f9', metallic: 0.05, roughness: 0.35 });
  const matCrest = b.addMaterial({ name: 'SmrtRedCrest', colorHex: '#d42e12', metallic: 0.1, roughness: 0.4 });
  const matHeadlight = b.addMaterial({ name: 'HeadlightLED', colorHex: '#fffbeb', emissiveHex: '#fef08a', metallic: 0.1, roughness: 0.2 });

  // True Singapore MRT carriage proportions (scaled 1.35x for crisp aerial readability)
  const L = 22.4;
  const halfL = L / 2; // -11.2 (front) to +11.2 (rear)
  const halfW = 1.95;  // 3.9 m sleek body width

  // 1. Bogie wheelsets & recessed charcoal underframe skirt (y: 0.0 -> 1.15)
  b.addBox(matGangway, -halfW * 0.78, 0.0, -halfL * 0.88, halfW * 0.78, 0.48, halfL * 0.88);
  b.addBox(matSkirt, -halfW * 0.98, 0.48, -halfL, halfW * 0.98, 1.18, halfL);

  // 2. Signature crisp horizontal SMRT livery stripe (y: 1.18 -> 1.68)
  const stripeZ0 = isCab ? -halfL + 0.55 : -halfL;
  b.addBox(matStripe, -halfW, 1.18, stripeZ0, halfW, 1.68, halfL);

  // 3. Matte charcoal-black upper cabin body (y: 1.68 -> 3.35)
  b.addBox(matBody, -halfW, 1.68, stripeZ0, halfW, 3.35, halfL);

  // 4. Rounded brushed-silver metallic roof shell (y: 3.35 -> 4.05 smooth barrel arch!)
  b.addCurvedRoof(matSilver, halfW, 3.35, 0.68, -halfL, halfL, 10);

  // 5. Sleek low-profile metallic HVAC pods recessed cleanly along the roof spine
  for (const podZ of [-5.2, 5.2]) {
    b.addBox(matSilver, -1.05, 3.92, podZ - 2.3, 1.05, 4.18, podZ + 2.3);
  }

  // 6. Side passenger windows, sliding door bays & visible emerald-green interior seats!
  const bayCenters = [-7.6, -2.5, 2.5, 7.6];
  for (const cz of bayCenters) {
    for (const side of [-1, 1]) {
      const wxOuter = side * (halfW + 0.03);
      const wxInner = side * (halfW - 0.02);
      const seatX0 = side > 0 ? halfW - 0.14 : -halfW + 0.02;
      const seatX1 = side > 0 ? halfW - 0.02 : -halfW + 0.14;

      // Twin sliding door glass pair
      b.addBox(
        matGlass,
        Math.min(wxInner, wxOuter), 1.85, cz - 1.55,
        Math.max(wxInner, wxOuter), 3.16, cz - 0.25
      );
      // Wide passenger window pane
      b.addBox(
        matGlass,
        Math.min(wxInner, wxOuter), 1.92, cz + 0.25,
        Math.max(wxInner, wxOuter), 3.16, cz + 1.95
      );
      // Subtle emerald-green SMRT interior seat backs visible right behind window panes!
      b.addBox(matSeat, seatX0, 1.96, cz + 0.4, seatX1, 2.58, cz + 1.8);
      // Silver sliding door center parting seam
      b.addBox(
        matSilver,
        Math.min(wxInner, side * (halfW + 0.04)), 1.72, cz - 0.93,
        Math.max(wxInner, side * (halfW + 0.04)), 3.22, cz - 0.87
      );
    }
  }

  // 7. Front cab nose architecture (matching user's SMRT render!) OR front gangway bellows
  if (isCab) {
    // Sleek brushed-silver outer cab arch surround framing the recessed black windshield!
    // Left & right vertical silver pillars
    b.addBox(matSilver, -halfW, 1.18, -halfL, -halfW + 0.26, 3.35, -halfL + 0.58);
    b.addBox(matSilver, halfW - 0.26, 1.18, -halfL, halfW, 3.35, -halfL + 0.58);
    // Lower silver headlight valance bar
    b.addBox(matSilver, -halfW, 1.18, -halfL, halfW, 1.72, -halfL + 0.58);
    // Recessed glossy black front windshield
    b.addBox(matGlass, -halfW + 0.26, 1.72, -halfL + 0.14, halfW - 0.26, 3.26, -halfL + 0.58);
    // Curved white SMRT crest header plaque at top of windshield
    b.addBox(matPlaque, -0.82, 2.66, -halfL + 0.08, 0.82, 3.16, -halfL + 0.2);
    // Crimson SMRT emblem bar on plaque
    b.addBox(matCrest, -0.58, 2.82, -halfL + 0.05, 0.58, 3.01, -halfL + 0.12);
    // Recessed front coupler pocket in charcoal lower skirt
    b.addBox(matGangway, -0.62, 0.56, -halfL - 0.04, 0.62, 0.98, -halfL + 0.2);

    // 2 + 2 Twin dual round LED headlights on the lower silver valance!
    for (const hx of [-1.42, -1.06, 1.06, 1.42]) {
      b.addBox(matHeadlight, hx - 0.11, 1.35, -halfL - 0.04, hx + 0.11, 1.56, -halfL + 0.04);
    }
  } else {
    // Front flexible rubber gangway connector
    b.addBox(matGangway, -1.25, 1.05, -halfL - 0.72, 1.25, 3.45, -halfL);
  }

  // Rear dark rubber inter-car gangway connector
  b.addBox(matGangway, -1.25, 1.05, halfL, 1.25, 3.45, halfL + 0.72);

  return b.toGlbBuffer();
}

const LINE_STRIPES = {
  NSL: '#d42e12', // Iconic SMRT crimson red (exact match to reference render!)
  EWL: '#009645', // East-West emerald green
  DTL: '#005ec4', // Downtown Line royal blue
  CCL: '#fa9e0d', // Circle Line SMRT amber-gold
  NEL: '#9900aa', // North East Line purple
  TEL: '#9d5b25', // Thomson-East Coast brown
};

fs.mkdirSync(OUT_DIR, { recursive: true });
let totalBytes = 0;

for (const [lineKey, stripeHex] of Object.entries(LINE_STRIPES)) {
  const cabBuf = buildSmrtCarGlb(stripeHex, true);
  const midBuf = buildSmrtCarGlb(stripeHex, false);
  fs.writeFileSync(path.join(OUT_DIR, `mrt-cab-${lineKey}.glb`), cabBuf);
  fs.writeFileSync(path.join(OUT_DIR, `mrt-mid-${lineKey}.glb`), midBuf);
  totalBytes += cabBuf.length + midBuf.length;
  console.log(
    `Generated ${lineKey}: mrt-cab-${lineKey}.glb (${(cabBuf.length / 1024).toFixed(
      1
    )} KB), mrt-mid-${lineKey}.glb (${(midBuf.length / 1024).toFixed(1)} KB)`
  );
}

console.log(`Done! Generated 12 SMRT 3D GLB models (${(totalBytes / 1024).toFixed(1)} KB total) in ${OUT_DIR}`);
