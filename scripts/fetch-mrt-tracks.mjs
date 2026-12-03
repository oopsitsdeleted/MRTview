#!/usr/bin/env node
/**
 * Builds `src/data/mrt-network.json` with accurate Singapore underground MRT
 * station metadata and real curved tunnel track alignments.
 *
 * Strategy:
 * 1. Maintains canonical 2026 Singapore underground MRT station sequences:
 *    - DTL (Downtown Line — fully underground, DT1–DT35)
 *    - CCL (Circle Line — closed orbital loop incl. CCL6 Keppel/Cantonment/Prince Edward Rd)
 *    - NEL (North East Line — fully underground, NE1 HarbourFront – NE18 Punggol Coast)
 *    - TEL (Thomson-East Coast Line — fully underground, TE1 Woodlands North – TE29 Bayshore)
 *    - NSL (North-South Line underground core: NS17 Bishan – NS28 Marina South Pier)
 *    - EWL (East-West Line underground core: EW11 Lavender – EW17 Tiong Bahru)
 * 2. Attempts to fetch real curved OSM subway track ways from Overpass API and
 *    stitches them via Dijkstra shortest-path on the rail graph between each
 *    consecutive station pair.
 * 3. For any segment where OSM Overpass is unreachable or has a discontinuity,
 *    applies curated realistic curved tunnel waypoints + Catmull-Rom smoothing
 *    so every inter-station tunnel segment has accurate geometry & curvature.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../src/data/mrt-network.json');

const LINES = [
  {
    id: 'DTL',
    name: 'Downtown Line',
    shortName: 'DTL',
    color: '#005ec4',
    accentColor: '#38bdf8',
    isLoop: false,
    description: 'Fully underground from Bukit Panjang through CBD/Marina Bay to Expo',
    osmMatch: ['Downtown Line', 'DTL'],
    stations: [
      { code: 'DT1', name: 'Bukit Panjang', lng: 103.7615, lat: 1.3790, depthM: 22, interchanges: ['BP6'] },
      { code: 'DT2', name: 'Cashew', lng: 103.7644, lat: 1.3698, depthM: 21, interchanges: [] },
      { code: 'DT3', name: 'Hillview', lng: 103.7674, lat: 1.3623, depthM: 22, interchanges: [] },
      { code: 'DT4', name: 'Hume', lng: 103.7690, lat: 1.3547, depthM: 20, interchanges: [] },
      { code: 'DT5', name: 'Beauty World', lng: 103.7758, lat: 1.3412, depthM: 24, interchanges: [] },
      { code: 'DT6', name: 'King Albert Park', lng: 103.7834, lat: 1.3357, depthM: 23, interchanges: [] },
      { code: 'DT7', name: 'Sixth Avenue', lng: 103.7969, lat: 1.3309, depthM: 21, interchanges: [] },
      { code: 'DT8', name: 'Tan Kah Kee', lng: 103.8078, lat: 1.3256, depthM: 22, interchanges: [] },
      { code: 'DT9', name: 'Botanic Gardens', lng: 103.8150, lat: 1.3221, depthM: 24, interchanges: ['CC19'] },
      { code: 'DT10', name: 'Stevens', lng: 103.8260, lat: 1.3201, depthM: 28, interchanges: ['TE11'] },
      { code: 'DT11', name: 'Newton', lng: 103.8380, lat: 1.3138, depthM: 26, interchanges: ['NS21'] },
      { code: 'DT12', name: 'Little India', lng: 103.8492, lat: 1.3068, depthM: 25, interchanges: ['NE7'] },
      { code: 'DT13', name: 'Rochor', lng: 103.8528, lat: 1.3038, depthM: 22, interchanges: [] },
      { code: 'DT14', name: 'Bugis', lng: 103.8559, lat: 1.3005, depthM: 29, interchanges: ['EW12'] },
      { code: 'DT15', name: 'Promenade', lng: 103.8609, lat: 1.2932, depthM: 43, interchanges: ['CC4'] },
      { code: 'DT16', name: 'Bayfront', lng: 103.8591, lat: 1.2819, depthM: 26, interchanges: ['CC34'] },
      { code: 'DT17', name: 'Downtown', lng: 103.8528, lat: 1.2794, depthM: 27, interchanges: [] },
      { code: 'DT18', name: 'Telok Ayer', lng: 103.8486, lat: 1.2821, depthM: 21, interchanges: [] },
      { code: 'DT19', name: 'Chinatown', lng: 103.8435, lat: 1.2844, depthM: 28, interchanges: ['NE4'] },
      { code: 'DT20', name: 'Fort Canning', lng: 103.8443, lat: 1.2925, depthM: 25, interchanges: [] },
      { code: 'DT21', name: 'Bencoolen', lng: 103.8504, lat: 1.2989, depthM: 43, interchanges: [] },
      { code: 'DT22', name: 'Jalan Besar', lng: 103.8553, lat: 1.3052, depthM: 24, interchanges: [] },
      { code: 'DT23', name: 'Bendemeer', lng: 103.8630, lat: 1.3137, depthM: 23, interchanges: [] },
      { code: 'DT24', name: 'Geylang Bahru', lng: 103.8716, lat: 1.3213, depthM: 22, interchanges: [] },
      { code: 'DT25', name: 'Mattar', lng: 103.8832, lat: 1.3269, depthM: 21, interchanges: [] },
      { code: 'DT26', name: 'MacPherson', lng: 103.8904, lat: 1.3266, depthM: 26, interchanges: ['CC10'] },
      { code: 'DT27', name: 'Ubi', lng: 103.8992, lat: 1.3300, depthM: 21, interchanges: [] },
      { code: 'DT28', name: 'Kaki Bukit', lng: 103.9085, lat: 1.3350, depthM: 22, interchanges: [] },
      { code: 'DT29', name: 'Bedok North', lng: 103.9179, lat: 1.3347, depthM: 22, interchanges: [] },
      { code: 'DT30', name: 'Bedok Reservoir', lng: 103.9322, lat: 1.3366, depthM: 21, interchanges: [] },
      { code: 'DT31', name: 'Tampines West', lng: 103.9384, lat: 1.3455, depthM: 21, interchanges: [] },
      { code: 'DT32', name: 'Tampines', lng: 103.9430, lat: 1.3552, depthM: 24, interchanges: ['EW2'] },
      { code: 'DT33', name: 'Tampines East', lng: 103.9546, lat: 1.3562, depthM: 22, interchanges: [] },
      { code: 'DT34', name: 'Upper Changi', lng: 103.9615, lat: 1.3417, depthM: 22, interchanges: [] },
      { code: 'DT35', name: 'Expo', lng: 103.9624, lat: 1.3345, depthM: 24, interchanges: ['CG1'] }
    ]
  },
  {
    id: 'CCL',
    name: 'Circle Line',
    shortName: 'CCL',
    color: '#fa9e0d',
    accentColor: '#fbbf24',
    isLoop: true,
    description: 'Fully underground orbital loop including the 2026 CCL6 waterfront closure',
    osmMatch: ['Circle Line', 'CCL'],
    stations: [
      { code: 'CC4', name: 'Promenade', lng: 103.8609, lat: 1.2932, depthM: 28, interchanges: ['DT15'] },
      { code: 'CC5', name: 'Nicoll Highway', lng: 103.8636, lat: 1.2998, depthM: 24, interchanges: [] },
      { code: 'CC6', name: 'Stadium', lng: 103.8753, lat: 1.3028, depthM: 22, interchanges: [] },
      { code: 'CC7', name: 'Mountbatten', lng: 103.8825, lat: 1.3062, depthM: 21, interchanges: [] },
      { code: 'CC8', name: 'Dakota', lng: 103.8891, lat: 1.3085, depthM: 21, interchanges: [] },
      { code: 'CC9', name: 'Paya Lebar', lng: 103.8923, lat: 1.3173, depthM: 22, interchanges: ['EW8'] },
      { code: 'CC10', name: 'MacPherson', lng: 103.8893, lat: 1.3266, depthM: 22, interchanges: ['DT26'] },
      { code: 'CC11', name: 'Tai Seng', lng: 103.8884, lat: 1.3351, depthM: 23, interchanges: [] },
      { code: 'CC12', name: 'Bartley', lng: 103.8802, lat: 1.3425, depthM: 23, interchanges: [] },
      { code: 'CC13', name: 'Serangoon', lng: 103.8727, lat: 1.3497, depthM: 26, interchanges: ['NE12'] },
      { code: 'CC14', name: 'Lorong Chuan', lng: 103.8642, lat: 1.3516, depthM: 21, interchanges: [] },
      { code: 'CC15', name: 'Bishan', lng: 103.8491, lat: 1.3513, depthM: 24, interchanges: ['NS17'] },
      { code: 'CC16', name: 'Marymount', lng: 103.8394, lat: 1.3487, depthM: 24, interchanges: [] },
      { code: 'CC17', name: 'Caldecott', lng: 103.8395, lat: 1.3376, depthM: 28, interchanges: ['TE9'] },
      { code: 'CC19', name: 'Botanic Gardens', lng: 103.8150, lat: 1.3224, depthM: 21, interchanges: ['DT9'] },
      { code: 'CC20', name: 'Farrer Road', lng: 103.8074, lat: 1.3174, depthM: 22, interchanges: [] },
      { code: 'CC21', name: 'Holland Village', lng: 103.7964, lat: 1.3122, depthM: 22, interchanges: [] },
      { code: 'CC22', name: 'Buona Vista', lng: 103.7907, lat: 1.3066, depthM: 25, interchanges: ['EW21'] },
      { code: 'CC23', name: 'one-north', lng: 103.7874, lat: 1.2998, depthM: 24, interchanges: [] },
      { code: 'CC24', name: 'Kent Ridge', lng: 103.7846, lat: 1.2935, depthM: 26, interchanges: [] },
      { code: 'CC25', name: 'Haw Par Villa', lng: 103.7817, lat: 1.2826, depthM: 22, interchanges: [] },
      { code: 'CC26', name: 'Pasir Panjang', lng: 103.7913, lat: 1.2762, depthM: 22, interchanges: [] },
      { code: 'CC27', name: 'Labrador Park', lng: 103.8026, lat: 1.2723, depthM: 21, interchanges: [] },
      { code: 'CC28', name: 'Telok Blangah', lng: 103.8098, lat: 1.2707, depthM: 21, interchanges: [] },
      { code: 'CC29', name: 'HarbourFront', lng: 103.8214, lat: 1.2654, depthM: 24, interchanges: ['NE1'] },
      { code: 'CC30', name: 'Keppel', lng: 103.8311, lat: 1.2683, depthM: 25, interchanges: [] },
      { code: 'CC31', name: 'Cantonment', lng: 103.8384, lat: 1.2727, depthM: 28, interchanges: [] },
      { code: 'CC32', name: 'Prince Edward Road', lng: 103.8469, lat: 1.2734, depthM: 26, interchanges: [] },
      { code: 'CC33', name: 'Marina Bay', lng: 103.8546, lat: 1.2764, depthM: 28, interchanges: ['NS27', 'TE20'] },
      { code: 'CC34', name: 'Bayfront', lng: 103.8591, lat: 1.2819, depthM: 26, interchanges: ['DT16'] }
    ]
  },
  {
    id: 'NEL',
    name: 'North East Line',
    shortName: 'NEL',
    color: '#9900aa',
    accentColor: '#d946ef',
    isLoop: false,
    description: 'Fully underground driverless spine from HarbourFront to Punggol Coast',
    osmMatch: ['North East Line', 'NEL'],
    stations: [
      { code: 'NE1', name: 'HarbourFront', lng: 103.8214, lat: 1.2654, depthM: 22, interchanges: ['CC29'] },
      { code: 'NE3', name: 'Outram Park', lng: 103.8395, lat: 1.2802, depthM: 24, interchanges: ['EW16', 'TE17'] },
      { code: 'NE4', name: 'Chinatown', lng: 103.8435, lat: 1.2844, depthM: 25, interchanges: ['DT19'] },
      { code: 'NE5', name: 'Clarke Quay', lng: 103.8466, lat: 1.2884, depthM: 23, interchanges: [] },
      { code: 'NE6', name: 'Dhoby Ghaut', lng: 103.8461, lat: 1.2989, depthM: 28, interchanges: ['NS24', 'CC1'] },
      { code: 'NE7', name: 'Little India', lng: 103.8492, lat: 1.3068, depthM: 22, interchanges: ['DT12'] },
      { code: 'NE8', name: 'Farrer Park', lng: 103.8542, lat: 1.3123, depthM: 21, interchanges: [] },
      { code: 'NE9', name: 'Boon Keng', lng: 103.8617, lat: 1.3193, depthM: 21, interchanges: [] },
      { code: 'NE10', name: 'Potong Pasir', lng: 103.8691, lat: 1.3314, depthM: 20, interchanges: [] },
      { code: 'NE11', name: 'Woodleigh', lng: 103.8708, lat: 1.3392, depthM: 20, interchanges: [] },
      { code: 'NE12', name: 'Serangoon', lng: 103.8736, lat: 1.3497, depthM: 23, interchanges: ['CC13'] },
      { code: 'NE13', name: 'Kovan', lng: 103.8851, lat: 1.3602, depthM: 20, interchanges: [] },
      { code: 'NE14', name: 'Hougang', lng: 103.8924, lat: 1.3713, depthM: 21, interchanges: [] },
      { code: 'NE15', name: 'Buangkok', lng: 103.8931, lat: 1.3829, depthM: 20, interchanges: [] },
      { code: 'NE16', name: 'Sengkang', lng: 103.8955, lat: 1.3917, depthM: 21, interchanges: ['STC'] },
      { code: 'NE17', name: 'Punggol', lng: 103.9023, lat: 1.4052, depthM: 22, interchanges: ['PTC'] },
      { code: 'NE18', name: 'Punggol Coast', lng: 103.9102, lat: 1.4148, depthM: 23, interchanges: [] }
    ]
  },
  {
    id: 'TEL',
    name: 'Thomson-East Coast Line',
    shortName: 'TEL',
    color: '#9d5b25',
    accentColor: '#f59e0b',
    isLoop: false,
    description: 'Fully underground north-to-east corridor via Orchard, Marina Bay & Katong',
    osmMatch: ['Thomson-East Coast Line', 'Thomson–East Coast Line', 'TEL'],
    stations: [
      { code: 'TE1', name: 'Woodlands North', lng: 103.7857, lat: 1.4483, depthM: 26, interchanges: [] },
      { code: 'TE2', name: 'Woodlands', lng: 103.7879, lat: 1.4361, depthM: 24, interchanges: ['NS9'] },
      { code: 'TE3', name: 'Woodlands South', lng: 103.7932, lat: 1.4274, depthM: 22, interchanges: [] },
      { code: 'TE4', name: 'Springleaf', lng: 103.8178, lat: 1.3976, depthM: 22, interchanges: [] },
      { code: 'TE5', name: 'Lentor', lng: 103.8357, lat: 1.3855, depthM: 22, interchanges: [] },
      { code: 'TE6', name: 'Mayflower', lng: 103.8366, lat: 1.3715, depthM: 22, interchanges: [] },
      { code: 'TE7', name: 'Bright Hill', lng: 103.8333, lat: 1.3633, depthM: 24, interchanges: [] },
      { code: 'TE8', name: 'Upper Thomson', lng: 103.8329, lat: 1.3544, depthM: 22, interchanges: [] },
      { code: 'TE9', name: 'Caldecott', lng: 103.8401, lat: 1.3372, depthM: 32, interchanges: ['CC17'] },
      { code: 'TE11', name: 'Stevens', lng: 103.8260, lat: 1.3201, depthM: 31, interchanges: ['DT10'] },
      { code: 'TE12', name: 'Napier', lng: 103.8189, lat: 1.3068, depthM: 26, interchanges: [] },
      { code: 'TE13', name: 'Orchard Boulevard', lng: 103.8239, lat: 1.3024, depthM: 27, interchanges: [] },
      { code: 'TE14', name: 'Orchard', lng: 103.8314, lat: 1.3030, depthM: 30, interchanges: ['NS22'] },
      { code: 'TE15', name: 'Great World', lng: 103.8337, lat: 1.2939, depthM: 26, interchanges: [] },
      { code: 'TE16', name: 'Havelock', lng: 103.8336, lat: 1.2885, depthM: 27, interchanges: [] },
      { code: 'TE17', name: 'Outram Park', lng: 103.8390, lat: 1.2797, depthM: 30, interchanges: ['EW16', 'NE3'] },
      { code: 'TE18', name: 'Maxwell', lng: 103.8439, lat: 1.2805, depthM: 26, interchanges: [] },
      { code: 'TE19', name: 'Shenton Way', lng: 103.8504, lat: 1.2777, depthM: 29, interchanges: [] },
      { code: 'TE20', name: 'Marina Bay', lng: 103.8555, lat: 1.2764, depthM: 32, interchanges: ['NS27', 'CC33'] },
      { code: 'TE22', name: 'Gardens by the Bay', lng: 103.8675, lat: 1.2785, depthM: 25, interchanges: [] },
      { code: 'TE23', name: 'Tanjong Rhu', lng: 103.8734, lat: 1.2974, depthM: 26, interchanges: [] },
      { code: 'TE24', name: 'Katong Park', lng: 103.8862, lat: 1.2979, depthM: 24, interchanges: [] },
      { code: 'TE25', name: 'Tanjong Katong', lng: 103.8974, lat: 1.2994, depthM: 23, interchanges: [] },
      { code: 'TE26', name: 'Marine Parade', lng: 103.9050, lat: 1.3026, depthM: 24, interchanges: [] },
      { code: 'TE27', name: 'Marine Terrace', lng: 103.9151, lat: 1.3067, depthM: 23, interchanges: [] },
      { code: 'TE28', name: 'Siglap', lng: 103.9300, lat: 1.3100, depthM: 23, interchanges: [] },
      { code: 'TE29', name: 'Bayshore', lng: 103.9423, lat: 1.3131, depthM: 24, interchanges: [] }
    ]
  },
  {
    id: 'NSL',
    name: 'North-South Line (Underground Core)',
    shortName: 'NSL',
    color: '#d42e12',
    accentColor: '#fb7185',
    isLoop: false,
    description: 'Central underground tunnel from Bishan via Orchard & Raffles Place to Marina South Pier',
    osmMatch: ['North South Line', 'North-South Line', 'NSL'],
    stations: [
      { code: 'NS17', name: 'Bishan', lng: 103.8486, lat: 1.3508, depthM: 12, interchanges: ['CC15'] },
      { code: 'NS18', name: 'Braddell', lng: 103.8468, lat: 1.3405, depthM: 18, interchanges: [] },
      { code: 'NS19', name: 'Toa Payoh', lng: 103.8475, lat: 1.3326, depthM: 19, interchanges: [] },
      { code: 'NS20', name: 'Novena', lng: 103.8438, lat: 1.3204, depthM: 20, interchanges: [] },
      { code: 'NS21', name: 'Newton', lng: 103.8380, lat: 1.3130, depthM: 21, interchanges: ['DT11'] },
      { code: 'NS22', name: 'Orchard', lng: 103.8322, lat: 1.3040, depthM: 22, interchanges: ['TE14'] },
      { code: 'NS23', name: 'Somerset', lng: 103.8390, lat: 1.3005, depthM: 21, interchanges: [] },
      { code: 'NS24', name: 'Dhoby Ghaut', lng: 103.8457, lat: 1.2993, depthM: 23, interchanges: ['NE6', 'CC1'] },
      { code: 'NS25', name: 'City Hall', lng: 103.8526, lat: 1.2932, depthM: 24, interchanges: ['EW13'] },
      { code: 'NS26', name: 'Raffles Place', lng: 103.8515, lat: 1.2839, depthM: 26, interchanges: ['EW14'] },
      { code: 'NS27', name: 'Marina Bay', lng: 103.8546, lat: 1.2764, depthM: 24, interchanges: ['CC33', 'TE20'] },
      { code: 'NS28', name: 'Marina South Pier', lng: 103.8632, lat: 1.2711, depthM: 22, interchanges: [] }
    ]
  },
  {
    id: 'EWL',
    name: 'East-West Line (Underground Core)',
    shortName: 'EWL',
    color: '#009645',
    accentColor: '#34d399',
    isLoop: false,
    description: 'Central underground tunnel from Lavender through Bugis, City Hall & CBD to Tiong Bahru',
    osmMatch: ['East West Line', 'East-West Line', 'EWL'],
    stations: [
      { code: 'EW11', name: 'Lavender', lng: 103.8630, lat: 1.3074, depthM: 19, interchanges: [] },
      { code: 'EW12', name: 'Bugis', lng: 103.8561, lat: 1.3008, depthM: 21, interchanges: ['DT14'] },
      { code: 'EW13', name: 'City Hall', lng: 103.8526, lat: 1.2932, depthM: 24, interchanges: ['NS25'] },
      { code: 'EW14', name: 'Raffles Place', lng: 103.8515, lat: 1.2839, depthM: 26, interchanges: ['NS26'] },
      { code: 'EW15', name: 'Tanjong Pagar', lng: 103.8458, lat: 1.2765, depthM: 23, interchanges: [] },
      { code: 'EW16', name: 'Outram Park', lng: 103.8395, lat: 1.2802, depthM: 24, interchanges: ['NE3', 'TE17'] },
      { code: 'EW17', name: 'Tiong Bahru', lng: 103.8270, lat: 1.2862, depthM: 19, interchanges: [] }
    ]
  }
];

/**
 * Curated realistic mid-tunnel curve waypoints for key Singapore MRT tunnel
 * bends (used as fallback when OSM Overpass is unreachable or has gaps).
 * Key format: `${LINE_ID}:${FROM_CODE}-${TO_CODE}`
 */
const CURATED_WAYPOINTS = {
  // DTL dramatic Marina Bay / Singapore River bends
  'DTL:DT14-DT15': [[103.8588, 1.2983], [103.8608, 1.2960]],
  'DTL:DT15-DT16': [[103.8615, 1.2896], [103.8614, 1.2854]],
  'DTL:DT16-DT17': [[103.8566, 1.2802]],
  'DTL:DT17-DT18': [[103.8505, 1.2799]],
  'DTL:DT19-DT20': [[103.8427, 1.2876], [103.8430, 1.2903]],
  'DTL:DT20-DT21': [[103.8469, 1.2952], [103.8489, 1.2974]],
  'DTL:DT10-DT11': [[103.8318, 1.3183], [103.8358, 1.3161]],
  'DTL:DT29-DT30': [[103.9248, 1.3346]],
  'DTL:DT30-DT31': [[103.9367, 1.3396]],
  'DTL:DT31-DT32': [[103.9403, 1.3510]],
  'DTL:DT33-DT34': [[103.9602, 1.3536], [103.9621, 1.3480]],

  // CCL iconic bends + CCL6 waterfront loop
  'CCL:CC4-CC5': [[103.8616, 1.2966]],
  'CCL:CC5-CC6': [[103.8678, 1.3025], [103.8718, 1.3029]],
  'CCL:CC8-CC9': [[103.8920, 1.3125]],
  'CCL:CC11-CC12': [[103.8860, 1.3397]],
  'CCL:CC12-CC13': [[103.8768, 1.3468]],
  'CCL:CC14-CC15': [[103.8566, 1.3522]],
  'CCL:CC17-CC19': [[103.8355, 1.3315], [103.8260, 1.3268]],
  'CCL:CC24-CC25': [[103.7824, 1.2882]],
  'CCL:CC25-CC26': [[103.7852, 1.2782]],
  'CCL:CC29-CC30': [[103.8260, 1.2662]],
  'CCL:CC30-CC31': [[103.8348, 1.2706]],
  'CCL:CC31-CC32': [[103.8425, 1.2738]],
  'CCL:CC32-CC33': [[103.8511, 1.2740]],
  'CCL:CC33-CC34': [[103.8576, 1.2782]],
  'CCL:CC34-CC4': [[103.8613, 1.2856], [103.8615, 1.2896]],

  // TEL curving under Marina Reservoir, Singapore River & East Coast
  'TEL:TE3-TE4': [[103.8020, 1.4160], [103.8105, 1.4045]],
  'TEL:TE4-TE5': [[103.8275, 1.3910]],
  'TEL:TE9-TE11': [[103.8355, 1.3292], [103.8312, 1.3240]],
  'TEL:TE11-TE12': [[103.8216, 1.3134]],
  'TEL:TE13-TE14': [[103.8280, 1.3016]],
  'TEL:TE14-TE15': [[103.8330, 1.2986]],
  'TEL:TE16-TE17': [[103.8352, 1.2836]],
  'TEL:TE20-TE22': [[103.8615, 1.2762]],
  'TEL:TE22-TE23': [[103.8716, 1.2832], [103.8726, 1.2908]],
  'TEL:TE23-TE24': [[103.8794, 1.2974]],
  'TEL:TE27-TE28': [[103.9228, 1.3086]],

  // NSL historic Orchard / Civic / Marina bends
  'NSL:NS21-NS22': [[103.8342, 1.3090]],
  'NSL:NS22-NS23': [[103.8354, 1.3019]],
  'NSL:NS24-NS25': [[103.8498, 1.2966]],
  'NSL:NS25-NS26': [[103.8529, 1.2886]],
  'NSL:NS26-NS27': [[103.8521, 1.2797]],
  'NSL:NS27-NS28': [[103.8588, 1.2731]],

  // EWL city bends
  'EWL:EW11-EW12': [[103.8594, 1.3045]],
  'EWL:EW12-EW13': [[103.8542, 1.2972]],
  'EWL:EW13-EW14': [[103.8529, 1.2886]],
  'EWL:EW14-EW15': [[103.8496, 1.2796]],
  'EWL:EW15-EW16': [[103.8425, 1.2775]],
  'EWL:EW16-EW17': [[103.8336, 1.2836]],

  // NEL bends
  'NEL:NE1-NE3': [[103.8295, 1.2712], [103.8352, 1.2768]],
  'NEL:NE5-NE6': [[103.8469, 1.2935]],
  'NEL:NE11-NE12': [[103.8720, 1.3446]],
  'NEL:NE16-NE17': [[103.8986, 1.3986]],
  'NEL:NE17-NE18': [[103.9065, 1.4106]]
};

const LAT_REF = 1.3521;
const M_PER_DEG_LAT = 110574.0;
const M_PER_DEG_LNG = 111320.0 * Math.cos((LAT_REF * Math.PI) / 180);

function distMeters(a, b) {
  const dx = (b[0] - a[0]) * M_PER_DEG_LNG;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/**
 * Smooth Catmull-Rom spline resampling at ~35 m spacing so every segment has
 * continuous tangent & curvature k(s) even without Overpass.
 */
function smoothPolyline(controlPts, stepMeters = 35) {
  if (controlPts.length < 2) return controlPts;
  const pts = [controlPts[0], ...controlPts, controlPts[controlPts.length - 1]];
  const out = [controlPts[0]];

  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2];
    const segLen = distMeters(p1, p2);
    const steps = Math.max(2, Math.round(segLen / stepMeters));

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const lng =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const lat =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
    }
  }
  return out;
}

/**
 * Build a snapped spatial graph from OSM subway ways and run Dijkstra between
 * consecutive station coordinates to extract genuine tunnel curves.
 */
function buildOsmGraph(ways) {
  const nodes = [];
  const adj = [];
  const grid = new Map();

  function getOrCreateNode(lng, lat) {
    // 12 m spatial merge bucket so parallel/junction OSM nodes connect cleanly
    const gx = Math.round((lng * M_PER_DEG_LNG) / 14);
    const gy = Math.round((lat * M_PER_DEG_LAT) / 14);
    const key = `${gx}:${gy}`;
    if (grid.has(key)) return grid.get(key);
    const id = nodes.length;
    nodes.push([lng, lat]);
    adj.push([]);
    grid.set(key, id);
    return id;
  }

  for (const geom of ways) {
    if (!geom || geom.length < 2) continue;
    let prev = getOrCreateNode(geom[0].lon, geom[0].lat);
    for (let i = 1; i < geom.length; i++) {
      const curr = getOrCreateNode(geom[i].lon, geom[i].lat);
      if (curr === prev) continue;
      const w = distMeters(nodes[prev], nodes[curr]);
      if (w < 400) {
        adj[prev].push([curr, w]);
        adj[curr].push([prev, w]);
      }
      prev = curr;
    }
  }

  return { nodes, adj };
}

function findNearestNode(graph, pt, maxRadiusM = 220) {
  let best = -1;
  let bestD = maxRadiusM;
  for (let i = 0; i < graph.nodes.length; i++) {
    const d = distMeters(graph.nodes[i], pt);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function dijkstraPath(graph, startId, endId, maxLengthM) {
  if (startId < 0 || endId < 0 || startId === endId) return null;
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  dist[startId] = 0;

  // Simple min-heap
  const heap = [[0, startId]];
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let smallest = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < heap.length && heap[l][0] < heap[smallest][0]) smallest = l;
        if (r < heap.length && heap[r][0] < heap[smallest][0]) smallest = r;
        if (smallest === i) break;
        [heap[i], heap[smallest]] = [heap[smallest], heap[i]];
        i = smallest;
      }
    }
    return top;
  };
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };

  while (heap.length > 0) {
    const [d, u] = pop();
    if (visited[u]) continue;
    visited[u] = 1;
    if (d > maxLengthM) break;
    if (u === endId) break;
    for (const [v, w] of graph.adj[u]) {
      const nd = d + w;
      if (nd < dist[v] && nd <= maxLengthM) {
        dist[v] = nd;
        prev[v] = u;
        push([nd, v]);
      }
    }
  }

  if (!Number.isFinite(dist[endId])) return null;
  const pathPts = [];
  let cur = endId;
  while (cur !== -1) {
    pathPts.push(graph.nodes[cur]);
    cur = prev[cur];
  }
  pathPts.reverse();
  return pathPts;
}

function simplifyByDistance(pts, minGapM = 30) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    if (distMeters(last, pts[i]) >= minGapM) {
      out.push(pts[i]);
      last = pts[i];
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

async function fetchRailRouterGeoJson() {
  const urls = [
    'https://raw.githubusercontent.com/cheeaun/railrouter-sg/master/data/v2/all.json',
    'https://raw.githubusercontent.com/cheeaun/sgraildata/master/data/raw/sg-rail.geojson'
  ];
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(url, {
        headers: { 'User-Agent': 'MRTview-BuildScript/1.0' },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn(`Rail GeoJSON HTTP ${res.status} (${url})`);
        continue;
      }
      const data = await res.json();
      const elements = [];
      const pushCoords = (coords, name) => {
        if (!Array.isArray(coords) || coords.length < 2) return;
        const geometry = coords
          .filter((c) => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number')
          .map(([lon, lat]) => ({ lon, lat }));
        if (geometry.length >= 2) {
          elements.push({ tags: { name: name || '' }, geometry });
        }
      };

      const features = Array.isArray(data?.features) ? data.features : [];
      for (const f of features) {
        const name = f?.properties?.name || f?.properties?.line || f?.properties?.network || '';
        const geom = f?.geometry;
        if (!geom) continue;
        if (geom.type === 'LineString') pushCoords(geom.coordinates, name);
        else if (geom.type === 'MultiLineString') {
          for (const line of geom.coordinates || []) pushCoords(line, name);
        }
      }

      if (elements.length > 20) {
        console.log(`Fetched ${elements.length} SG rail segments from ${url}`);
        return elements;
      }
    } catch (err) {
      console.warn(`Rail GeoJSON fetch failed (${url}): ${err.message}`);
    }
  }
  return null;
}

async function fetchOsmSubwayWays() {
  const railRouter = await fetchRailRouterGeoJson();
  if (railRouter) return railRouter;

  const query = `[out:json][timeout:25];way["railway"="subway"](1.25,103.73,1.46,104.00);out body geom;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];

  for (const endpoint of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'MRTview-BuildScript/1.0'
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn(`Overpass HTTP ${res.status} (${endpoint})`);
        continue;
      }
      const json = await res.json();
      if (Array.isArray(json.elements) && json.elements.length > 50) {
        console.log(`Fetched ${json.elements.length} OSM subway ways from ${endpoint}`);
        return json.elements;
      }
    } catch (err) {
      console.warn(`Overpass fetch failed (${endpoint}): ${err.message}`);
    }
  }
  return null;
}

function maxTurnAngleDeg(coords) {
  let maxAng = 0;
  for (let i = 1; i < coords.length - 1; i++) {
    const dx1 = (coords[i][0] - coords[i - 1][0]) * M_PER_DEG_LNG;
    const dy1 = (coords[i][1] - coords[i - 1][1]) * M_PER_DEG_LAT;
    const dx2 = (coords[i + 1][0] - coords[i][0]) * M_PER_DEG_LNG;
    const dy2 = (coords[i + 1][1] - coords[i][1]) * M_PER_DEG_LAT;
    if (Math.hypot(dx1, dy1) < 1 || Math.hypot(dx2, dy2) < 1) continue;
    const b1 = Math.atan2(dx1, dy1);
    const b2 = Math.atan2(dx2, dy2);
    let d = b2 - b1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    maxAng = Math.max(maxAng, (Math.abs(d) * 180) / Math.PI);
  }
  return maxAng;
}

function laplacianSmooth(coords, iterations = 3) {
  let pts = coords.map((p) => [...p]);
  for (let iter = 0; iter < iterations; iter++) {
    const next = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      next.push([
        0.25 * pts[i - 1][0] + 0.5 * pts[i][0] + 0.25 * pts[i + 1][0],
        0.25 * pts[i - 1][1] + 0.5 * pts[i][1] + 0.25 * pts[i + 1][1]
      ]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

async function main() {
  const cleanExisting = process.argv.includes('--clean-existing');
  if (cleanExisting && fs.existsSync(OUT_PATH)) {
    const existing = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
    let keptOsm = 0;
    let cleanedFallback = 0;

    for (const line of existing.lines) {
      const stationByCode = new Map(line.stations.map((s) => [s.code, s]));
      for (const seg of line.segments) {
        const startPt = [
          stationByCode.get(seg.fromCode).lng,
          stationByCode.get(seg.fromCode).lat
        ];
        const endPt = [
          stationByCode.get(seg.toCode).lng,
          stationByCode.get(seg.toCode).lat
        ];

        const rawMaxTurn = maxTurnAngleDeg(seg.coordinates);
        if (seg.source === 'osm-overpass' && rawMaxTurn <= 60) {
          const smoothed = laplacianSmooth(seg.coordinates, 3);
          seg.coordinates = smoothed.map(([lng, lat]) => [
            Number(lng.toFixed(6)),
            Number(lat.toFixed(6))
          ]);
          keptOsm++;
        } else {
          const mids = CURATED_WAYPOINTS[seg.id] || [];
          const fresh = laplacianSmooth(smoothPolyline([startPt, ...mids, endPt], 35), 2);
          seg.coordinates = fresh.map(([lng, lat]) => [
            Number(lng.toFixed(6)),
            Number(lat.toFixed(6))
          ]);
          seg.source = 'curated-spline';
          cleanedFallback++;
        }

        let lengthM = 0;
        for (let k = 1; k < seg.coordinates.length; k++) {
          lengthM += distMeters(seg.coordinates[k - 1], seg.coordinates[k]);
        }
        seg.lengthM = Math.round(lengthM);
      }
    }

    existing.generatedAt = new Date().toISOString();
    fs.writeFileSync(OUT_PATH, JSON.stringify(existing, null, 2));
    console.log(
      `Cleaned ${OUT_PATH}: ${keptOsm} smooth OSM segments preserved, ${cleanedFallback} curated spline segments.`
    );
    return;
  }

  const useOfflineOnly = process.argv.includes('--offline');
  let osmElements = null;
  if (!useOfflineOnly) {
    osmElements = await fetchOsmSubwayWays();
  }

  let osmHits = 0;
  let fallbackHits = 0;

  // Build global subway graph plus per-line filtered graphs
  const globalGraph = osmElements
    ? buildOsmGraph(osmElements.map((e) => e.geometry).filter(Boolean))
    : null;

  const builtLines = LINES.map((line) => {
    const lineGraph = osmElements
      ? buildOsmGraph(
          osmElements
            .filter((e) => {
              const name = (e.tags?.name || e.tags?.network || '').toLowerCase();
              return line.osmMatch.some((m) => name.includes(m.toLowerCase()));
            })
            .map((e) => e.geometry)
            .filter(Boolean)
        )
      : null;

    const segments = [];
    const segCount = line.isLoop ? line.stations.length : line.stations.length - 1;

    for (let i = 0; i < segCount; i++) {
      const from = line.stations[i];
      const to = line.stations[(i + 1) % line.stations.length];
      const startPt = [from.lng, from.lat];
      const endPt = [to.lng, to.lat];
      const straightDist = distMeters(startPt, endPt);
      const maxAllow = Math.max(straightDist * 1.65, straightDist + 450);

      let coords = null;
      let source = 'curated-spline';

      // Try line-specific OSM graph first, then global subway graph
      for (const graph of [lineGraph, globalGraph]) {
        if (!graph || graph.nodes.length < 10) continue;
        const sId = findNearestNode(graph, startPt, 240);
        const eId = findNearestNode(graph, endPt, 240);
        const found = dijkstraPath(graph, sId, eId, maxAllow);
        if (found && found.length >= 2) {
          const snapped = [startPt, ...found.slice(1, -1), endPt];
          const candidate = smoothPolyline(simplifyByDistance(snapped, 45), 35);
          // Reject OSM twin-track crossover U-turns (> 60 deg turn in 35 m)
          if (maxTurnAngleDeg(candidate) <= 60) {
            coords = laplacianSmooth(candidate, 3);
            source = 'osm-overpass';
            osmHits++;
            break;
          }
        }
      }

      if (!coords) {
        const key = `${line.id}:${from.code}-${to.code}`;
        const mids = CURATED_WAYPOINTS[key] || [];
        coords = laplacianSmooth(smoothPolyline([startPt, ...mids, endPt], 35), 2);
        fallbackHits++;
      }

      // Compute exact arc length
      let lengthM = 0;
      for (let k = 1; k < coords.length; k++) {
        lengthM += distMeters(coords[k - 1], coords[k]);
      }

      segments.push({
        id: `${line.id}:${from.code}-${to.code}`,
        fromCode: from.code,
        toCode: to.code,
        lengthM: Math.round(lengthM),
        underground: true,
        source,
        coordinates: coords.map(([lng, lat]) => [
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6))
        ])
      });
    }

    return {
      id: line.id,
      name: line.name,
      shortName: line.shortName,
      color: line.color,
      accentColor: line.accentColor,
      isLoop: line.isLoop,
      description: line.description,
      stations: line.stations,
      segments
    };
  });

  const payload = {
    version: '2026.1',
    generatedAt: new Date().toISOString(),
    attribution: 'Track geometry © OpenStreetMap contributors; station metadata curated for Singapore MRT 2026 network',
    lines: builtLines
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2));
  console.log(
    `Wrote ${OUT_PATH} (${builtLines.length} lines, ${osmHits} OSM-matched segments, ${fallbackHits} curated spline segments).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
