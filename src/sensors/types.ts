export type MotionPhase =
  | 'DOCKED'
  | 'LAUNCHING'
  | 'CRUISING'
  | 'BRAKING'
  | 'HOLDING';

export interface ImuSample {
  /** Monotonic timestamp in milliseconds */
  timestampMs: number;
  /** Gravity-removed linear acceleration in device frame (m/s^2) */
  ax: number;
  ay: number;
  az: number;
  /** Gyroscope angular velocity in device frame (rad/s); gz > 0 is CCW about +Z */
  gx: number;
  gy: number;
  gz: number;
  /** Tilt orientation from DeviceOrientationEvent (degrees, magnetometer-free) */
  betaDeg: number;
  gammaDeg: number;
  /** Optional raw acceleration including gravity (fallback if linear accel unavailable) */
  rawAx?: number;
  rawAy?: number;
  rawAz?: number;
}

export interface AxisLockState {
  locked: boolean;
  /** Unit forward vector in horizontal plane (hx, hy) */
  ux: number;
  uy: number;
  /** Confidence 0..1 */
  confidence: number;
  /** Human-readable lock angle in degrees */
  angleDeg: number;
}

export interface TelemetryPoint {
  t: number;
  rawAccelFwd: number;
  filteredAccelFwd: number;
  velocityMps: number;
  measuredYawRight: number;
  expectedYawRight: number;
}

export interface FusionSnapshot {
  segmentIndex: number;
  s: number;
  segmentLengthM: number;
  velocityMps: number;
  speedKmh: number;
  rawAccelFwd: number;
  filteredAccelFwd: number;
  accelBiasMps2: number;
  measuredYawRightRadPerS: number;
  expectedYawRightRadPerS: number;
  railRumbleRms: number;
  phase: MotionPhase;
  axisLock: AxisLockState;
  curveCorrectionM: number;
  curveLockActive: boolean;
  confidence: number;
  handJitterGated: boolean;
  manualHold: boolean;
  stationArrivals: number;
  routeCompleted: boolean;
  dwellCountdownSec: number | null;
}

export interface SimulatorConfig {
  /** Playback speed multiplier (1, 2, or 4) */
  timeScale: number;
  /** Simulated passenger seating/phone yaw angle in degrees (e.g. 90 = sitting sideways) */
  phoneYawOffsetDeg: number;
  /** Simulated phone tilt (beta) in degrees */
  phoneTiltDeg: number;
  /** Realistic accelerometer white noise std-dev (m/s^2) */
  accelNoiseStd: number;
  /** Constant MEMS accelerometer bias (m/s^2) */
  accelBiasMps2: number;
  /** Gyro white noise std-dev (rad/s) */
  gyroNoiseStd: number;
  /** Station dwell duration in seconds */
  dwellSeconds: number;
  /** Inject simulated hand-shake disturbance */
  handShakeBurstRemainingSec: number;
}

export interface DeviceSensorStatus {
  supported: boolean;
  isSecureContext: boolean;
  permissionState: 'unknown' | 'prompt' | 'granted' | 'denied';
  active: boolean;
  sampleRateHz: number;
  hasLinearAccel: boolean;
  hasGyro: boolean;
  wakeLockActive: boolean;
  errorMessage: string | null;
}
