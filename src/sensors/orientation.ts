import type { ImuSample } from './types';

export type GyroAxisPermutation = 'identity' | 'gecko_from_w3c' | 'w3c_from_gecko';

export interface GravityTrackerHint {
  /** True when the train is confirmed parked at a station platform */
  isDocked?: boolean;
  /** True when stationary (either docked or calmly stopped in a mid-tunnel hold) */
  isStationary?: boolean;
  /** Request faster gravity re-leveling (e.g. immediately after station arrival) */
  fastSettle?: boolean;
}

export interface HorizontalImuFrame {
  /** Horizontal acceleration X in level phone frame (right across screen, m/s^2) */
  hx: number;
  /** Horizontal acceleration Y in level phone frame (top of screen projected flat, m/s^2) */
  hy: number;
  /** Vertical acceleration Z (upward, m/s^2) */
  hz: number;
  /**
   * Short-horizon OS high-pass linear acceleration projected into the same level
   * frame (equals `hx`/`hy` when raw gravity-included accel is unavailable).
   * Useful for separating fresh train launches from slow gyro tilt drift.
   */
  osHx: number;
  osHy: number;
  /**
   * Horizontal clockwise (right-turn) yaw rate about world vertical axis (rad/s).
   * Positive = turning RIGHT (matches track curvature kappa > 0).
   */
  yawRightRadPerS: number;
  /** Non-yaw tilt rotation speed perpendicular to gravity in device frame (rad/s) */
  tiltRateRadPerS: number;
  /** Total 3D body angular rate magnitude (rad/s) */
  gyroNormRadPerS: number;
  /** Total 3D linear acceleration norm (m/s^2) */
  accelNorm: number;
  /** Short-horizon OS linear acceleration norm (m/s^2), immune to gyro tilt drift */
  osAccelNorm: number;
  /** Magnitude of raw accelerometer vector including gravity, or null if unavailable */
  rawAccelNorm: number | null;
  /** Whether the long-horizon 6-axis gyro gravity tracker produced this frame */
  usingGyroGravity: boolean;
  /** True while the gravity vector is completing startup or post-arrival settling */
  gravitySettling: boolean;
  /** Active auto-verified gyroscope axis permutation */
  gyroAxisPermutation: GyroAxisPermutation;
  /** True on the single sample where an axis-permutation flip re-initialized gravity */
  gyroReinitialized: boolean;
}

type Vec3 = [number, number, number];

const DEG2RAD = Math.PI / 180;
/** Standard equatorial gravity in Singapore (~1.35 deg N) */
const SINGAPORE_GRAVITY = 9.7805;
/**
 * Complementary gravity time constant while moving (seconds).
 * Android's built-in `TYPE_LINEAR_ACCELERATION` adapts with tau ~ 4.8 s, which
 * eats sustained MRT launches (15-25 s) and gentle station braking (25-40 s).
 * Keeping tau ~ 110 s preserves >85% of sustained traction/braking plateaus while
 * still bounding slow multi-minute MEMS gyro drift.
 */
const MOVING_GRAV_TAU_SEC = 110;
const STARTUP_SETTLE_SEC = 1.25;
const DELAY_BUFFER_TARGET_SEC = 1.0;
const MAX_DELAY_BUFFER = 76;

function norm3(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * Exact Rodrigues rotation of body-frame vector `v` by `-omega * dt`
 * (integrates `dv/dt = -omega x v` for a world-fixed vector like gravity).
 */
function rotateBodyVectorByNegOmega(
  v: Vec3,
  wx: number,
  wy: number,
  wz: number,
  dt: number
): Vec3 {
  const th = Math.hypot(wx, wy, wz) * dt;
  if (th < 1e-9) return v;
  const inv = -dt / th;
  const kx = wx * inv;
  const ky = wy * inv;
  const kz = wz * inv;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const oneMinusC = 1 - c;
  const kxv0 = ky * v[2] - kz * v[1];
  const kxv1 = kz * v[0] - kx * v[2];
  const kxv2 = kx * v[1] - ky * v[0];
  const kdv = kx * v[0] + ky * v[1] + kz * v[2];
  return [
    v[0] * c + kxv0 * s + kx * kdv * oneMinusC,
    v[1] * c + kxv1 * s + ky * kdv * oneMinusC,
    v[2] * c + kxv2 * s + kz * kdv * oneMinusC,
  ];
}

/**
 * Projects a device-frame vector into the exact horizontal level phone frame
 * defined by unit upward gravity reaction vector `gUnit` in body coordinates.
 * Runs at full accelerometer rate (55-60 Hz) without waiting on lagging 10 Hz
 * `DeviceOrientationEvent` updates.
 */
function projectToLevelFrame(gUnit: Vec3, v: Vec3): Vec3 {
  let hxAxis: Vec3;
  let hyAxis: Vec3;
  if (Math.abs(gUnit[1]) < 0.96) {
    hyAxis = norm3([
      -gUnit[1] * gUnit[0],
      1 - gUnit[1] * gUnit[1],
      -gUnit[1] * gUnit[2],
    ]);
    hxAxis = norm3(cross3(hyAxis, gUnit));
  } else {
    hxAxis = norm3([
      1 - gUnit[0] * gUnit[0],
      -gUnit[0] * gUnit[1],
      -gUnit[0] * gUnit[2],
    ]);
    hyAxis = norm3(cross3(gUnit, hxAxis));
  }
  return [dot3(v, hxAxis), dot3(v, hyAxis), dot3(v, gUnit)];
}

function applyPermutation(
  mode: GyroAxisPermutation,
  gx: number,
  gy: number,
  gz: number
): Vec3 {
  switch (mode) {
    case 'gecko_from_w3c':
      return [gz, gx, gy];
    case 'w3c_from_gecko':
      return [gy, gz, gx];
    default:
      return [gx, gy, gz];
  }
}

/**
 * Magnetometer-free tilt compensation & long-horizon 6-axis gravity tracker.
 *
 * Inside steel MRT carriages near DC traction rails, compass/magnetometer
 * readings suffer severe distortion (30-90 deg), and mobile OS linear-accel
 * filters (`tau ~ 4.8 s`) absorb sustained train acceleration and braking into
 * gravity. When raw `accelerationIncludingGravity` and gyroscope samples are
 * present, we integrate our own body-frame gravity vector via midpoint
 * Rodrigues rotation (`tau = 110 s` moving, delayed ring-buffer re-leveling at
 * station stops) and verify gyroscope axis ordering online in SO(3).
 */
export class OrientationProcessor {
  // Fallback high-pass gravity state for gyro-less devices without OS linear accel
  private fallbackGravX = 0;
  private fallbackGravY = 0;
  private fallbackGravZ = SINGAPORE_GRAVITY;
  private fallbackGravInit = false;

  // Online SO(3) gyroscope axis-mapping verifier
  private gyroMode: GyroAxisPermutation = 'identity';
  private errIdentity = 0;
  private errGeckoFromW3c = 0;
  private errW3cFromGecko = 0;
  private permVotes = 0;
  private prevOsG: Vec3 | null = null;
  private everSawGyro = false;

  // Long-horizon 6-axis midpoint Rodrigues gravity tracker
  private gUnit: Vec3 | null = null;
  private gMag = SINGAPORE_GRAVITY;
  private prevOmega: Vec3 | null = null;
  private settleRemainingSec = STARTUP_SETTLE_SEC;
  private smoothOsHx = 0;
  private smoothOsHy = 0;
  private readonly delayBuf: Array<{ vec: Vec3; dt: number }> = [];
  private delayBufDurSec = 0;

  reset(): void {
    this.fallbackGravX = 0;
    this.fallbackGravY = 0;
    this.fallbackGravZ = SINGAPORE_GRAVITY;
    this.fallbackGravInit = false;
    this.gyroMode = 'identity';
    this.errIdentity = 0;
    this.errGeckoFromW3c = 0;
    this.errW3cFromGecko = 0;
    this.permVotes = 0;
    this.prevOsG = null;
    this.everSawGyro = false;
    this.gUnit = null;
    this.gMag = SINGAPORE_GRAVITY;
    this.prevOmega = null;
    this.settleRemainingSec = STARTUP_SETTLE_SEC;
    this.smoothOsHx = 0;
    this.smoothOsHy = 0;
    this.delayBuf.length = 0;
    this.delayBufDurSec = 0;
  }

  /**
   * Request a fast gravity re-leveling window (for instance right after docking
   * at a station platform so residual 1-2 deg tilt clears before next launch).
   */
  requestFastSettle(durationSec = 2.4): void {
    this.settleRemainingSec = Math.max(this.settleRemainingSec, durationSec);
    this.delayBuf.length = 0;
    this.delayBufDurSec = 0;
  }

  getGyroAxisPermutation(): GyroAxisPermutation {
    return this.gyroMode;
  }

  process(
    sample: ImuSample,
    dt: number,
    hint?: GravityTrackerHint
  ): HorizontalImuFrame {
    const hasLin =
      Number.isFinite(sample.ax) &&
      Number.isFinite(sample.ay) &&
      Number.isFinite(sample.az);
    const hasRaw =
      sample.rawAx !== undefined &&
      sample.rawAy !== undefined &&
      sample.rawAz !== undefined &&
      Number.isFinite(sample.rawAx) &&
      Number.isFinite(sample.rawAy) &&
      Number.isFinite(sample.rawAz);

    const inGx = Number.isFinite(sample.gx) ? sample.gx : 0;
    const inGy = Number.isFinite(sample.gy) ? sample.gy : 0;
    const inGz = Number.isFinite(sample.gz) ? sample.gz : 0;
    const inGyroNorm = Math.hypot(inGx, inGy, inGz);
    if (inGyroNorm > 0.004) {
      this.everSawGyro = true;
    }

    let gyroReinitialized = false;

    // 1. Online SO(3) verification of cyclic gyro axis permutation using OS gravity vector
    if (hasRaw && hasLin) {
      const osG: Vec3 = [
        sample.rawAx! - sample.ax,
        sample.rawAy! - sample.ay,
        sample.rawAz! - sample.az,
      ];
      if (
        this.prevOsG &&
        dt >= 0.008 &&
        dt <= 0.08 &&
        inGyroNorm > 0.14 &&
        inGyroNorm < 3.5
      ) {
        const osGNorm = Math.hypot(osG[0], osG[1], osG[2]);
        if (osGNorm > 7.5 && osGNorm < 12.0) {
          const dg: Vec3 = [
            (osG[0] - this.prevOsG[0]) / dt,
            (osG[1] - this.prevOsG[1]) / dt,
            (osG[2] - this.prevOsG[2]) / dt,
          ];
          const eId = this.predictionErrSq(dg, osG, inGx, inGy, inGz);
          const eGk = this.predictionErrSq(dg, osG, inGz, inGx, inGy);
          const eW3 = this.predictionErrSq(dg, osG, inGy, inGz, inGx);

          const decay = 0.995;
          this.errIdentity = this.errIdentity * decay + eId;
          this.errGeckoFromW3c = this.errGeckoFromW3c * decay + eGk;
          this.errW3cFromGecko = this.errW3cFromGecko * decay + eW3;
          this.permVotes++;

          if (this.permVotes >= 12) {
            const scores: Array<[GyroAxisPermutation, number]> = [
              ['identity', this.errIdentity],
              ['gecko_from_w3c', this.errGeckoFromW3c],
              ['w3c_from_gecko', this.errW3cFromGecko],
            ];
            scores.sort((a, b) => a[1] - b[1]);
            const [bestMode, bestErr] = scores[0];
            const currErr =
              this.gyroMode === 'identity'
                ? this.errIdentity
                : this.gyroMode === 'gecko_from_w3c'
                ? this.errGeckoFromW3c
                : this.errW3cFromGecko;

            if (bestMode !== this.gyroMode && bestErr < currErr * 0.42) {
              this.gyroMode = bestMode;
              this.gUnit = norm3(osG);
              this.prevOmega = null;
              this.settleRemainingSec = Math.max(this.settleRemainingSec, 1.0);
              this.delayBuf.length = 0;
              this.delayBufDurSec = 0;
              gyroReinitialized = true;
            }
          }
        }
      }
      this.prevOsG = osG;
    }

    const [wx, wy, wz] = applyPermutation(this.gyroMode, inGx, inGy, inGz);
    const wMag = Math.hypot(wx, wy, wz);

    // 2. Primary hardware path: long-horizon 6-axis midpoint Rodrigues gravity tracker
    if (hasRaw && this.everSawGyro) {
      const raw: Vec3 = [sample.rawAx!, sample.rawAy!, sample.rawAz!];
      const rn = Math.hypot(raw[0], raw[1], raw[2]);

      if (!this.gUnit) {
        if (hasLin) {
          const osG: Vec3 = [
            raw[0] - sample.ax,
            raw[1] - sample.ay,
            raw[2] - sample.az,
          ];
          const osGN = Math.hypot(osG[0], osG[1], osG[2]);
          if (osGN >= 7.5 && osGN <= 12.0) {
            this.gUnit = norm3(osG);
            this.gMag = SINGAPORE_GRAVITY;
            this.prevOmega = [wx, wy, wz];
          }
        }
        if (!this.gUnit && rn >= 6.0 && rn <= 14.0) {
          this.gUnit = norm3(raw);
          this.gMag = rn >= 9.4 && rn <= 10.2 ? rn : SINGAPORE_GRAVITY;
          this.prevOmega = [wx, wy, wz];
        }
      }

      if (this.gUnit) {
        const mwx = this.prevOmega ? 0.5 * (this.prevOmega[0] + wx) : wx;
        const mwy = this.prevOmega ? 0.5 * (this.prevOmega[1] + wy) : wy;
        const mwz = this.prevOmega ? 0.5 * (this.prevOmega[2] + wz) : wz;
        this.prevOmega = [wx, wy, wz];

        if (dt > 0) {
          this.gUnit = norm3(
            rotateBodyVectorByNegOmega(this.gUnit, mwx, mwy, mwz, dt)
          );
          for (let i = 0; i < this.delayBuf.length; i++) {
            this.delayBuf[i].vec = rotateBodyVectorByNegOmega(
              this.delayBuf[i].vec,
              mwx,
              mwy,
              mwz,
              dt
            );
          }
        }

        const aBody: Vec3 = [
          raw[0] - this.gMag * this.gUnit[0],
          raw[1] - this.gMag * this.gUnit[1],
          raw[2] - this.gMag * this.gUnit[2],
        ];
        const [hx, hy, hz] = projectToLevelFrame(this.gUnit, aBody);
        const [osHx, osHy] = hasLin
          ? projectToLevelFrame(this.gUnit, [sample.ax, sample.ay, sample.az])
          : [hx, hy];

        const osSmAlpha = dt > 0 ? Math.min(1, dt / (0.35 + dt)) : 0;
        this.smoothOsHx += osSmAlpha * (osHx - this.smoothOsHx);
        this.smoothOsHy += osSmAlpha * (osHy - this.smoothOsHy);
        const smoothOsMag = Math.hypot(this.smoothOsHx, this.smoothOsHy);

        const omegaUp = wx * this.gUnit[0] + wy * this.gUnit[1] + wz * this.gUnit[2];
        const yawRightRadPerS = -omegaUp;
        const tiltRateRadPerS = Math.hypot(
          wx - omegaUp * this.gUnit[0],
          wy - omegaUp * this.gUnit[1],
          wz - omegaUp * this.gUnit[2]
        );

        const accelNorm = Math.hypot(aBody[0], aBody[1], aBody[2]);
        const osAccelNorm = hasLin
          ? Math.hypot(sample.ax, sample.ay, sample.az)
          : accelNorm;
        const aHorizNorm = Math.hypot(hx, hy);

        const handJitter =
          osAccelNorm > 2.35 ||
          tiltRateRadPerS > 1.25 ||
          Math.abs(hz) > 1.85 ||
          wMag > 1.8;

        const isDocked = hint?.isDocked ?? false;
        const isStationary = hint?.isStationary ?? isDocked;
        if (hint?.fastSettle) {
          this.settleRemainingSec = Math.max(this.settleRemainingSec, 0.25);
        }
        const settling = this.settleRemainingSec > 0;
        // Only count down startup / post-arrival settling while the phone is reasonably
        // steady so picking up the phone or tapping buttons at t=0..3s never freezes a
        // 3-8 deg initial gravity error!
        const calmForSettle =
          !handJitter && wMag < 0.55 && Math.abs(rn - this.gMag) < 0.45;
        if (dt > 0 && (calmForSettle || !isDocked)) {
          this.settleRemainingSec = Math.max(0, this.settleRemainingSec - dt);
        }

        // Complementary gravity update:
        // (a) Fast startup / post-arrival re-leveling while docked (tau = 0.30 s)
        // (b) ~1.0 s delayed gyro-rotated ring buffer while stationary (always clears
        //     residual post-stop tilt without leaking real departure launch ramps!)
        // (c) Ultra-long tau = 110 s (165 s during strong accel/braking) while moving
        if (dt > 0 && rn >= 7.0 && rn <= 13.0) {
          if (
            isDocked &&
            settling &&
            !handJitter &&
            wMag < 0.7 &&
            Math.abs(rn - this.gMag) < 0.55
          ) {
            const alpha = Math.min(0.32, dt / (0.3 + dt));
            const magAlpha =
              Math.abs(rn - SINGAPORE_GRAVITY) < 0.28 ? Math.min(0.08, dt * 0.45) : 0;
            this.blendGravity(raw, rn, alpha, magAlpha);
          } else if (isStationary) {
            // Flush delayed buffer ONLY when a clean calm-hand departure launch starts
            const launchingNow =
              isDocked &&
              !settling &&
              wMag < 0.45 &&
              smoothOsMag > 0.24 &&
              aHorizNorm > 0.28;
            if (launchingNow) {
              this.delayBuf.length = 0;
              this.delayBufDurSec = 0;
            } else if (!handJitter && wMag < 0.65 && Math.abs(rn - this.gMag) < 0.45) {
              this.delayBuf.push({ vec: [raw[0], raw[1], raw[2]], dt });
              this.delayBufDurSec += dt;
              while (
                this.delayBuf.length > MAX_DELAY_BUFFER ||
                (this.delayBufDurSec >= DELAY_BUFFER_TARGET_SEC &&
                  this.delayBuf.length > 1)
              ) {
                const old = this.delayBuf.shift()!;
                this.delayBufDurSec = Math.max(0, this.delayBufDurSec - old.dt);
                const on = Math.hypot(old.vec[0], old.vec[1], old.vec[2]);
                if (on >= 8.8 && on <= 10.8) {
                  // Pull firmly (tau = 0.75 s) so even a 2-3 deg post-arrival residual
                  // wipes cleanly to 0 before the next departure!
                  const alpha = Math.min(0.24, old.dt / (0.75 + old.dt));
                  const magAlpha =
                    Math.abs(on - SINGAPORE_GRAVITY) < 0.25
                      ? Math.min(0.05, old.dt * 0.25)
                      : 0;
                  this.blendGravity(old.vec, on, alpha, magAlpha);
                }
              }
            }
          } else if (
            !isStationary &&
            !handJitter &&
            Math.abs(rn - this.gMag) < 0.45 &&
            wMag < 0.7
          ) {
            const effTau =
              aHorizNorm > 0.35 ? MOVING_GRAV_TAU_SEC * 1.5 : MOVING_GRAV_TAU_SEC;
            const alpha = dt / (effTau + dt);
            this.blendGravity(raw, rn, alpha, 0);
          }
        }

        return {
          hx,
          hy,
          hz,
          osHx,
          osHy,
          yawRightRadPerS,
          tiltRateRadPerS,
          gyroNormRadPerS: wMag,
          accelNorm,
          osAccelNorm,
          rawAccelNorm: rn,
          usingGyroGravity: true,
          gravitySettling: settling,
          gyroAxisPermutation: this.gyroMode,
          gyroReinitialized,
        };
      }
    }

    // 3. Simulator / gyro-less fallback path: OS linear accel + Rx(beta) * Ry(gamma)
    let ax = sample.ax;
    let ay = sample.ay;
    let az = sample.az;

    if (!hasLin && hasRaw) {
      if (!this.fallbackGravInit) {
        this.fallbackGravX = sample.rawAx!;
        this.fallbackGravY = sample.rawAy!;
        this.fallbackGravZ = sample.rawAz!;
        this.fallbackGravInit = true;
      } else if (dt > 0) {
        const alpha = Math.min(1, dt / (0.8 + dt));
        this.fallbackGravX += alpha * (sample.rawAx! - this.fallbackGravX);
        this.fallbackGravY += alpha * (sample.rawAy! - this.fallbackGravY);
        this.fallbackGravZ += alpha * (sample.rawAz! - this.fallbackGravZ);
      }
      ax = sample.rawAx! - this.fallbackGravX;
      ay = sample.rawAy! - this.fallbackGravY;
      az = sample.rawAz! - this.fallbackGravZ;
    }

    ax = Number.isFinite(ax) ? ax : 0;
    ay = Number.isFinite(ay) ? ay : 0;
    az = Number.isFinite(az) ? az : 0;

    const beta = (Number.isFinite(sample.betaDeg) ? sample.betaDeg : 0) * DEG2RAD;
    const gamma = (Number.isFinite(sample.gammaDeg) ? sample.gammaDeg : 0) * DEG2RAD;

    const cb = Math.cos(beta);
    const sb = Math.sin(beta);
    const cg = Math.cos(gamma);
    const sg = Math.sin(gamma);

    // Rotate device -> horizontal level frame via R_x(beta) * R_y(gamma)
    const x1 = ax * cg + az * sg;
    const y1 = ay;
    const z1 = -ax * sg + az * cg;

    const hx = x1;
    const hy = y1 * cb - z1 * sb;
    const hz = y1 * sb + z1 * cb;

    const zGyro1 = -wx * sg + wz * cg;
    const omegaUp = wy * sb + zGyro1 * cb;
    // Right-hand rule about +Z (up): positive omegaUp = CCW (left turn).
    // Negate so positive yawRightRadPerS = clockwise (right turn), matching kappa > 0.
    const yawRightRadPerS = -omegaUp;
    const tiltRateRadPerS = Math.hypot(wx * cb, wy * cg);
    const accelNorm = Math.hypot(ax, ay, az);
    const rawAccelNorm = hasRaw
      ? Math.hypot(sample.rawAx!, sample.rawAy!, sample.rawAz!)
      : null;

    return {
      hx,
      hy,
      hz,
      osHx: hx,
      osHy: hy,
      yawRightRadPerS,
      tiltRateRadPerS,
      gyroNormRadPerS: wMag,
      accelNorm,
      osAccelNorm: accelNorm,
      rawAccelNorm,
      usingGyroGravity: false,
      gravitySettling: false,
      gyroAxisPermutation: this.gyroMode,
      gyroReinitialized,
    };
  }

  private predictionErrSq(
    dg: Vec3,
    osG: Vec3,
    wx: number,
    wy: number,
    wz: number
  ): number {
    // -omega x osG
    const px = -(wy * osG[2] - wz * osG[1]);
    const py = -(wz * osG[0] - wx * osG[2]);
    const pz = -(wx * osG[1] - wy * osG[0]);
    const dx = dg[0] - px;
    const dy = dg[1] - py;
    const dz = dg[2] - pz;
    return dx * dx + dy * dy + dz * dz;
  }

  private blendGravity(
    raw: Vec3,
    rawNorm: number,
    dirAlpha: number,
    magAlpha: number
  ): void {
    if (!this.gUnit || rawNorm <= 0) return;
    const inv = 1 / rawNorm;
    this.gUnit = norm3([
      this.gUnit[0] + dirAlpha * (raw[0] * inv - this.gUnit[0]),
      this.gUnit[1] + dirAlpha * (raw[1] * inv - this.gUnit[1]),
      this.gUnit[2] + dirAlpha * (raw[2] * inv - this.gUnit[2]),
    ]);
    if (magAlpha > 0) {
      this.gMag += magAlpha * (rawNorm - this.gMag);
    }
  }
}
