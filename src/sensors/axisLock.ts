import type { AxisLockState } from './types';

/**
 * Magnetometer-free automatic forward-axis calibration.
 *
 * Passengers on an MRT may sit sideways, backwards, or hold their phone at any
 * horizontal angle. During the first ~1–4 seconds of departure launch, smooth
 * longitudinal traction dominates the horizontal acceleration plane; we lock
 * onto that unit vector u_fwd = (ux, uy) and track subsequent phone yaw twists
 * via relative gyroscope integration.
 */
export class ForwardAxisLock {
  private locked = false;
  private ux = 0;
  private uy = 1; // Default assumption before launch: top of screen = forward
  private accumVx = 0;
  private accumVy = 0;
  private confidence = 0;
  private smoothHx = 0;
  private smoothHy = 0;

  reset(): void {
    this.locked = false;
    this.ux = 0;
    this.uy = 1;
    this.accumVx = 0;
    this.accumVy = 0;
    this.confidence = 0;
    this.smoothHx = 0;
    this.smoothHy = 0;
  }

  /**
   * Prepare for a fresh departure recalibration (keeps current axis as soft
   * fallback until launch impulse confirms the new direction).
   */
  requestRecalibrate(): void {
    this.locked = false;
    this.accumVx = 0;
    this.accumVy = 0;
    this.confidence = 0;
  }

  /**
   * Feed bias-subtracted horizontal acceleration (hx, hy) and relative phone
   * yaw rate (measuredYawRight - expectedTrainYawRight).
   */
  update(
    hx: number,
    hy: number,
    relativeYawRightRadPerS: number,
    dt: number,
    allowLaunchLearning: boolean,
    handJitterGated: boolean
  ): AxisLockState {
    // Smooth horizontal acceleration (tau ~ 0.35s) to isolate sustained traction
    const alpha = Math.min(1, dt / (0.35 + dt));
    this.smoothHx += alpha * (hx - this.smoothHx);
    this.smoothHy += alpha * (hy - this.smoothHy);

    // Track intentional phone rotation in hand while locked — strictly gated against
    // hand shake bursts AND given a 0.28 rad/s (~16 deg/s) deadzone so natural tunnel
    // curve yaw mismatches (~0.02–0.14 rad/s) NEVER accidentally spin the locked axis!
    if (
      this.locked &&
      !handJitterGated &&
      Math.abs(relativeYawRightRadPerS) > 0.28
    ) {
      const clampedRate = Math.max(
        -0.85,
        Math.min(0.85, relativeYawRightRadPerS)
      );
      const dTheta = clampedRate * dt;
      const c = Math.cos(dTheta);
      const s = Math.sin(dTheta);
      // If phone turns clockwise (+dTheta) relative to train, train's forward
      // vector rotates counter-clockwise in the phone's horizontal frame.
      const nx = this.ux * c - this.uy * s;
      const ny = this.ux * s + this.uy * c;
      const norm = Math.hypot(nx, ny) || 1;
      this.ux = nx / norm;
      this.uy = ny / norm;
    }

    if (allowLaunchLearning && !handJitterGated) {
      const mag = Math.hypot(this.smoothHx, this.smoothHy);
      if (mag >= 0.25 && mag <= 1.85) {
        if (!this.locked) {
          this.accumVx += this.smoothHx * dt;
          this.accumVy += this.smoothHy * dt;
          const accumNorm = Math.hypot(this.accumVx, this.accumVy);
          this.confidence = Math.min(1, accumNorm / 0.6);

          if (accumNorm >= 0.5) {
            this.ux = this.accumVx / accumNorm;
            this.uy = this.accumVy / accumNorm;
            this.locked = true;
            this.confidence = Math.max(0.75, this.confidence);
          }
        } else {
          // Gentle online refinement during clean positive launch
          const proj = this.smoothHx * this.ux + this.smoothHy * this.uy;
          if (proj > 0.38) {
            const blend = Math.min(0.06, dt * 0.22);
            const dirX = this.smoothHx / mag;
            const dirY = this.smoothHy / mag;
            const nx = this.ux * (1 - blend) + dirX * blend;
            const ny = this.uy * (1 - blend) + dirY * blend;
            const norm = Math.hypot(nx, ny) || 1;
            this.ux = nx / norm;
            this.uy = ny / norm;
            this.confidence = Math.min(1, this.confidence + dt * 0.08);
          }
        }
      }
    }

    return this.getState();
  }

  /** Project horizontal vector onto locked longitudinal train forward axis */
  projectForward(hx: number, hy: number): number {
    return hx * this.ux + hy * this.uy;
  }

  /**
   * Project horizontal vector onto the train's rightward lateral axis
   * (`u_right = (uy, -ux)` in right-handed +X right / +Y forward level plane).
   * Positive during a clockwise RIGHT turn (`a_lat_right = v * yaw_right`).
   */
  projectLateralRight(hx: number, hy: number): number {
    return hx * this.uy - hy * this.ux;
  }

  /** Magnitude of smoothed horizontal acceleration (for unlock departure trigger) */
  getSmoothedHorizontalNorm(): number {
    return Math.hypot(this.smoothHx, this.smoothHy);
  }

  getState(): AxisLockState {
    // Angle in degrees relative to top-of-screen (+hy = 0 deg, +hx = 90 deg)
    const angleDeg = ((Math.atan2(this.ux, this.uy) * 180) / Math.PI + 360) % 360;
    return {
      locked: this.locked,
      ux: this.ux,
      uy: this.uy,
      confidence: this.confidence,
      angleDeg,
    };
  }
}
