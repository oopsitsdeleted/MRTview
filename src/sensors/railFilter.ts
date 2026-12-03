import { sampleCompiledSegment } from '../track/spline';
import type { ActiveRoute, CompiledSegment } from '../track/types';
import { ForwardAxisLock } from './axisLock';
import { OrientationProcessor } from './orientation';
import type {
  FusionSnapshot,
  ImuSample,
  MotionPhase,
  TelemetryPoint,
} from './types';
import { ZuptDetector } from './zupt';

interface CurvatureObs {
  s: number;
  measuredKappa: number;
}

/**
 * 1D Rail-Constrained IMU Sensor Fusion Engine (Zero GPS).
 *
 * Fuses:
 * 1. Tilt-compensated linear acceleration (magnetometer-free)
 * 2. Automatic forward-axis lock during departure launch
 * 3. 2-stage low-pass filtering + Huber jerk gating (rejects hand shakes)
 * 4. ZUPT zero-velocity + MEMS bias estimation at station dwells
 * 5. Sliding-window gyroscope tunnel curvature matching (kappa(s) = yaw / v)
 * 6. Singapore MRT CBTC kinematic envelope & automatic station snapping
 */
export class RailFusionEngine {
  private route: ActiveRoute;
  private readonly orientation = new OrientationProcessor();
  private readonly axisLock = new ForwardAxisLock();
  private readonly zupt = new ZuptDetector();

  private segmentIndex = 0;
  private s = 0;
  private v = 0;
  private phase: MotionPhase = 'DOCKED';

  // Estimated horizontal resting bias (updated continuously during ZUPT dwells
  // via a ~0.5 s delayed ring buffer so departure launch ramps NEVER leak into bias!)
  private biasHx = 0;
  private biasHy = 0;
  private biasFwd = 0;
  private readonly biasDelayBuf: Array<{ hx: number; hy: number }> = [];

  // 2-stage cascaded low-pass filter on forward acceleration (~0.75 Hz cutoff)
  private lpf1 = 0;
  private lpf2 = 0;
  private rawAccelFwd = 0;

  // Launch & braking timers
  private launchImpulseSec = 0;
  private pendingLaunchDv = 0;
  private postArrivalCooldownSec = 0;
  private hadBrakingThisSeg = false;
  private brakeDecelEst = 0.85;
  private movingTimeThisSeg = 0;
  private manualHold = false;
  private stationArrivals = 0;
  private routeCompleted = false;

  // Gyroscope curvature matching state
  private readonly curveHistory: CurvatureObs[] = [];
  private lastCurveSampleS = -999;
  private lastCurveCorrectionM = 0;
  private curveLockHoldSec = 0;
  private measuredYawRight = 0;
  private expectedYawRight = 0;
  private yawLpf = 0;

  // Diagnostics & telemetry sparkline buffer
  private lastTimestampMs: number | null = null;
  private lastRumbleRms = 0;
  private lastHandJitterGated = false;
  private telemetry: TelemetryPoint[] = [];
  private telemetryAccumSec = 0;
  private elapsedSec = 0;
  private dwellCountdownSec: number | null = null;

  constructor(route: ActiveRoute) {
    this.route = route;
  }

  setRoute(route: ActiveRoute): void {
    this.route = route;
    this.reset();
  }

  reset(): void {
    this.orientation.reset();
    this.axisLock.reset();
    this.zupt.reset();
    this.segmentIndex = 0;
    this.s = 0;
    this.v = 0;
    this.phase = 'DOCKED';
    this.biasHx = 0;
    this.biasHy = 0;
    this.biasFwd = 0;
    this.biasDelayBuf.length = 0;
    this.lpf1 = 0;
    this.lpf2 = 0;
    this.rawAccelFwd = 0;
    this.launchImpulseSec = 0;
    this.pendingLaunchDv = 0;
    this.postArrivalCooldownSec = 0;
    this.hadBrakingThisSeg = false;
    this.brakeDecelEst = 0.85;
    this.movingTimeThisSeg = 0;
    this.manualHold = false;
    this.stationArrivals = 0;
    this.routeCompleted = false;
    this.curveHistory.length = 0;
    this.lastCurveSampleS = -999;
    this.lastCurveCorrectionM = 0;
    this.curveLockHoldSec = 0;
    this.measuredYawRight = 0;
    this.expectedYawRight = 0;
    this.yawLpf = 0;
    this.lastTimestampMs = null;
    this.lastRumbleRms = 0;
    this.lastHandJitterGated = false;
    this.telemetry = [];
    this.telemetryAccumSec = 0;
    this.elapsedSec = 0;
    this.dwellCountdownSec = null;
  }

  getActiveSegment(): CompiledSegment {
    const idx = Math.max(0, Math.min(this.route.segments.length - 1, this.segmentIndex));
    return this.route.segments[idx];
  }

  setDwellCountdown(sec: number | null): void {
    this.dwellCountdownSec = sec;
  }

  /** Manual assist: tell filter the train is departing right now */
  triggerDepart(): void {
    if (this.routeCompleted) return;
    this.manualHold = false;
    if (this.phase === 'DOCKED' || this.phase === 'HOLDING') {
      this.phase = 'LAUNCHING';
      this.v = Math.max(this.v, 1.8);
      this.launchImpulseSec = 0.5;
    }
  }

  /** Manual assist: snap cleanly to the upcoming station platform */
  snapToNextStation(): void {
    if (this.routeCompleted) return;
    this.completeCurrentSegment();
  }

  /** Manual assist: nudge position along track (meters) */
  nudgePosition(deltaM: number): void {
    const seg = this.getActiveSegment();
    this.s = Math.max(0, Math.min(seg.lengthM, this.s + deltaM));
  }

  /** Manual assist: toggle unscheduled mid-tunnel signal hold */
  toggleHold(): void {
    this.manualHold = !this.manualHold;
    if (this.manualHold) {
      this.v = 0;
      this.phase = 'HOLDING';
    } else if (this.s > 15) {
      this.phase = 'LAUNCHING';
    } else {
      this.phase = 'DOCKED';
    }
  }

  /** Re-learn forward axis on the next launch */
  recalibrateAxis(): void {
    this.axisLock.requestRecalibrate();
  }

  /** Jump cleanly to a specific segment/station index on the active route */
  jumpToSegment(segmentIndex: number, s = 0): void {
    const safeIdx = Math.max(
      0,
      Math.min(this.route.segments.length - 1, segmentIndex)
    );
    this.segmentIndex = safeIdx;
    this.s = Math.max(0, Math.min(this.route.segments[safeIdx].lengthM, s));
    this.v = 0;
    this.lpf1 = 0;
    this.lpf2 = 0;
    this.rawAccelFwd = 0;
    this.launchImpulseSec = 0;
    this.pendingLaunchDv = 0;
    this.postArrivalCooldownSec = 0;
    this.hadBrakingThisSeg = false;
    this.brakeDecelEst = 0.85;
    this.movingTimeThisSeg = 0;
    this.biasDelayBuf.length = 0;
    this.manualHold = false;
    this.routeCompleted = false;
    this.phase = 'DOCKED';
    this.curveHistory.length = 0;
    this.lastCurveSampleS = -999;
    this.curveLockHoldSec = 0;
    this.zupt.reset();
  }

  /** Process one 60 Hz IMU sample through the full 1D rail fusion pipeline */
  step(sample: ImuSample): FusionSnapshot {
    let dt = 1 / 60;
    if (this.lastTimestampMs !== null) {
      const rawDt = (sample.timestampMs - this.lastTimestampMs) / 1000;
      if (rawDt > 0.0005 && rawDt < 0.25) {
        dt = rawDt;
      }
    }
    this.lastTimestampMs = sample.timestampMs;
    this.elapsedSec += dt;

    const seg = this.getActiveSegment();
    const poseSample = sampleCompiledSegment(seg, this.s);

    // 1. Tilt-compensated horizontal projection (magnetometer-free)
    const frame = this.orientation.process(sample, dt);

    // Smooth yaw rate slightly to suppress MEMS gyro white noise
    const yawAlpha = Math.min(1, dt / (0.14 + dt));
    this.yawLpf += yawAlpha * (frame.yawRightRadPerS - this.yawLpf);
    this.measuredYawRight = this.yawLpf;
    this.expectedYawRight = this.v * poseSample.curvatureRadPerM;

    // 2. Hand-jitter & active handling outlier gating
    const handJitterGated =
      frame.accelNorm > 2.35 ||
      frame.tiltRateRadPerS > 1.25 ||
      Math.abs(frame.hz) > 1.85;
    this.lastHandJitterGated = handJitterGated;

    // 3. Bias-compensated horizontal acceleration
    const corrHx = frame.hx - this.biasHx;
    const corrHy = frame.hy - this.biasHy;

    this.postArrivalCooldownSec = Math.max(0, this.postArrivalCooldownSec - dt);

    // 4. Update automatic forward-axis lock (skip during post-arrival braking settle cooldown)
    const relYawRight = this.measuredYawRight - this.expectedYawRight;
    const allowLearning =
      !this.routeCompleted &&
      !this.manualHold &&
      this.postArrivalCooldownSec <= 0 &&
      (this.phase === 'DOCKED' ||
        (this.phase === 'LAUNCHING' && this.movingTimeThisSeg < 12));
    const axisState = this.axisLock.update(
      corrHx,
      corrHy,
      relYawRight,
      dt,
      allowLearning,
      handJitterGated
    );
    this.biasFwd = this.axisLock.projectForward(this.biasHx, this.biasHy);

    // 5. Longitudinal projection + 2-stage Butterworth-like low-pass + Huber clamp
    // While still unlocking the sideways/rotated forward axis during the first ~0.8s
    // of launch, use smoothed horizontal magnitude so initial departure velocity isn't lost.
    const projected = axisState.locked
      ? this.axisLock.projectForward(corrHx, corrHy)
      : this.phase === 'LAUNCHING'
      ? this.axisLock.getSmoothedHorizontalNorm()
      : this.axisLock.projectForward(corrHx, corrHy);
    this.rawAccelFwd = projected;

    // Down-weight acceleration strongly during hand shake bursts so speed coasts smoothly
    const gatedAccel = handJitterGated
      ? this.lpf2 * 0.25
      : Math.max(-1.6, Math.min(1.5, projected));

    const lpAlpha = Math.min(1, dt / (0.22 + dt));
    this.lpf1 += lpAlpha * (gatedAccel - this.lpf1);
    this.lpf2 += lpAlpha * (this.lpf1 - this.lpf2);
    const aFwd = this.lpf2;

    // 6. ZUPT & rail-rumble vibration state
    const zuptState = this.zupt.update(
      corrHx,
      corrHy,
      aFwd,
      this.v,
      dt,
      handJitterGated
    );
    this.lastRumbleRms = zuptState.railRumbleRms;
    this.curveLockHoldSec = Math.max(0, this.curveLockHoldSec - dt);

    if (this.routeCompleted || this.manualHold) {
      this.v = 0;
      this.phase = this.manualHold ? 'HOLDING' : 'DOCKED';
      this.recordTelemetry(dt);
      return this.getSnapshot();
    }

    // 7. State machine & 1D rail kinematics
    if (this.phase === 'DOCKED') {
      this.v = 0;

      // Update resting MEMS accelerometer bias ONLY from a 0.45 s delayed ring buffer while
      // genuinely motionless — if launch acceleration starts NOW, the buffer flushes immediately
      // so departure acceleration NEVER contaminates resting bias!
      const isQuietAtPlatform =
        !handJitterGated &&
        this.postArrivalCooldownSec <= 0 &&
        zuptState.quietDurationSec > 0.35 &&
        this.axisLock.getSmoothedHorizontalNorm() < 0.09 &&
        Math.hypot(corrHx, corrHy) < 0.16 &&
        this.launchImpulseSec === 0;

      if (isQuietAtPlatform) {
        this.biasDelayBuf.push({ hx: frame.hx, hy: frame.hy });
        if (this.biasDelayBuf.length >= 26) {
          const settled = this.biasDelayBuf.shift()!;
          const biasAlpha = Math.min(0.14, dt * 1.8);
          this.biasHx += biasAlpha * (settled.hx - this.biasHx);
          this.biasHy += biasAlpha * (settled.hy - this.biasHy);
          this.biasFwd = this.axisLock.projectForward(this.biasHx, this.biasHy);
        }
      } else {
        this.biasDelayBuf.length = 0;
      }

      // Launch detection: sustained positive forward acceleration (ignore braking tails!)
      const launchSignal = axisState.locked
        ? aFwd
        : this.axisLock.getSmoothedHorizontalNorm();

      if (this.postArrivalCooldownSec <= 0 && !handJitterGated) {
        if (launchSignal > 0.08) {
          this.pendingLaunchDv = Math.min(2.5, this.pendingLaunchDv + launchSignal * dt);
        } else if (launchSignal < 0.04) {
          this.pendingLaunchDv = 0;
        }
      } else {
        this.pendingLaunchDv = 0;
      }

      if (
        this.postArrivalCooldownSec <= 0 &&
        !handJitterGated &&
        launchSignal > 0.22
      ) {
        this.launchImpulseSec += dt;
        if (this.launchImpulseSec >= 0.24) {
          this.phase = 'LAUNCHING';
          // Preserve full initial velocity accumulated during the launch confirmation ramp
          this.v = Math.max(0.25, this.pendingLaunchDv);
          this.lpf1 = Math.max(this.lpf1, launchSignal);
          this.lpf2 = Math.max(this.lpf2, launchSignal);
          this.pendingLaunchDv = 0;
          this.hadBrakingThisSeg = false;
          this.brakeDecelEst = 0.85;
          this.movingTimeThisSeg = 0;
          this.curveHistory.length = 0;
          this.lastCurveSampleS = -999;
        }
      } else {
        this.launchImpulseSec = Math.max(0, this.launchImpulseSec - dt * 2);
      }
    } else {
      this.movingTimeThisSeg += dt;

      // Classify active motion phase
      if (aFwd > 0.22 && this.v < poseSample.speedLimitMps - 1.0) {
        this.phase = 'LAUNCHING';
      } else if (aFwd < -0.22 && this.v > 0.4) {
        this.phase = 'BRAKING';
        if (this.s > seg.lengthM * 0.3) {
          this.hadBrakingThisSeg = true;
          const decelAlpha = Math.min(1, dt * 1.6);
          const measuredDecel = Math.max(0.45, Math.min(1.2, -aFwd));
          this.brakeDecelEst += decelAlpha * (measuredDecel - this.brakeDecelEst);
        }
      } else if (this.v > 1.2) {
        this.phase = 'CRUISING';
      }

      // Integrate velocity with tight active deadband during launch/braking so S-curve ramps don't clip
      let effectiveAccel = aFwd;
      const deadband = this.phase === 'CRUISING' ? 0.055 : 0.015;
      if (Math.abs(effectiveAccel) < deadband) {
        effectiveAccel = 0;
      }

      this.v += effectiveAccel * dt;

      // Real-world MRT cruise-keeper: if broadband rail vibration confirms the train is still
      // rolling steadily along the track and no braking is detected, prevent tiny hand-tilt leaks
      // from decaying speed prematurely mid-tunnel.
      if (
        this.phase === 'CRUISING' &&
        !handJitterGated &&
        zuptState.railRumbleRms > 0.055 &&
        aFwd > -0.22 &&
        this.v < 6.5 &&
        this.movingTimeThisSeg > 8
      ) {
        this.v += (6.5 - this.v) * Math.min(1, dt * 1.5);
      }

      // Enforce physical MRT CBTC speed envelope [0, speedLimit]
      const vCap = poseSample.speedLimitMps;
      if (this.v > vCap) {
        this.v += (vCap - this.v) * Math.min(1, dt * 3.0);
      }
      if (this.v < 0) {
        this.v = 0;
      }

      // Soft station-approach guardrail: prevents overshooting station platform
      // before real braking / ZUPT occurs if velocity drifted slightly high
      const distRemaining = Math.max(0, seg.lengthM - this.s);
      if (distRemaining < 95 && !this.hadBrakingThisSeg && this.v > 2.2) {
        const targetCrawl = Math.max(2.0, (distRemaining / 95) * 8.0);
        this.v += (targetCrawl - this.v) * Math.min(1, dt * 2.4);
      }

      // Zero-GPS Physics Station-Approach Soft-Landing Observer:
      // During station braking, current speed v and measured deceleration d imply an exact
      // physical stopping distance d_stop = v^2 / (2 * d). Smoothly closing (distRemaining - d_stop)
      // over the ~20 s braking window lands the train squarely on the station platform (0 m error)
      // with zero early stop and zero sudden teleport!
      let advanceSpeed = this.v;
      const approachingStation =
        this.hadBrakingThisSeg &&
        this.s >= seg.lengthM * 0.45 &&
        distRemaining <= 380;

      if (approachingStation && !handJitterGated) {
        const effDecel = Math.max(0.45, Math.min(1.15, this.brakeDecelEst));
        const impliedStopDist = (this.v * this.v) / (2 * effDecel);
        const stopErrM = distRemaining - impliedStopDist;
        const timeToStopSec = Math.max(1.2, this.v / effDecel);
        const correctionSpeed = stopErrM / Math.max(1.4, timeToStopSec * 0.52);

        if (stopErrM > 0) {
          // Slightly behind true platform stopping profile — gently glide forward to land at 0 m
          const maxBoost =
            this.v > 0.35
              ? Math.min(6.0, this.v * 0.85 + 1.2)
              : Math.min(3.5, Math.max(0.5, distRemaining * 1.1));
          advanceSpeed = this.v + Math.min(maxBoost, Math.max(0, correctionSpeed));
        } else {
          // Slightly ahead of stopping profile — gently ease forward speed so we never stop early or overshoot
          advanceSpeed = Math.max(
            this.v * 0.35,
            this.v + Math.max(-this.v * 0.65, correctionSpeed)
          );
        }
      }

      // Advance 1D position strictly forward along the fixed tunnel spline
      this.s = Math.min(seg.lengthM, this.s + Math.max(0, advanceSpeed) * dt);

      // 8. Gyroscope Tunnel-Curvature Matching (mid-tunnel underground landmark!)
      if (!handJitterGated && this.v >= 5.5) {
        this.updateCurvatureMatching(seg, dt);
      }

      // 9. Arrival & ZUPT stop handling
      const remainingAfterStep = Math.max(0, seg.lengthM - this.s);
      const reachedPlatform = remainingAfterStep <= 0.45;
      const stoppedNow =
        (this.v < 0.16 && this.movingTimeThisSeg > 4.0) ||
        (zuptState.isStationary && this.movingTimeThisSeg > 5.0);

      if (reachedPlatform && (this.v < 1.2 || this.hadBrakingThisSeg)) {
        // Glided smoothly right onto the station platform centerline — dock cleanly!
        this.completeCurrentSegment();
      } else if (stoppedNow) {
        const readyToSnapFarStop =
          remainingAfterStep <= 1.2 ||
          zuptState.quietDurationSec >= 1.35 ||
          remainingAfterStep > 220;

        if (
          readyToSnapFarStop &&
          (this.s >= seg.lengthM * 0.52 ||
            (this.hadBrakingThisSeg && this.s >= seg.lengthM * 0.38))
        ) {
          // Arrived at next station platform — snap any residual error to 0 m and advance!
          this.completeCurrentSegment();
        } else if (!approachingStation) {
          // Mid-tunnel signal stop — hold position without skipping station
          this.v = 0;
          this.phase = 'HOLDING';
        }
      } else if (this.phase === 'HOLDING' && !handJitterGated && aFwd > 0.25) {
        this.phase = 'LAUNCHING';
      }
    }

    this.recordTelemetry(dt);
    return this.getSnapshot();
  }

  /**
   * Matches measured tunnel curvature kappa_meas = yaw_right / v over the past
   * ~130 m against the known spline curvature profile kappa(s) within +-150 m.
   */
  private updateCurvatureMatching(seg: CompiledSegment, dt: number): void {
    if (this.s - this.lastCurveSampleS >= 18) {
      const measuredKappa = this.measuredYawRight / Math.max(this.v, 5.0);
      this.curveHistory.push({ s: this.s, measuredKappa });
      this.lastCurveSampleS = this.s;
      while (
        this.curveHistory.length > 10 ||
        (this.curveHistory.length > 0 && this.s - this.curveHistory[0].s > 160)
      ) {
        this.curveHistory.shift();
      }
    }

    if (this.curveHistory.length < 4) return;

    // Require meaningful curvature signal (skip straight tunnels)
    const maxMeasured = this.curveHistory.reduce(
      (m, obs) => Math.max(m, Math.abs(obs.measuredKappa)),
      0
    );
    if (maxMeasured < 0.0012) return;

    // Grid search offset deltaS in [-140 m, +140 m]
    let bestOffset = 0;
    let bestCost = Infinity;
    let zeroCost = Infinity;
    const priorSigma = 110; // meters
    const kappaSigma = 0.0016; // rad/m

    for (let offset = -140; offset <= 140; offset += 10) {
      let cost = (offset * offset) / (2 * priorSigma * priorSigma);
      let validCount = 0;
      let splineEnergy = 0;

      for (const obs of this.curveHistory) {
        const testS = obs.s + offset;
        if (testS < 20 || testS > seg.lengthM - 20) continue;
        const expectedK = sampleCompiledSegment(seg, testS).curvatureRadPerM;
        const diff = obs.measuredKappa - expectedK;
        cost += (diff * diff) / (2 * kappaSigma * kappaSigma);
        splineEnergy += Math.abs(expectedK);
        validCount++;
      }

      if (validCount < 3 || splineEnergy < 0.0025) continue;
      if (offset === 0) zeroCost = cost;
      if (cost < bestCost) {
        bestCost = cost;
        bestOffset = offset;
      }
    }

    // Apply smooth forward-safe damped correction when curvature match is clearly superior.
    // Strictly bounded by forward step size (-0.30*v*dt .. +0.45*v*dt) so the train NEVER
    // jumps or drives backwards along the rails!
    if (
      Number.isFinite(zeroCost) &&
      zeroCost - bestCost > 0.45 &&
      Math.abs(bestOffset) >= 12
    ) {
      const forwardStep = Math.max(0.01, this.v * dt);
      const desiredNudge = bestOffset * Math.min(0.18, dt * 0.85);
      const stepCorrection = Math.max(
        -0.3 * forwardStep,
        Math.min(0.45 * forwardStep, desiredNudge)
      );
      this.s = Math.max(0, Math.min(seg.lengthM, this.s + stepCorrection));
      this.lastCurveCorrectionM = bestOffset;
      this.curveLockHoldSec = 2.0;
    }
  }

  private completeCurrentSegment(): void {
    this.stationArrivals += 1;
    this.v = 0;
    this.lpf1 = 0;
    this.lpf2 = 0;
    this.launchImpulseSec = 0;
    this.pendingLaunchDv = 0;
    this.postArrivalCooldownSec = 1.6;
    this.hadBrakingThisSeg = false;
    this.brakeDecelEst = 0.85;
    this.movingTimeThisSeg = 0;
    this.biasDelayBuf.length = 0;
    this.curveHistory.length = 0;
    this.lastCurveSampleS = -999;
    this.phase = 'DOCKED';

    if (this.segmentIndex + 1 < this.route.segments.length) {
      this.segmentIndex += 1;
      this.s = 0;
    } else if (this.route.isLoop) {
      this.segmentIndex = 0;
      this.s = 0;
    } else {
      // Terminus reached
      this.s = this.getActiveSegment().lengthM;
      this.routeCompleted = true;
    }
  }

  private recordTelemetry(dt: number): void {
    this.telemetryAccumSec += dt;
    if (this.telemetryAccumSec >= 1 / 15) {
      this.telemetryAccumSec = 0;
      this.telemetry.push({
        t: this.elapsedSec,
        rawAccelFwd: this.rawAccelFwd,
        filteredAccelFwd: this.lpf2,
        velocityMps: this.v,
        measuredYawRight: this.measuredYawRight,
        expectedYawRight: this.expectedYawRight,
      });
      if (this.telemetry.length > 150) {
        this.telemetry.shift();
      }
    }
  }

  getTelemetry(): TelemetryPoint[] {
    return this.telemetry;
  }

  getSnapshot(): FusionSnapshot {
    const seg = this.getActiveSegment();
    const axisLock = this.axisLock.getState();

    // Confidence combines axis lock quality, recent curve lock, and non-jitter health
    let confidence = axisLock.locked ? 0.82 : 0.45;
    if (this.phase === 'DOCKED') confidence = 0.98;
    if (this.curveLockHoldSec > 0) confidence = Math.min(0.97, confidence + 0.12);
    if (this.lastHandJitterGated) confidence = Math.max(0.35, confidence - 0.3);

    return {
      segmentIndex: this.segmentIndex,
      s: this.s,
      segmentLengthM: seg.lengthM,
      velocityMps: this.v,
      speedKmh: this.v * 3.6,
      rawAccelFwd: this.rawAccelFwd,
      filteredAccelFwd: this.lpf2,
      accelBiasMps2: this.biasFwd,
      measuredYawRightRadPerS: this.measuredYawRight,
      expectedYawRightRadPerS: this.expectedYawRight,
      railRumbleRms: this.lastRumbleRms,
      phase: this.phase,
      axisLock,
      curveCorrectionM: this.lastCurveCorrectionM,
      curveLockActive: this.curveLockHoldSec > 0,
      confidence,
      handJitterGated: this.lastHandJitterGated,
      manualHold: this.manualHold,
      stationArrivals: this.stationArrivals,
      routeCompleted: this.routeCompleted,
      dwellCountdownSec: this.dwellCountdownSec,
    };
  }
}
