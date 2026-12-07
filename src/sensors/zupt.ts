/**
 * Zero-Velocity Update (ZUPT) & Rail-Rumble Vibration Detector.
 *
 * Distinguishes:
 * - Stationary station dwells (low mean accel + low broadband rumble)
 * - Smooth constant-speed cruise (near-zero mean accel + steady rail rumble)
 * - Active launch / braking phases
 *
 * When raw gravity-included acceleration magnitude `|raw|` is available (real
 * smartphones), we also track a gyro-gated sliding median of `|raw| - lpf(|raw|)`
 * (~2.5-27 Hz band). Unlike horizontal `hx/hy` RMS — which stays elevated at
 * 0.15-0.32 m/s^2 in a human hand even when parked — orientation-invariant
 * `|raw|` median cleanly separates parked platforms (~0.042-0.052 m/s^2) from
 * rolling carriages (~0.060-0.115 m/s^2).
 */
export class ZuptDetector {
  private readonly maxSamples: number;
  private readonly maxRawVibSamples = 65;
  private readonly rumbleWindow: number[] = [];
  private readonly accelWindow: number[] = [];
  private readonly rawVibWindow: number[] = [];
  private smoothHx = 0;
  private smoothHy = 0;
  private smoothRawNorm: number | null = null;
  private quietDurationSec = 0;

  constructor(windowSize = 48) {
    this.maxSamples = windowSize;
  }

  reset(): void {
    this.rumbleWindow.length = 0;
    this.accelWindow.length = 0;
    this.rawVibWindow.length = 0;
    this.smoothHx = 0;
    this.smoothHy = 0;
    this.smoothRawNorm = null;
    this.quietDurationSec = 0;
  }

  update(
    hx: number,
    hy: number,
    filteredAccelFwd: number,
    velocityMps: number,
    dt: number,
    handJitterGated: boolean,
    rawAccelNorm?: number | null,
    gyroNormRadPerS = 0
  ): {
    railRumbleRms: number;
    rawVibrationMedian: number;
    quietDurationSec: number;
    isStationary: boolean;
  } {
    // High-pass residual extracts rail rolling vibration (2-15 Hz band)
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

    const hasRawNorm =
      rawAccelNorm !== null &&
      rawAccelNorm !== undefined &&
      Number.isFinite(rawAccelNorm);

    let rawVibrationMedian = 0;
    if (hasRawNorm) {
      if (this.smoothRawNorm === null) {
        this.smoothRawNorm = rawAccelNorm;
      } else {
        // ~2.5 Hz low-pass isolates 2.5-27 Hz bogie vibration without tilt leakage
        const hpAlpha = Math.min(1, dt / (0.065 + dt));
        this.smoothRawNorm += hpAlpha * (rawAccelNorm - this.smoothRawNorm);
      }
      const sampleVib =
        handJitterGated || gyroNormRadPerS > 0.35
          ? 0.045
          : Math.abs(rawAccelNorm - this.smoothRawNorm);
      this.rawVibWindow.push(sampleVib);
      if (this.rawVibWindow.length > this.maxRawVibSamples) {
        this.rawVibWindow.shift();
      }
      const sorted = this.rawVibWindow.slice().sort((a, b) => a - b);
      rawVibrationMedian = sorted[sorted.length >> 1] ?? 0;
    }

    const meanSq =
      this.rumbleWindow.reduce((sum, v) => sum + v, 0) /
      Math.max(1, this.rumbleWindow.length);
    const railRumbleRms = Math.sqrt(meanSq);

    const meanAbsAccel =
      this.accelWindow.reduce((sum, v) => sum + Math.abs(v), 0) /
      Math.max(1, this.accelWindow.length);

    // Stationary condition: low speed estimate, near-zero linear accel, low rail rumble
    const rumbleQuiet = hasRawNorm
      ? rawVibrationMedian < 0.059
      : railRumbleRms < 0.12;
    const looksStill =
      !handJitterGated &&
      velocityMps < (hasRawNorm ? 1.55 : 1.8) &&
      meanAbsAccel < 0.14 &&
      rumbleQuiet;

    if (looksStill) {
      this.quietDurationSec += dt;
    } else {
      this.quietDurationSec = Math.max(0, this.quietDurationSec - dt * 2.5);
    }

    const quietThresholdSec = hasRawNorm ? 1.35 : 0.9;
    return {
      railRumbleRms,
      rawVibrationMedian,
      quietDurationSec: this.quietDurationSec,
      isStationary: this.quietDurationSec >= quietThresholdSec,
    };
  }
}
