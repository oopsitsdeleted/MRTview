import type { ImuSample } from './types';

export interface HorizontalImuFrame {
  /** Horizontal acceleration X in level phone frame (right across screen, m/s^2) */
  hx: number;
  /** Horizontal acceleration Y in level phone frame (top of screen projected flat, m/s^2) */
  hy: number;
  /** Vertical acceleration Z (upward, m/s^2) */
  hz: number;
  /**
   * Horizontal clockwise (right-turn) yaw rate about world vertical axis (rad/s).
   * Positive = turning RIGHT (matches track curvature kappa > 0).
   */
  yawRightRadPerS: number;
  /** Non-yaw tilt rotation speed sqrt(gx^2 + gy^2) in device frame (rad/s) */
  tiltRateRadPerS: number;
  /** Total 3D linear acceleration norm (m/s^2) */
  accelNorm: number;
}

const DEG2RAD = Math.PI / 180;

/**
 * Magnetometer-free tilt compensation processor.
 *
 * Inside steel MRT carriages near DC traction rails, compass/magnetometer
 * readings suffer severe distortion (30–90 deg). We therefore rely strictly on
 * gravity tilt (beta, gamma) + gyroscope rotation rates to project linear
 * acceleration onto the true horizontal plane and extract vertical yaw rate.
 */
export class OrientationProcessor {
  private gravX = 0;
  private gravY = 0;
  private gravZ = 9.81;
  private gravInitialized = false;

  reset(): void {
    this.gravX = 0;
    this.gravY = 0;
    this.gravZ = 9.81;
    this.gravInitialized = false;
  }

  process(sample: ImuSample, dt: number): HorizontalImuFrame {
    let ax = sample.ax;
    let ay = sample.ay;
    let az = sample.az;

    // Fallback gravity-stripping high-pass filter if OS did not supply linear accel
    if (
      !Number.isFinite(ax) &&
      sample.rawAx !== undefined &&
      sample.rawAy !== undefined &&
      sample.rawAz !== undefined
    ) {
      if (!this.gravInitialized) {
        this.gravX = sample.rawAx;
        this.gravY = sample.rawAy;
        this.gravZ = sample.rawAz;
        this.gravInitialized = true;
      } else {
        const alpha = Math.min(1, dt / (0.8 + dt));
        this.gravX += alpha * (sample.rawAx - this.gravX);
        this.gravY += alpha * (sample.rawAy - this.gravY);
        this.gravZ += alpha * (sample.rawAz - this.gravZ);
      }
      ax = sample.rawAx - this.gravX;
      ay = sample.rawAy - this.gravY;
      az = sample.rawAz - this.gravZ;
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

    // Project device gyro vector onto world vertical axis to isolate true horizontal yaw
    const gx = Number.isFinite(sample.gx) ? sample.gx : 0;
    const gy = Number.isFinite(sample.gy) ? sample.gy : 0;
    const gz = Number.isFinite(sample.gz) ? sample.gz : 0;

    const zGyro1 = -gx * sg + gz * cg;
    const omegaUp = gy * sb + zGyro1 * cb;
    // Right-hand rule about +Z (up): positive omegaUp = CCW (left turn).
    // Negate so positive yawRightRadPerS = clockwise (right turn), matching kappa > 0.
    const yawRightRadPerS = -omegaUp;

    // Tilt manipulation rate (pitch/roll handling in hand)
    const tiltRateRadPerS = Math.hypot(gx * cb, gy * cg);

    return {
      hx,
      hy,
      hz,
      yawRightRadPerS,
      tiltRateRadPerS,
      accelNorm: Math.hypot(ax, ay, az),
    };
  }
}
