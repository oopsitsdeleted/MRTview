import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import type { SgZoneType } from './zoning';

export type VisualTheme = 'cyber-night' | 'daylight-diorama';
export type MapProvider =
  | 'google-3d'
  | 'satellite-3d'
  | 'onemap-hd'
  | 'osm-vector';

const OPENFREEMAP_PLANET_URL = 'https://tiles.openfreemap.org/planet';
const OPENFREEMAP_GLYPHS =
  'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const ESRI_WORLD_IMAGERY_TILES =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const BUILDING_BASE_EXPR: ExpressionSpecification = [
  'coalesce',
  ['get', 'render_min_height'],
  ['get', 'min_height'],
  0,
];

/**
 * Clamp minimum extruded building height to 6 m so low industrial roofs/sheds
 * never render as flat ground-level pancakes without ceilings.
 */
const BUILDING_HEIGHT_EXPR: ExpressionSpecification = [
  'max',
  ['coalesce', ['get', 'render_height'], ['get', 'height'], 12],
  6,
];

const BUCKET_2_EXPR: ExpressionSpecification = [
  '%',
  ['floor', ['*', BUILDING_HEIGHT_EXPR, 1.7]],
  2,
];

const BUCKET_3_EXPR: ExpressionSpecification = [
  '%',
  ['floor', ['*', BUILDING_HEIGHT_EXPR, 1.3]],
  3,
];

/** Build solid/X-ray MapLibre layer filters for selective sightline translucency */
export function buildSolidBuildingFilter(
  blockingIds: (string | number)[]
): ExpressionSpecification {
  if (blockingIds.length === 0) {
    return ['!=', ['get', 'hide_3d'], true];
  }
  return [
    'all',
    ['!=', ['get', 'hide_3d'], true],
    ['!', ['in', ['id'], ['literal', blockingIds]]],
  ];
}

export function buildXrayBuildingFilter(
  blockingIds: (string | number)[]
): ExpressionSpecification {
  if (blockingIds.length === 0) {
    return ['==', ['literal', 1], 0]; // Empty match when no buildings block camera
  }
  return [
    'all',
    ['!=', ['get', 'hide_3d'], true],
    ['in', ['id'], ['literal', blockingIds]],
  ];
}

/**
 * Build zone-tailored MapLibre `fill-extrusion-pattern` expressions for both
 * vertical walls and rooftop caps so Singapore's skyline reflects the active
 * district (CBD glass, HDB heartlands, Heritage shophouses, Condos, Tech hubs).
 */
export function buildZoneBuildingPatterns(
  theme: VisualTheme,
  zoneType: SgZoneType
): {
  facadePattern: ExpressionSpecification;
  rooftopPattern: ExpressionSpecification;
} {
  const t = theme === 'cyber-night' ? 'night' : 'day';

  if (zoneType === 'cbd-financial') {
    return {
      facadePattern: [
        'case',
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 42], ['==', BUCKET_2_EXPR, 0]],
        `facade-${t}-cbd-blue`,
        ['>=', BUILDING_HEIGHT_EXPR, 42],
        `facade-${t}-cbd-bronze`,
        ['>=', BUILDING_HEIGHT_EXPR, 16],
        `facade-${t}-condo`,
        `facade-${t}-shophouse`,
      ],
      rooftopPattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 42],
        `roof-${t}-cbd`,
        ['>=', BUILDING_HEIGHT_EXPR, 16],
        `roof-${t}-hdb`,
        `roof-${t}-shophouse`,
      ],
    };
  }

  if (zoneType === 'hdb-heartland') {
    return {
      facadePattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 115],
        `facade-${t}-cbd-blue`,
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 16], ['==', BUCKET_3_EXPR, 0]],
        `facade-${t}-hdb-cream`,
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 16], ['==', BUCKET_3_EXPR, 1]],
        `facade-${t}-hdb-teal`,
        ['>=', BUILDING_HEIGHT_EXPR, 16],
        `facade-${t}-hdb-cream`,
        `facade-${t}-shophouse`,
      ],
      rooftopPattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 115],
        `roof-${t}-cbd`,
        ['>=', BUILDING_HEIGHT_EXPR, 16],
        `roof-${t}-hdb`,
        `roof-${t}-shophouse`,
      ],
    };
  }

  if (zoneType === 'heritage-conservation') {
    return {
      facadePattern: [
        'case',
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 75], ['==', BUCKET_2_EXPR, 0]],
        `facade-${t}-cbd-blue`,
        ['>=', BUILDING_HEIGHT_EXPR, 75],
        `facade-${t}-cbd-bronze`,
        ['>=', BUILDING_HEIGHT_EXPR, 34],
        `facade-${t}-hdb-cream`,
        `facade-${t}-shophouse`,
      ],
      rooftopPattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 75],
        `roof-${t}-cbd`,
        ['>=', BUILDING_HEIGHT_EXPR, 34],
        `roof-${t}-hdb`,
        `roof-${t}-shophouse`,
      ],
    };
  }

  if (zoneType === 'condo-greenbelt') {
    return {
      facadePattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 105],
        `facade-${t}-cbd-bronze`,
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 18], ['==', BUCKET_3_EXPR, 0]],
        `facade-${t}-condo`,
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 18], ['==', BUCKET_3_EXPR, 1]],
        `facade-${t}-condo`,
        ['>=', BUILDING_HEIGHT_EXPR, 18],
        `facade-${t}-hdb-teal`,
        `facade-${t}-shophouse`,
      ],
      rooftopPattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 105],
        `roof-${t}-cbd`,
        ['>=', BUILDING_HEIGHT_EXPR, 18],
        `roof-${t}-condo`,
        `roof-${t}-shophouse`,
      ],
    };
  }

  if (zoneType === 'tech-business') {
    return {
      facadePattern: [
        'case',
        ['all', ['>=', BUILDING_HEIGHT_EXPR, 32], ['==', BUCKET_2_EXPR, 0]],
        `facade-${t}-cbd-blue`,
        ['>=', BUILDING_HEIGHT_EXPR, 32],
        `facade-${t}-cbd-bronze`,
        `facade-${t}-hdb-teal`,
      ],
      rooftopPattern: [
        'case',
        ['>=', BUILDING_HEIGHT_EXPR, 32],
        `roof-${t}-cbd`,
        `roof-${t}-hdb`,
      ],
    };
  }

  return {
    facadePattern: [
      'case',
      ['all', ['>=', BUILDING_HEIGHT_EXPR, 70], ['==', BUCKET_2_EXPR, 0]],
      `facade-${t}-cbd-blue`,
      ['>=', BUILDING_HEIGHT_EXPR, 70],
      `facade-${t}-cbd-bronze`,
      ['all', ['>=', BUILDING_HEIGHT_EXPR, 22], ['==', BUCKET_3_EXPR, 0]],
      `facade-${t}-condo`,
      ['all', ['>=', BUILDING_HEIGHT_EXPR, 22], ['==', BUCKET_3_EXPR, 1]],
      `facade-${t}-hdb-teal`,
      ['>=', BUILDING_HEIGHT_EXPR, 22],
      `facade-${t}-hdb-cream`,
      `facade-${t}-shophouse`,
    ],
    rooftopPattern: [
      'case',
      ['>=', BUILDING_HEIGHT_EXPR, 70],
      `roof-${t}-cbd`,
      ['all', ['>=', BUILDING_HEIGHT_EXPR, 22], ['==', BUCKET_3_EXPR, 0]],
      `roof-${t}-condo`,
      ['>=', BUILDING_HEIGHT_EXPR, 22],
      `roof-${t}-hdb`,
      `roof-${t}-shophouse`,
    ],
  };
}

export function buildSingapore3DStyle(
  theme: VisualTheme,
  provider: MapProvider,
  _zoneType: SgZoneType = 'cbd-financial'
): StyleSpecification {
  const isNight = theme === 'cyber-night';
  const isSatellite = provider === 'satellite-3d' || provider === 'google-3d';
  const isOneMap = provider === 'onemap-hd';

  const sources: StyleSpecification['sources'] = {
    openfreemap: {
      type: 'vector',
      url: OPENFREEMAP_PLANET_URL,
    },
  };

  if (isSatellite) {
    sources.satellite = {
      type: 'raster',
      tiles: [ESRI_WORLD_IMAGERY_TILES],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        'Imagery © Esri, Maxar, Earthstar Geographics · 3D © OpenStreetMap / OpenFreeMap',
    };
  } else if (isOneMap) {
    const oneMapTheme = isNight ? 'Night_HD' : 'Default_HD';
    sources.onemap = {
      type: 'raster',
      tiles: [`https://www.onemap.gov.sg/maps/tiles/${oneMapTheme}/{z}/{x}/{y}.png`],
      tileSize: 256,
      minzoom: 11,
      maxzoom: 19,
      attribution:
        'OneMap © contributors | <a href="https://www.sla.gov.sg/" target="_blank" rel="noreferrer">Singapore Land Authority</a>',
    };
  }

  const layers: StyleSpecification['layers'] = [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': isNight
          ? '#060a14'
          : isSatellite
          ? '#1c2b36'
          : '#ede9df',
      },
    },
  ];

  if (isSatellite) {
    layers.push({
      id: 'esri-satellite-ground',
      type: 'raster',
      source: 'satellite',
      paint: isNight
        ? {
            'raster-brightness-max': 0.44,
            'raster-brightness-min': 0.02,
            'raster-saturation': -0.35,
            'raster-contrast': 0.32,
          }
        : {
            'raster-brightness-max': 1.0,
            'raster-saturation': 0.06,
            'raster-contrast': 0.04,
          },
    });
  } else if (isOneMap) {
    layers.push({
      id: 'onemap-ground',
      type: 'raster',
      source: 'onemap',
      paint: {
        'raster-opacity': isNight ? 0.92 : 0.96,
        'raster-saturation': isNight ? 0.12 : -0.05,
        'raster-contrast': isNight ? 0.15 : 0.04,
      },
    });
  } else {
    layers.push(
      {
        id: 'landcover-wood-grass',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landcover',
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'wood',
            isNight ? '#0a1f24' : '#b7dfba',
            'grass',
            isNight ? '#0c2429' : '#c6e9c4',
            'sand',
            isNight ? '#151c29' : '#f1e5c6',
            isNight ? '#0b1423' : '#dce6d4',
          ],
          'fill-opacity': isNight ? 0.85 : 0.9,
        },
      },
      {
        id: 'park-areas',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'park',
        paint: {
          'fill-color': isNight ? '#0b262c' : '#a9dca8',
          'fill-opacity': isNight ? 0.85 : 0.88,
        },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          [
            'literal',
            [
              'commercial',
              'residential',
              'industrial',
              'retail',
              'hospital',
              'school',
            ],
          ],
        ],
        paint: {
          'fill-color': [
            'match',
            ['get', 'class'],
            'commercial',
            isNight ? '#0e172c' : '#e5dfd3',
            'industrial',
            isNight ? '#101624' : '#dedbd2',
            'hospital',
            isNight ? '#1a1529' : '#f3dfe2',
            'school',
            isNight ? '#131d2f' : '#e8e5d8',
            isNight ? '#0a1120' : '#ebe6dc',
          ],
          'fill-opacity': 0.55,
        },
      },
      {
        id: 'water-bodies',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'water',
        paint: {
          'fill-color': isNight ? '#071a33' : '#7ccce5',
        },
      },
      {
        id: 'water-outline-glow',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'water',
        paint: {
          'line-color': isNight ? '#1d4ed8' : '#58b4d1',
          'line-width': isNight ? 1.5 : 1.0,
          'line-opacity': isNight ? 0.55 : 0.5,
        },
      },
      {
        id: 'waterways',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'waterway',
        paint: {
          'line-color': isNight ? '#0d315c' : '#75c6e0',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 5],
        },
      },
      {
        id: 'aeroway-area',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'aeroway',
        paint: {
          'fill-color': isNight ? '#11192d' : '#dcd8ce',
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 13,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['minor', 'service', 'tertiary']],
        ],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isNight ? '#162544' : '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.8, 16, 4.2, 18, 9],
          'line-opacity': isNight ? 0.85 : 0.9,
        },
      },
      {
        id: 'roads-major-casing',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['primary', 'secondary', 'trunk', 'motorway']],
        ],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isNight ? '#0a1428' : '#d6cfc2',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 9.5, 18, 16],
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isNight ? '#1e3a5f' : '#fdfbf7',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 16, 6.2, 18, 12],
        },
      },
      {
        id: 'roads-expressway',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isNight ? '#2563eb' : '#f5c77e',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.0, 16, 7.5, 18, 14],
          'line-opacity': isNight ? 0.82 : 0.95,
        },
      }
    );
  }

  // 3D Extruded Singapore Buildings — clean, understated realistic architectural glass/concrete
  // over real Esri satellite imagery (Apple Maps / subtle AR "look through the ceiling" aesthetic:
  // zero cartoonish painted bitmaps, zero rooftop Z-fighting, and selective X-ray glass sightline!)
  if (isSatellite) {
    layers.push(
      // Subtle ambient-occlusion footprint shadow grounding every 3D volume onto real satellite imagery
      {
        id: 'sg-building-contact-shadow',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 14,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-color': isNight ? '#020617' : '#0f172a',
          'fill-opacity': isNight ? 0.42 : 0.2,
          'fill-outline-color': isNight
            ? 'rgba(148, 163, 184, 0.25)'
            : 'rgba(15, 23, 42, 0.28)',
        },
      },
      {
        id: 'sg-3d-buildings',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13.5,
        filter: buildSolidBuildingFilter([]),
        paint: {
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-color': isNight
            ? [
                'interpolate',
                ['linear'],
                BUILDING_HEIGHT_EXPR,
                6,
                '#131d31',
                35,
                '#1b2a44',
                90,
                '#24395c',
                170,
                '#2f4d78',
                260,
                '#3d6496',
              ]
            : [
                'coalesce',
                ['get', 'colour'],
                [
                  'interpolate',
                  ['linear'],
                  BUILDING_HEIGHT_EXPR,
                  6,
                  '#dfd9ce',
                  24,
                  '#d6dce3',
                  65,
                  '#c8d3df',
                  135,
                  '#b3c5d8',
                  240,
                  '#9db6cf',
                ],
              ],
          'fill-extrusion-opacity': isNight ? 0.76 : 0.78,
          'fill-extrusion-opacity-transition': { duration: 420, delay: 0 },
          'fill-extrusion-vertical-gradient': true,
        },
      },
      // Selective translucent X-ray glass shell ONLY for buildings currently blocking camera -> train!
      {
        id: 'sg-3d-buildings-xray',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13.5,
        filter: buildXrayBuildingFilter([]),
        paint: {
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-color': isNight ? '#38bdf8' : '#e0f2fe',
          'fill-extrusion-opacity': 0.18,
          'fill-extrusion-vertical-gradient': true,
        },
      }
    );
  } else {
    layers.push(
      {
        id: 'sg-3d-buildings',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13.5,
        filter: buildSolidBuildingFilter([]),
        paint: {
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-color': isNight
            ? [
                'interpolate',
                ['linear'],
                BUILDING_HEIGHT_EXPR,
                0,
                '#10192e',
                30,
                '#172546',
                75,
                '#1e3a6d',
                140,
                '#2563eb',
                220,
                '#38bdf8',
                290,
                '#818cf8',
              ]
            : [
                'interpolate',
                ['linear'],
                BUILDING_HEIGHT_EXPR,
                0,
                '#ebe4d8',
                25,
                '#f4efe6',
                65,
                '#e3eaf2',
                130,
                '#cbd9e8',
                220,
                '#b0c7de',
              ],
          'fill-extrusion-opacity': isNight ? 0.78 : 0.88,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'sg-3d-buildings-xray',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13.5,
        filter: buildXrayBuildingFilter([]),
        paint: {
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-color': isNight ? '#38bdf8' : '#93c5fd',
          'fill-extrusion-opacity': 0.2,
        },
      }
    );
  }

  if (!isOneMap) {
    layers.push(
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'transportation_name',
        minzoom: 15,
        layout: {
          'symbol-placement': 'line-center',
          'symbol-spacing': 340,
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 18.5, 12],
          'text-pitch-alignment': 'viewport',
          'text-rotation-alignment': 'viewport',
        },
        paint: {
          'text-color': isSatellite || isNight ? '#f8fafc' : '#334155',
          'text-halo-color':
            isSatellite || isNight ? 'rgba(6, 10, 20, 0.88)' : '#ffffff',
          'text-halo-width': 2.0,
          'text-opacity': 0.85,
        },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'openfreemap',
        'source-layer': 'place',
        minzoom: 11,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['suburb', 'neighbourhood', 'quarter', 'city', 'town']],
        ],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 14],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
        },
        paint: {
          'text-color': isSatellite || isNight ? '#f1f5f9' : '#334155',
          'text-halo-color':
            isSatellite || isNight ? 'rgba(5, 8, 20, 0.9)' : '#ffffff',
          'text-halo-width': 2.2,
          'text-opacity': 0.88,
        },
      }
    );
  }

  return {
    version: 8,
    name: `MRTview ${theme} (${provider})`,
    glyphs: OPENFREEMAP_GLYPHS,
    light: isNight
      ? {
          anchor: 'viewport',
          color: '#7dd3fc',
          intensity: 0.45,
          position: [1.3, 195, 36],
        }
      : {
          anchor: 'viewport',
          color: '#fff6e5',
          intensity: 0.62,
          position: [1.5, 135, 42],
        },
    sky: isNight
      ? {
          'sky-color': '#040814',
          'sky-horizon-blend': 0.45,
          'horizon-color': '#132448',
          'horizon-fog-blend': 0.85,
          'fog-color': '#091226',
          'fog-ground-blend': 0.52,
        }
      : {
          'sky-color': '#3b82f6',
          'sky-horizon-blend': 0.48,
          'horizon-color': '#dbeafe',
          'horizon-fog-blend': 0.78,
          'fog-color': '#e0f2fe',
          'fog-ground-blend': 0.42,
        },
    sources,
    layers,
  };
}
