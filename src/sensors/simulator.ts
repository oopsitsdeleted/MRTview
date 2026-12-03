import { sampleCompiledSegment } from '../track/spline';
import type { ActiveRoute } from '../track/types';
import type { ImuSample, SimulatorConfig } from './types';

const DEG2RAD = Math.PI / 180;

export interface GroundTruthState {
  segmentIndex: number;
  s: number;
  v: number;
  a: number;
  isDwelling: boolean;
  dwellRemainingSec: number;
  completed: boolean;
}

/**
 * Seeded deterministic PRNG (Mulberry32) so tests & simulator runs are repeatable
 * while still generating realistic Gaussian MEMS noise.
 */
function createRng(seed = 1337) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Physics-accurate virtual Singapore MRT train + phone IMU generator.
 *
 * Simulates an automated CBTC train gliding along any real Singapore MRT route
 * (with jerk-limited S-curve traction, curve speed limits, braking, station
 * dwells) and projects true longitudinal + centripetal acceleration, gyro yaw,
 * MEMS bias, rail rumble, and optional hand shakes into a tilted & rotated
 * passenger smartphone frame!
 */
export class VirtualMrtSimulator {
  private route: ActiveRoute;
  private config: SimulatorConfig;
  private rng: () => number;

  private simTimeMs = 0;
  private segmentIndex = 0;
  private s = 0;
  private v = 0;
  private a = 0;
  private isDwelling = true;
  private dwellRemainingSec = 1.6;
  private inStationBraking = false;
  private completed = false;
  private rumblePhase = 0;

  constructor(route: ActiveRoute, config?: Partial<SimulatorConfig>, seed = 2026) {
    this.route = route;
    this.rng = createRng(seed);
    this.config = {
      timeScale: 1,
      phoneYawOffsetDeg: 68, // Default: passenger holding phone angled/sideways!
      phoneTiltDeg: 38,
      accelNoiseStd: 0.045,
      accelBiasMps2: 0.035,
      gyroNoiseStd: 0.008,
      dwellSeconds: 4.5,
      handShakeBurstRemainingSec: 0,
      ...config,
    };
  }

  setRoute(route: ActiveRoute): void {
    this.route = route;
    this.reset();
  }

  updateConfig(patch: Partial<SimulatorConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  getConfig(): SimulatorConfig {
    return { ...this.config };
  }

  triggerHandShake(durationSec = 2.0): void {
    this.config.handShakeBurstRemainingSec = durationSec;
  }

  skipDwell(): void {
    if (this.isDwelling) {
      this.dwellRemainingSec = 0;
    }
  }

  /** Teleport the simulated train cleanly to any station/segment index on the active route */
  jumpToSegment(segmentIndex: number, dwellSec = 1.0): void {
    const safeIdx = Math.max(
      0,
      Math.min(this.route.segments.length - 1, segmentIndex)
    );
    this.segmentIndex = safeIdx;
    this.s = 0;
    this.v = 0;
    this.a = 0;
    this.isDwelling = dwellSec > 0;
    this.dwellRemainingSec = Math.max(0, dwellSec);
    this.inStationBraking = false;
    this.completed = false;
    this.config.handShakeBurstRemainingSec = 0;
  }

  reset(initialDwellSec = 1.6): void {
    this.simTimeMs = 0;
    this.segmentIndex = 0;
    this.s = 0;
    this.v = 0;
    this.a = 0;
    this.isDwelling = true;
    this.dwellRemainingSec = initialDwellSec;
    this.inStationBraking = false;
    this.completed = false;
    this.rumblePhase = 0;
    this.config.handShakeBurstRemainingSec = 0;
  }

  getGroundTruth(): GroundTruthState {
    return {
      segmentIndex: this.segmentIndex,
      s: this.s,
      v: this.v,
      a: this.a,
      isDwelling: this.isDwelling,
      dwellRemainingSec: this.dwellRemainingSec,
      completed: this.completed,
    };
  }

  /** Advance physics by `dt` seconds (typically 1/60s) and emit one synthetic ImuSample */
  step(dt = 1 / 60): ImuSample {
    this.simTimeMs += dt * 1000;
    const seg = this.route.segments[this.segmentIndex];

    let kappa = 0;
    if (!this.completed) {
      if (this.isDwelling) {
        this.v = 0;
        this.a = 0;
        this.dwellRemainingSec -= dt;
        if (this.dwellRemainingSec <= 0) {
          this.isDwelling = false;
          this.dwellRemainingSec = 0;
        }
      } else {
        const pose = sampleCompiledSegment(seg, this.s);
        kappa = pose.curvatureRadPerM;

        // Smooth segment cruise target (never causes sudden mid-tunnel panic braking!)
        const targetCruise = Math.min(
          pose.speedLimitMps,
          seg.lengthM < 750 ? 16.5 : 19.8
        );

        const distRemaining = Math.max(0, seg.lengthM - this.s);
        const nominalBrake = 0.85; // m/s^2 smooth CBTC station braking
        const brakingDist = (this.v * this.v) / (2 * nominalBrake);

        // Latch into closed-loop CBTC station braking profile once within braking envelope
        if (
          !this.inStationBraking &&
          this.v > 0.5 &&
          distRemaining <= brakingDist + this.v * 0.65 + 4
        ) {
          this.inStationBraking = true;
        }

        let targetAccel = 0;
        if (this.inStationBraking) {
          // Exact smooth CBTC platform-stopping speed profile v_ref(d) -> 0.00 m/s at d = 0.00 m:
          // Gently tapers deceleration from 0.85 -> 0.45 m/s^2 over final 12 m and finishes with
          // a silky low-speed creep onto the exact platform screen doors (never stops short!).
          const aCurve =
            distRemaining < 12 ? 0.45 + 0.4 * (distRemaining / 12) : nominalBrake;
          const vRef =
            distRemaining < 2.0
              ? Math.max(0.06, distRemaining * 0.72)
              : Math.sqrt(2 * aCurve * distRemaining);
          const ffDecel =
            distRemaining > 2.0
              ? -(this.v * this.v) / Math.max(2 * distRemaining, 0.5)
              : -0.35 * this.v;
          const fbAccel = (vRef - this.v) * 1.85;
          targetAccel = Math.max(-1.12, Math.min(0.45, ffDecel + fbAccel));
        } else if (this.v < targetCruise - 0.25) {
          targetAccel = Math.min(0.88, (targetCruise - this.v) * 0.75);
        } else if (this.v > targetCruise + 0.6) {
          // Gentle coasting slowdown only (max -0.25 m/s^2, never random hard braking!)
          targetAccel = -Math.min(0.25, (this.v - targetCruise) * 0.35);
        }

        // Jerk-limited S-curve smoothing (~0.75 m/s^3, crisp enough for accurate platform docking)
        const maxDa = (this.inStationBraking ? 0.95 : 0.65) * dt;
        const da = Math.max(-maxDa, Math.min(maxDa, targetAccel - this.a));
        this.a += da;

        this.v = Math.max(0, this.v + this.a * dt);
        this.s = Math.min(seg.lengthM, this.s + this.v * dt);

        // Exact arrival right at the station platform centerline (within 15 cm!)
        if (this.s >= seg.lengthM - 0.15) {
          this.v = 0;
          this.a = 0;
          this.inStationBraking = false;
          if (this.segmentIndex + 1 < this.route.segments.length) {
            this.segmentIndex += 1;
            this.s = 0;
            this.isDwelling = true;
            this.dwellRemainingSec = this.config.dwellSeconds;
          } else if (this.route.isLoop) {
            this.segmentIndex = 0;
            this.s = 0;
            this.isDwelling = true;
            this.dwellRemainingSec = this.config.dwellSeconds;
          } else {
            this.s = seg.lengthM;
            this.completed = true;
          }
        }
      }
    }

    // Physical accelerations in train horizontal frame:
    // Forward = longitudinal traction; Right = centripetal lateral acceleration (v^2 * kappa)
    const aLong = this.a;
    const aLatRight = this.v * this.v * kappa * 0.35; // Partial track cant/banking reduces felt lateral G

    // Speed-dependent rail-joint vibration (vanishes cleanly when docked!)
    this.rumblePhase += dt * (28 + this.v * 2.2);
    const rumbleAmp = this.v > 0.5 ? 0.04 + Math.min(0.14, this.v * 0.006) : 0.005;
    const rumbleFwd =
      rumbleAmp * Math.sin(this.rumblePhase) +
      rumbleAmp * 0.5 * Math.cos(this.rumblePhase * 1.73);
    const rumbleLat = rumbleAmp * 0.7 * Math.sin(this.rumblePhase * 1.31);

    // Rotate from train frame -> passenger's level phone horizontal frame
    // If phone faces phoneYawOffsetDeg clockwise from train forward, then train
    // forward vector in phone frame is (-sin(psi), cos(psi)).
    const psi = this.config.phoneYawOffsetDeg * DEG2RAD;
    const cPsi = Math.cos(psi);
    const sPsi = Math.sin(psi);

    let hx =
      -(aLong + rumbleFwd) * sPsi +
      (aLatRight + rumbleLat) * cPsi +
      this.config.accelBiasMps2 +
      gaussian(this.rng) * this.config.accelNoiseStd;
    let hy =
      (aLong + rumbleFwd) * cPsi +
      (aLatRight + rumbleLat) * sPsi +
      this.config.accelBiasMps2 * 0.6 +
      gaussian(this.rng) * this.config.accelNoiseStd;
    let hz = rumbleAmp * 0.8 * Math.sin(this.rumblePhase * 2.1) + gaussian(this.rng) * 0.03;

    // Optional simulated hand shake disturbance burst
    let extraGx = 0;
    let extraGy = 0;
    if (this.config.handShakeBurstRemainingSec > 0) {
      this.config.handShakeBurstRemainingSec = Math.max(
        0,
        this.config.handShakeBurstRemainingSec - dt
      );
      const t = this.simTimeMs / 1000;
      hx += Math.sin(t * 26) * 3.1;
      hy += Math.cos(t * 21) * 2.8;
      hz += Math.sin(t * 31) * 2.4;
      extraGx = Math.sin(t * 19) * 1.9;
      extraGy = Math.cos(t * 17) * 1.7;
    }

    // Transform level horizontal acceleration into tilted device frame via R_y(-gamma) * R_x(-beta)
    const beta = this.config.phoneTiltDeg * DEG2RAD;
    const gamma = 0;
    const cb = Math.cos(beta);
    const sb = Math.sin(beta);

    const ax = hx;
    const ay = hy * cb + hz * sb;
    const az = -hy * sb + hz * cb;

    // True vertical yaw rate: omegaUp = -v * kappa (CCW positive)
    const omegaUp = -this.v * kappa;
    const gx = extraGx + gaussian(this.rng) * this.config.gyroNoiseStd;
    const gy = omegaUp * sb + extraGy + gaussian(this.rng) * this.config.gyroNoiseStd;
    const gz = omegaUp * cb + gaussian(this.rng) * this.config.gyroNoiseStd;

    return {
      timestampMs: this.simTimeMs,
      ax,
      ay,
      az,
      gx,
      gy,
      gz,
      betaDeg: this.config.phoneTiltDeg,
      gammaDeg: gamma,
    };
  }
}
