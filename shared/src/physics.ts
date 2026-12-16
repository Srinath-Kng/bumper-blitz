import {
  DRIFT_BOOST_DURATION_TIER1,
  DRIFT_BOOST_DURATION_TIER2,
  DRIFT_BOOST_MULTIPLIER,
  DRIFT_CHARGE_TIME_TIER1,
  DRIFT_CHARGE_TIME_TIER2,
  GRAVITY,
  KART_RADIUS,
} from './constants';
import { DEFAULT_CHARACTER_ID } from './characters';
import { getFloorHeightAt, resolveArenaCollisions } from './mapData';
import { ArenaMap, KartState, KartStats, PlayerInput } from './types';

/**
 * Creates a fresh KartState placed at the given spawn coordinates.
 */
export function createKartState(
  id: string,
  x: number,
  y: number,
  z: number,
  yaw: number,
  stats: KartStats,
  characterId = DEFAULT_CHARACTER_ID
): KartState {
  return {
    id,
    x,
    y,
    z,
    yaw,
    speed: 0,
    vx: 0,
    vz: 0,
    vy: 0,
    grounded: true,
    driftDir: 0,
    driftCharge: 0,
    boostTimer: 0,
    boostMultiplier: 1,
    steerVisual: 0,
    wheelSpin: 0,
    health: stats.maxHealth,
    maxHealth: stats.maxHealth,
    shield: 0,
    spawnProtection: 0,
    alive: true,
    respawnTimer: 0,
    equippedWeapon: null,
    weaponAmmo: 0,
    kills: 0,
    deaths: 0,
    characterId,
    abilityCooldown: 0,
    invisibleTimer: 0,
    slowTimer: 0,
    overchargeTimer: 0,
    underdogTier: 0,
    reversedControlsTimer: 0,
    mindGamesImmuneTimer: 0,
    dodgeTimer: 0,
    styleStacks: 0,
    styleTimer: 0,
    slipTimer: 0,
    stunTimer: 0,
    forgiveUpgradeTimer: 0,
    markedTimer: 0,
    invincibleTimer: 0,
    spikeyTimer: 0,
    frozenTimer: 0,
  };
}

/**
 * Advances a single kart by `dt` seconds using smooth arcade tire-grip & drift physics.
 * Pure & deterministic so client prediction and server authority stay aligned.
 *
 * Coordinate convention:
 * - Y is up.
 * - yaw = 0 faces -Z (forward vector = (-sin(yaw), 0, -cos(yaw))).
 * - steer > 0 turns left (counter-clockwise around +Y).
 */
export function stepKartPhysics(
  kart: KartState,
  input: PlayerInput,
  dt: number,
  stats: KartStats,
  map: ArenaMap
): KartState {
  const next: KartState = { ...kart };

  // Tick timers
  if (next.boostTimer > 0) {
    next.boostTimer = Math.max(0, next.boostTimer - dt);
    if (next.boostTimer === 0) {
      next.boostMultiplier = 1;
    }
  }
  if (next.spawnProtection > 0) {
    next.spawnProtection = Math.max(0, next.spawnProtection - dt);
  }
  if (next.abilityCooldown > 0) {
    next.abilityCooldown = Math.max(0, next.abilityCooldown - dt);
  }
  if (next.invisibleTimer > 0) {
    next.invisibleTimer = Math.max(0, next.invisibleTimer - dt);
  }
  if (next.slowTimer > 0) {
    next.slowTimer = Math.max(0, next.slowTimer - dt);
  }
  if (next.overchargeTimer > 0) {
    next.overchargeTimer = Math.max(0, next.overchargeTimer - dt);
  }
  if (next.reversedControlsTimer > 0) {
    next.reversedControlsTimer = Math.max(0, next.reversedControlsTimer - dt);
  }
  if (next.mindGamesImmuneTimer > 0) {
    next.mindGamesImmuneTimer = Math.max(0, next.mindGamesImmuneTimer - dt);
  }
  if (next.dodgeTimer > 0) {
    next.dodgeTimer = Math.max(0, next.dodgeTimer - dt);
  }
  if (next.styleTimer > 0) {
    next.styleTimer = Math.max(0, next.styleTimer - dt);
    if (next.styleTimer === 0) {
      next.styleStacks = 0;
    }
  }
  if (next.slipTimer > 0) {
    next.slipTimer = Math.max(0, next.slipTimer - dt);
  }
  if (next.stunTimer > 0) {
    next.stunTimer = Math.max(0, next.stunTimer - dt);
  }
  if (next.forgiveUpgradeTimer > 0) {
    next.forgiveUpgradeTimer = Math.max(0, next.forgiveUpgradeTimer - dt);
  }
  if (next.markedTimer > 0) {
    next.markedTimer = Math.max(0, next.markedTimer - dt);
  }
  if (next.invincibleTimer > 0) {
    next.invincibleTimer = Math.max(0, next.invincibleTimer - dt);
  }
  if (next.spikeyTimer > 0) {
    next.spikeyTimer = Math.max(0, next.spikeyTimer - dt);
  }
  if (next.frozenTimer > 0) {
    next.frozenTimer = Math.max(0, next.frozenTimer - dt);
  }

  const locked = next.stunTimer > 0 || next.frozenTimer > 0;
  const throttle = locked ? 0 : Math.max(-1, Math.min(1, input.throttle));
  const rawSteer = Math.max(-1, Math.min(1, input.steer));
  const steerInput =
    locked || next.slipTimer > 0
      ? 0
      : next.reversedControlsTimer > 0
        ? -rawSteer
        : rawSteer;

  // Sakthi Cool Head passive: 25% less slow penalty
  const slowFactor = next.slowTimer > 0 ? (next.characterId === 'sakthi' ? 0.6625 : 0.55) : 1.0;
  const underdogSpeed = next.underdogTier === 2 ? 1.2 : next.underdogTier === 1 ? 1.1 : 1.0;
  const styleSpeed = next.characterId === 'ilakiya' ? 1 + next.styleStacks * 0.05 : 1.0;
  const invBoost = next.invincibleTimer > 0 ? Math.max(next.boostMultiplier, 1.28) : next.boostMultiplier;
  const effectiveMaxSpeed = stats.maxSpeed * invBoost * slowFactor * underdogSpeed * styleSpeed;
  const maxReverseSpeed = stats.maxSpeed * 0.45 * slowFactor * underdogSpeed * styleSpeed;

  // Heading basis vectors
  const fx = -Math.sin(next.yaw);
  const fz = -Math.cos(next.yaw);
  const rx = Math.cos(next.yaw);
  const rz = -Math.sin(next.yaw);

  // Decompose world horizontal velocity into forward + lateral slip components
  let forwardSpeed = next.vx * fx + next.vz * fz;
  let lateralSpeed = next.vx * rx + next.vz * rz;

  // Drift handling: initiate when holding Shift while moving forward & steering
  const wantsDrift = input.drift && next.grounded && forwardSpeed > stats.maxSpeed * 0.3;
  if (wantsDrift) {
    if (next.driftDir === 0 && Math.abs(steerInput) > 0.15) {
      next.driftDir = steerInput > 0 ? 1 : -1;
    }
    if (next.driftDir !== 0) {
      next.driftCharge += dt;
    }
  } else if (next.driftDir !== 0) {
    // Released drift: grant mini-turbo if charged enough
    const isViper = next.characterId === 'viper';
    const charged = next.driftCharge >= DRIFT_CHARGE_TIME_TIER1;
    if (next.driftCharge >= DRIFT_CHARGE_TIME_TIER2) {
      next.boostTimer = Math.max(next.boostTimer, DRIFT_BOOST_DURATION_TIER2 + (isViper ? 0.35 : 0));
      next.boostMultiplier = Math.max(next.boostMultiplier, DRIFT_BOOST_MULTIPLIER * 1.08);
      if (isViper && next.abilityCooldown === 0) {
        next.shield = Math.min(100, next.shield + 15);
        next.abilityCooldown = 4;
      }
    } else if (charged) {
      next.boostTimer = Math.max(next.boostTimer, DRIFT_BOOST_DURATION_TIER1 + (isViper ? 0.25 : 0));
      next.boostMultiplier = Math.max(next.boostMultiplier, DRIFT_BOOST_MULTIPLIER);
    }
    if (charged && next.characterId === 'ilakiya') {
      next.styleStacks = Math.min(3, next.styleStacks + 1);
      next.styleTimer = 4.0;
    }
    next.driftDir = 0;
    next.driftCharge = 0;
  }

  // Forward acceleration, braking & rolling friction
  if (throttle > 0) {
    const accelFactor = next.boostTimer > 0 ? 1.55 : 1.0;
    if (forwardSpeed < effectiveMaxSpeed) {
      forwardSpeed = Math.min(
        effectiveMaxSpeed,
        forwardSpeed + throttle * stats.acceleration * accelFactor * dt
      );
    }
  } else if (throttle < 0) {
    if (forwardSpeed > 1.0) {
      forwardSpeed += throttle * stats.acceleration * 1.7 * dt;
    } else {
      forwardSpeed += throttle * stats.acceleration * 0.75 * dt;
    }
  } else {
    const drag = next.grounded ? 14 : 3.5;
    if (Math.abs(forwardSpeed) <= drag * dt) {
      forwardSpeed = 0;
    } else {
      forwardSpeed -= Math.sign(forwardSpeed) * drag * dt;
    }
  }

  // Bleed excess speed smoothly after a boost ends
  if (forwardSpeed > effectiveMaxSpeed) {
    forwardSpeed = Math.max(effectiveMaxSpeed, forwardSpeed - 22 * dt);
  }
  if (forwardSpeed < -maxReverseSpeed) {
    forwardSpeed = -maxReverseSpeed;
  }

  // Steering: gentle low-speed turn authority + smooth drift arc with counter-steer
  const speedRatio =
    Math.abs(forwardSpeed) < 0.3
      ? 0
      : 0.38 + 0.62 * Math.min(1, Math.abs(forwardSpeed) / (stats.maxSpeed * 0.45));
  const reverseSign = forwardSpeed >= -0.05 ? 1 : -1;
  let turnRate = steerInput * stats.handling * speedRatio * reverseSign;

  if (next.driftDir !== 0) {
    // Balanced drift curve: inner lean + counter-steer modulation, never spins out
    const driftBias = next.driftDir * 0.52 + steerInput * 0.68;
    turnRate = driftBias * stats.handling;
  }

  if (next.stunTimer > 0) {
    // Visual spin-out while stunned
    next.yaw += 8.0 * dt;
  } else {
    next.yaw += turnRate * dt;
  }
  next.steerVisual += (steerInput - next.steerVisual) * Math.min(1, dt * 12);
  next.wheelSpin += forwardSpeed * dt * 1.5;

  // Recompute heading basis after yaw update and apply tire lateral grip
  const nfx = -Math.sin(next.yaw);
  const nfz = -Math.cos(next.yaw);
  const nrx = Math.cos(next.yaw);
  const nrz = -Math.sin(next.yaw);

  const grip = next.grounded ? (next.driftDir !== 0 ? 3.5 : 11.5) : 1.2;
  lateralSpeed *= Math.exp(-grip * dt);

  // Subtle outward kick when initiating a drift
  if (next.driftDir !== 0) {
    lateralSpeed += -next.driftDir * Math.abs(forwardSpeed) * 0.45 * dt;
  }

  next.vx = nfx * forwardSpeed + nrx * lateralSpeed;
  next.vz = nfz * forwardSpeed + nrz * lateralSpeed;
  next.speed = forwardSpeed;

  const prevX = next.x;
  const prevZ = next.z;
  const prevFloorY = getFloorHeightAt(map, prevX, prevZ, next.y);

  const proposedX = next.x + next.vx * dt;
  const proposedZ = next.z + next.vz * dt;

  // Resolve horizontal collisions against walls/obstacles/bounds
  const resolved = resolveArenaCollisions(map, proposedX, next.y, proposedZ, KART_RADIUS);
  next.x = resolved.x;
  next.z = resolved.z;

  if (resolved.hitBumperId) {
    // Pinball bumper energetic bounce!
    next.vx = resolved.bumperNx * 22;
    next.vz = resolved.bumperNz * 22;
    next.speed = Math.max(12, Math.abs(forwardSpeed));
  } else if (resolved.hitWall) {
    // Dampen only into-wall velocity slightly so wall scraping feels smooth
    next.vx *= 0.85;
    next.vz *= 0.85;
    next.speed *= 0.88;
  }

  // Interactive Boost Pads
  for (const bp of map.boostPads) {
    if (Math.abs(next.y - bp.y) > 1.5) continue;
    const dx = next.x - bp.x;
    const dz = next.z - bp.z;
    if (dx * dx + dz * dz <= bp.radius * bp.radius) {
      next.boostTimer = Math.max(next.boostTimer, 1.4);
      next.boostMultiplier = Math.max(next.boostMultiplier, 1.42);
      break;
    }
  }

  // Interactive Jump Pads
  for (const jp of map.jumpPads) {
    if (Math.abs(next.y - jp.y) > 1.6) continue;
    const dx = next.x - jp.x;
    const dz = next.z - jp.z;
    if (dx * dx + dz * dz <= jp.radius * jp.radius && next.vy <= 2) {
      next.grounded = false;
      next.vy = jp.launchVy;
      next.y = Math.max(next.y, jp.y + 0.25);
      break;
    }
  }

  // Vertical / ramp physics
  const floorY = getFloorHeightAt(map, next.x, next.z, next.y);

  if (next.grounded) {
    const slopeDelta = floorY - prevFloorY;
    if (floorY < next.y - 0.45 && Math.abs(forwardSpeed) > 10) {
      next.grounded = false;
      next.vy = Math.max(3.2, Math.min(8.5, Math.abs(forwardSpeed) * 0.24));
    } else if (floorY <= next.y + 0.65 && slopeDelta >= -0.5) {
      next.y = floorY;
      next.vy = 0;
    } else {
      next.grounded = false;
    }
  }

  if (!next.grounded) {
    next.vy -= GRAVITY * dt;
    next.y += next.vy * dt;
    const landFloor = getFloorHeightAt(map, next.x, next.z, next.y);
    if (next.y <= landFloor) {
      next.y = landFloor;
      next.vy = 0;
      next.grounded = true;
    }
  }

  return next;
}

/**
 * Client-side predicted kart-vs-kart bumper collision so local kart physically
 * separates and bounces off nearby opponent karts instead of passing through them.
 */
export function resolveKartVsKartsClient(
  kart: KartState,
  others: readonly KartState[],
  map: ArenaMap
): KartState {
  if (!kart.alive) return kart;
  const out = { ...kart };
  const minDist = KART_RADIUS * 2;

  for (const other of others) {
    if (!other.alive || other.id === out.id) continue;
    if (Math.abs(out.y - other.y) > 1.8) continue;

    const dx = other.x - out.x;
    const dz = other.z - out.z;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) continue;

    const dist = distSq > 0.0001 ? Math.sqrt(distSq) : 0.001;
    const nx = distSq > 0.0001 ? dx / dist : 1;
    const nz = distSq > 0.0001 ? dz / dist : 0;
    const push = minDist - dist;

    out.x -= nx * push;
    out.z -= nz * push;

    const vn = (other.vx - out.vx) * nx + (other.vz - out.vz) * nz;
    if (vn < 0) {
      const restitution = 0.4;
      const impulse = -(1 + restitution) * vn * 0.55;
      out.vx -= nx * impulse;
      out.vz -= nz * impulse;
      const fx = -Math.sin(out.yaw);
      const fz = -Math.cos(out.yaw);
      out.speed = out.vx * fx + out.vz * fz;
    }

    const arenaRes = resolveArenaCollisions(map, out.x, out.y, out.z, KART_RADIUS);
    out.x = arenaRes.x;
    out.z = arenaRes.z;
  }

  return out;
}
