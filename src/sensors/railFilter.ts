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

interface HeadingObs {
  s: number;
  cumYawRightRad: number;
}

interface AccelHistoryEntry {
  t: number;
  aFwd: number;
}

const DEG2RAD = Math.PI / 180;

function wrapDegSigned(d: number): number {
  return ((d + 540) % 360) - 180;
}

/**
 * 1D Rail-Constrained IMU Sensor Fusion Engine (Zero GPS).
 *
 * Fuses:
 * 1. Long-horizon 6-axis gyro gravity tracker (eliminates ~4.8 s Android/iOS OS droop)
 *    with online SO(3) cyclic gyro axis-permutation verification
 * 2. Automatic forward-axis lock during departure launch (with high-pass impulse gating)
 * 3. 2-stage low-pass filtering + outlier gating (rejects hand shakes)
 * 4. Orientation-invariant `|raw|` high-pass ZUPT & brake-release platform docking
 * 5. Centripetal curve-speed observation (`v = a_lat_right / yaw_right`)
 * 6. Dual gyroscope tunnel localization:
 *    - Cumulative unwrapped heading-change matching (`deltaYaw(s)`) for handheld rides
 *    - Local curvature matching (`kappa(s) = yaw / v`) for short bends & simulator
 * 7. Singapore MRT CBTC kinematic envelope & smooth station-approach soft landing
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

  // Estimated horizontal resting bias (used when running without raw 6-axis gyro
  // gravity tracking; updated via a ~0.45 s delayed ring buffer while docked).
  private biasHx = 0;
  private biasHy = 0;
  private biasFwd = 0;
  private readonly biasDelayBuf: Array<{ hx: number; hy: number }> = [];

  // 2-stage cascaded low-pass filter on forward acceleration (~0.75 Hz cutoff)
  private lpf1 = 0;
  private lpf2 = 0;
  private rawAccelFwd = 0;

  // Smoothed short-horizon OS linear accel (separates fresh launch from tilt drift)
  private smoothOsHx = 0;
  private smoothOsHy = 0;

  // Slow curve filters (~1.8 s) for centripetal velocity observer v = a_lat / omega
  private yawSlowLpf = 0;
  private latSlowLpf = 0;
  private curveSpeedTimerSec = 0;

  // Launch, hold, braking, and brake-release timers
  private launchImpulseSec = 0;
  private omniLaunchSec = 0;
  private pendingLaunchDv = 0;
  private postArrivalCooldownSec = 0;
  private holdQuietSec = 0;
  private hadBrakingThisSeg = false;
  private sustainedBrakeSec = 0;
  private continuousBrakeSec = 0;
  private lastBrakeBurstSec = 0;
  private timeSinceActiveBrakeSec = 999;
  private endPlatformQuietSec = 0;
  private lowSpeedStillSec = 0;
  private brakeDecelEst = 0.85;
  private brakeReleaseTriggered = false;
  private brakeRelQuietSec = 0;
  private readonly accelHistory: AccelHistoryEntry[] = [];
  private lastAccelHistT = -999;
  private movingTimeThisSeg = 0;
  private manualHold = false;
  private stationArrivals = 0;
  private routeCompleted = false;

  // Gyroscope curvature & cumulative heading-change matching state
  private readonly curveHistory: CurvatureObs[] = [];
  private lastCurveSampleS = -999;
  private cumTrainYawRad = 0;
  private readonly headingHistory: HeadingObs[] = [];
  private lastHeadingSampleS = -999;
  private pendingHeadingNudgeM = 0;
  private cachedSegId = '';
  private cachedSegLen = -1;
  private cachedRelYawRad: number[] = [];
  private lastCurveCorrectionM = 0;
  private curveLockHoldSec = 0;
  private measuredYawRight = 0;
  private expectedYawRight = 0;
  private yawLpf = 0;

  // Diagnostics & telemetry sparkline buffer
  private lastTimestampMs: number | null = null;
  private lastRumbleRms = 0;
  private lastHandJitterGated = false;
  private lastUsingGyroGravity = false;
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
    this.smoothOsHx = 0;
    this.smoothOsHy = 0;
    this.yawSlowLpf = 0;
    this.latSlowLpf = 0;
    this.curveSpeedTimerSec = 0;
    this.launchImpulseSec = 0;
    this.omniLaunchSec = 0;
    this.pendingLaunchDv = 0;
    this.postArrivalCooldownSec = 0;
    this.holdQuietSec = 0;
    this.hadBrakingThisSeg = false;
    this.sustainedBrakeSec = 0;
    this.continuousBrakeSec = 0;
    this.lastBrakeBurstSec = 0;
    this.timeSinceActiveBrakeSec = 999;
    this.endPlatformQuietSec = 0;
    this.lowSpeedStillSec = 0;
    this.lowSpeedStillSec = 0;
    this.brakeDecelEst = 0.85;
    this.brakeReleaseTriggered = false;
    this.brakeRelQuietSec = 0;
    this.accelHistory.length = 0;
    this.lastAccelHistT = -999;
    this.movingTimeThisSeg = 0;
    this.manualHold = false;
    this.stationArrivals = 0;
    this.routeCompleted = false;
    this.curveHistory.length = 0;
    this.lastCurveSampleS = -999;
    this.cumTrainYawRad = 0;
    this.headingHistory.length = 0;
    this.lastHeadingSampleS = -999;
    this.pendingHeadingNudgeM = 0;
    this.cachedSegId = '';
    this.cachedSegLen = -1;
    this.cachedRelYawRad = [];
    this.lastCurveCorrectionM = 0;
    this.curveLockHoldSec = 0;
    this.measuredYawRight = 0;
    this.expectedYawRight = 0;
    this.yawLpf = 0;
    this.lastTimestampMs = null;
    this.lastRumbleRms = 0;
    this.lastHandJitterGated = false;
    this.lastUsingGyroGravity = false;
    this.telemetry = [];
    this.telemetryAccumSec = 0;
    this.elapsedSec = 0;
    this.dwellCountdownSec = null;
  }

  getActiveSegment(): CompiledSegment {
    const idx = Math.max(
      0,
      Math.min(this.route.segments.length - 1, this.segmentIndex)
    );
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
      const wasDocked = this.phase === 'DOCKED';
      this.phase = 'LAUNCHING';
      this.v = Math.max(this.v, 1.8);
      this.launchImpulseSec = 0.5;
      this.holdQuietSec = 0;
      if (wasDocked) {
        this.resetSegmentMotionState();
      }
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
    const nextS = Math.max(0, Math.min(seg.lengthM, this.s + deltaM));
    const applied = nextS - this.s;
    this.s = nextS;
    for (const h of this.headingHistory) h.s += applied;
    for (const c of this.curveHistory) c.s += applied;
  }

  /** Manual assist: toggle unscheduled mid-tunnel signal hold */
  toggleHold(): void {
    this.manualHold = !this.manualHold;
    if (this.manualHold) {
      this.v = 0;
      this.holdQuietSec = 0;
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
    this.yawSlowLpf = 0;
    this.latSlowLpf = 0;
    this.launchImpulseSec = 0;
    this.omniLaunchSec = 0;
    this.pendingLaunchDv = 0;
    this.postArrivalCooldownSec = 0;
    this.holdQuietSec = 0;
    this.biasDelayBuf.length = 0;
    this.manualHold = false;
    this.routeCompleted = false;
    this.phase = 'DOCKED';
    this.curveLockHoldSec = 0;
    this.resetSegmentMotionState();
    this.orientation.requestFastSettle(1.0);
    this.zupt.reset();
  }

  /** Process one IMU sample (~50-60 Hz) through the full 1D rail fusion pipeline */
  step(sample: ImuSample): FusionSnapshot {
    let dt = 1 / 60;
    if (this.lastTimestampMs !== null) {
      const rawDt = (sample.timestampMs - this.lastTimestampMs) / 1000;
      // Mobile browsers (notably Android Firefox) occasionally emit duplicate
      // or slightly backward timestamps — never double-integrate those frames!
      if (rawDt <= 0.0005) {
        return this.getSnapshot();
      }
      if (rawDt < 0.25) {
        dt = rawDt;
      }
    }
    this.lastTimestampMs = sample.timestampMs;
    this.elapsedSec += dt;

    const seg = this.getActiveSegment();
    const poseSample = sampleCompiledSegment(seg, this.s);

    // 1. Tilt-compensated horizontal projection & 6-axis Rodrigues gravity tracker
    const isDocked = this.phase === 'DOCKED';
    const isStationaryHint =
      isDocked || (this.phase === 'HOLDING' && this.holdQuietSec > 1.5);
    const frame = this.orientation.process(sample, dt, {
      isDocked,
      isStationary: isStationaryHint,
    });
    const useGyroGrav = frame.usingGyroGravity;
    this.lastUsingGyroGravity = useGyroGrav;

    if (frame.gyroReinitialized) {
      // Allow gravity vector ~1 s to settle cleanly after flipping swapped browser axes
      this.postArrivalCooldownSec = Math.max(this.postArrivalCooldownSec, 1.0);
      this.lpf1 = 0;
      this.lpf2 = 0;
      this.pendingLaunchDv = 0;
      this.launchImpulseSec = 0;
    }

    // Smooth yaw rate to suppress MEMS gyro white noise
    const yawAlpha = Math.min(1, dt / (0.15 + dt));
    this.yawLpf += yawAlpha * (frame.yawRightRadPerS - this.yawLpf);
    this.measuredYawRight = this.yawLpf;
    this.expectedYawRight = this.v * poseSample.curvatureRadPerM;

    // 2. Hand-jitter & active handling outlier gating
    // Use short-horizon `osAccelNorm` so sustained real traction + minor tilt offset
    // never trips the outlier gate.
    const handJitterGated =
      frame.osAccelNorm > 2.35 ||
      frame.tiltRateRadPerS > 1.25 ||
      Math.abs(frame.hz) > 1.85 ||
      frame.gyroNormRadPerS > 1.8;
    this.lastHandJitterGated = handJitterGated;

    // Track short-horizon OS horizontal accel (tau ~ 0.35 s) for fresh launch gating
    const osAlpha = Math.min(1, dt / (0.35 + dt));
    this.smoothOsHx += osAlpha * (frame.osHx - this.smoothOsHx);
    this.smoothOsHy += osAlpha * (frame.osHy - this.smoothOsHy);

    // Slow curve yaw rate (~1.8 s) excluding fast wrist twists
    if (!handJitterGated && Math.abs(frame.yawRightRadPerS) < 0.25) {
      const slowA = Math.min(1, dt / (1.8 + dt));
      this.yawSlowLpf += slowA * (frame.yawRightRadPerS - this.yawSlowLpf);
    }

    // 3. Bias-compensated horizontal acceleration
    // In 6-axis gyro-gravity mode, OrientationProcessor's delayed stationary ring
    // buffer eliminates tilt bias directly without fighting a second bias loop.
    const corrHx = useGyroGrav ? frame.hx : frame.hx - this.biasHx;
    const corrHy = useGyroGrav ? frame.hy : frame.hy - this.biasHy;

    this.postArrivalCooldownSec = Math.max(0, this.postArrivalCooldownSec - dt);

    // 4. Update automatic forward-axis lock (skip during settle / post-arrival cooldown / phone handling)
    const relYawRight = this.measuredYawRight - this.expectedYawRight;
    const smoothOsMag = Math.hypot(this.smoothOsHx, this.smoothOsHy);
    const calmForLaunchLearn = !useGyroGrav || frame.gyroNormRadPerS < 0.55;
    const hasFreshOsImpulse =
      !useGyroGrav || this.phase === 'LAUNCHING' || smoothOsMag >= 0.2;
    const allowLearning =
      !this.routeCompleted &&
      !this.manualHold &&
      this.postArrivalCooldownSec <= 0 &&
      !frame.gravitySettling &&
      calmForLaunchLearn &&
      hasFreshOsImpulse &&
      (this.phase === 'DOCKED' ||
        (this.phase === 'LAUNCHING' && this.movingTimeThisSeg < 12));
    const lockImpulseMps = useGyroGrav ? 0.9 : 0.45;
    const axisState = this.axisLock.update(
      corrHx,
      corrHy,
      relYawRight,
      dt,
      allowLearning,
      handJitterGated,
      lockImpulseMps
    );
    this.biasFwd = useGyroGrav
      ? 0
      : this.axisLock.projectForward(this.biasHx, this.biasHy);

    // 5. Longitudinal & lateral projection + 2-stage low-pass + Huber clamp
    const projected = axisState.locked
      ? this.axisLock.projectForward(corrHx, corrHy)
      : this.phase === 'LAUNCHING'
      ? this.axisLock.getSmoothedHorizontalNorm()
      : this.axisLock.projectForward(corrHx, corrHy);
    this.rawAccelFwd = projected;

    const projLatRight = this.axisLock.projectLateralRight(corrHx, corrHy);
    if (!handJitterGated) {
      const latSlowA = Math.min(1, dt / (1.8 + dt));
      this.latSlowLpf += latSlowA * (projLatRight - this.latSlowLpf);
    }

    const osFwd = axisState.locked
      ? this.axisLock.projectForward(this.smoothOsHx, this.smoothOsHy)
      : smoothOsMag;

    // Down-weight acceleration during hand shake bursts so speed coasts smoothly
    const gatedAccel = handJitterGated
      ? this.lpf2 * 0.25
      : Math.max(-1.6, Math.min(1.6, projected));

    const lpTau = useGyroGrav ? 0.24 : 0.22;
    const lpAlpha = Math.min(1, dt / (lpTau + dt));
    this.lpf1 += lpAlpha * (gatedAccel - this.lpf1);
    this.lpf2 += lpAlpha * (this.lpf1 - this.lpf2);
    const aFwd = this.lpf2;

    // Record ~10 Hz 4.5 s forward-accel history for friction-brake release detection
    if (this.elapsedSec - this.lastAccelHistT >= 0.1) {
      this.lastAccelHistT = this.elapsedSec;
      this.accelHistory.push({ t: this.elapsedSec, aFwd });
      while (
        this.accelHistory.length > 0 &&
        this.elapsedSec - this.accelHistory[0].t > 4.5
      ) {
        this.accelHistory.shift();
      }
    }

    // 6. ZUPT & orientation-invariant rail-rumble vibration state
    const zuptState = this.zupt.update(
      corrHx,
      corrHy,
      aFwd,
      this.v,
      dt,
      handJitterGated,
      frame.rawAccelNorm,
      frame.gyroNormRadPerS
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
    // Both DOCKED (platform stop) and HOLDING (mid-tunnel signal stop) use a clean
    // launch confirmation gate so HOLDING can never deadlock at v = 0!
    if (this.phase === 'DOCKED' || this.phase === 'HOLDING') {
      this.v = 0;

      if (this.phase === 'DOCKED' && !useGyroGrav) {
        // Delayed 0.45 s ring buffer prevents departure launch ramps leaking into bias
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
      } else if (this.phase === 'HOLDING') {
        const holdQuiet =
          !handJitterGated &&
          Math.abs(aFwd) < 0.14 &&
          (frame.rawAccelNorm !== null
            ? zuptState.rawVibrationMedian < 0.065
            : zuptState.railRumbleRms < 0.12);
        if (holdQuiet) {
          this.holdQuietSec += dt;
        } else {
          this.holdQuietSec = Math.max(0, this.holdQuietSec - dt);
        }
      }

      // Launch detection: sustained positive forward acceleration (ignore braking tails & hand handling!)
      const horizNorm = this.axisLock.getSmoothedHorizontalNorm();
      const launchSignal = axisState.locked ? aFwd : horizNorm;
      const canLaunch =
        this.postArrivalCooldownSec <= 0 &&
        !frame.gravitySettling &&
        !handJitterGated &&
        (!useGyroGrav || frame.gyroNormRadPerS < 0.55);

      if (canLaunch) {
        if (launchSignal > (useGyroGrav ? 0.1 : 0.08)) {
          this.pendingLaunchDv = Math.min(
            3.5,
            this.pendingLaunchDv + launchSignal * dt
          );
        } else if (launchSignal < 0.04) {
          this.pendingLaunchDv = 0;
        }
      } else {
        this.pendingLaunchDv = 0;
      }

      // In hardware gyro-gravity mode, require short-horizon OS linear accel to confirm
      // a fresh launch step so residual static tilt drift cannot false-depart at a platform.
      const freshLaunchOk = !useGyroGrav || osFwd > 0.14 || launchSignal > 0.48;
      const departThresh = useGyroGrav
        ? this.phase === 'DOCKED'
          ? 0.3
          : 0.24
        : 0.22;
      const departConfirmSec = useGyroGrav ? 0.45 : 0.24;

      // Omnidirectional fallback when DOCKED & previously locked: if the passenger
      // rotated/switched seats while parked at a platform, a clean calm-hand traction
      // launch in ANY horizontal direction still departs and immediately re-locks!
      let triggeredOmniRelock = false;
      if (
        useGyroGrav &&
        this.phase === 'DOCKED' &&
        axisState.locked &&
        canLaunch &&
        frame.gyroNormRadPerS < 0.45 &&
        horizNorm > 0.48 &&
        smoothOsMag > 0.22 &&
        aFwd < departThresh
      ) {
        this.omniLaunchSec += dt;
        if (this.omniLaunchSec >= 0.65) {
          triggeredOmniRelock = true;
        }
      } else {
        this.omniLaunchSec = Math.max(0, this.omniLaunchSec - dt * 2.5);
      }

      if (
        triggeredOmniRelock ||
        (canLaunch && launchSignal > departThresh && freshLaunchOk)
      ) {
        if (!triggeredOmniRelock) {
          this.launchImpulseSec += dt;
        }
        if (triggeredOmniRelock || this.launchImpulseSec >= departConfirmSec) {
          const wasDocked = this.phase === 'DOCKED';
          this.phase = 'LAUNCHING';
          if (triggeredOmniRelock) {
            this.axisLock.requestRecalibrate();
          } else if (wasDocked && useGyroGrav) {
            this.axisLock.beginDepartureVerification();
          }
          const launchAccelSeed = triggeredOmniRelock ? horizNorm : launchSignal;
          // Preserve full initial velocity accumulated during the launch confirmation ramp
          this.v = Math.max(
            useGyroGrav ? 0.35 : 0.25,
            triggeredOmniRelock ? horizNorm * 0.65 : this.pendingLaunchDv
          );
          this.lpf1 = Math.max(this.lpf1, launchAccelSeed);
          this.lpf2 = Math.max(this.lpf2, launchAccelSeed);
          this.pendingLaunchDv = 0;
          this.launchImpulseSec = 0;
          this.omniLaunchSec = 0;
          this.holdQuietSec = 0;
          if (wasDocked) {
            this.resetSegmentMotionState();
          } else {
            // Resuming after a mid-tunnel signal stop: avoid immediate re-hold
            this.movingTimeThisSeg = 0;
            this.brakeReleaseTriggered = false;
            this.brakeRelQuietSec = 0;
          }
        }
      } else {
        this.launchImpulseSec = Math.max(0, this.launchImpulseSec - dt * 2.2);
      }
    } else {
      this.movingTimeThisSeg += dt;

      // Accumulate train-only yaw (exclude fast wrist twists!)
      if (!handJitterGated && Math.abs(this.yawLpf) < 0.25 && this.v > 1.2) {
        this.cumTrainYawRad += this.yawLpf * dt;
      }

      // Classify active motion phase
      const brakeThresh = useGyroGrav ? -0.2 : -0.22;
      const canStayBraking =
        this.v > 0.4 ||
        (useGyroGrav && this.hadBrakingThisSeg && seg.lengthM - this.s > 15);

      if (aFwd > 0.22 && this.v < poseSample.speedLimitMps - 0.8) {
        this.phase = 'LAUNCHING';
        this.continuousBrakeSec = 0;
        this.timeSinceActiveBrakeSec += dt;
        if (this.s < seg.lengthM * 0.55 && aFwd > 0.35) {
          this.sustainedBrakeSec = Math.max(0, this.sustainedBrakeSec - dt * 2);
          this.brakeReleaseTriggered = false;
        }
      } else if (aFwd < brakeThresh && canStayBraking) {
        this.phase = 'BRAKING';
        this.sustainedBrakeSec += dt;
        this.continuousBrakeSec += dt;
        this.lastBrakeBurstSec = this.continuousBrakeSec;
        this.timeSinceActiveBrakeSec = 0;
        this.brakeReleaseTriggered = false;
        const minBrakeS = useGyroGrav ? seg.lengthM * 0.28 : seg.lengthM * 0.3;
        const minBrakeDur = useGyroGrav ? 1.5 : 0;
        if (this.s > minBrakeS && this.sustainedBrakeSec >= minBrakeDur) {
          this.hadBrakingThisSeg = true;
          const decelAlpha = Math.min(1, dt * (useGyroGrav ? 0.9 : 1.6));
          const minDecel = useGyroGrav ? 0.3 : 0.45;
          const measuredDecel = Math.max(minDecel, Math.min(1.2, -aFwd));
          this.brakeDecelEst += decelAlpha * (measuredDecel - this.brakeDecelEst);
        }
      } else {
        this.timeSinceActiveBrakeSec += dt;
        if (aFwd > -0.15) {
          this.continuousBrakeSec = 0;
        }
        if (this.v > 1.0) {
          this.phase = 'CRUISING';
        }
      }

      // Integrate velocity with tight active deadband during launch/braking so S-curves stay crisp
      let effectiveAccel = aFwd;
      const deadband =
        this.phase === 'CRUISING' ? (useGyroGrav ? 0.04 : 0.055) : 0.015;
      if (Math.abs(effectiveAccel) < deadband) {
        effectiveAccel = 0;
      }
      this.v += effectiveAccel * dt;

      // Centripetal curve-speed observer: v_meas = a_lat_right / yaw_right
      // Valid strictly in 6-axis gyro-tracked inertial horizontal frame (`useGyroGrav`),
      // because gyro roll removes track cant/superelevation whereas felt carriage-floor
      // lateral accel (and OS gravity-filtered accel) is attenuated by banking (~0.35x).
      if (
        useGyroGrav &&
        axisState.locked &&
        !handJitterGated &&
        Math.abs(this.yawSlowLpf) > 0.011 &&
        Math.abs(this.yawSlowLpf) < 0.14 &&
        Math.abs(this.latSlowLpf) > 0.1 &&
        this.latSlowLpf * this.yawSlowLpf > 0
      ) {
        this.curveSpeedTimerSec += dt;
        if (this.curveSpeedTimerSec > 2.0) {
          const vCurve = Math.max(
            3.0,
            Math.min(poseSample.speedLimitMps, this.latSlowLpf / this.yawSlowLpf)
          );
          this.v += (vCurve - this.v) * Math.min(0.05, dt * 0.2);
        }
      } else {
        this.curveSpeedTimerSec = Math.max(0, this.curveSpeedTimerSec - dt * 1.5);
      }

      // Simulator / gyro-less cruise-keeper only (disabled in 6-axis gyro-gravity mode
      // because parked handheld rumble can exceed 0.055 m/s^2 and gyro-gravity doesn't droop!)
      if (
        !useGyroGrav &&
        this.phase === 'CRUISING' &&
        !this.hadBrakingThisSeg &&
        !handJitterGated &&
        zuptState.railRumbleRms > 0.055 &&
        aFwd > -0.18 &&
        this.v > 2.0 &&
        this.v < 6.5 &&
        this.movingTimeThisSeg > 8
      ) {
        this.v += (6.5 - this.v) * Math.min(1, dt * 1.5);
      }

      const distRemaining = Math.max(0, seg.lengthM - this.s);

      // Active-braking floor (6-axis hardware): a stationary train cannot feel sustained
      // <= -0.22 m/s^2 deceleration; keep creeping smoothly until the brake actually releases.
      if (
        useGyroGrav &&
        this.phase === 'BRAKING' &&
        aFwd < -0.22 &&
        this.hadBrakingThisSeg &&
        distRemaining > 12 &&
        this.v < 2.2
      ) {
        const minBrakeCrawl = Math.min(
          6.0,
          Math.max(
            1.5,
            Math.sqrt(2 * Math.max(0.32, -aFwd) * distRemaining) * 0.42
          )
        );
        this.v = Math.max(this.v, minBrakeCrawl);
      }

      // Enforce physical MRT CBTC speed envelope [0, speedLimit]
      const vCap = poseSample.speedLimitMps;
      if (this.v > vCap) {
        this.v += (vCap - this.v) * Math.min(1, dt * 3.0);
      }
      if (this.v < 0) {
        this.v = 0;
      }

      // Soft station-approach guardrail before braking if velocity drifted high
      if (distRemaining < 95 && !this.hadBrakingThisSeg && this.v > 2.2) {
        const targetCrawl = Math.max(1.8, (distRemaining / 95) * 7.5);
        this.v += (targetCrawl - this.v) * Math.min(1, dt * 2.2);
      }

      // Zero-GPS Physics Station-Approach Soft-Landing Observer:
      // Closes (distRemaining - v^2 / (2 * d)) smoothly over the braking window.
      let advanceSpeed = this.v;
      const approachingStation =
        this.hadBrakingThisSeg &&
        this.s >= seg.lengthM * (useGyroGrav ? 0.42 : 0.45) &&
        distRemaining <= (useGyroGrav ? 450 : 380);
      const softLandActive =
        approachingStation && !handJitterGated && (!useGyroGrav || aFwd < -0.15);

      if (softLandActive) {
        const effDecel = Math.max(
          useGyroGrav ? 0.32 : 0.45,
          Math.min(1.15, this.brakeDecelEst)
        );
        const impliedStopDist = (this.v * this.v) / (2 * effDecel);
        const stopErrM = distRemaining - impliedStopDist;
        const timeToStopSec = Math.max(1.2, this.v / effDecel);
        const gainDiv = useGyroGrav
          ? Math.max(2.0, timeToStopSec * 0.65)
          : Math.max(1.4, timeToStopSec * 0.52);
        const correctionSpeed = stopErrM / gainDiv;

        if (stopErrM > 0) {
          const maxBoost =
            this.v > 0.35
              ? Math.min(
                  useGyroGrav ? 6.5 : 6.0,
                  this.v * (useGyroGrav ? 0.9 : 0.85) + (useGyroGrav ? 1.8 : 1.2)
                )
              : Math.min(3.5, Math.max(0.5, distRemaining * 1.1));
          advanceSpeed =
            this.v + Math.min(maxBoost, Math.max(0, correctionSpeed));
        } else {
          advanceSpeed = Math.max(
            this.v * 0.3,
            this.v + Math.max(-this.v * 0.7, correctionSpeed)
          );
        }
      }

      // Bleed any pending heading-match correction smoothly into forward step
      // so the 3D train glides effortlessly without jumping or driving backwards!
      let baseStep = Math.max(0, advanceSpeed) * dt;
      if (Math.abs(this.pendingHeadingNudgeM) > 0.05 && baseStep > 0.001) {
        const desired = this.pendingHeadingNudgeM * Math.min(1, dt * 1.25);
        const applied =
          desired > 0
            ? Math.min(desired, baseStep * 0.9 + 1.8 * dt)
            : Math.max(desired, -baseStep * 0.65);
        baseStep = Math.max(0, baseStep + applied);
        this.pendingHeadingNudgeM -= applied;
        for (const h of this.headingHistory) h.s += applied;
      }

      // Advance 1D position strictly forward along the fixed rail spline
      this.s = Math.min(seg.lengthM, this.s + baseStep);

      // 8. Gyroscope Tunnel Curve Localization
      if (!handJitterGated) {
        if (useGyroGrav && this.v > 2.0) {
          this.updateHeadingMatching(seg);
        } else if (!useGyroGrav && this.v >= 5.5) {
          this.updateCurvatureMatching(seg, dt);
        }
      }

      // 9. Arrival, brake-release, & ZUPT stop handling
      const remainingAfterStep = Math.max(0, seg.lengthM - this.s);

      if (useGyroGrav) {
        const a4sAgo =
          this.accelHistory.length > 0 ? this.accelHistory[0].aFwd : aFwd;
        const nearEnd = remainingAfterStep <= 25;
        // Require a genuine continuous final braking burst (>= 5.5 s) ending in a
        // clean friction-brake snap-off at low/moderate approach speed (never at 60 km/h!).
        if (
          this.hadBrakingThisSeg &&
          this.lastBrakeBurstSec >= 5.5 &&
          this.timeSinceActiveBrakeSec < 5.0 &&
          this.s >= seg.lengthM * 0.55 &&
          this.v < (nearEnd ? 9.5 : 7.5) &&
          a4sAgo < -0.25 &&
          aFwd > -0.14 &&
          aFwd - a4sAgo >= 0.2
        ) {
          this.brakeReleaseTriggered = true;
        }

        if (this.brakeReleaseTriggered && aFwd > -0.15 && aFwd < 0.25) {
          this.brakeRelQuietSec += dt;
        } else if (
          this.hadBrakingThisSeg &&
          this.lastBrakeBurstSec >= 6.5 &&
          this.timeSinceActiveBrakeSec < 8.0 &&
          remainingAfterStep < 120 &&
          aFwd > -0.14 &&
          aFwd < 0.2 &&
          zuptState.rawVibrationMedian < 0.059 &&
          this.v < (remainingAfterStep <= 5 ? 8.5 : 5.5)
        ) {
          this.brakeRelQuietSec += dt * 0.7;
        } else {
          this.brakeRelQuietSec = Math.max(0, this.brakeRelQuietSec - dt * 1.8);
          if (aFwd < -0.22 || aFwd > 0.32) {
            this.brakeReleaseTriggered = false;
          }
        }

        // Safety net if speed drifted slightly high while parked at the platform end
        if (
          remainingAfterStep <= 5 &&
          this.hadBrakingThisSeg &&
          !handJitterGated &&
          Math.abs(aFwd) < 0.14 &&
          zuptState.rawVibrationMedian < 0.088
        ) {
          this.endPlatformQuietSec += dt;
        } else {
          this.endPlatformQuietSec = Math.max(0, this.endPlatformQuietSec - dt * 1.5);
        }

        // HVAC-proof low-speed stop timer (underground C951/R151 air-con compressors
        // vibrate at ~0.080-0.092 m/s^2 even when completely parked at a platform!)
        if (
          !handJitterGated &&
          this.v < 0.35 &&
          aFwd > -0.18 &&
          aFwd < 0.24
        ) {
          this.lowSpeedStillSec += dt;
        } else {
          this.lowSpeedStillSec = Math.max(0, this.lowSpeedStillSec - dt * 2.0);
        }
      }

      const reachedPlatform = remainingAfterStep <= 0.5;
      const stoppedNow = useGyroGrav
        ? (this.v < 0.15 && aFwd > -0.18 && this.movingTimeThisSeg > 6.0) ||
          (zuptState.isStationary && this.movingTimeThisSeg > 6.0)
        : (this.v < 0.16 && this.movingTimeThisSeg > 4.0) ||
          (zuptState.isStationary && this.movingTimeThisSeg > 5.0);

      if (
        reachedPlatform &&
        ((this.v < 1.2 && (!useGyroGrav || aFwd > -0.18)) ||
          (!useGyroGrav && this.hadBrakingThisSeg) ||
          (useGyroGrav &&
            this.hadBrakingThisSeg &&
            (this.brakeRelQuietSec >= (this.brakeReleaseTriggered ? 0.35 : 1.4) ||
              this.endPlatformQuietSec >= 3.5)))
      ) {
        // Glided smoothly right onto the station platform centerline — dock cleanly!
        this.completeCurrentSegment();
      } else if (
        useGyroGrav &&
        this.brakeRelQuietSec >= 1.2 &&
        this.s >= seg.lengthM * 0.55
      ) {
        // Unmistakable sustained braking + friction-brake snap-off at station platform!
        this.completeCurrentSegment();
      } else if (stoppedNow) {
        const readyToSnapFarStop =
          remainingAfterStep <= 1.2 ||
          zuptState.quietDurationSec >= 1.35 ||
          (useGyroGrav && this.hadBrakingThisSeg && this.lowSpeedStillSec >= 1.5) ||
          remainingAfterStep > 220;

        const minSnapFrac = useGyroGrav ? 0.58 : 0.52;
        const minBrakeSnapFrac = useGyroGrav ? 0.45 : 0.38;
        if (
          readyToSnapFarStop &&
          (this.s >= seg.lengthM * minSnapFrac ||
            (this.hadBrakingThisSeg && this.s >= seg.lengthM * minBrakeSnapFrac))
        ) {
          this.completeCurrentSegment();
        } else if (!approachingStation) {
          // Mid-tunnel signal stop — hold position cleanly (re-launches via HOLDING gate!)
          this.v = 0;
          this.holdQuietSec = 0;
          this.launchImpulseSec = 0;
          this.pendingLaunchDv = 0;
          this.phase = 'HOLDING';
        }
      }
    }

    this.recordTelemetry(dt);
    return this.getSnapshot();
  }

  private resetSegmentMotionState(): void {
    this.hadBrakingThisSeg = false;
    this.sustainedBrakeSec = 0;
    this.continuousBrakeSec = 0;
    this.lastBrakeBurstSec = 0;
    this.timeSinceActiveBrakeSec = 999;
    this.endPlatformQuietSec = 0;
    this.lowSpeedStillSec = 0;
    this.brakeDecelEst = this.lastUsingGyroGravity ? 0.55 : 0.85;
    this.brakeReleaseTriggered = false;
    this.brakeRelQuietSec = 0;
    this.accelHistory.length = 0;
    this.lastAccelHistT = -999;
    this.movingTimeThisSeg = 0;
    this.curveHistory.length = 0;
    this.lastCurveSampleS = -999;
    this.cumTrainYawRad = 0;
    this.headingHistory.length = 0;
    this.lastHeadingSampleS = -999;
    this.pendingHeadingNudgeM = 0;
    this.curveSpeedTimerSec = 0;
  }

  private ensureSegmentRelYawCache(seg: CompiledSegment): void {
    if (this.cachedSegId === seg.id && this.cachedSegLen === seg.lengthM) return;
    const brgs = seg.bearingsDeg;
    const rel: number[] = new Array(brgs.length);
    rel[0] = 0;
    for (let i = 1; i < brgs.length; i++) {
      rel[i] = rel[i - 1] + wrapDegSigned(brgs[i] - brgs[i - 1]) * DEG2RAD;
    }
    this.cachedSegId = seg.id;
    this.cachedSegLen = seg.lengthM;
    this.cachedRelYawRad = rel;
  }

  private sampleSegmentRelYaw(seg: CompiledSegment, s: number): number {
    this.ensureSegmentRelYawCache(seg);
    const cum = seg.cumDistM;
    const rel = this.cachedRelYawRad;
    if (rel.length === 0) return 0;
    const clamped = Math.max(0, Math.min(seg.lengthM, s));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= clamped) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo];
    const f = span > 1e-6 ? (clamped - cum[lo]) / span : 0;
    return rel[lo] + f * (rel[hi] - rel[lo]);
  }

  /**
   * Matches cumulative unwrapped gyroscope yaw (`deltaYaw(s)`) against the known
   * segment bearing profile across [-495 m, +495 m] (with a bounded +-10 deg
   * nuisance yaw offset for minor wrist shifts). Immune to speed scaling errors
   * and hand tremor!
   */
  private updateHeadingMatching(seg: CompiledSegment): void {
    if (this.s - this.lastHeadingSampleS < 25) return;
    this.headingHistory.push({ s: this.s, cumYawRightRad: this.cumTrainYawRad });
    this.lastHeadingSampleS = this.s;
    while (this.headingHistory.length > 40) {
      this.headingHistory.shift();
    }

    if (this.headingHistory.length < 5) return;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const h of this.headingHistory) {
      if (h.cumYawRightRad < minY) minY = h.cumYawRightRad;
      if (h.cumYawRightRad > maxY) maxY = h.cumYawRightRad;
    }
    // Skip straight segments (require at least 8 deg cumulative curve sweep)
    if (maxY - minY < 8 * DEG2RAD) return;

    let bestOffset = 0;
    let bestCost = Infinity;
    let zeroCost = Infinity;
    const priorSigma = 420;
    const yawSigma = 7.0 * DEG2RAD;
    const biasSigma = 9.0 * DEG2RAD;
    const maxBias = 10.0 * DEG2RAD;
    const minValid = Math.max(4, Math.floor(this.headingHistory.length * 0.5));

    // Step 15 m from -495 to +495 so offset === 0 is always evaluated cleanly!
    for (let offset = -495; offset <= 495; offset += 15) {
      let sumDiff = 0;
      let valid = 0;
      for (const h of this.headingHistory) {
        const ts = h.s + offset;
        if (ts < 0 || ts > seg.lengthM) continue;
        sumDiff += h.cumYawRightRad - this.sampleSegmentRelYaw(seg, ts);
        valid++;
      }
      if (valid < minValid) continue;

      const biasY = Math.max(-maxBias, Math.min(maxBias, sumDiff / valid));
      let cost =
        (offset * offset) / (2 * priorSigma * priorSigma) +
        (biasY * biasY) / (2 * biasSigma * biasSigma);
      let errSq = 0;
      for (const h of this.headingHistory) {
        const ts = h.s + offset;
        if (ts < 0 || ts > seg.lengthM) continue;
        const d = h.cumYawRightRad - biasY - this.sampleSegmentRelYaw(seg, ts);
        errSq += d * d;
      }
      cost += (errSq / (2 * yawSigma * yawSigma)) * 0.45;

      if (offset === 0) zeroCost = cost;
      if (cost < bestCost) {
        bestCost = cost;
        bestOffset = offset;
      }
    }

    if (
      Number.isFinite(zeroCost) &&
      zeroCost - bestCost > 1.8 &&
      Math.abs(bestOffset) >= 25
    ) {
      const targetNudge =
        bestOffset > 0
          ? Math.min(75, bestOffset * 0.32)
          : Math.max(-60, bestOffset * 0.28);
      this.pendingHeadingNudgeM = Math.max(
        -90,
        Math.min(110, targetNudge)
      );
      this.lastCurveCorrectionM = bestOffset;
      this.curveLockHoldSec = 2.5;
    }
  }

  /**
   * Matches measured tunnel curvature kappa_meas = yaw_right / v over the past
   * ~130 m against the known spline curvature profile kappa(s) within +-140 m.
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

    const maxMeasured = this.curveHistory.reduce(
      (m, obs) => Math.max(m, Math.abs(obs.measuredKappa)),
      0
    );
    if (maxMeasured < 0.0012) return;

    let bestOffset = 0;
    let bestCost = Infinity;
    let zeroCost = Infinity;
    const priorSigma = 110;
    const kappaSigma = 0.0016;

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
    this.yawSlowLpf = 0;
    this.latSlowLpf = 0;
    this.launchImpulseSec = 0;
    this.omniLaunchSec = 0;
    this.pendingLaunchDv = 0;
    this.holdQuietSec = 0;
    this.postArrivalCooldownSec = this.lastUsingGyroGravity ? 3.0 : 1.6;
    this.biasDelayBuf.length = 0;
    this.resetSegmentMotionState();
    this.orientation.requestFastSettle(2.5);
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
