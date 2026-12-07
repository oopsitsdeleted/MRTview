import type { DeviceSensorStatus, ImuSample } from './types';

interface DeviceMotionEventiOS extends DeviceMotionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

const DEG2RAD = Math.PI / 180;

/**
 * Firefox for Android (Gecko) has a long-standing sensor mapping quirk
 * (Mozilla Bug 1495479) where Android `TYPE_GYROSCOPE` `(x, y, z)` axes are
 * placed directly into `rotationRate.{alpha, beta, gamma}` instead of the W3C
 * spec `{beta: X, gamma: Y, alpha: Z}`.
 */
export function isFirefoxAndroidUserAgent(userAgent?: string): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /Android/i.test(ua) && /Gecko\//i.test(ua) && /Firefox\//i.test(ua);
}

/**
 * Normalizes `DeviceMotionEvent.rotationRate` (deg/s) into right-handed device
 * body angular velocity `{ gx, gy, gz }` (rad/s: X=pitch, Y=roll, Z=yaw).
 *
 * OrientationProcessor additionally verifies the axis permutation online
 * against `d(gravity)/dt = -omega x gravity` so future browser fixes or other
 * quirky mobile engines self-correct automatically within ~0.3 s.
 */
export function normalizeDeviceMotionRotationRate(
  rot: DeviceMotionEventRotationRate | null | undefined,
  userAgent?: string
): { gx: number; gy: number; gz: number; hasGyro: boolean } {
  const hasGyro =
    rot !== null &&
    rot !== undefined &&
    typeof rot.alpha === 'number' &&
    Number.isFinite(rot.alpha);

  if (!hasGyro || !rot) {
    return { gx: 0, gy: 0, gz: 0, hasGyro: false };
  }

  const alpha = typeof rot.alpha === 'number' && Number.isFinite(rot.alpha) ? rot.alpha : 0;
  const beta = typeof rot.beta === 'number' && Number.isFinite(rot.beta) ? rot.beta : 0;
  const gamma = typeof rot.gamma === 'number' && Number.isFinite(rot.gamma) ? rot.gamma : 0;

  if (isFirefoxAndroidUserAgent(userAgent)) {
    return {
      gx: alpha * DEG2RAD,
      gy: beta * DEG2RAD,
      gz: gamma * DEG2RAD,
      hasGyro: true,
    };
  }

  // W3C DeviceMotionEvent.rotationRate: alpha = Z (yaw), beta = X (pitch), gamma = Y (roll)
  return {
    gx: beta * DEG2RAD,
    gy: gamma * DEG2RAD,
    gz: alpha * DEG2RAD,
    hasGyro: true,
  };
}

/**
 * Manages live mobile browser IMU sensors (DeviceMotionEvent + DeviceOrientationEvent)
 * with iOS 13+ permission handling, Android Chrome support, and Screen Wake Lock.
 */
export class LiveDeviceSensorManager {
  private onSample: (sample: ImuSample) => void;
  private onStatusChange: (status: DeviceSensorStatus) => void;

  private active = false;
  private betaDeg = 0;
  private gammaDeg = 0;
  private hasLinearAccel = false;
  private hasGyro = false;
  private sampleCount = 0;
  private rateWindowStart = 0;
  private sampleRateHz = 0;
  private permissionState: DeviceSensorStatus['permissionState'] = 'unknown';
  private errorMessage: string | null = null;
  private wakeLock: WakeLockSentinel | null = null;

  constructor(
    onSample: (sample: ImuSample) => void,
    onStatusChange: (status: DeviceSensorStatus) => void
  ) {
    this.onSample = onSample;
    this.onStatusChange = onStatusChange;
  }

  getStatus(): DeviceSensorStatus {
    const supported =
      typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
    const isSecureContext =
      typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;

    return {
      supported,
      isSecureContext,
      permissionState: this.permissionState,
      active: this.active,
      sampleRateHz: this.sampleRateHz,
      hasLinearAccel: this.hasLinearAccel,
      hasGyro: this.hasGyro,
      wakeLockActive: this.wakeLock !== null,
      errorMessage: this.errorMessage,
    };
  }

  /**
   * Must be called inside a user click/tap handler on iOS Safari 13+.
   */
  async start(): Promise<boolean> {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      this.errorMessage = 'DeviceMotion API is not supported on this browser.';
      this.emitStatus();
      return false;
    }

    if (!window.isSecureContext) {
      this.errorMessage =
        'Phone sensors require HTTPS. Run `npm run dev:https` or open over HTTPS.';
      this.emitStatus();
      return false;
    }

    try {
      const dm = DeviceMotionEvent as unknown as DeviceMotionEventiOS;
      const doEvt = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;

      if (typeof dm.requestPermission === 'function') {
        const res = await dm.requestPermission();
        if (res !== 'granted') {
          this.permissionState = 'denied';
          this.errorMessage = 'Motion sensor permission was denied.';
          this.emitStatus();
          return false;
        }
      }

      if (typeof doEvt.requestPermission === 'function') {
        const res = await doEvt.requestPermission();
        if (res !== 'granted') {
          this.permissionState = 'denied';
          this.errorMessage = 'Orientation sensor permission was denied.';
          this.emitStatus();
          return false;
        }
      }

      this.permissionState = 'granted';
      this.errorMessage = null;
      this.attachListeners();
      await this.requestWakeLock();
      this.emitStatus();
      return true;
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Unable to start motion sensors.';
      this.emitStatus();
      return false;
    }
  }

  stop(): void {
    if (!this.active) return;
    window.removeEventListener('devicemotion', this.handleMotion);
    window.removeEventListener('deviceorientation', this.handleOrientation);
    this.active = false;
    this.sampleRateHz = 0;
    this.releaseWakeLock();
    this.emitStatus();
  }

  private attachListeners(): void {
    if (this.active) return;
    this.active = true;
    this.sampleCount = 0;
    this.rateWindowStart = performance.now();
    window.addEventListener('devicemotion', this.handleMotion);
    window.addEventListener('deviceorientation', this.handleOrientation);
  }

  private readonly handleOrientation = (evt: DeviceOrientationEvent): void => {
    if (typeof evt.beta === 'number') this.betaDeg = evt.beta;
    if (typeof evt.gamma === 'number') this.gammaDeg = evt.gamma;
  };

  private readonly handleMotion = (evt: DeviceMotionEvent): void => {
    const now = performance.now();
    this.sampleCount++;
    if (now - this.rateWindowStart >= 1000) {
      this.sampleRateHz = Math.round(
        (this.sampleCount * 1000) / (now - this.rateWindowStart)
      );
      this.sampleCount = 0;
      this.rateWindowStart = now;
      this.emitStatus();
    }

    const lin = evt.acceleration;
    const raw = evt.accelerationIncludingGravity;
    const rot = evt.rotationRate;

    const hasLin =
      lin !== null &&
      lin !== undefined &&
      typeof lin.x === 'number' &&
      typeof lin.y === 'number' &&
      typeof lin.z === 'number';
    this.hasLinearAccel = hasLin;

    const normRot = normalizeDeviceMotionRotationRate(rot);
    this.hasGyro = normRot.hasGyro;

    const sample: ImuSample = {
      timestampMs: now,
      ax: hasLin ? (lin.x ?? 0) : Number.NaN,
      ay: hasLin ? (lin.y ?? 0) : Number.NaN,
      az: hasLin ? (lin.z ?? 0) : Number.NaN,
      gx: normRot.gx,
      gy: normRot.gy,
      gz: normRot.gz,
      betaDeg: this.betaDeg,
      gammaDeg: this.gammaDeg,
      rawAx: raw?.x ?? undefined,
      rawAy: raw?.y ?? undefined,
      rawAz: raw?.z ?? undefined,
    };

    this.onSample(sample);
  };

  private async requestWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator && navigator.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => {
          this.wakeLock = null;
          this.emitStatus();
        });
      }
    } catch {
      // Wake lock optional; ignore if disallowed
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }

  private emitStatus(): void {
    this.onStatusChange(this.getStatus());
  }
}
