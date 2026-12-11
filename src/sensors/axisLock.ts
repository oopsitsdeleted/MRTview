import type { AxisLockState } from './types';

/**
 * Magnetometer-free automatic forward-axis calibration.
 *
 * Passengers on an MRT may sit sideways, backwards, or hold their phone at any
 * horizontal angle — and may even change seating or rotate their phone at a
 * station dwell. During departure launch, sustained longitudinal traction
 * dominates the horizontal acceleration plane; we lock onto that unit vector
 * u_fwd = (ux, uy), track intentional hand yaw twists via relative gyroscope
 * integration, and verify/rescue the lock cleanly on every subsequent station
 * departure.
 */
export class ForwardAxisLock {
  private locked = false;
  private ux = 0;
  private uy = 1; // Default assumption before launch: top of screen = forward
  private accumVx = 0;
  private accumVy = 0;
  private depVx = 0;
  private depVy = 0;
  private depCalibrating = false;
  private confidence = 0;
  private smoothHx = 0;
  private smoothHy = 0;

  reset(): void {
    this.locked = false;
    this.ux = 0;
    this.uy = 1;
    this.accumVx = 0;
    this.accumVy = 0;
    this.depVx = 0;
    this.depVy = 0;
    this.depCalibrating = false;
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
    this.depVx = 0;
    this.depVy = 0;
    this.depCalibrating = false;
    this.confidence = 0;
  }

  /**
   * Called when departing from a confirmed station stop (`DOCKED -> LAUNCHING`).
   * Keeps the existing locked axis active immediately, while accumulating a
   * fresh multi-second launch impulse (`>= 1.8 m/s`) that automatically rescues
   * any earlier mis-lock or platform-dwell phone rotation.
   */
  beginDepartureVerification(): void {
    this.depVx = 0;
    this.depVy = 0;
    this.depCalibrating = true;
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
    handJitterGated: boolean,
    lockImpulseThresholdMps = 0.5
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
      if (this.depCalibrating) {
        const dvx = this.depVx * c - this.depVy * s;
        const dvy = this.depVx * s + this.depVy * c;
        this.depVx = dvx;
        this.depVy = dvy;
      }
    }

    const mag = Math.hypot(this.smoothHx, this.smoothHy);
    const decay = Math.exp(-dt / 0.55);

    if (allowLaunchLearning && !handJitterGated && mag >= 0.28 && mag <= 1.85) {
      if (!this.locked) {
        this.accumVx += this.smoothHx * dt;
        this.accumVy += this.smoothHy * dt;
        const accumNorm = Math.hypot(this.accumVx, this.accumVy);
        this.confidence = Math.min(1, accumNorm / Math.max(0.55, lockImpulseThresholdMps));

        if (accumNorm >= lockImpulseThresholdMps) {
          this.ux = this.accumVx / accumNorm;
          this.uy = this.accumVy / accumNorm;
          this.locked = true;
          this.confidence = Math.max(0.78, this.confidence);
        }
      } else {
        // Per-station departure verification: if a sustained multi-second launch
        // (>= 1.8 m/s) consistently points along a new heading (e.g. passenger
        // turned around while docked, or initial lock caught a bump), re-lock cleanly!
        if (this.depCalibrating && mag >= 0.34) {
          this.depVx += this.smoothHx * dt;
          this.depVy += this.smoothHy * dt;
          const depNorm = Math.hypot(this.depVx, this.depVy);
          if (depNorm >= 1.8) {
            const dirX = this.depVx / depNorm;
            const dirY = this.depVy / depNorm;
            const align = dirX * this.ux + dirY * this.uy;
            const blend = align < 0.7 ? 0.65 : 0.25;
            const nx = this.ux * (1 - blend) + dirX * blend;
            const ny = this.uy * (1 - blend) + dirY * blend;
            const norm = Math.hypot(nx, ny) || 1;
            this.ux = nx / norm;
            this.uy = ny / norm;
            this.confidence = Math.min(1, Math.max(this.confidence, 0.88));
            if (depNorm >= 3.2) {
              this.depCalibrating = false;
            }
          }
        }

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
    } else {
      // Decay idle pre-lock accumulator so scattered hand taps while docked NEVER
      // sum up over several seconds into a false lock before departure!
      if (!this.locked) {
        this.accumVx *= decay;
        this.accumVy *= decay;
        this.confidence = Math.min(
          0.7,
          Math.hypot(this.accumVx, this.accumVy) / Math.max(0.55, lockImpulseThresholdMps)
        );
      }
      if (!allowLaunchLearning) {
        this.depCalibrating = false;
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
