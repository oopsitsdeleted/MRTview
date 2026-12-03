/**
 * Zero-Velocity Update (ZUPT) & Rail-Rumble Vibration Detector.
 *
 * Distinguishes:
 * - Stationary station dwells (low mean accel + low broadband rumble)
 * - Smooth constant-speed cruise (near-zero mean accel + steady rail rumble)
 * - Active launch / braking phases
 */
export class ZuptDetector {
  private readonly maxSamples: number;
  private readonly rumbleWindow: number[] = [];
  private readonly accelWindow: number[] = [];
  private smoothHx = 0;
  private smoothHy = 0;
  private quietDurationSec = 0;

  constructor(windowSize = 48) {
    this.maxSamples = windowSize;
  }

  reset(): void {
    this.rumbleWindow.length = 0;
    this.accelWindow.length = 0;
    this.smoothHx = 0;
    this.smoothHy = 0;
    this.quietDurationSec = 0;
  }

  update(
    hx: number,
    hy: number,
    filteredAccelFwd: number,
    velocityMps: number,
    dt: number,
    handJitterGated: boolean
  ): {
    railRumbleRms: number;
    quietDurationSec: number;
    isStationary: boolean;
  } {
    // High-pass residual extracts rail rolling vibration (2–15 Hz band)
    const alpha = Math.min(1, dt / (0.18 + dt));
    this.smoothHx += alpha * (hx - this.smoothHx);
    this.smoothHy += alpha * (hy - this.smoothHy);

    const vib = handJitterGated
      ? 0.04
      : Math.hypot(hx - this.smoothHx, hy - this.smoothHy);

    this.rumbleWindow.push(vib * vib);
    if (this.rumbleWindow.length > this.maxSamples) {
      this.rumbleWindow.shift();
    }

    this.accelWindow.push(filteredAccelFwd);
    if (this.accelWindow.length > this.maxSamples) {
      this.accelWindow.shift();
    }

    const meanSq =
      this.rumbleWindow.reduce((sum, v) => sum + v, 0) /
      Math.max(1, this.rumbleWindow.length);
    const railRumbleRms = Math.sqrt(meanSq);

    const meanAbsAccel =
      this.accelWindow.reduce((sum, v) => sum + Math.abs(v), 0) /
      Math.max(1, this.accelWindow.length);

    // Stationary condition: low speed estimate, near-zero linear accel, low rail rumble
    const looksStill =
      !handJitterGated &&
      velocityMps < 1.8 &&
      meanAbsAccel < 0.14 &&
      railRumbleRms < 0.12;

    if (looksStill) {
      this.quietDurationSec += dt;
    } else {
      this.quietDurationSec = Math.max(0, this.quietDurationSec - dt * 2.5);
    }

    return {
      railRumbleRms,
      quietDurationSec: this.quietDurationSec,
      isStationary: this.quietDurationSec >= 0.9,
    };
  }
}
