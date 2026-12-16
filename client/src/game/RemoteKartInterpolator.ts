import {
  ARENA_MAP,
  KART_RADIUS,
  KartState,
  resolveArenaCollisions,
  WorldKartSnapshot,
} from '@bumper-blitz/shared';

interface TimedKartSnapshot {
  timeMs: number;
  state: WorldKartSnapshot;
}

const INTERPOLATION_DELAY_MS = 70;
const MAX_EXTRAPOLATE_SEC = 0.12;

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Buffers authoritative snapshots for remote karts and interpolates
 * smoothly at render framerate (~70 ms behind server time) with capped
 * dead-reckoning extrapolation so slight packet jitter never freezes karts.
 */
export class RemoteKartInterpolator {
  private readonly buffers = new Map<string, TimedKartSnapshot[]>();
  private serverOffsetMs = 0;
  private hasOffset = false;

  public pushSnapshot(serverTime: number, karts: WorldKartSnapshot[], localId: string | null): void {
    const now = performance.now();
    const sampleOffset = now - serverTime;
    if (!this.hasOffset) {
      this.serverOffsetMs = sampleOffset;
      this.hasOffset = true;
    } else {
      // Track lowest/fastest RTT cleanly; resist upward latency spikes
      const alpha = sampleOffset < this.serverOffsetMs ? 0.25 : 0.08;
      this.serverOffsetMs = this.serverOffsetMs * (1 - alpha) + sampleOffset * alpha;
    }

    const activeIds = new Set<string>();
    for (const k of karts) {
      if (k.id === localId) continue;
      activeIds.add(k.id);

      let list = this.buffers.get(k.id);
      if (!list) {
        list = [];
        this.buffers.set(k.id, list);
      }
      if (list.length === 0 || serverTime > list[list.length - 1].timeMs) {
        list.push({ timeMs: serverTime, state: k });
        if (list.length > 20) {
          list.shift();
        }
      }
    }

    for (const existingId of this.buffers.keys()) {
      if (!activeIds.has(existingId)) {
        this.buffers.delete(existingId);
      }
    }
  }

  public sampleAll(): WorldKartSnapshot[] {
    if (!this.hasOffset) return [];
    const renderServerTime = performance.now() - this.serverOffsetMs - INTERPOLATION_DELAY_MS;
    const result: WorldKartSnapshot[] = [];

    for (const list of this.buffers.values()) {
      if (list.length === 0) continue;
      if (list.length === 1 || renderServerTime <= list[0].timeMs) {
        result.push(list[0].state);
        continue;
      }

      const last = list[list.length - 1];
      if (renderServerTime >= last.timeMs) {
        const extrapSec = Math.min(MAX_EXTRAPOLATE_SEC, (renderServerTime - last.timeMs) / 1000);
        if (extrapSec > 0.002 && last.state.alive) {
          const nextX = last.state.x + last.state.vx * extrapSec;
          const nextZ = last.state.z + last.state.vz * extrapSec;
          const clamped = resolveArenaCollisions(ARENA_MAP, nextX, last.state.y, nextZ, KART_RADIUS);
          result.push({
            ...last.state,
            x: clamped.x,
            z: clamped.z,
          });
        } else {
          result.push(last.state);
        }
        continue;
      }

      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i];
        const b = list[i + 1];
        if (renderServerTime >= a.timeMs && renderServerTime <= b.timeMs) {
          const span = Math.max(1, b.timeMs - a.timeMs);
          const t = (renderServerTime - a.timeMs) / span;
          result.push(this.interpolateKart(a.state, b.state, t));
          break;
        }
      }
    }

    return result;
  }

  private interpolateKart(a: WorldKartSnapshot, b: WorldKartSnapshot, t: number): WorldKartSnapshot {
    const lerped: KartState = {
      ...b,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      yaw: lerpAngle(a.yaw, b.yaw, t),
      speed: a.speed + (b.speed - a.speed) * t,
      steerVisual: a.steerVisual + (b.steerVisual - a.steerVisual) * t,
      wheelSpin: a.wheelSpin + (b.wheelSpin - a.wheelSpin) * t,
    };
    return {
      ...b,
      ...lerped,
    };
  }

  public clear(): void {
    this.buffers.clear();
    this.hasOffset = false;
  }
}
