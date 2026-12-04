export interface Station {
  code: string;
  name: string;
  lng: number;
  lat: number;
  depthM: number;
  interchanges: string[];
}

export interface TrackSegmentData {
  id: string;
  fromCode: string;
  toCode: string;
  lengthM: number;
  underground: boolean;
  source: string;
  coordinates: [number, number][];
  /** Optional authentic opposite-direction left-hand running track (ordered toCode -> fromCode) */
  reverseCoordinates?: [number, number][];
}

export interface MrtLineData {
  id: string;
  name: string;
  shortName: string;
  color: string;
  accentColor: string;
  isLoop: boolean;
  description: string;
  stations: Station[];
  segments: TrackSegmentData[];
}

export interface MrtNetworkData {
  version: string;
  generatedAt: string;
  attribution: string;
  lines: MrtLineData[];
}

export interface Landmark {
  name: string;
  category: string;
  lng: number;
  lat: number;
  tagline: string;
}

export type RouteDirection = 'forward' | 'reverse';

export interface CompiledSegment {
  id: string;
  fromStation: Station;
  toStation: Station;
  coordinates: [number, number][];
  /** Local meters (east, north) relative to Singapore origin */
  localXY: [number, number][];
  /** Cumulative arc length in meters at each vertex */
  cumDistM: number[];
  /** Compass bearing (deg, 0=N, 90=E) at each vertex */
  bearingsDeg: number[];
  /**
   * Signed horizontal track curvature kappa(s) in rad/m.
   * Positive = turning RIGHT (clockwise from above);
   * Negative = turning LEFT (counter-clockwise from above).
   */
  curvaturesRadPerM: number[];
  lengthM: number;
  underground: boolean;
}

export interface ActiveRoute {
  line: MrtLineData;
  direction: RouteDirection;
  startStationCode: string;
  destinationName: string;
  segments: CompiledSegment[];
  totalLengthM: number;
  isLoop: boolean;
}

export interface TrackPose {
  lng: number;
  lat: number;
  bearingDeg: number;
  curvatureRadPerM: number;
  speedLimitMps: number;
  s: number;
  segmentLengthM: number;
  progress: number;
  segmentIndex: number;
  fromStation: Station;
  toStation: Station;
  depthM: number;
  lineId: string;
  lineColor: string;
  accentColor: string;
}
