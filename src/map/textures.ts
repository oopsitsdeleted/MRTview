import type maplibregl from 'maplibre-gl';

export const FACADE_TEXTURES = [
  'facade-day-glass',
  'facade-day-mid',
  'facade-night-glass',
  'facade-night-mid',
] as const;

export type FacadeTextureId = (typeof FACADE_TEXTURES)[number];

/** Deterministic hash for believable architectural window variation */
function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x + 37, 374761393) + Math.imul(y + 17, 668265263) + seed * 1442695041;
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates seamless 128x128 (power-of-two) procedural architectural facade
 * textures for MapLibre `fill-extrusion-pattern` so 3D buildings over satellite
 * imagery show realistic glass curtain walls, floor bands, and lit night windows
 * instead of flat solid colors.
 */
function generateFacadeImageData(id: FacadeTextureId): ImageData {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (id === 'facade-day-glass') {
    // Sleek Singapore CBD blue-silver glass skyscraper curtain wall
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#6c8aa6');
    grad.addColorStop(0.5, '#83a4c2');
    grad.addColorStop(1, '#58748f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const cols = 8;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;

    for (let r = 0; r < rows; r++) {
      // Concrete/aluminum floor spandrel band
      ctx.fillStyle = 'rgba(226, 234, 242, 0.55)';
      ctx.fillRect(0, r * rh, size, 3);

      for (let c = 0; c < cols; c++) {
        const h = hash2d(c, r, 11);
        const shade =
          h > 0.72
            ? 'rgba(186, 224, 250, 0.42)'
            : h > 0.35
            ? 'rgba(55, 84, 115, 0.38)'
            : 'rgba(30, 52, 76, 0.48)';
        ctx.fillStyle = shade;
        ctx.fillRect(c * cw + 2, r * rh + 4, cw - 3, rh - 5);

        // Subtle sky reflection highlight along top edge of each glass pane
        ctx.fillStyle = 'rgba(240, 249, 255, 0.25)';
        ctx.fillRect(c * cw + 2, r * rh + 4, cw - 3, 2);
      }
    }

    // Crisp vertical silver mullions
    ctx.fillStyle = 'rgba(210, 224, 236, 0.52)';
    for (let c = 0; c < cols; c++) {
      ctx.fillRect(c * cw, 0, 1.5, size);
    }
  } else if (id === 'facade-day-mid') {
    // Warm sunlit Singapore architectural facade (HDB / shophouses / commercial blocks)
    ctx.fillStyle = '#d7d2c8';
    ctx.fillRect(0, 0, size, size);

    const cols = 6;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;

    for (let r = 0; r < rows; r++) {
      // Subtle floor ledge shadow
      ctx.fillStyle = 'rgba(110, 106, 98, 0.26)';
      ctx.fillRect(0, r * rh, size, 2);

      for (let c = 0; c < cols; c++) {
        const h = hash2d(c, r, 23);
        ctx.fillStyle = h > 0.5 ? '#546b7d' : '#3d5161';
        ctx.fillRect(c * cw + 3, r * rh + 4, cw - 6, rh - 7);

        // Window frame sill
        ctx.fillStyle = 'rgba(248, 245, 240, 0.65)';
        ctx.fillRect(c * cw + 3, r * rh + rh - 3, cw - 6, 1.5);
      }
    }
  } else if (id === 'facade-night-glass') {
    // Midnight glass skyscraper with realistic glowing office windows
    ctx.fillStyle = '#0c1528';
    ctx.fillRect(0, 0, size, size);

    const cols = 8;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;

    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = 'rgba(30, 58, 95, 0.5)';
      ctx.fillRect(0, r * rh, size, 2);

      for (let c = 0; c < cols; c++) {
        const h = hash2d(c, r, 37);
        if (h > 0.78) {
          ctx.fillStyle = '#fde68a'; // Warm office glow
        } else if (h > 0.62) {
          ctx.fillStyle = '#7dd3fc'; // Cool cyber/LED office glow
        } else if (h > 0.52) {
          ctx.fillStyle = 'rgba(248, 250, 252, 0.65)';
        } else {
          ctx.fillStyle = '#14233e'; // Unlit dark glass
        }
        ctx.fillRect(c * cw + 2, r * rh + 4, cw - 4, rh - 6);
      }
    }
  } else {
    // Night mid-rise / residential blocks with cozy amber windows
    ctx.fillStyle = '#141c2c';
    ctx.fillRect(0, 0, size, size);

    const cols = 6;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;

    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(0, r * rh, size, 2);

      for (let c = 0; c < cols; c++) {
        const h = hash2d(c, r, 53);
        if (h > 0.72) {
          ctx.fillStyle = '#fbbf24';
        } else if (h > 0.58) {
          ctx.fillStyle = '#fef3c7';
        } else {
          ctx.fillStyle = '#1e293b';
        }
        ctx.fillRect(c * cw + 3, r * rh + 4, cw - 6, rh - 7);
      }
    }
  }

  return ctx.getImageData(0, 0, size, size);
}

const cachedImages = new Map<FacadeTextureId, ImageData>();

export function getFacadeImageData(id: FacadeTextureId): ImageData {
  let img = cachedImages.get(id);
  if (!img) {
    img = generateFacadeImageData(id);
    cachedImages.set(id, img);
  }
  return img;
}

/** Register all architectural facade textures into a MapLibre map instance */
export function registerFacadeTextures(map: maplibregl.Map): void {
  for (const id of FACADE_TEXTURES) {
    if (!map.hasImage(id)) {
      map.addImage(id, getFacadeImageData(id), { pixelRatio: 1 });
    }
  }
}
