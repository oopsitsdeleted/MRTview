#!/usr/bin/env node
/**
 * Builds `src/data/mrt-network.json` with EVERY operational Singapore MRT line
 * (excluding LRT) as of 2026:
 * - NSL: Full North-South Line (NS1 Jurong East -> NS28 Marina South Pier)
 * - EWL: Full East-West Line (EW1 Pasir Ris -> EW33 Tuas Link)
 * - CGL: Changi Airport Branch (EW4 Tanah Merah -> CG1 Expo -> CG2 Changi Airport)
 * - NEL: Full North East Line (NE1 HarbourFront -> NE18 Punggol Coast)
 * - CCL: Full Circle Line closed orbital loop (incl. 2026 CCL6 Keppel/Cantonment/Prince Edward Rd)
 * - CCE: Circle Line Dhoby Ghaut Branch (CC1 Dhoby Ghaut -> CC4 Promenade)
 * - DTL: Full Downtown Line (DT1 Bukit Panjang -> DT35 Expo)
 * - TEL: Full Thomson-East Coast Line (TE1 Woodlands North -> TE29 Bayshore)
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
    name: 'Circle Line (Orbital Loop)',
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
    id: 'CCE',
    name: 'Circle Line (Dhoby Ghaut Branch)',
    shortName: 'CCE',
    color: '#fa9e0d',
    accentColor: '#fbbf24',
    isLoop: false,
    description: 'Underground civic spur from Dhoby Ghaut via Bras Basah & Esplanade to Promenade',
    osmMatch: ['Circle Line', 'CCL'],
    stations: [
      { code: 'CC1', name: 'Dhoby Ghaut', lng: 103.8461, lat: 1.2989, depthM: 28, interchanges: ['NS24', 'NE6'] },
      { code: 'CC2', name: 'Bras Basah', lng: 103.8506, lat: 1.2969, depthM: 35, interchanges: [] },
      { code: 'CC3', name: 'Esplanade', lng: 103.8555, lat: 1.2934, depthM: 24, interchanges: [] },
      { code: 'CC4', name: 'Promenade', lng: 103.8609, lat: 1.2932, depthM: 28, interchanges: ['DT15'] }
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
    name: 'North-South Line',
    shortName: 'NSL',
    color: '#d42e12',
    accentColor: '#fb7185',
    isLoop: false,
    description: 'Complete 27-station North-South Line from Jurong East via Woodlands & Orchard to Marina South Pier',
    osmMatch: ['North South Line', 'North-South Line', 'NSL'],
    stations: [
      { code: 'NS1', name: 'Jurong East', lng: 103.7422, lat: 1.3332, depthM: 0, interchanges: ['EW24'] },
      { code: 'NS2', name: 'Bukit Batok', lng: 103.7496, lat: 1.3490, depthM: 0, interchanges: [] },
      { code: 'NS3', name: 'Bukit Gombak', lng: 103.7518, lat: 1.3587, depthM: 0, interchanges: [] },
      { code: 'NS4', name: 'Choa Chu Kang', lng: 103.7443, lat: 1.3854, depthM: 0, interchanges: ['BP1'] },
      { code: 'NS5', name: 'Yew Tee', lng: 103.7474, lat: 1.3975, depthM: 0, interchanges: [] },
      { code: 'NS7', name: 'Kranji', lng: 103.7621, lat: 1.4251, depthM: 0, interchanges: [] },
      { code: 'NS8', name: 'Marsiling', lng: 103.7741, lat: 1.4325, depthM: 0, interchanges: [] },
      { code: 'NS9', name: 'Woodlands', lng: 103.7865, lat: 1.4370, depthM: 0, interchanges: ['TE2'] },
      { code: 'NS10', name: 'Admiralty', lng: 103.8009, lat: 1.4406, depthM: 0, interchanges: [] },
      { code: 'NS11', name: 'Sembawang', lng: 103.8201, lat: 1.4491, depthM: 0, interchanges: [] },
      { code: 'NS12', name: 'Canberra', lng: 103.8297, lat: 1.4431, depthM: 0, interchanges: [] },
      { code: 'NS13', name: 'Yishun', lng: 103.8350, lat: 1.4294, depthM: 0, interchanges: [] },
      { code: 'NS14', name: 'Khatib', lng: 103.8330, lat: 1.4174, depthM: 0, interchanges: [] },
      { code: 'NS15', name: 'Yio Chu Kang', lng: 103.8449, lat: 1.3818, depthM: 0, interchanges: [] },
      { code: 'NS16', name: 'Ang Mo Kio', lng: 103.8496, lat: 1.3700, depthM: 0, interchanges: [] },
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
    name: 'East-West Line',
    shortName: 'EWL',
    color: '#009645',
    accentColor: '#34d399',
    isLoop: false,
    description: 'Complete 33-station East-West Line from Pasir Ris through CBD & Jurong East to Tuas Link',
    osmMatch: ['East West Line', 'East-West Line', 'EWL'],
    stations: [
      { code: 'EW1', name: 'Pasir Ris', lng: 103.9493, lat: 1.3730, depthM: 0, interchanges: [] },
      { code: 'EW2', name: 'Tampines', lng: 103.9453, lat: 1.3533, depthM: 0, interchanges: ['DT32'] },
      { code: 'EW3', name: 'Simei', lng: 103.9534, lat: 1.3432, depthM: 0, interchanges: [] },
      { code: 'EW4', name: 'Tanah Merah', lng: 103.9463, lat: 1.3272, depthM: 0, interchanges: ['CG'] },
      { code: 'EW5', name: 'Bedok', lng: 103.9300, lat: 1.3240, depthM: 0, interchanges: [] },
      { code: 'EW6', name: 'Kembangan', lng: 103.9129, lat: 1.3210, depthM: 0, interchanges: [] },
      { code: 'EW7', name: 'Eunos', lng: 103.9033, lat: 1.3198, depthM: 0, interchanges: [] },
      { code: 'EW8', name: 'Paya Lebar', lng: 103.8927, lat: 1.3181, depthM: 0, interchanges: ['CC9'] },
      { code: 'EW9', name: 'Aljunied', lng: 103.8829, lat: 1.3164, depthM: 0, interchanges: [] },
      { code: 'EW10', name: 'Kallang', lng: 103.8714, lat: 1.3115, depthM: 0, interchanges: [] },
      { code: 'EW11', name: 'Lavender', lng: 103.8630, lat: 1.3074, depthM: 19, interchanges: [] },
      { code: 'EW12', name: 'Bugis', lng: 103.8561, lat: 1.3008, depthM: 21, interchanges: ['DT14'] },
      { code: 'EW13', name: 'City Hall', lng: 103.8526, lat: 1.2932, depthM: 24, interchanges: ['NS25'] },
      { code: 'EW14', name: 'Raffles Place', lng: 103.8515, lat: 1.2839, depthM: 26, interchanges: ['NS26'] },
      { code: 'EW15', name: 'Tanjong Pagar', lng: 103.8458, lat: 1.2765, depthM: 23, interchanges: [] },
      { code: 'EW16', name: 'Outram Park', lng: 103.8395, lat: 1.2802, depthM: 24, interchanges: ['NE3', 'TE17'] },
      { code: 'EW17', name: 'Tiong Bahru', lng: 103.8270, lat: 1.2862, depthM: 19, interchanges: [] },
      { code: 'EW18', name: 'Redhill', lng: 103.8168, lat: 1.2896, depthM: 0, interchanges: [] },
      { code: 'EW19', name: 'Queenstown', lng: 103.8060, lat: 1.2945, depthM: 0, interchanges: [] },
      { code: 'EW20', name: 'Commonwealth', lng: 103.7983, lat: 1.3025, depthM: 0, interchanges: [] },
      { code: 'EW21', name: 'Buona Vista', lng: 103.7902, lat: 1.3072, depthM: 0, interchanges: ['CC22'] },
      { code: 'EW22', name: 'Dover', lng: 103.7786, lat: 1.3114, depthM: 0, interchanges: [] },
      { code: 'EW23', name: 'Clementi', lng: 103.7652, lat: 1.3151, depthM: 0, interchanges: [] },
      { code: 'EW24', name: 'Jurong East', lng: 103.7422, lat: 1.3332, depthM: 0, interchanges: ['NS1'] },
      { code: 'EW25', name: 'Chinese Garden', lng: 103.7326, lat: 1.3424, depthM: 0, interchanges: [] },
      { code: 'EW26', name: 'Lakeside', lng: 103.7209, lat: 1.3443, depthM: 0, interchanges: [] },
      { code: 'EW27', name: 'Boon Lay', lng: 103.7061, lat: 1.3386, depthM: 0, interchanges: [] },
      { code: 'EW28', name: 'Pioneer', lng: 103.6973, lat: 1.3376, depthM: 0, interchanges: [] },
      { code: 'EW29', name: 'Joo Koon', lng: 103.6783, lat: 1.3277, depthM: 0, interchanges: [] },
      { code: 'EW30', name: 'Gul Circle', lng: 103.6605, lat: 1.3195, depthM: 0, interchanges: [] },
      { code: 'EW31', name: 'Tuas Crescent', lng: 103.6491, lat: 1.3210, depthM: 0, interchanges: [] },
      { code: 'EW32', name: 'Tuas West Road', lng: 103.6396, lat: 1.3300, depthM: 0, interchanges: [] },
      { code: 'EW33', name: 'Tuas Link', lng: 103.6369, lat: 1.3408, depthM: 0, interchanges: [] }
    ]
  },
  {
    id: 'CGL',
    name: 'Changi Airport Branch (EWL)',
    shortName: 'CGL',
    color: '#009645',
    accentColor: '#34d399',
    isLoop: false,
    description: 'Airport shuttle branch from Tanah Merah via Expo to Changi Airport',
    osmMatch: ['Changi Airport', 'East West Line', 'EWL'],
    stations: [
      { code: 'EW4', name: 'Tanah Merah', lng: 103.9463, lat: 1.3272, depthM: 0, interchanges: ['EW4'] },
      { code: 'CG1', name: 'Expo', lng: 103.9615, lat: 1.3354, depthM: 0, interchanges: ['DT35'] },
      { code: 'CG2', name: 'Changi Airport', lng: 103.9886, lat: 1.3574, depthM: 18, interchanges: [] }
    ]
  }
];

const CURATED_WAYPOINTS = {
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
  'CCE:CC2-CC3': [[103.8528, 1.2952]],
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
  'NSL:NS3-NS4': [[103.7502, 1.3725]],
  'NSL:NS5-NS7': [[103.7525, 1.4125]],
  'NSL:NS14-NS15': [[103.8388, 1.3992]],
  'NSL:NS21-NS22': [[103.8342, 1.3090]],
  'NSL:NS22-NS23': [[103.8354, 1.3019]],
  'NSL:NS24-NS25': [[103.8498, 1.2966]],
  'NSL:NS25-NS26': [[103.8529, 1.2886]],
  'NSL:NS26-NS27': [[103.8521, 1.2797]],
  'NSL:NS27-NS28': [[103.8588, 1.2731]],
  'EWL:EW1-EW2': [[103.9475, 1.3635]],
  'EWL:EW3-EW4': [[103.9518, 1.3335]],
  'EWL:EW11-EW12': [[103.8594, 1.3045]],
  'EWL:EW12-EW13': [[103.8542, 1.2972]],
  'EWL:EW13-EW14': [[103.8529, 1.2886]],
  'EWL:EW14-EW15': [[103.8496, 1.2796]],
  'EWL:EW15-EW16': [[103.8425, 1.2775]],
  'EWL:EW16-EW17': [[103.8336, 1.2836]],
  'EWL:EW23-EW24': [[103.7540, 1.3228]],
  'EWL:EW30-EW31': [[103.6548, 1.3198]],
  'CGL:CG1-CG2': [[103.9742, 1.3396], [103.9845, 1.3475]],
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

function buildExactOsmGraph(ways) {
  // Use exact ~1.5 m coordinate keys (NOT 14 m!) so parallel twin tracks NEVER weld together!
  const nodes = [];
  const adj = [];
  const grid = new Map();

  function getOrCreateNode(lng, lat) {
    const gx = Math.round((lng * M_PER_DEG_LNG) / 1.5);
    const gy = Math.round((lat * M_PER_DEG_LAT) / 1.5);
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
      if (w < 600) {
        adj[prev].push([curr, w]);
        adj[curr].push([prev, w]);
      }
      prev = curr;
    }
  }
  return { nodes, adj };
}

/** Stitch an ordered OSM `route=subway` relation's track ways into continuous 1D single-track chains */
function stitchRelationChains(relation) {
  const trackWays = (relation.members || [])
    .filter(
      (m) =>
        m.type === 'way' &&
        Array.isArray(m.geometry) &&
        m.geometry.length >= 2 &&
        m.role !== 'platform' &&
        m.role !== 'stop' &&
        m.role !== 'platform_entry_only' &&
        m.role !== 'platform_exit_only'
    )
    .map((m) => m.geometry.map((g) => [g.lon, g.lat]));

  if (trackWays.length === 0) return [];

  const chains = [];
  let current = null;

  for (let i = 0; i < trackWays.length; i++) {
    let way = trackWays[i];
    if (!current) {
      // Peek at next way to orient the very first way cleanly
      if (i + 1 < trackWays.length) {
        const next = trackWays[i + 1];
        const dEndStart = distMeters(way[way.length - 1], next[0]);
        const dEndEnd = distMeters(way[way.length - 1], next[next.length - 1]);
        const dStartStart = distMeters(way[0], next[0]);
        const dStartEnd = distMeters(way[0], next[next.length - 1]);
        if (Math.min(dStartStart, dStartEnd) < Math.min(dEndStart, dEndEnd)) {
          way = [...way].reverse();
        }
      }
      current = [...way];
      continue;
    }

    const tail = current[current.length - 1];
    const dStart = distMeters(tail, way[0]);
    const dEnd = distMeters(tail, way[way.length - 1]);
    if (dEnd < dStart) {
      way = [...way].reverse();
    }
    const gap = Math.min(dStart, dEnd);
    if (gap <= 220) {
      const startIdx = gap < 2 ? 1 : 0;
      for (let k = startIdx; k < way.length; k++) {
        current.push(way[k]);
      }
    } else {
      if (current.length >= 2) chains.push(current);
      current = [...way];
    }
  }
  if (current && current.length >= 2) chains.push(current);
  return chains;
}

function polylineLengthM(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += distMeters(pts[i - 1], pts[i]);
  }
  return len;
}

/** Project point P onto the closest point on a continuous chain (interpolating along segments!) */
function projectPointOntoChain(chain, pt, maxRadiusM = 360) {
  let bestDist = maxRadiusM;
  let bestSegIdx = -1;
  let bestT = 0;
  let bestPt = null;
  let bestCumDist = 0;

  let cum = 0;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    const dx = (b[0] - a[0]) * M_PER_DEG_LNG;
    const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.01) continue;

    const px = (pt[0] - a[0]) * M_PER_DEG_LNG;
    const py = (pt[1] - a[1]) * M_PER_DEG_LAT;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (segLen * segLen)));
    const projLng = a[0] + (b[0] - a[0]) * t;
    const projLat = a[1] + (b[1] - a[1]) * t;
    const d = distMeters(pt, [projLng, projLat]);
    if (d < bestDist) {
      bestDist = d;
      bestSegIdx = i;
      bestT = t;
      bestPt = [projLng, projLat];
      bestCumDist = cum + segLen * t;
    }
    cum += segLen;
  }

  return bestSegIdx >= 0
    ? { segIdx: bestSegIdx, t: bestT, pt: bestPt, distM: bestDist, cumDistM: bestCumDist }
    : null;
}

/** Slice exact smooth sub-polyline between two projected chain positions (preserving direction!) */
function sliceChainBetweenProjections(chain, pA, pB) {
  if (!pA || !pB) return null;
  const forward = pA.cumDistM <= pB.cumDistM;
  const start = forward ? pA : pB;
  const end = forward ? pB : pA;

  const pts = [start.pt];
  for (let i = start.segIdx + 1; i <= end.segIdx; i++) {
    if (distMeters(pts[pts.length - 1], chain[i]) >= 1.5) {
      pts.push(chain[i]);
    }
  }
  if (distMeters(pts[pts.length - 1], end.pt) >= 1.5) {
    pts.push(end.pt);
  }
  if (!forward) pts.reverse();
  return pts.length >= 2 ? pts : null;
}

/** Uniformly resample polyline so vertex spacing stays ~24 m with zero big gaps or micro-clusters */
function resampleUniform(pts, stepM = 24) {
  if (pts.length < 2) return pts;
  const totalLen = polylineLengthM(pts);
  if (totalLen < 2) return pts;
  const count = Math.max(3, Math.round(totalLen / stepM));
  const targetStep = totalLen / count;

  const out = [pts[0]];
  let acc = 0;
  let nextTarget = targetStep;
  let prev = pts[0];

  for (let i = 1; i < pts.length; i++) {
    let cur = pts[i];
    let segLen = distMeters(prev, cur);
    while (acc + segLen >= nextTarget && out.length < count) {
      const frac = (nextTarget - acc) / Math.max(1e-6, segLen);
      const interp = [
        prev[0] + (cur[0] - prev[0]) * frac,
        prev[1] + (cur[1] - prev[1]) * frac,
      ];
      out.push(interp);
      prev = interp;
      segLen = distMeters(prev, cur);
      acc = nextTarget;
      nextTarget += targetStep;
    }
    acc += segLen;
    prev = cur;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Pick ONE best continuous master chain per line so stations NEVER hop between parallel twin tracks */
function pickMasterLineChains(chains, stations) {
  const scored = chains
    .filter((c) => c.length >= 6)
    .map((chain) => {
      let hits = 0;
      let distSum = 0;
      for (const st of stations) {
        const proj = projectPointOntoChain(chain, [st.lng, st.lat], 340);
        if (proj) {
          hits++;
          distSum += proj.distM;
        }
      }
      return { chain, hits, avgDist: hits > 0 ? distSum / hits : 9999 };
    })
    .filter((x) => x.hits >= 2)
    .sort((a, b) => b.hits - a.hits || a.avgDist - b.avgDist);

  return scored.map((x) => x.chain);
}

/** Extract clean, kink-free sub-slice between two stations preferring the master single track */
function extractFromRelationChains(orderedChains, startPt, endPt, maxAllowM) {
  for (const chain of orderedChains) {
    const pA = projectPointOntoChain(chain, startPt, 360);
    const pB = projectPointOntoChain(chain, endPt, 360);
    if (!pA || !pB) continue;

    const rawSlice = sliceChainBetweenProjections(chain, pA, pB);
    if (!rawSlice || rawSlice.length < 2) continue;

    const rawLen = polylineLengthM(rawSlice);
    if (rawLen > maxAllowM || rawLen < 120) continue;

    // Resample uniformly & apply smooth pass so curves are butter-smooth with zero kinks!
    let candidate = laplacianSmooth(resampleUniform(rawSlice, 24), 3);
    if (maxTurnAngleDeg(candidate) > 28) {
      candidate = laplacianSmooth(candidate, 5);
    }
    if (maxTurnAngleDeg(candidate) > 30) continue;

    return {
      coords: candidate,
      snappedStart: pA.pt,
      snappedEnd: pB.pt,
      startDistM: pA.distM,
      endDistM: pB.distM,
    };
  }
  return null;
}

function findNearestNode(graph, pt, maxRadiusM = 240) {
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

function simplifyByDistance(pts, minGapM = 45) {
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

async function queryOverpass(query, label) {
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'MRTview-TrackBuilder/3.1 (https://github.com/oopsitsdeleted/MRTview)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn(`Overpass [${label}] HTTP ${res.status} (${endpoint})`);
        continue;
      }
      const text = await res.text();
      if (!text.trim().startsWith('{')) {
        console.warn(`Overpass [${label}] non-JSON response (${endpoint}): ${text.slice(0, 80)}`);
        continue;
      }
      const json = JSON.parse(text);
      if (Array.isArray(json.elements) && json.elements.length > 0) {
        console.log(`Fetched ${json.elements.length} OSM ${label} from ${endpoint}`);
        return json.elements;
      }
    } catch (err) {
      console.warn(`Overpass [${label}] failed (${endpoint}): ${err.message}`);
    }
  }
  return [];
}

async function fetchOsmSubwayData() {
  // Query 1: Lightweight ordered `route=subway` relations (~21 relations across Singapore -> ~4s!)
  const relQuery = `[out:json][timeout:30];relation["route"="subway"](1.24,103.62,1.46,104.01);out geom;`;
  const relations = await queryOverpass(relQuery, 'subway relations');

  // Only query heavy raw ways if relations failed to cover Singapore
  const ways =
    relations.length >= 14
      ? []
      : await queryOverpass(
          `[out:json][timeout:30];(way["railway"="subway"](1.24,103.62,1.46,104.01);way["construction"="subway"](1.24,103.62,1.46,104.01););out geom;`,
          'subway ways'
        );

  if (relations.length === 0 && ways.length === 0) return null;
  return { relations, ways };
}

async function main() {
  // Preserve already-verified smooth OSM geometries from existing file when running offline
  const existingSegMap = new Map();
  if (fs.existsSync(OUT_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
      for (const l of prev.lines || []) {
        for (const s of l.segments || []) {
          if (s.source === 'osm-overpass' && maxTurnAngleDeg(s.coordinates) <= 45) {
            existingSegMap.set(s.id, s.coordinates);
          }
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  const useOfflineOnly = process.argv.includes('--offline');
  let osmData = null;
  if (!useOfflineOnly) {
    osmData = await fetchOsmSubwayData();
  }

  const allRelations = osmData?.relations || [];
  const allWays = osmData?.ways || [];
  const allRelationChains = allRelations.flatMap((rel) =>
    stitchRelationChains(rel)
  );
  const globalExactGraph =
    allWays.length > 0
      ? buildExactOsmGraph(allWays.map((w) => w.geometry).filter(Boolean))
      : null;

  let relationHits = 0;
  let graphHits = 0;
  let preservedHits = 0;
  let fallbackHits = 0;

  const builtLines = LINES.map((line) => {
    // 1. Match ordered OSM route relations belonging specifically to this MRT line
    const matchedRels = allRelations.filter((rel) => {
      const tagStr = [
        rel.tags?.name,
        rel.tags?.['name:en'],
        rel.tags?.ref,
        rel.tags?.network,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return line.osmMatch.some((m) => tagStr.includes(m.toLowerCase()));
    });

    const lineChains = pickMasterLineChains(
      matchedRels.flatMap((rel) => stitchRelationChains(rel)),
      line.stations
    );
    const fallbackAllChains = pickMasterLineChains(
      allRelationChains,
      line.stations
    );
    const lineWays = allWays.filter((w) => {
      const tagStr = [w.tags?.name, w.tags?.ref, w.tags?.network]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return line.osmMatch.some((m) => tagStr.includes(m.toLowerCase()));
    });
    const lineExactGraph =
      lineWays.length > 0
        ? buildExactOsmGraph(lineWays.map((w) => w.geometry).filter(Boolean))
        : null;

    // Clone stations so every station snaps cleanly onto the SINGLE master OSM track centerline!
    const stations = line.stations.map((s) => ({ ...s }));
    const snappedSamples = stations.map(() => []);

    const segCount = line.isLoop ? stations.length : stations.length - 1;
    const rawSegments = [];

    for (let i = 0; i < segCount; i++) {
      const fromIdx = i;
      const toIdx = (i + 1) % stations.length;
      const from = stations[fromIdx];
      const to = stations[toIdx];
      const segId = `${line.id}:${from.code}-${to.code}`;
      const startPt = [from.lng, from.lat];
      const endPt = [to.lng, to.lat];
      const straightDist = distMeters(startPt, endPt);
      const maxAllow = Math.max(straightDist * 1.65, straightDist + 600);

      let coords = null;
      let source = 'curated-spline';

      // Priority 1: Master single-track OSM `route=subway` chain (NEVER hops tracks at stations!)
      for (const chainPool of [lineChains, fallbackAllChains]) {
        if (chainPool.length === 0) continue;
        const hit = extractFromRelationChains(
          chainPool,
          startPt,
          endPt,
          maxAllow
        );
        if (hit) {
          coords = hit.coords;
          source = 'osm-overpass';
          relationHits++;
          // Always snap station to the exact projected point on the real OSM track (up to 360 m)
          // so Keppel (CC30), Outram Park (TE17), Marina Bay (TE20) NEVER create 200 m harpoon spikes!
          snappedSamples[fromIdx].push(hit.snappedStart);
          snappedSamples[toIdx].push(hit.snappedEnd);
          break;
        }
      }

      // Priority 2: Exact 1.5 m node-graph Dijkstra on OSM ways
      if (!coords) {
        for (const graph of [lineExactGraph, globalExactGraph]) {
          if (!graph || graph.nodes.length < 10) continue;
          const sId = findNearestNode(graph, startPt, 300);
          const eId = findNearestNode(graph, endPt, 300);
          const found = dijkstraPath(graph, sId, eId, maxAllow);
          if (found && found.length >= 2) {
            const candidate = laplacianSmooth(resampleUniform(found, 24), 3);
            if (maxTurnAngleDeg(candidate) <= 28) {
              coords = candidate;
              source = 'osm-overpass';
              graphHits++;
              snappedSamples[fromIdx].push(found[0]);
              snappedSamples[toIdx].push(found[found.length - 1]);
              break;
            }
          }
        }
      }

      // Priority 3: Preserved prior smooth OSM geometry (if offline)
      if (!coords && existingSegMap.has(segId)) {
        coords = existingSegMap.get(segId);
        source = 'osm-overpass';
        preservedHits++;
      }

      // Priority 4: Curated spline fallback
      if (!coords) {
        const mids = CURATED_WAYPOINTS[segId] || [];
        coords = laplacianSmooth(smoothPolyline([startPt, ...mids, endPt], 24), 2);
        fallbackHits++;
      }

      rawSegments.push({
        id: segId,
        fromIdx,
        toIdx,
        fromCode: from.code,
        toCode: to.code,
        underground: from.depthM > 0 || to.depthM > 0,
        source,
        coords,
      });
    }

    // Snap each station cleanly onto the true OSM track centerline
    for (let i = 0; i < stations.length; i++) {
      const pts = snappedSamples[i];
      if (pts.length > 0) {
        const avgLng = pts.reduce((a, p) => a + p[0], 0) / pts.length;
        const avgLat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        stations[i].lng = Number(avgLng.toFixed(6));
        stations[i].lat = Number(avgLat.toFixed(6));
      }
    }

    // Stitch consecutive segments seamlessly AND re-smooth ends so zero hairpin kinks survive!
    const segments = rawSegments.map((seg) => {
      const stFrom = stations[seg.fromIdx];
      const stTo = stations[seg.toIdx];
      const stitched = [...seg.coords];
      stitched[0] = [stFrom.lng, stFrom.lat];
      stitched[stitched.length - 1] = [stTo.lng, stTo.lat];

      // Remove any interior point closer than 14 m to the snapped station endpoint to prevent switchbacks
      while (stitched.length > 3 && distMeters(stitched[0], stitched[1]) < 14) {
        stitched.splice(1, 1);
      }
      while (
        stitched.length > 3 &&
        distMeters(stitched[stitched.length - 1], stitched[stitched.length - 2]) < 14
      ) {
        stitched.splice(stitched.length - 2, 1);
      }

      // Uniformly resample & apply gentle Laplacian smoothing (keeping station endpoints pinned!)
      let clean = laplacianSmooth(resampleUniform(stitched, 24), 2);
      if (maxTurnAngleDeg(clean) > 20) {
        clean = laplacianSmooth(clean, 4);
      }
      const lengthM = polylineLengthM(clean);

      return {
        id: seg.id,
        fromCode: seg.fromCode,
        toCode: seg.toCode,
        lengthM: Math.round(lengthM),
        underground: seg.underground,
        source: seg.source,
        coordinates: clean.map(([lng, lat]) => [
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6)),
        ]),
      };
    });

    return {
      id: line.id,
      name: line.name,
      shortName: line.shortName,
      color: line.color,
      accentColor: line.accentColor,
      isLoop: line.isLoop,
      description: line.description,
      stations,
      segments,
    };
  });

  const payload = {
    version: '2026.3',
    generatedAt: new Date().toISOString(),
    attribution:
      'Track geometry © OpenStreetMap contributors (ordered route=subway relations); complete 2026 Singapore MRT network (excluding LRT)',
    lines: builtLines
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2));
  console.log(
    `Wrote ${OUT_PATH} (${builtLines.length} lines: ${relationHits} OSM relation + ${graphHits} OSM graph + ${preservedHits} preserved + ${fallbackHits} curated spline segments).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
