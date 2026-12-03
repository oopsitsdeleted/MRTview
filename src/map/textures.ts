import type maplibregl from 'maplibre-gl';

export const SG_TEXTURE_IDS = [
  // Daylight Singapore skyline facades
  'facade-day-cbd-blue',
  'facade-day-cbd-bronze',
  'facade-day-hdb-cream',
  'facade-day-hdb-teal',
  'facade-day-condo',
  'facade-day-shophouse',
  // Night Singapore skyline facades
  'facade-night-cbd-blue',
  'facade-night-cbd-bronze',
  'facade-night-hdb-cream',
  'facade-night-hdb-teal',
  'facade-night-condo',
  'facade-night-shophouse',
  // Daylight Singapore rooftops
  'roof-day-cbd',
  'roof-day-hdb',
  'roof-day-condo',
  'roof-day-shophouse',
  // Night Singapore rooftops
  'roof-night-cbd',
  'roof-night-hdb',
  'roof-night-condo',
  'roof-night-shophouse',
  // Authentic Singapore MRT train cabin window & livery textures
  'train-side-DTL',
  'train-side-CCL',
  'train-side-NEL',
  'train-side-TEL',
  'train-side-NSL',
  'train-side-EWL',
] as const;

export type SgTextureId = (typeof SG_TEXTURE_IDS)[number];

/** Deterministic 2D hash in [0, 1) for authentic architectural variation */
function hash2d(x: number, y: number, seed: number): number {
  let n =
    Math.imul(x + 37, 374761393) +
    Math.imul(y + 17, 668265263) +
    seed * 1442695041;
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

interface TrainTextureSpec {
  bodyColor: string;
  stripePrimary: string;
  stripeSecondary: string;
  doorsPerTile: number;
}

const TRAIN_TEXTURES: Record<string, TrainTextureSpec> = {
  // Bombardier MOVIA C951 (white body, dark ribbon windows, royal blue + cyan stripe)
  DTL: {
    bodyColor: '#f1f5f9',
    stripePrimary: '#005ec4',
    stripeSecondary: '#38bdf8',
    doorsPerTile: 2,
  },
  // Alstom Metropolis C830C / C851E (silver-white body, SMRT amber-orange + coral stripe)
  CCL: {
    bodyColor: '#eef2f6',
    stripePrimary: '#fa9e0d',
    stripeSecondary: '#ea580c',
    doorsPerTile: 2,
  },
  // Alstom Metropolis C751C / C851E (pearl white body, SBS purple + crimson accent)
  NEL: {
    bodyColor: '#f8fafc',
    stripePrimary: '#9900aa',
    stripeSecondary: '#e11d48',
    doorsPerTile: 2,
  },
  // Kawasaki-CRRC CT251 (brushed silver, 5-door rhythm, LTA brown + gold stripe)
  TEL: {
    bodyColor: '#e9eef2',
    stripePrimary: '#9d5b25',
    stripeSecondary: '#f59e0b',
    doorsPerTile: 3,
  },
  // Alstom Movia R151 (NSL red-leading + green twin stripe)
  NSL: {
    bodyColor: '#f3f4f6',
    stripePrimary: '#d42e12',
    stripeSecondary: '#009645',
    doorsPerTile: 2,
  },
  // Alstom Movia R151 (EWL green-leading + red twin stripe)
  EWL: {
    bodyColor: '#f3f4f6',
    stripePrimary: '#009645',
    stripeSecondary: '#d42e12',
    doorsPerTile: 2,
  },
};

function drawCbdBlueFacade(ctx: CanvasRenderingContext2D, size: number, night: boolean) {
  // Marina Bay Financial Centre / Raffles Place reflective blue-steel glass skyscraper
  const grad = ctx.createLinearGradient(0, 0, size, size);
  if (night) {
    grad.addColorStop(0, '#0a1426');
    grad.addColorStop(0.5, '#101f3a');
    grad.addColorStop(1, '#081020');
  } else {
    grad.addColorStop(0, '#6283a3');
    grad.addColorStop(0.5, '#86a9c9');
    grad.addColorStop(1, '#52708f');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Structural spandrel / sky-terrace floor slab
    ctx.fillStyle = night ? 'rgba(30, 58, 95, 0.55)' : 'rgba(226, 236, 245, 0.62)';
    ctx.fillRect(0, r * rh, size, r === 4 ? 4 : 2.5);

    for (let c = 0; c < cols; c++) {
      const h = hash2d(c, r, 11);
      if (night) {
        ctx.fillStyle =
          h > 0.78
            ? '#fde68a'
            : h > 0.63
            ? '#7dd3fc'
            : h > 0.54
            ? 'rgba(241, 245, 249, 0.65)'
            : '#13233f';
      } else {
        ctx.fillStyle =
          h > 0.72
            ? 'rgba(196, 230, 255, 0.45)'
            : h > 0.35
            ? 'rgba(48, 79, 112, 0.42)'
            : 'rgba(28, 51, 78, 0.52)';
      }
      ctx.fillRect(c * cw + 2, r * rh + 3.5, cw - 3, rh - 5);

      if (!night) {
        ctx.fillStyle = 'rgba(240, 249, 255, 0.28)';
        ctx.fillRect(c * cw + 2, r * rh + 3.5, cw - 3, 2);
      }
    }
  }

  // Crisp aluminum vertical mullions
  ctx.fillStyle = night ? 'rgba(56, 189, 248, 0.16)' : 'rgba(218, 230, 242, 0.56)';
  for (let c = 0; c < cols; c++) {
    ctx.fillRect(c * cw, 0, 1.5, size);
  }
}

function drawCbdBronzeFacade(ctx: CanvasRenderingContext2D, size: number, night: boolean) {
  // CapitaSpring / One Raffles Quay / OUE bronze-emerald glass tower with biophilic green sky-terrace strip
  ctx.fillStyle = night ? '#121821' : '#7c7669';
  ctx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Signature Singapore biophilic green sky-garden floor every 8 floors!
    if (r === 5) {
      ctx.fillStyle = night ? '#143326' : '#3d7a4f';
      ctx.fillRect(0, r * rh, size, rh);
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = night ? '#1f4f38' : '#58a369';
        ctx.fillRect(c * cw + 2, r * rh + 3, cw - 4, rh - 6);
      }
      continue;
    }

    ctx.fillStyle = night ? 'rgba(120, 96, 68, 0.35)' : 'rgba(222, 206, 182, 0.65)';
    ctx.fillRect(0, r * rh, size, 2.5);

    for (let c = 0; c < cols; c++) {
      const h = hash2d(c, r, 19);
      if (night) {
        ctx.fillStyle =
          h > 0.74
            ? '#fcd34d'
            : h > 0.6
            ? '#fed7aa'
            : h > 0.52
            ? '#6ee7b7'
            : '#1c242e';
      } else {
        ctx.fillStyle =
          h > 0.68
            ? '#9bb3b0'
            : h > 0.36
            ? '#526b6b'
            : '#3d4f52';
      }
      ctx.fillRect(c * cw + 2, r * rh + 3.5, cw - 3.5, rh - 5);
    }
  }

  // Champagne-bronze vertical architectural fins
  ctx.fillStyle = night ? 'rgba(180, 142, 95, 0.24)' : 'rgba(214, 195, 165, 0.7)';
  for (let c = 0; c < cols; c++) {
    ctx.fillRect(c * cw, 0, 2, size);
  }
}

function drawHdbFacade(
  ctx: CanvasRenderingContext2D,
  size: number,
  night: boolean,
  variant: 'cream' | 'teal'
) {
  // Iconic Singapore HDB precast block: cream/ochre or modern white/teal BTO
  const baseWall = night
    ? variant === 'cream'
      ? '#1d1e28'
      : '#161e2a'
    : variant === 'cream'
    ? '#ebe4d5'
    : '#edf2f5';
  const accentStripe = night
    ? variant === 'cream'
      ? '#4d332a'
      : '#1c3e4a'
    : variant === 'cream'
    ? '#d98a5b' // Classic HDB warm terracotta-coral accent
    : '#3b8da6'; // Modern BTO slate-teal accent

  ctx.fillStyle = baseWall;
  ctx.fillRect(0, 0, size, size);

  // Vertical HDB architectural color column / stairwell band
  ctx.fillStyle = accentStripe;
  ctx.fillRect(0, 0, 14, size);

  const cols = 4;
  const rows = 8;
  const cw = (size - 16) / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Open-air corridor parapet / precast floor groove
    ctx.fillStyle = night ? 'rgba(10, 14, 24, 0.7)' : 'rgba(148, 142, 132, 0.32)';
    ctx.fillRect(14, r * rh, size - 14, 2);

    for (let c = 0; c < cols; c++) {
      const wx = 16 + c * cw + 3;
      const wy = r * rh + 4;
      const ww = cw - 6;
      const wh = rh - 7;
      const h = hash2d(c, r, variant === 'cream' ? 31 : 43);

      // Sliding window unit
      if (night) {
        ctx.fillStyle =
          h > 0.72
            ? '#fde047'
            : h > 0.56
            ? '#fef3c7'
            : h > 0.48
            ? '#bae6fd'
            : '#111827';
      } else {
        ctx.fillStyle = h > 0.5 ? '#3d5161' : '#2d3f4d';
      }
      ctx.fillRect(wx, wy, ww, wh);

      // Subtle white window muntin + air-con ledge box under every 2nd bay
      ctx.fillStyle = night ? 'rgba(148, 163, 184, 0.2)' : 'rgba(255, 255, 255, 0.65)';
      ctx.fillRect(wx + ww * 0.5 - 0.5, wy, 1, wh);
      if (c % 2 === 1) {
        ctx.fillStyle = night ? '#273040' : '#d2ccc0';
        ctx.fillRect(wx + ww - 5, wy + wh - 1, 5, 3);
      }
    }
  }
}

function drawCondoFacade(ctx: CanvasRenderingContext2D, size: number, night: boolean) {
  // Modern Singapore condominium: sleek white & charcoal balconies + sky planter boxes
  ctx.fillStyle = night ? '#151b26' : '#f1f0ec';
  ctx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Thick white cantilevered balcony slab
    ctx.fillStyle = night ? '#263042' : '#ffffff';
    ctx.fillRect(0, r * rh, size, 3.5);

    for (let c = 0; c < cols; c++) {
      const h = hash2d(c, r, 61);
      // Recessed tinted balcony glass door
      if (night) {
        ctx.fillStyle = h > 0.68 ? '#fde68a' : h > 0.54 ? '#e0f2fe' : '#0f172a';
      } else {
        ctx.fillStyle = '#384c5e';
      }
      ctx.fillRect(c * cw + 3, r * rh + 4, cw - 6, rh - 5);

      // Frosted balcony glass railing
      ctx.fillStyle = night ? 'rgba(148, 163, 184, 0.25)' : 'rgba(186, 214, 232, 0.45)';
      ctx.fillRect(c * cw + 2, r * rh + rh - 5, cw - 4, 4);

      // Green tropical planter accent on alternating balconies
      if ((r + c) % 3 === 0) {
        ctx.fillStyle = night ? '#1b4332' : '#4a9b60';
        ctx.fillRect(c * cw + 3, r * rh + rh - 6, 7, 3);
      }
    }
  }
}

function drawShophouseFacade(ctx: CanvasRenderingContext2D, size: number, night: boolean) {
  // Heritage Singapore shophouse (Chinatown / Bugis / Katong / Little India)
  const cols = 4;
  const cw = size / cols;
  const palettesDay = ['#f3e3c9', '#d8eadf', '#f4d9d5', '#e5e0ee'];
  const palettesNight = ['#29231d', '#1c2623', '#2b1e21', '#23202b'];
  const shuttersDay = ['#2f6b55', '#8c3b32', '#2d567a', '#6b5335'];

  for (let c = 0; c < cols; c++) {
    ctx.fillStyle = night ? palettesNight[c] : palettesDay[c];
    ctx.fillRect(c * cw, 0, cw, size);

    // Ornate cornice strips
    ctx.fillStyle = night ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.75)';
    ctx.fillRect(c * cw, 0, cw, 4);
    ctx.fillRect(c * cw, size * 0.48, cw, 3);

    // Upper louvered timber shutter windows + ground-floor five-foot-way arches
    for (let row = 0; row < 2; row++) {
      const y = row === 0 ? 14 : 74;
      const h = row === 0 ? 36 : 40;
      const lit = hash2d(c, row, 71) > 0.45;
      ctx.fillStyle = night
        ? lit
          ? '#fbbf24'
          : '#161310'
        : shuttersDay[c];
      ctx.fillRect(c * cw + 6, y, cw - 12, h);

      // Window frame divider
      ctx.fillStyle = night ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.5)';
      ctx.fillRect(c * cw + cw * 0.5 - 1, y, 2, h);
    }
  }
}

function drawRooftopTexture(
  ctx: CanvasRenderingContext2D,
  size: number,
  kind: 'cbd' | 'hdb' | 'condo' | 'shophouse',
  night: boolean
) {
  if (kind === 'cbd') {
    // Skyscraper rooftop deck: dark concrete parapet + HVAC chiller louvers + green sky-garden strip
    ctx.fillStyle = night ? '#1b2230' : '#9ca3af';
    ctx.fillRect(0, 0, size, size);

    // Recessed inner concrete roof deck
    ctx.fillStyle = night ? '#131924' : '#7b8494';
    ctx.fillRect(6, 6, size - 12, size - 12);

    // Mechanical HVAC penthouse & twin chiller louver fans
    ctx.fillStyle = night ? '#263042' : '#b7bec9';
    ctx.fillRect(14, 16, 48, 36);
    ctx.fillStyle = night ? '#0f1622' : '#4b5563';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(18, 20 + i * 7, 40, 3);
    }

    // Cooling tower circular fans
    ctx.fillStyle = night ? '#1e293b' : '#cbd5e1';
    ctx.fillRect(72, 16, 40, 38);
    ctx.fillStyle = night ? '#0b111d' : '#334155';
    ctx.beginPath();
    ctx.arc(82, 35, 7, 0, Math.PI * 2);
    ctx.arc(102, 35, 7, 0, Math.PI * 2);
    ctx.fill();

    // Biophilic green rooftop garden terrace (very Singapore!)
    ctx.fillStyle = night ? '#143326' : '#4b8b5b';
    ctx.fillRect(14, 66, size - 28, 44);
    ctx.fillStyle = night ? '#1d4533' : '#65ad75';
    ctx.fillRect(20, 72, 34, 32);
    ctx.fillRect(64, 72, 42, 32);

    // Subtle aviation red warning dot at night
    if (night) {
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(114, 14, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'hdb') {
    // Classic Singapore HDB concrete roof with grey water tanks + SolarNova blue solar panels!
    ctx.fillStyle = night ? '#222834' : '#c6c9ce';
    ctx.fillRect(0, 0, size, size);

    // Waterproof membrane seam lines
    ctx.strokeStyle = night ? 'rgba(255,255,255,0.06)' : 'rgba(80,86,96,0.22)';
    ctx.lineWidth = 1;
    for (let i = 16; i < size; i += 16) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }

    // HDB Rooftop Water Tank Housing (distinctive rectangular block)
    ctx.fillStyle = night ? '#2e3748' : '#a8aeb8';
    ctx.fillRect(12, 12, 38, 28);
    ctx.fillStyle = night ? '#1d2432' : '#8b929e';
    ctx.fillRect(16, 16, 30, 20);

    // SolarNova Photovoltaic Solar Panel Arrays (signature across Singapore HDBs!)
    const panelColor = night ? '#152742' : '#1e3a6d';
    const gridColor = night ? '#284570' : '#60a5fa';
    for (let row = 0; row < 2; row++) {
      const py = 54 + row * 34;
      ctx.fillStyle = panelColor;
      ctx.fillRect(12, py, 104, 24);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      for (let x = 12; x <= 116; x += 13) {
        ctx.beginPath();
        ctx.moveTo(x, py);
        ctx.lineTo(x, py + 24);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(12, py + 12);
      ctx.lineTo(116, py + 12);
      ctx.stroke();
    }
  } else if (kind === 'condo') {
    // Modern SG condo rooftop: warm timber deck + turquoise lap pool + lush garden strip
    ctx.fillStyle = night ? '#22262e' : '#cbc4b8';
    ctx.fillRect(0, 0, size, size);

    // Timber lounge deck
    ctx.fillStyle = night ? '#2c251d' : '#a88966';
    ctx.fillRect(10, 10, 108, 108);

    // Turquoise rooftop lap pool!
    ctx.fillStyle = night ? '#0e415e' : '#38bdf8';
    ctx.fillRect(18, 20, 92, 32);
    ctx.fillStyle = night ? '#1d6f96' : '#7dd3fc';
    ctx.fillRect(24, 26, 80, 8);

    // Tropical greenery beds
    ctx.fillStyle = night ? '#163826' : '#4a9158';
    ctx.fillRect(18, 66, 92, 42);
  } else {
    // Heritage Singapore terracotta clay tile shophouse roof
    ctx.fillStyle = night ? '#361e18' : '#b85c3c';
    ctx.fillRect(0, 0, size, size);

    // Overlapping clay tile ridges
    for (let y = 0; y < size; y += 8) {
      ctx.fillStyle =
        y % 16 === 0
          ? night
            ? 'rgba(0,0,0,0.28)'
            : 'rgba(120, 42, 22, 0.32)'
          : night
          ? 'rgba(255,200,160,0.06)'
          : 'rgba(245, 190, 150, 0.24)';
      ctx.fillRect(0, y, size, 3);
    }
    // Roof ridge line
    ctx.fillStyle = night ? '#4a2b22' : '#d6825c';
    ctx.fillRect(0, size * 0.48, size, 5);
  }
}

function drawTrainSideTexture(
  ctx: CanvasRenderingContext2D,
  size: number,
  spec: TrainTextureSpec
) {
  // Base metallic/white MRT carriage side wall
  ctx.fillStyle = spec.bodyColor;
  ctx.fillRect(0, 0, size, size);

  // Subtle top roof-edge shadow line
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.fillRect(0, 0, size, 6);

  // Continuous dark smoked-glass MRT window ribbon band (classic Singapore rolling stock look!)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 22, size, 48);

  // Passenger sliding door bays + subtle bright window reflections
  const bayW = size / spec.doorsPerTile;
  for (let i = 0; i < spec.doorsPerTile; i++) {
    const x = i * bayW;
    // Brushed aluminum sliding door vertical seam
    ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.fillRect(x + 2, 16, 2, 92);
    ctx.fillRect(x + bayW * 0.42, 16, 2, 92);

    // Warm interior cabin glow behind window panes
    ctx.fillStyle = 'rgba(186, 230, 253, 0.26)';
    ctx.fillRect(x + 6, 28, bayW * 0.34, 34);
    ctx.fillRect(x + bayW * 0.48, 28, bayW * 0.44, 34);

    // Glossy diagonal window highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(x + 8, 30, bayW * 0.28, 7);
    ctx.fillRect(x + bayW * 0.5, 30, bayW * 0.38, 7);
  }

  // Signature Singapore MRT colored livery waist stripes!
  ctx.fillStyle = spec.stripePrimary;
  ctx.fillRect(0, 78, size, 20);

  ctx.fillStyle = spec.stripeSecondary;
  ctx.fillRect(0, 98, size, 9);

  // Lower dark metallic skirt trim
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 114, size, 14);
}

function generateTextureImageData(id: SgTextureId): ImageData {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (id.startsWith('train-side-')) {
    const lineId = id.replace('train-side-', '');
    drawTrainSideTexture(ctx, size, TRAIN_TEXTURES[lineId] || TRAIN_TEXTURES.DTL);
    return ctx.getImageData(0, 0, size, size);
  }

  const night = id.includes('-night-');
  if (id.endsWith('cbd-blue')) drawCbdBlueFacade(ctx, size, night);
  else if (id.endsWith('cbd-bronze')) drawCbdBronzeFacade(ctx, size, night);
  else if (id.endsWith('hdb-cream')) drawHdbFacade(ctx, size, night, 'cream');
  else if (id.endsWith('hdb-teal')) drawHdbFacade(ctx, size, night, 'teal');
  else if (id.endsWith('condo') && id.startsWith('facade-'))
    drawCondoFacade(ctx, size, night);
  else if (id.endsWith('shophouse') && id.startsWith('facade-'))
    drawShophouseFacade(ctx, size, night);
  else if (id.startsWith('roof-')) {
    const kind = id.endsWith('cbd')
      ? 'cbd'
      : id.endsWith('hdb')
      ? 'hdb'
      : id.endsWith('condo')
      ? 'condo'
      : 'shophouse';
    drawRooftopTexture(ctx, size, kind, night);
  }

  return ctx.getImageData(0, 0, size, size);
}

const cachedImages = new Map<SgTextureId, ImageData>();

export function getSgTextureImageData(id: SgTextureId): ImageData {
  let img = cachedImages.get(id);
  if (!img) {
    img = generateTextureImageData(id);
    cachedImages.set(id, img);
  }
  return img;
}

/** Register all Singapore skyline, rooftop, and MRT rolling-stock textures in MapLibre */
export function registerSgTextures(map: maplibregl.Map): void {
  for (const id of SG_TEXTURE_IDS) {
    if (!map.hasImage(id)) {
      map.addImage(id, getSgTextureImageData(id), { pixelRatio: 1 });
    }
  }
}
