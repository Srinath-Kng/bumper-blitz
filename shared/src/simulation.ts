import {
  CANNON_SPLASH_RADIUS,
  DEFAULT_KART_STATS,
  GRENUKE_SPLASH_RADIUS,
  KART_RADIUS,
  MATCH_DURATION_SECONDS,
  MINE_TRIGGER_RADIUS,
  MINE_TTL_SECONDS,
  MYSTERY_BOX_RESPAWN_SECONDS,
  NUKE_RADIUS,
  PICKUP_BOOST_DURATION,
  PICKUP_BOOST_MULTIPLIER,
  RESPAWN_DELAY_SECONDS,
  ROCKET_SPLASH_RADIUS,
  SHIELD_AMOUNT,
  SHOCKWAVE_RADIUS,
  SPAWN_PROTECTION_SECONDS,
  WEAPON_META,
} from './constants';
import { DEFAULT_CHARACTER_ID, getCharacterById } from './characters';
import { getFloorHeightAt, resolveArenaCollisions } from './mapData';
import { createKartState, stepKartPhysics } from './physics';
import {
  ArenaMap,
  BoulderSnapshot,
  CarePackageSnapshot,
  CombatEvent,
  DecoySnapshot,
  FakeBoxSnapshot,
  HazardSnapshot,
  HealPadState,
  KartState,
  KartStats,
  MineSnapshot,
  MysteryBoxState,
  PlayerInput,
  ProjectileSnapshot,
  TrapMarkerSnapshot,
  TurretSnapshot,
  WeaponType,
  WorldKartSnapshot,
  WorldStateSnapshot,
} from './types';

export interface SimParticipant {
  id: string;
  name: string;
  color: string;
  characterId: string;
  isBot: boolean;
  stats: KartStats;
  kart: KartState;
  lastAckSeq: number;
  fireCooldown: number;
  wasFireDown: boolean;
  wasAbilityDown: boolean;
  botTargetAngle: number;
  botDecisionTimer: number;
  botStuckTimer: number;
  botReverseTimer: number;
  botReverseSteer: number;
  nextTrapMark: 'X' | 'O';
  trapHitStreak: number;
  lastTrapHitTick: number;
  forgivePending: boolean;
}

interface SimProjectile extends ProjectileSnapshot {
  ttl: number;
  damage: number;
  speed: number;
  vy: number;
  splashRadius: number;
  weaponSource: WeaponType | 'ability';
  freezeSeconds?: number;
}

interface SimFakeBox extends FakeBoxSnapshot {
  ttl: number;
  armTimer: number;
  damage: number;
}

interface SimMine extends MineSnapshot {
  ttl: number;
  armTimer: number;
  damage: number;
}

interface SimHazard extends HazardSnapshot {
  ttl: number;
  armTimer: number;
}

interface SimTurret extends TurretSnapshot {
  ttl: number;
  fireCooldown: number;
}

interface SimDecoy extends DecoySnapshot {
  ttl: number;
  speed: number;
}

interface SimCarePackage extends CarePackageSnapshot {
  ttl: number;
  openedByIds: Set<string>;
}

interface SimTrap extends TrapMarkerSnapshot {
  ttl: number;
  armTimer: number;
}

interface SimBoulder extends BoulderSnapshot {
  ttl: number;
}

const WEAPON_POOL: WeaponType[] = [
  'rocket',
  'homing_rocket',
  'machine_gun',
  'bullets',
  'cannon_balls',
  'nuke',
  'lob_grenuke',
  'snowball_launcher',
  'mine',
  'spikey_go_round',
  'invincibility',
  'fake_lootbox',
  'shield',
  'speed_boost',
  'shockwave',
];

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Deterministic authoritative world simulation shared by the Node.js multiplayer
 * server (GameRoom) and offline Solo Practice mode.
 */
export class SimulationWorld {
  public readonly participants = new Map<string, SimParticipant>();
  private readonly boxTimers = new Map<string, number>();
  private readonly healPadTimers = new Map<string, number>();
  private readonly projectiles: SimProjectile[] = [];
  private readonly mines: SimMine[] = [];
  private readonly hazards: SimHazard[] = [];
  private readonly turrets: SimTurret[] = [];
  private readonly decoys: SimDecoy[] = [];
  private readonly carePackages: SimCarePackage[] = [];
  private readonly traps: SimTrap[] = [];
  private readonly boulders: SimBoulder[] = [];
  private readonly fakeBoxes: SimFakeBox[] = [];
  private readonly contactHitCooldowns = new Map<string, number>();
  private readonly pendingEvents: CombatEvent[] = [];

  public tick = 0;
  public matchTimeRemaining = MATCH_DURATION_SECONDS;
  private entitySeq = 0;

  constructor(private readonly map: ArenaMap) {
    this.resetWorld();
  }

  public resetWorld(): void {
    this.tick = 0;
    this.matchTimeRemaining = MATCH_DURATION_SECONDS;
    this.projectiles.length = 0;
    this.mines.length = 0;
    this.hazards.length = 0;
    this.turrets.length = 0;
    this.decoys.length = 0;
    this.carePackages.length = 0;
    this.traps.length = 0;
    this.boulders.length = 0;
    this.fakeBoxes.length = 0;
    this.contactHitCooldowns.clear();
    this.pendingEvents.length = 0;
    for (const mb of this.map.mysteryBoxes) {
      this.boxTimers.set(mb.id, 0);
    }
    for (const hp of this.map.healPads) {
      this.healPadTimers.set(hp.id, 0);
    }

    let i = 0;
    for (const p of this.participants.values()) {
      const charDef = getCharacterById(p.characterId);
      p.stats = charDef.stats;
      const sp = this.map.spawnPoints[i % this.map.spawnPoints.length];
      p.kart = createKartState(p.id, sp.x, sp.y, sp.z, sp.yaw, p.stats, p.characterId);
      p.kart.spawnProtection = SPAWN_PROTECTION_SECONDS;
      p.fireCooldown = 0;
      p.wasFireDown = false;
      p.wasAbilityDown = false;
      p.lastAckSeq = 0;
      p.forgivePending = false;
      p.trapHitStreak = 0;
      i++;
    }
  }

  public addParticipant(opts: {
    id: string;
    name: string;
    color?: string;
    characterId?: string;
    isBot: boolean;
    stats?: KartStats;
  }): SimParticipant {
    const characterId = opts.characterId ?? DEFAULT_CHARACTER_ID;
    const charDef = getCharacterById(characterId);
    const stats = opts.stats ?? charDef.stats ?? DEFAULT_KART_STATS;
    const sp = this.pickSafestSpawn();
    const kart = createKartState(opts.id, sp.x, sp.y, sp.z, sp.yaw, stats, characterId);
    kart.spawnProtection = SPAWN_PROTECTION_SECONDS;

    const participant: SimParticipant = {
      id: opts.id,
      name: opts.name,
      color: opts.color ?? charDef.bodyColor,
      characterId,
      isBot: opts.isBot,
      stats,
      kart,
      lastAckSeq: 0,
      fireCooldown: 0,
      wasFireDown: false,
      wasAbilityDown: false,
      botTargetAngle: sp.yaw,
      botDecisionTimer: 0,
      botStuckTimer: 0,
      botReverseTimer: 0,
      botReverseSteer: 1,
      nextTrapMark: 'X',
      trapHitStreak: 0,
      lastTrapHitTick: 0,
      forgivePending: false,
    };
    this.participants.set(opts.id, participant);
    return participant;
  }

  public setParticipantCharacter(id: string, characterId: string): void {
    const p = this.participants.get(id);
    if (!p) return;
    const charDef = getCharacterById(characterId);
    p.characterId = charDef.id;
    p.stats = charDef.stats;
    p.color = charDef.bodyColor;
    p.kart.characterId = charDef.id;
    p.kart.maxHealth = charDef.stats.maxHealth;
    p.kart.health = charDef.stats.maxHealth;
  }

  public removeParticipant(id: string): void {
    this.participants.delete(id);
  }

  public step(dt: number, inputsById: ReadonlyMap<string, PlayerInput>): void {
    this.tick++;
    this.matchTimeRemaining = Math.max(0, this.matchTimeRemaining - dt);
    this.updateUnderdogTiers();

    // 1. Update karts (movement, respawns, pickups, weapons, abilities)
    for (const p of this.participants.values()) {
      if (!p.kart.alive) {
        p.kart.respawnTimer = Math.max(0, p.kart.respawnTimer - dt);
        if (p.kart.respawnTimer === 0) {
          this.respawnParticipant(p);
        }
        continue;
      }

      const input = p.isBot
        ? this.computeBotInput(p, dt)
        : (inputsById.get(p.id) ?? {
            seq: 0,
            throttle: 0,
            steer: 0,
            drift: false,
            fire: false,
            ability: false,
          });

      if (!p.isBot && input.seq > p.lastAckSeq) {
        p.lastAckSeq = input.seq;
      }

      p.kart = stepKartPhysics(p.kart, input, dt, p.stats, this.map);
      this.handleMysteryBoxes(p);
      this.handleHealPads(p);
      this.handleWeaponInput(p, input.fire, dt);
      this.handleAbilityInput(p, input.ability, input.steer);
    }

    // 2. Kart-vs-kart elastic separation + Titan Ramming Bumper passive
    const aliveList = Array.from(this.participants.values()).filter((p) => p.kart.alive);
    const minDist = KART_RADIUS * 2;
    for (let i = 0; i < aliveList.length; i++) {
      for (let j = i + 1; j < aliveList.length; j++) {
        const pA = aliveList[i];
        const pB = aliveList[j];
        const a = pA.kart;
        const b = pB.kart;
        if (Math.abs(a.y - b.y) > 1.8) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = distSq > 0.0001 ? Math.sqrt(distSq) : 0.001;
          const overlap = (minDist - dist) * 0.52;
          const nx = distSq > 0.0001 ? dx / dist : 1;
          const nz = distSq > 0.0001 ? dz / dist : 0;
          a.x -= nx * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.z += nz * overlap;

          // Physical bumper impulse so colliding karts bounce/deflect cleanly instead of passing through
          const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          if (vn < 0) {
            const restitution = 0.45;
            const j = -(1 + restitution) * vn * 0.5;
            a.vx -= nx * j;
            a.vz -= nz * j;
            b.vx += nx * j;
            b.vz += nz * j;
            a.speed = a.vx * -Math.sin(a.yaw) + a.vz * -Math.cos(a.yaw);
            b.speed = b.vx * -Math.sin(b.yaw) + b.vz * -Math.cos(b.yaw);
          }

          // Re-clamp against walls so bumping never pushes a kart inside an obstacle
          const resA = resolveArenaCollisions(this.map, a.x, a.y, a.z, KART_RADIUS);
          a.x = resA.x;
          a.z = resA.z;
          const resB = resolveArenaCollisions(this.map, b.x, b.y, b.z, KART_RADIUS);
          b.x = resB.x;
          b.z = resB.z;

          // Invincibility ram KO & Titan Ramming Bumper passive
          if (a.invincibleTimer > 0 && this.consumeContactCooldown(pA.id, pB.id, 0.55)) {
            b.vx += nx * 16;
            b.vz += nz * 16;
            this.applyDamage(pB, pA, WEAPON_META.invincibility.damage, 'invincibility');
          } else if (b.invincibleTimer > 0 && this.consumeContactCooldown(pB.id, pA.id, 0.55)) {
            a.vx -= nx * 16;
            a.vz -= nz * 16;
            this.applyDamage(pA, pB, WEAPON_META.invincibility.damage, 'invincibility');
          } else if (pA.characterId === 'titan' && a.abilityCooldown === 0 && Math.abs(a.speed) > 9) {
            a.abilityCooldown = getCharacterById('titan').ability.cooldown;
            b.vx += nx * 12;
            b.vz += nz * 12;
            this.applyDamage(pB, pA, 24, 'ability');
          } else if (pB.characterId === 'titan' && b.abilityCooldown === 0 && Math.abs(b.speed) > 9) {
            b.abilityCooldown = getCharacterById('titan').ability.cooldown;
            a.vx -= nx * 12;
            a.vz -= nz * 12;
            this.applyDamage(pA, pB, 24, 'ability');
          }
        }
      }
    }

    // 3. Mystery box & repair pad timers
    for (const mb of this.map.mysteryBoxes) {
      const timer = this.boxTimers.get(mb.id) ?? 0;
      if (timer > 0) {
        this.boxTimers.set(mb.id, Math.max(0, timer - dt));
      }
    }
    for (const hp of this.map.healPads) {
      const timer = this.healPadTimers.get(hp.id) ?? 0;
      if (timer > 0) {
        this.healPadTimers.set(hp.id, Math.max(0, timer - dt));
      }
    }

    // 4. Ability entities & melee/trap powers
    for (const [key, cd] of this.contactHitCooldowns.entries()) {
      if (cd <= dt) this.contactHitCooldowns.delete(key);
      else this.contactHitCooldowns.set(key, cd - dt);
    }
    this.stepDecoys(dt);
    this.stepTurrets(dt, aliveList);
    this.stepHazards(dt, aliveList);
    this.stepCarePackages(dt, aliveList);
    this.stepTraps(dt, aliveList);
    this.stepBoulders(dt, aliveList);
    this.stepSpikeyGoRound(aliveList);
    this.stepFakeBoxes(dt, aliveList);

    // 5. Projectiles & hit detection
    this.stepProjectiles(dt, aliveList);

    // 6. Mines & proximity triggers
    this.stepMines(dt, aliveList);
  }

  private updateUnderdogTiers(): void {
    const ranked = Array.from(this.participants.values()).sort(
      (a, b) => b.kart.kills - a.kart.kills || a.kart.deaths - b.kart.deaths
    );
    const leaderKills = ranked[0]?.kart.kills ?? 0;

    for (let i = 0; i < ranked.length; i++) {
      const p = ranked[i];
      if (p.characterId !== 'srinath') {
        p.kart.underdogTier = 0;
        continue;
      }
      const rank = i + 1;
      if (rank <= 3) {
        // Bonus disappears immediately upon reaching top 3
        p.kart.underdogTier = 0;
        continue;
      }
      const deficit = leaderKills - p.kart.kills;
      p.kart.underdogTier = deficit >= 6 ? 2 : deficit >= 3 ? 1 : 0;
    }
  }

  private handleHealPads(p: SimParticipant): void {
    if (p.kart.health >= p.kart.maxHealth) return;
    for (const hp of this.map.healPads) {
      if ((this.healPadTimers.get(hp.id) ?? 0) > 0) continue;
      const dx = p.kart.x - hp.x;
      const dz = p.kart.z - hp.z;
      if (dx * dx + dz * dz <= hp.radius * hp.radius && Math.abs(p.kart.y - hp.y) < 1.8) {
        this.healPadTimers.set(hp.id, 12);
        p.kart.health = Math.min(p.kart.maxHealth, p.kart.health + 25);
        this.pendingEvents.push({
          type: 'explosion',
          x: hp.x,
          y: hp.y + 0.4,
          z: hp.z,
          color: '#22c55e',
          radius: 2.2,
        });
        break;
      }
    }
  }

  private handleMysteryBoxes(p: SimParticipant): void {
    // Smash Karts rule: if already holding a weapon/power, hover past other boxes without taking them
    if (p.kart.equippedWeapon !== null && p.kart.weaponAmmo > 0) return;

    for (const mb of this.map.mysteryBoxes) {
      if ((this.boxTimers.get(mb.id) ?? 0) > 0) continue;
      const dx = p.kart.x - mb.x;
      const dy = p.kart.y - mb.y;
      const dz = p.kart.z - mb.z;
      if (dx * dx + dz * dz < 2.25 * 2.25 && Math.abs(dy) < 2.4) {
        this.grantMysteryBox(p, mb.id);
        break;
      }
    }
  }

  private grantMysteryBox(p: SimParticipant, boxId: string): void {
    this.boxTimers.set(boxId, MYSTERY_BOX_RESPAWN_SECONDS);
    let picked = WEAPON_POOL[Math.floor(Math.random() * WEAPON_POOL.length)];
    let ammo: number = WEAPON_META[picked].ammo;

    // Mano Passive: Forgive and Move On upgrades next pickup within 20s after death
    if (p.characterId === 'mano' && p.kart.forgiveUpgradeTimer > 0) {
      p.kart.forgiveUpgradeTimer = 0;
      if (picked === 'rocket') {
        picked = 'homing_rocket';
        ammo = 1;
      } else if (picked === 'machine_gun') {
        ammo = 12;
      } else if (picked === 'mine') {
        ammo = 3;
      } else {
        ammo = 2;
      }
    }

    p.kart.equippedWeapon = picked;
    p.kart.weaponAmmo = ammo;
    // Harini Passive: Good Vibes grants +10 shield on every mystery box pickup
    if (p.characterId === 'harini') {
      p.kart.shield = Math.min(100, p.kart.shield + 10);
    }
    this.pendingEvents.push({
      type: 'pickup',
      playerId: p.id,
      boxId,
      weapon: picked,
    });
  }

  private handleAbilityInput(p: SimParticipant, abilityDown: boolean, steerInput: number): void {
    const justPressed = abilityDown && !p.wasAbilityDown;
    p.wasAbilityDown = abilityDown;
    if (!justPressed || p.kart.abilityCooldown > 0) return;

    const charDef = getCharacterById(p.characterId);
    if (charDef.ability.kind === 'passive') return;

    const abId = charDef.ability.id;
    const fx = -Math.sin(p.kart.yaw);
    const fz = -Math.cos(p.kart.yaw);
    const rx = Math.cos(p.kart.yaw);
    const rz = -Math.sin(p.kart.yaw);
    const dmgScale = p.kart.overchargeTimer > 0 ? 1.4 : 1.0;

    if (abId === 'thumbs_up') {
      p.kart.slowTimer = 0;
      p.kart.slipTimer = 0;
      p.kart.stunTimer = 0;
      if (p.kart.health < p.kart.maxHealth) {
        p.kart.health = Math.min(p.kart.maxHealth, p.kart.health + 15);
      } else {
        p.kart.shield = Math.min(100, p.kart.shield + 15);
      }
      p.kart.boostTimer = Math.max(p.kart.boostTimer, 2.5);
      p.kart.boostMultiplier = Math.max(p.kart.boostMultiplier, 1.35);
      p.fireCooldown = 0;
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.6,
        z: p.kart.z,
        color: '#f472b6',
        radius: 3.2,
      });
      this.pendingEvents.push({
        type: 'sfx',
        kind: 'cheer',
        x: p.kart.x,
        y: p.kart.y,
        z: p.kart.z,
      });
    } else if (abId === 'cda_ping') {
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.5,
        z: p.kart.z,
        color: '#60a5fa',
        radius: 10,
      });
      this.pendingEvents.push({
        type: 'sfx',
        kind: 'ping',
        x: p.kart.x,
        y: p.kart.y,
        z: p.kart.z,
      });
      let best: SimParticipant | null = null;
      let bestScore = -1;
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive || other.kart.spawnProtection > 0) continue;
        const d = Math.hypot(other.kart.x - p.kart.x, other.kart.z - p.kart.z);
        if (d <= 32) {
          const priority = other.kart.kills * 10 + (32 - d) * 0.25;
          if (priority > bestScore) {
            bestScore = priority;
            best = other;
          }
        }
      }
      if (best) {
        best.kart.invisibleTimer = 0;
        best.kart.markedTimer = 4.0;
      }
    } else if (abId === 'tic_tac_trap') {
      // Max 3 active traps per owner; remove oldest if placing 4th
      const ownerTrapIndices: number[] = [];
      for (let i = 0; i < this.traps.length; i++) {
        if (this.traps[i].ownerId === p.id) ownerTrapIndices.push(i);
      }
      if (ownerTrapIndices.length >= 3) {
        this.traps.splice(ownerTrapIndices[0], 1);
      }

      const mark = p.nextTrapMark;
      p.nextTrapMark = mark === 'X' ? 'O' : 'X';
      this.traps.push({
        id: `trap-${++this.entitySeq}`,
        ownerId: p.id,
        mark,
        x: p.kart.x - fx * 2.2,
        y: p.kart.y,
        z: p.kart.z - fz * 2.2,
        armTimer: 0.35,
        ttl: 25,
      });
      this.pendingEvents.push({
        type: 'sfx',
        kind: 'squeak',
        x: p.kart.x,
        y: p.kart.y,
        z: p.kart.z,
      });
    } else if (abId === 'air_horn') {
      this.pendingEvents.push({
        type: 'sfx',
        kind: 'airhorn',
        x: p.kart.x,
        y: p.kart.y + 0.8,
        z: p.kart.z,
      });
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x + fx * 4.0,
        y: p.kart.y + 0.6,
        z: p.kart.z + fz * 4.0,
        color: '#f8fafc',
        radius: 12,
      });

      // Push back & stun karts inside 12u forward cone
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive) continue;
        const dx = other.kart.x - p.kart.x;
        const dz = other.kart.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 12 || dist < 0.01 || Math.abs(other.kart.y - p.kart.y) > 3.2) continue;
        const dot = (dx * fx + dz * fz) / dist;
        if (dot >= 0.45) {
          other.kart.vx += (dx / dist) * 16;
          other.kart.vz += (dz / dist) * 16;
          other.kart.stunTimer = Math.max(other.kart.stunTimer, 0.5);
        }
      }

      // Knock incoming projectiles off course
      for (const proj of this.projectiles) {
        if (proj.ownerId === p.id) continue;
        const dx = proj.x - p.kart.x;
        const dz = proj.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 12 && dist > 0.01) {
          const dot = (dx * fx + dz * fz) / dist;
          if (dot >= 0.4) {
            proj.vx = (dx / dist) * proj.speed;
            proj.vz = (dz / dist) * proj.speed;
            proj.ownerId = p.id;
          }
        }
      }
    } else if (abId === 'open_hand') {
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.5,
        z: p.kart.z,
        color: '#22c55e',
        radius: 10,
      });
      let othersHelped = 0;
      for (const target of this.participants.values()) {
        if (!target.kart.alive) continue;
        const dist = Math.hypot(target.kart.x - p.kart.x, target.kart.z - p.kart.z);
        if (dist <= 10 && Math.abs(target.kart.y - p.kart.y) < 3.5) {
          target.kart.slowTimer = 0;
          target.kart.reversedControlsTimer = 0;
          target.kart.slipTimer = 0;
          target.kart.stunTimer = 0;
          target.kart.boostTimer = Math.max(target.kart.boostTimer, 2.0);
          target.kart.boostMultiplier = Math.max(target.kart.boostMultiplier, PICKUP_BOOST_MULTIPLIER);
          if (target.id !== p.id) {
            othersHelped++;
          }
        }
      }
      const shieldStacks = Math.min(2, othersHelped);
      if (shieldStacks > 0) {
        p.kart.shield = Math.min(100, p.kart.shield + shieldStacks * 20);
      }
    } else if (abId === 'rock_solid') {
      // Fairness cap: 1 boulder at a time per Harish
      for (let i = this.boulders.length - 1; i >= 0; i--) {
        if (this.boulders[i].ownerId === p.id) {
          this.boulders.splice(i, 1);
        }
      }
      const bx = p.kart.x - fx * 3.4;
      const bz = p.kart.z - fz * 3.4;
      this.boulders.push({
        id: `boulder-${++this.entitySeq}`,
        ownerId: p.id,
        x: bx,
        y: getFloorHeightAt(this.map, bx, bz, p.kart.y),
        z: bz,
        hp: 3,
        ttl: 5.0,
      });
    } else if (abId === 'care_package') {
      this.carePackages.push({
        id: `pkg-${++this.entitySeq}`,
        ownerId: p.id,
        x: p.kart.x - fx * 2.4,
        y: p.kart.y,
        z: p.kart.z - fz * 2.4,
        ttl: 10.0,
        openedByIds: new Set(),
      });
    } else if (abId === 'mind_games') {
      let bestTarget: SimParticipant | null = null;
      let bestDist = 25;
      for (const other of this.participants.values()) {
        if (
          other.id === p.id ||
          !other.kart.alive ||
          other.kart.spawnProtection > 0 ||
          other.kart.mindGamesImmuneTimer > 0 ||
          other.kart.invisibleTimer > 0
        ) {
          continue;
        }
        const dx = other.kart.x - p.kart.x;
        const dz = other.kart.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist > bestDist || dist < 0.1 || Math.abs(other.kart.y - p.kart.y) > 3.0) continue;
        // Narrow forward cone (~44 deg half angle)
        const dot = (dx * fx + dz * fz) / dist;
        if (dot < 0.72) continue;
        if (this.hasWallBetween(p.kart.x, p.kart.y, p.kart.z, other.kart.x, other.kart.z)) {
          continue;
        }
        bestDist = dist;
        bestTarget = other;
      }

      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x + fx * 3.0,
        y: p.kart.y + 0.8,
        z: p.kart.z + fz * 3.0,
        color: '#6366f1',
        radius: 3.0,
      });

      if (bestTarget) {
        bestTarget.kart.reversedControlsTimer =
          bestTarget.characterId === 'keerthana' ? 1.0 : 2.0;
        bestTarget.kart.mindGamesImmuneTimer = 8.0; // 2s active + 6s post-immunity
        this.pendingEvents.push({
          type: 'explosion',
          x: bestTarget.kart.x,
          y: bestTarget.kart.y + 1.4,
          z: bestTarget.kart.z,
          color: '#a855f7',
          radius: 2.6,
        });
      }
    } else if (abId === 'pirouette') {
      // Sidestep ~8 units left/right if steering, else forward
      let dirX = fx;
      let dirZ = fz;
      if (steerInput > 0.15) {
        dirX = -rx;
        dirZ = -rz;
      } else if (steerInput < -0.15) {
        dirX = rx;
        dirZ = rz;
      }
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.5,
        z: p.kart.z,
        color: '#f472b6',
        radius: 2.2,
      });

      const steps = 4;
      const stepDist = 8.0 / steps;
      for (let s = 0; s < steps; s++) {
        const res = resolveArenaCollisions(
          this.map,
          p.kart.x + dirX * stepDist,
          p.kart.y,
          p.kart.z + dirZ * stepDist,
          KART_RADIUS
        );
        p.kart.x = res.x;
        p.kart.z = res.z;
      }
      p.kart.y = getFloorHeightAt(this.map, p.kart.x, p.kart.z, p.kart.y);
      p.kart.dodgeTimer = 0.6;

      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.5,
        z: p.kart.z,
        color: '#facc15',
        radius: 2.4,
      });
    } else if (abId === 'dash') {
      p.kart.boostTimer = Math.max(p.kart.boostTimer, 0.9);
      p.kart.boostMultiplier = Math.max(p.kart.boostMultiplier, 1.55);
      p.kart.vx += fx * 10;
      p.kart.vz += fz * 10;
      p.kart.speed = Math.max(p.kart.speed, p.stats.maxSpeed * 1.4);
    } else if (abId === 'oil_slick' || abId === 'cryo_mine') {
      this.hazards.push({
        id: `haz-${++this.entitySeq}`,
        ownerId: p.id,
        kind: abId,
        x: p.kart.x - fx * 2.2,
        y: p.kart.y,
        z: p.kart.z - fz * 2.2,
        armTimer: 0.4,
        ttl: abId === 'oil_slick' ? 10 : 14,
      });
    } else if (abId === 'decoy') {
      this.decoys.push({
        id: `decoy-${++this.entitySeq}`,
        ownerId: p.id,
        characterId: p.characterId,
        x: p.kart.x + fx * 2.2,
        y: p.kart.y,
        z: p.kart.z + fz * 2.2,
        yaw: p.kart.yaw,
        speed: 14,
        ttl: 6.0,
      });
    } else if (abId === 'shield_pulse') {
      p.kart.shield = Math.min(100, p.kart.shield + 35);
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.5,
        z: p.kart.z,
        color: '#38bdf8',
        radius: 5.5,
      });
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive) continue;
        const dx = other.kart.x - p.kart.x;
        const dz = other.kart.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 5.5 && dist > 0.01 && Math.abs(other.kart.y - p.kart.y) < 3.0) {
          other.kart.vx += (dx / dist) * 14;
          other.kart.vz += (dz / dist) * 14;
        }
      }
    } else if (abId === 'magnet') {
      if (p.kart.equippedWeapon !== null && p.kart.weaponAmmo > 0) return;
      let bestId: string | null = null;
      let bestDist = 18;
      for (const mb of this.map.mysteryBoxes) {
        if ((this.boxTimers.get(mb.id) ?? 0) > 0) continue;
        const d = Math.hypot(mb.x - p.kart.x, mb.z - p.kart.z);
        if (d < bestDist) {
          bestDist = d;
          bestId = mb.id;
        }
      }
      if (!bestId) return; // Don't spend cooldown if no box in range
      this.grantMysteryBox(p, bestId);
    } else if (abId === 'turret') {
      this.turrets.push({
        id: `turret-${++this.entitySeq}`,
        ownerId: p.id,
        x: p.kart.x - fx * 1.8,
        y: p.kart.y,
        z: p.kart.z - fz * 1.8,
        yaw: p.kart.yaw,
        ttl: 8.0,
        fireCooldown: 0.4,
      });
    } else if (abId === 'reverse_missile') {
      this.projectiles.push({
        id: `proj-${++this.entitySeq}`,
        ownerId: p.id,
        kind: 'rocket',
        x: p.kart.x - fx * 2.1,
        y: p.kart.y + 0.85,
        z: p.kart.z - fz * 2.1,
        vx: -fx * 38,
        vy: 0,
        vz: -fz * 38,
        ttl: 2.8,
        damage: Math.round(35 * dmgScale),
        speed: 38,
        splashRadius: ROCKET_SPLASH_RADIUS,
        weaponSource: 'ability',
      });
    } else if (abId === 'invisibility') {
      p.kart.invisibleTimer = 3.5;
    } else if (abId === 'emp') {
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.4,
        z: p.kart.z,
        color: '#38bdf8',
        radius: 7.5,
      });
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive) continue;
        const dist = Math.hypot(other.kart.x - p.kart.x, other.kart.z - p.kart.z);
        if (dist <= 7.5 && Math.abs(other.kart.y - p.kart.y) < 3.2) {
          other.kart.slowTimer = Math.max(other.kart.slowTimer, 2.2);
          this.applyDamage(other, p, Math.round(20 * dmgScale), 'ability');
        }
      }
    } else if (abId === 'overcharge') {
      p.kart.overchargeTimer = 4.5;
      p.fireCooldown = 0;
    } else if (abId === 'repair') {
      p.kart.health = Math.min(p.kart.maxHealth, p.kart.health + 35);
    } else if (abId === 'twin_shot') {
      for (const offset of [-0.14, 0.14]) {
        const yaw = p.kart.yaw + offset;
        const bx = -Math.sin(yaw);
        const bz = -Math.cos(yaw);
        this.projectiles.push({
          id: `proj-${++this.entitySeq}`,
          ownerId: p.id,
          kind: 'machine_gun',
          x: p.kart.x + bx * 1.9,
          y: p.kart.y + 0.85,
          z: p.kart.z + bz * 1.9,
          vx: bx * 48,
          vy: 0,
          vz: bz * 48,
          ttl: 1.5,
          damage: Math.round(22 * dmgScale),
          speed: 48,
          splashRadius: 1.0,
          weaponSource: 'ability',
        });
      }
    }

    p.kart.abilityCooldown = charDef.ability.cooldown;
  }

  private handleWeaponInput(p: SimParticipant, fireDown: boolean, dt: number): void {
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    const justPressed = fireDown && !p.wasFireDown;
    p.wasFireDown = fireDown;

    const weapon = p.kart.equippedWeapon;
    if (!weapon || p.kart.weaponAmmo <= 0 || p.fireCooldown > 0) return;

    const allowHold = weapon === 'machine_gun';
    if ((allowHold && !fireDown) || (!allowHold && !justPressed)) return;

    // Firing breaks invisibility
    if (p.kart.invisibleTimer > 0) {
      p.kart.invisibleTimer = 0;
    }

    const meta = WEAPON_META[weapon];
    const dmgScale = p.kart.overchargeTimer > 0 ? 1.4 : 1.0;
    const fx = -Math.sin(p.kart.yaw);
    const fz = -Math.cos(p.kart.yaw);

    if (weapon === 'rocket' || weapon === 'homing_rocket') {
      this.projectiles.push({
        id: `proj-${++this.entitySeq}`,
        ownerId: p.id,
        kind: weapon,
        x: p.kart.x + fx * 2.0,
        y: p.kart.y + 0.85,
        z: p.kart.z + fz * 2.0,
        vx: fx * meta.speed,
        vy: 0,
        vz: fz * meta.speed,
        ttl: 3.4,
        damage: Math.round(meta.damage * dmgScale),
        speed: meta.speed,
        splashRadius: ROCKET_SPLASH_RADIUS,
        weaponSource: weapon,
      });
    } else if (weapon === 'machine_gun' || weapon === 'bullets') {
      const spread = weapon === 'machine_gun' ? (Math.random() - 0.5) * 0.06 : 0;
      const yaw = p.kart.yaw + spread;
      const sx = -Math.sin(yaw);
      const sz = -Math.cos(yaw);
      this.projectiles.push({
        id: `proj-${++this.entitySeq}`,
        ownerId: p.id,
        kind: weapon === 'bullets' ? 'bullet' : 'machine_gun',
        x: p.kart.x + sx * 1.9,
        y: p.kart.y + 0.85,
        z: p.kart.z + sz * 1.9,
        vx: sx * meta.speed,
        vy: 0,
        vz: sz * meta.speed,
        ttl: 1.45,
        damage: Math.round(meta.damage * dmgScale),
        speed: meta.speed,
        splashRadius: 1.0,
        weaponSource: weapon,
      });
    } else if (weapon === 'cannon_balls') {
      // 3-ball crowd spread blast
      for (const offset of [-0.16, 0, 0.16]) {
        const yaw = p.kart.yaw + offset;
        const cx = -Math.sin(yaw);
        const cz = -Math.cos(yaw);
        this.projectiles.push({
          id: `proj-${++this.entitySeq}`,
          ownerId: p.id,
          kind: 'cannon_ball',
          x: p.kart.x + cx * 2.1,
          y: p.kart.y + 0.9,
          z: p.kart.z + cz * 2.1,
          vx: cx * meta.speed,
          vy: 3.2,
          vz: cz * meta.speed,
          ttl: 2.2,
          damage: Math.round(meta.damage * dmgScale),
          speed: meta.speed,
          splashRadius: CANNON_SPLASH_RADIUS,
          weaponSource: 'cannon_balls',
        });
      }
    } else if (weapon === 'lob_grenuke') {
      // High-arc lobbed timed explosive for space control
      this.projectiles.push({
        id: `proj-${++this.entitySeq}`,
        ownerId: p.id,
        kind: 'grenuke',
        x: p.kart.x + fx * 1.8,
        y: p.kart.y + 1.1,
        z: p.kart.z + fz * 1.8,
        vx: fx * meta.speed,
        vy: 12.0,
        vz: fz * meta.speed,
        ttl: 1.15,
        damage: Math.round(meta.damage * dmgScale),
        speed: meta.speed,
        splashRadius: GRENUKE_SPLASH_RADIUS,
        weaponSource: 'lob_grenuke',
      });
    } else if (weapon === 'snowball_launcher') {
      this.projectiles.push({
        id: `proj-${++this.entitySeq}`,
        ownerId: p.id,
        kind: 'snowball',
        x: p.kart.x + fx * 1.9,
        y: p.kart.y + 0.9,
        z: p.kart.z + fz * 1.9,
        vx: fx * meta.speed,
        vy: 1.6,
        vz: fz * meta.speed,
        ttl: 2.1,
        damage: Math.round(meta.damage * dmgScale),
        speed: meta.speed,
        splashRadius: 2.6,
        weaponSource: 'snowball_launcher',
        freezeSeconds: 1.8,
      });
    } else if (weapon === 'nuke') {
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.8,
        z: p.kart.z,
        color: '#fde047',
        radius: NUKE_RADIUS,
      });
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive) continue;
        const dx = other.kart.x - p.kart.x;
        const dz = other.kart.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= NUKE_RADIUS && Math.abs(other.kart.y - p.kart.y) < 8.0) {
          this.applyDamage(other, p, Math.round(meta.damage * dmgScale), 'nuke', p.kart.x, p.kart.z);
          if (dist > 0.01) {
            other.kart.vx += (dx / dist) * 18;
            other.kart.vz += (dz / dist) * 18;
          }
        }
      }
    } else if (weapon === 'spikey_go_round') {
      p.kart.spikeyTimer = 6.0;
    } else if (weapon === 'invincibility') {
      p.kart.invincibleTimer = 6.5;
      p.kart.slowTimer = 0;
      p.kart.slipTimer = 0;
      p.kart.stunTimer = 0;
      p.kart.frozenTimer = 0;
      p.kart.reversedControlsTimer = 0;
    } else if (weapon === 'fake_lootbox') {
      this.fakeBoxes.push({
        id: `fakebox-${++this.entitySeq}`,
        ownerId: p.id,
        x: p.kart.x - fx * 2.2,
        y: p.kart.y,
        z: p.kart.z - fz * 2.2,
        ttl: 35,
        armTimer: 0.45,
        damage: Math.round(meta.damage * dmgScale),
      });
    } else if (weapon === 'mine') {
      this.mines.push({
        id: `mine-${++this.entitySeq}`,
        ownerId: p.id,
        x: p.kart.x - fx * 2.1,
        y: p.kart.y,
        z: p.kart.z - fz * 2.1,
        armed: false,
        armTimer: 0.45,
        ttl: MINE_TTL_SECONDS,
        damage: Math.round(meta.damage * dmgScale),
      });
    } else if (weapon === 'shield') {
      p.kart.shield = Math.min(100, p.kart.shield + SHIELD_AMOUNT);
    } else if (weapon === 'speed_boost') {
      p.kart.boostTimer = Math.max(p.kart.boostTimer, PICKUP_BOOST_DURATION);
      p.kart.boostMultiplier = Math.max(p.kart.boostMultiplier, PICKUP_BOOST_MULTIPLIER);
    } else if (weapon === 'shockwave') {
      this.pendingEvents.push({
        type: 'explosion',
        x: p.kart.x,
        y: p.kart.y + 0.4,
        z: p.kart.z,
        color: meta.color,
        radius: SHOCKWAVE_RADIUS,
      });
      for (const other of this.participants.values()) {
        if (other.id === p.id || !other.kart.alive) continue;
        const dx = other.kart.x - p.kart.x;
        const dz = other.kart.z - p.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= SHOCKWAVE_RADIUS && Math.abs(other.kart.y - p.kart.y) < 3.5) {
          this.applyDamage(other, p, Math.round(meta.damage * dmgScale), 'shockwave');
          if (dist > 0.01) {
            other.kart.x += (dx / dist) * 2.2;
            other.kart.z += (dz / dist) * 2.2;
          }
        }
      }
    }

    const reloadScale =
      p.kart.underdogTier === 2 ? 1.2 : p.kart.underdogTier === 1 ? 1.1 : 1.0;
    p.fireCooldown = meta.cooldown / reloadScale;
    p.kart.weaponAmmo -= 1;
    if (p.kart.weaponAmmo <= 0) {
      p.kart.equippedWeapon = null;
      p.kart.weaponAmmo = 0;
    }
  }

  private stepDecoys(dt: number): void {
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      d.ttl -= dt;
      const fx = -Math.sin(d.yaw);
      const fz = -Math.cos(d.yaw);
      const res = resolveArenaCollisions(this.map, d.x + fx * d.speed * dt, d.y, d.z + fz * d.speed * dt, KART_RADIUS);
      d.x = res.x;
      d.z = res.z;
      d.y = getFloorHeightAt(this.map, d.x, d.z, d.y);
      if (res.hitWall) {
        d.yaw += Math.PI * 0.65;
      }
      if (d.ttl <= 0) {
        this.decoys.splice(i, 1);
      }
    }
  }

  private stepTurrets(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.turrets.length - 1; i >= 0; i--) {
      const t = this.turrets[i];
      t.ttl -= dt;
      t.fireCooldown = Math.max(0, t.fireCooldown - dt);

      let nearest: SimParticipant | null = null;
      let bestDist = 18;
      for (const p of aliveList) {
        if (p.id === t.ownerId || p.kart.invisibleTimer > 0) continue;
        const d = Math.hypot(p.kart.x - t.x, p.kart.z - t.z);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }

      if (nearest) {
        t.yaw = Math.atan2(-(nearest.kart.x - t.x), -(nearest.kart.z - t.z));
        if (t.fireCooldown === 0) {
          const fx = -Math.sin(t.yaw);
          const fz = -Math.cos(t.yaw);
          this.projectiles.push({
            id: `proj-${++this.entitySeq}`,
            ownerId: t.ownerId,
            kind: 'machine_gun',
            x: t.x + fx * 1.1,
            y: t.y + 0.9,
            z: t.z + fz * 1.1,
            vx: fx * 42,
            vy: 0,
            vz: fz * 42,
            ttl: 0.85,
            damage: 12,
            speed: 42,
            splashRadius: 1.0,
            weaponSource: 'ability',
          });
          t.fireCooldown = 0.65;
        }
      }

      if (t.ttl <= 0) {
        this.turrets.splice(i, 1);
      }
    }
  }

  private stepHazards(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.ttl -= dt;
      if (h.armTimer > 0) {
        h.armTimer = Math.max(0, h.armTimer - dt);
        continue;
      }

      let triggered = false;
      for (const target of aliveList) {
        if (target.id === h.ownerId) continue;
        if (Math.abs(target.kart.y - h.y) > 2.0) continue;
        const dist = Math.hypot(target.kart.x - h.x, target.kart.z - h.z);
        if (dist <= 2.3) {
          triggered = true;
          if (h.kind === 'oil_slick') {
            target.kart.slowTimer = Math.max(target.kart.slowTimer, 1.6);
            target.kart.yaw += 0.95;
          } else {
            target.kart.slowTimer = Math.max(target.kart.slowTimer, 2.5);
            const attacker = this.participants.get(h.ownerId);
            this.applyDamage(target, attacker, 20, 'ability');
          }
          this.pendingEvents.push({
            type: 'explosion',
            x: h.x,
            y: h.y + 0.3,
            z: h.z,
            color: h.kind === 'oil_slick' ? '#a855f7' : '#06b6d4',
            radius: 2.6,
          });
          break;
        }
      }

      if (triggered || h.ttl <= 0) {
        this.hazards.splice(i, 1);
      }
    }
  }

  private hasWallBetween(x1: number, y: number, z1: number, x2: number, z2: number): boolean {
    const samples = 6;
    for (let s = 1; s < samples; s++) {
      const t = s / samples;
      const sx = x1 + (x2 - x1) * t;
      const sz = z1 + (z2 - z1) * t;
      const res = resolveArenaCollisions(this.map, sx, y + 0.6, sz, 0.4);
      if (res.hitWall) return true;
    }
    return false;
  }

  private stepCarePackages(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.carePackages.length - 1; i >= 0; i--) {
      const pkg = this.carePackages[i];
      pkg.ttl -= dt;

      let opened = false;
      for (const opener of aliveList) {
        if (opener.kart.equippedWeapon !== null && opener.kart.weaponAmmo > 0) continue;
        if (Math.abs(opener.kart.y - pkg.y) > 2.2) continue;
        const dist = Math.hypot(opener.kart.x - pkg.x, opener.kart.z - pkg.z);
        if (dist <= 2.35) {
          opened = true;
          const picked = WEAPON_POOL[Math.floor(Math.random() * WEAPON_POOL.length)];
          opener.kart.equippedWeapon = picked;
          opener.kart.weaponAmmo = WEAPON_META[picked].ammo;
          this.pendingEvents.push({
            type: 'pickup',
            playerId: opener.id,
            boxId: pkg.id,
            weapon: picked,
          });

          // Good Karma: triggers once per opener and not from Srinivasan's own pickup
          if (opener.id !== pkg.ownerId && !pkg.openedByIds.has(opener.id)) {
            pkg.openedByIds.add(opener.id);
            const owner = this.participants.get(pkg.ownerId);
            if (owner && owner.kart.alive) {
              if (owner.kart.health < owner.kart.maxHealth * 0.5) {
                owner.kart.shield = Math.min(100, owner.kart.shield + 25);
              } else {
                owner.kart.boostTimer = Math.max(owner.kart.boostTimer, 2.0);
                owner.kart.boostMultiplier = Math.max(
                  owner.kart.boostMultiplier,
                  PICKUP_BOOST_MULTIPLIER
                );
              }
            }
          }
          break;
        }
      }

      if (opened) {
        this.carePackages.splice(i, 1);
      } else if (pkg.ttl <= 0) {
        // Unclaimed refund: half cooldown (7.5s)
        const owner = this.participants.get(pkg.ownerId);
        if (owner) {
          owner.kart.abilityCooldown = Math.max(0, owner.kart.abilityCooldown - 7.5);
        }
        this.carePackages.splice(i, 1);
      }
    }
  }

  private stepTraps(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const tr = this.traps[i];
      tr.ttl -= dt;
      if (tr.armTimer > 0) {
        tr.armTimer = Math.max(0, tr.armTimer - dt);
        continue;
      }

      let tripped = false;
      for (const target of aliveList) {
        if (target.id === tr.ownerId) continue;
        if (Math.abs(target.kart.y - tr.y) > 2.0) continue;
        const dist = Math.hypot(target.kart.x - tr.x, target.kart.z - tr.z);
        if (dist <= 2.2) {
          tripped = true;
          target.kart.slipTimer = Math.max(target.kart.slipTimer, 1.5);
          if (this.tick - target.lastTrapHitTick <= 12 * 60) {
            target.trapHitStreak += 1;
          } else {
            target.trapHitStreak = 1;
          }
          target.lastTrapHitTick = this.tick;

          if (target.trapHitStreak >= 2) {
            target.kart.stunTimer = Math.max(target.kart.stunTimer, 0.5);
            target.trapHitStreak = 0;
          }

          this.pendingEvents.push({
            type: 'sfx',
            kind: 'laugh',
            x: tr.x,
            y: tr.y + 0.5,
            z: tr.z,
          });
          break;
        }
      }

      if (tripped || tr.ttl <= 0) {
        this.traps.splice(i, 1);
      }
    }
  }

  private stepBoulders(dt: number, aliveList: SimParticipant[]): void {
    const boulderRadius = 1.95;
    for (let i = this.boulders.length - 1; i >= 0; i--) {
      const b = this.boulders[i];
      b.ttl -= dt;
      if (b.ttl <= 0 || b.hp <= 0) {
        this.boulders.splice(i, 1);
        continue;
      }

      // Solid physical wall collision for all karts
      const minDist = KART_RADIUS + boulderRadius;
      for (const p of aliveList) {
        if (Math.abs(p.kart.y - b.y) > 2.8) continue;
        const dx = p.kart.x - b.x;
        const dz = p.kart.z - b.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.max(0.001, Math.sqrt(distSq));
          const ux = dx / dist;
          const uz = dz / dist;
          p.kart.x = b.x + ux * minDist;
          p.kart.z = b.z + uz * minDist;
          p.kart.vx *= 0.6;
          p.kart.vz *= 0.6;
          p.kart.speed *= 0.65;
        }
      }
    }
  }

  private consumeContactCooldown(attackerId: string, targetId: string, cooldownSeconds: number): boolean {
    const key = `${attackerId}:${targetId}`;
    if ((this.contactHitCooldowns.get(key) ?? 0) > 0) return false;
    this.contactHitCooldowns.set(key, cooldownSeconds);
    return true;
  }

  private stepSpikeyGoRound(aliveList: SimParticipant[]): void {
    for (const attacker of aliveList) {
      if (attacker.kart.spikeyTimer <= 0) continue;
      for (const target of aliveList) {
        if (target.id === attacker.id || target.kart.dodgeTimer > 0) continue;
        if (Math.abs(target.kart.y - attacker.kart.y) > 2.2) continue;
        const dx = target.kart.x - attacker.kart.x;
        const dz = target.kart.z - attacker.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 3.35 && this.consumeContactCooldown(`spike:${attacker.id}`, target.id, 0.55)) {
          this.applyDamage(target, attacker, WEAPON_META.spikey_go_round.damage, 'spikey_go_round', attacker.kart.x, attacker.kart.z);
          if (dist > 0.01) {
            target.kart.vx += (dx / dist) * 14;
            target.kart.vz += (dz / dist) * 14;
          }
          this.pendingEvents.push({
            type: 'explosion',
            x: (attacker.kart.x + target.kart.x) * 0.5,
            y: target.kart.y + 0.7,
            z: (attacker.kart.z + target.kart.z) * 0.5,
            color: '#e2e8f0',
            radius: 2.2,
          });
        }
      }
    }
  }

  private stepFakeBoxes(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.fakeBoxes.length - 1; i >= 0; i--) {
      const fb = this.fakeBoxes[i];
      fb.ttl -= dt;
      if (fb.armTimer > 0) {
        fb.armTimer = Math.max(0, fb.armTimer - dt);
        continue;
      }

      let triggered = false;
      for (const target of aliveList) {
        if (target.id === fb.ownerId || target.kart.dodgeTimer > 0) continue;
        if (Math.abs(target.kart.y - fb.y) > 2.2) continue;
        const dist = Math.hypot(target.kart.x - fb.x, target.kart.z - fb.z);
        if (dist <= 2.4) {
          triggered = true;
          break;
        }
      }

      if (triggered) {
        const attacker = this.participants.get(fb.ownerId);
        this.pendingEvents.push({
          type: 'explosion',
          x: fb.x,
          y: fb.y + 0.7,
          z: fb.z,
          color: '#f43f5e',
          radius: 4.5,
        });
        for (const target of aliveList) {
          if (target.id === fb.ownerId) continue;
          const dist = Math.hypot(target.kart.x - fb.x, target.kart.z - fb.z);
          if (dist <= 4.5 && Math.abs(target.kart.y - fb.y) < 2.6) {
            this.applyDamage(target, attacker, fb.damage, 'fake_lootbox', fb.x, fb.z);
          }
        }
        this.fakeBoxes.splice(i, 1);
      } else if (fb.ttl <= 0) {
        this.fakeBoxes.splice(i, 1);
      }
    }
  }

  private stepProjectiles(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.ttl -= dt;

      if (proj.kind === 'homing_rocket') {
        const target = this.findNearestEnemy(proj.ownerId, proj.x, proj.z, 42);
        if (target) {
          const desiredYaw = Math.atan2(-(target.kart.x - proj.x), -(target.kart.z - proj.z));
          const currentYaw = Math.atan2(-proj.vx, -proj.vz);
          const diff = normalizeAngle(desiredYaw - currentYaw);
          const maxTurn = 3.2 * dt;
          const nextYaw = currentYaw + Math.max(-maxTurn, Math.min(maxTurn, diff));
          proj.vx = -Math.sin(nextYaw) * proj.speed;
          proj.vz = -Math.cos(nextYaw) * proj.speed;
        }
      }

      proj.x += proj.vx * dt;
      proj.z += proj.vz * dt;
      if (proj.kind === 'grenuke' || proj.kind === 'cannon_ball' || proj.kind === 'snowball') {
        const grav = proj.kind === 'grenuke' ? 26 : 12;
        proj.vy -= grav * dt;
        proj.y += proj.vy * dt;
      }

      const floorY = getFloorHeightAt(this.map, proj.x, proj.z, proj.y);
      if (proj.y < floorY + 0.55) {
        if (proj.kind === 'grenuke') {
          proj.y = floorY + 0.55;
          proj.vy = Math.abs(proj.vy) * 0.45;
          proj.vx *= 0.72;
          proj.vz *= 0.72;
        } else if (proj.kind === 'cannon_ball') {
          proj.y = floorY + 0.65;
          proj.vy = Math.max(2.5, Math.abs(proj.vy) * 0.55);
        } else if (floorY - proj.y <= 1.2) {
          proj.y = floorY + 0.75;
        } else {
          this.detonateProjectile(proj, aliveList);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      // Check decoy interception
      let hitDecoy = false;
      for (let dIdx = this.decoys.length - 1; dIdx >= 0; dIdx--) {
        const dec = this.decoys[dIdx];
        if (dec.ownerId === proj.ownerId) continue;
        if (Math.hypot(dec.x - proj.x, dec.z - proj.z) <= KART_RADIUS + 0.6) {
          this.pendingEvents.push({
            type: 'explosion',
            x: dec.x,
            y: dec.y + 0.7,
            z: dec.z,
            color: '#ec4899',
            radius: 2.5,
          });
          this.decoys.splice(dIdx, 1);
          hitDecoy = true;
          break;
        }
      }
      if (hitDecoy) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Check Harish Rock Solid boulder interception
      let hitBoulder = false;
      for (let bIdx = this.boulders.length - 1; bIdx >= 0; bIdx--) {
        const b = this.boulders[bIdx];
        if (Math.abs(proj.y - (b.y + 1.0)) > 2.4) continue;
        if (Math.hypot(b.x - proj.x, b.z - proj.z) <= 2.15) {
          b.hp -= 1;
          this.pendingEvents.push({
            type: 'explosion',
            x: proj.x,
            y: proj.y,
            z: proj.z,
            color: '#c2a378',
            radius: 1.8,
          });
          if (b.hp <= 0) {
            this.boulders.splice(bIdx, 1);
          }
          hitBoulder = true;
          break;
        }
      }
      if (hitBoulder) {
        this.projectiles.splice(i, 1);
        continue;
      }

      const hitRadius =
        KART_RADIUS +
        (proj.kind === 'machine_gun' || proj.kind === 'bullet' ? 0.38 : proj.kind === 'cannon_ball' ? 0.8 : 0.65);
      let directVictim: SimParticipant | null = null;
      for (const target of aliveList) {
        if (target.id === proj.ownerId || target.kart.dodgeTimer > 0) continue;
        if (Math.abs(target.kart.y - (proj.y - 0.8)) > 2.4) continue;
        const dx = target.kart.x - proj.x;
        const dz = target.kart.z - proj.z;
        if (dx * dx + dz * dz <= hitRadius * hitRadius) {
          directVictim = target;
          break;
        }
      }

      if (directVictim) {
        if (proj.kind === 'machine_gun' || proj.kind === 'bullet' || proj.kind === 'snowball') {
          const attacker = this.participants.get(proj.ownerId);
          this.applyDamage(
            directVictim,
            attacker,
            proj.damage,
            proj.weaponSource,
            proj.x - proj.vx * 0.05,
            proj.z - proj.vz * 0.05
          );
          if (proj.freezeSeconds && proj.freezeSeconds > 0 && directVictim.kart.invincibleTimer <= 0 && directVictim.kart.spawnProtection <= 0) {
            directVictim.kart.frozenTimer = Math.max(directVictim.kart.frozenTimer, proj.freezeSeconds);
            directVictim.kart.slowTimer = Math.max(directVictim.kart.slowTimer, 3.0);
          }
          this.pendingEvents.push({
            type: 'explosion',
            x: proj.x,
            y: proj.y,
            z: proj.z,
            color: proj.kind === 'snowball' ? '#38bdf8' : '#facc15',
            radius: proj.kind === 'snowball' ? 2.4 : 1.2,
          });
        } else {
          this.detonateProjectile(proj, aliveList, directVictim.id);
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      const wallHit = resolveArenaCollisions(this.map, proj.x, proj.y, proj.z, 0.35);
      if (wallHit.hitWall && proj.kind === 'grenuke') {
        proj.vx *= -0.5;
        proj.vz *= -0.5;
      }
      if ((wallHit.hitWall && proj.kind !== 'grenuke') || proj.ttl <= 0) {
        if (proj.kind === 'machine_gun' || proj.kind === 'bullet' || proj.kind === 'snowball') {
          this.pendingEvents.push({
            type: 'explosion',
            x: proj.x,
            y: proj.y,
            z: proj.z,
            color: proj.kind === 'snowball' ? '#38bdf8' : '#facc15',
            radius: proj.kind === 'snowball' ? 2.0 : 0.9,
          });
        } else {
          this.detonateProjectile(proj, aliveList);
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  private detonateProjectile(
    proj: SimProjectile,
    aliveList: SimParticipant[],
    directVictimId?: string
  ): void {
    const attacker = this.participants.get(proj.ownerId);
    const color =
      proj.kind === 'homing_rocket'
        ? '#ef4444'
        : proj.kind === 'grenuke'
          ? '#22c55e'
          : '#f97316';
    const radius = proj.splashRadius || ROCKET_SPLASH_RADIUS;
    this.pendingEvents.push({
      type: 'explosion',
      x: proj.x,
      y: proj.y,
      z: proj.z,
      color,
      radius,
    });

    for (const target of aliveList) {
      if (target.id === proj.ownerId) continue;
      if (Math.abs(target.kart.y - (proj.y - 0.8)) > 3.2) continue;
      if (target.id === directVictimId) {
        this.applyDamage(target, attacker, proj.damage, proj.weaponSource, proj.x - proj.vx * 0.05, proj.z - proj.vz * 0.05);
        continue;
      }
      const dist = Math.hypot(target.kart.x - proj.x, target.kart.z - proj.z);
      if (dist <= radius) {
        const fullCore = radius * 0.45;
        const falloff = dist < fullCore ? 1.0 : Math.max(0.55, 1 - (dist - fullCore) / radius);
        const dmg = Math.round(proj.damage * falloff);
        this.applyDamage(target, attacker, dmg, proj.weaponSource, proj.x, proj.z);
      }
    }
  }

  private stepMines(dt: number, aliveList: SimParticipant[]): void {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.ttl -= dt;
      if (!m.armed) {
        m.armTimer -= dt;
        if (m.armTimer <= 0) m.armed = true;
      }

      let triggered = false;
      if (m.armed) {
        for (const target of aliveList) {
          if (target.id === m.ownerId || target.kart.dodgeTimer > 0) continue;
          if (Math.abs(target.kart.y - m.y) > 2.0) continue;
          const dist = Math.hypot(target.kart.x - m.x, target.kart.z - m.z);
          if (dist <= MINE_TRIGGER_RADIUS) {
            triggered = true;
            break;
          }
        }
      }

      if (triggered) {
        const attacker = this.participants.get(m.ownerId);
        this.pendingEvents.push({
          type: 'explosion',
          x: m.x,
          y: m.y + 0.4,
          z: m.z,
          color: '#a855f7',
          radius: 3.4,
        });
        for (const target of aliveList) {
          if (target.id === m.ownerId) continue;
          const dist = Math.hypot(target.kart.x - m.x, target.kart.z - m.z);
          if (dist <= 3.4 && Math.abs(target.kart.y - m.y) < 2.4) {
            this.applyDamage(target, attacker, m.damage, 'mine');
          }
        }
        this.mines.splice(i, 1);
      } else if (m.ttl <= 0) {
        this.mines.splice(i, 1);
      }
    }
  }

  private applyDamage(
    victim: SimParticipant,
    attacker: SimParticipant | undefined,
    amount: number,
    weapon: WeaponType | 'ability',
    sourceX?: number,
    sourceZ?: number
  ): void {
    if (!victim.kart.alive || victim.kart.spawnProtection > 0 || victim.kart.invincibleTimer > 0 || amount <= 0) return;

    // Harish Passive: Got Your Back — 35% less damage when hit from behind
    let finalAmount = amount;
    if (victim.kart.markedTimer > 0) {
      finalAmount = Math.round(finalAmount * 1.25);
    }
    if (victim.characterId === 'harish') {
      const sx = sourceX ?? attacker?.kart.x;
      const sz = sourceZ ?? attacker?.kart.z;
      if (sx !== undefined && sz !== undefined) {
        const dx = sx - victim.kart.x;
        const dz = sz - victim.kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.01) {
          const fx = -Math.sin(victim.kart.yaw);
          const fz = -Math.cos(victim.kart.yaw);
          const dot = (dx * fx + dz * fz) / dist;
          if (dot < -0.2) {
            finalAmount = Math.max(1, Math.round(finalAmount * 0.65));
          }
        }
      }
    }

    let remaining = finalAmount;
    if (victim.kart.shield > 0) {
      const absorbed = Math.min(victim.kart.shield, remaining);
      victim.kart.shield -= absorbed;
      remaining -= absorbed;
    }

    if (remaining > 0) {
      victim.kart.health = Math.max(0, victim.kart.health - remaining);
    }

    // Ilakiya Showtime: getting hit clears all Style stacks
    if (victim.kart.styleStacks > 0) {
      victim.kart.styleStacks = 0;
      victim.kart.styleTimer = 0;
    }

    this.pendingEvents.push({
      type: 'hit',
      targetId: victim.id,
      attackerId: attacker?.id ?? '',
      damage: finalAmount,
      x: victim.kart.x,
      y: victim.kart.y + 0.9,
      z: victim.kart.z,
    });

    if (victim.kart.health <= 0) {
      victim.kart.alive = false;
      victim.kart.respawnTimer =
        victim.kart.underdogTier === 2 ? 2.0 : RESPAWN_DELAY_SECONDS;
      victim.kart.equippedWeapon = null;
      victim.kart.weaponAmmo = 0;
      victim.kart.speed = 0;
      victim.kart.vx = 0;
      victim.kart.vz = 0;
      victim.kart.deaths += 1;

      if (attacker && attacker.id !== victim.id) {
        attacker.kart.kills += 1;
        if (victim.characterId === 'mano') {
          victim.forgivePending = true;
        }
        if (attacker.characterId === 'keerthana' && victim.kart.markedTimer > 0) {
          attacker.kart.abilityCooldown = attacker.kart.abilityCooldown * 0.5;
        }
      }

      this.pendingEvents.push({
        type: 'explosion',
        x: victim.kart.x,
        y: victim.kart.y + 0.8,
        z: victim.kart.z,
        color: '#f97316',
        radius: 4.5,
      });

      this.pendingEvents.push({
        type: 'kill',
        killerId: attacker?.id ?? '',
        killerName: attacker?.name ?? 'Arena',
        victimId: victim.id,
        victimName: victim.name,
        weapon,
      });
    }
  }

  private respawnParticipant(p: SimParticipant): void {
    const sp = this.pickSafestSpawn(p.id);
    const kills = p.kart.kills;
    const deaths = p.kart.deaths;
    const underdogTier = p.kart.underdogTier;
    p.kart = createKartState(p.id, sp.x, sp.y, sp.z, sp.yaw, p.stats, p.characterId);
    p.kart.kills = kills;
    p.kart.deaths = deaths;
    p.kart.underdogTier = underdogTier;
    if (p.forgivePending) {
      p.kart.forgiveUpgradeTimer = 20.0;
      p.forgivePending = false;
    }
    p.kart.spawnProtection = SPAWN_PROTECTION_SECONDS;
    p.fireCooldown = 0;
  }

  private pickSafestSpawn(excludeId?: string) {
    let bestSpawn = this.map.spawnPoints[0];
    let bestMinDist = -1;

    for (const sp of this.map.spawnPoints) {
      let minDist = Infinity;
      for (const p of this.participants.values()) {
        if (p.id === excludeId || !p.kart.alive) continue;
        const d = Math.hypot(p.kart.x - sp.x, p.kart.z - sp.z);
        if (d < minDist) minDist = d;
      }
      if (minDist === Infinity) return sp;
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSpawn = sp;
      }
    }
    return bestSpawn;
  }

  private findNearestEnemy(ownerId: string, x: number, z: number, maxRange: number): SimParticipant | null {
    let best: SimParticipant | null = null;
    let bestDist = maxRange;
    for (const p of this.participants.values()) {
      if (p.id === ownerId || !p.kart.alive || p.kart.invisibleTimer > 0) continue;
      const d = Math.hypot(p.kart.x - x, p.kart.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  private isPathBlocked(x: number, y: number, z: number, angle: number, dist: number): boolean {
    const px = x - Math.sin(angle) * dist;
    const pz = z - Math.cos(angle) * dist;
    const check = resolveArenaCollisions(this.map, px, y, pz, KART_RADIUS + 0.35);
    return check.hitWall || check.hitBumperId !== null;
  }

  private computeBotInput(bot: SimParticipant, dt: number): PlayerInput {
    bot.botDecisionTimer -= dt;
    const k = bot.kart;
    let shouldFire = false;
    let shouldAbility = false;

    // 1. Stuck recovery: reverse & turn away if pinned against a wall or deck corner
    if (bot.botReverseTimer > 0) {
      bot.botReverseTimer = Math.max(0, bot.botReverseTimer - dt);
      if (bot.botReverseTimer === 0) {
        bot.botTargetAngle = k.yaw + bot.botReverseSteer * (Math.PI * 0.75);
        bot.botDecisionTimer = 1.6;
      }
      return {
        seq: 0,
        throttle: -1.0,
        steer: bot.botReverseSteer,
        drift: false,
        fire: false,
        ability: false,
      };
    }

    const worldSpeed = Math.hypot(k.vx, k.vz);
    if (worldSpeed < 3.2) {
      bot.botStuckTimer += dt;
      if (bot.botStuckTimer > 0.5) {
        bot.botStuckTimer = 0;
        bot.botReverseTimer = 0.9;
        bot.botReverseSteer = Math.random() < 0.5 ? 1 : -1;
      }
    } else {
      bot.botStuckTimer = Math.max(0, bot.botStuckTimer - dt * 2);
    }

    const nearEdge =
      Math.abs(k.x) > this.map.halfWidth - 11 || Math.abs(k.z) > this.map.halfDepth - 11;

    const enemy = this.findNearestEnemy(bot.id, k.x, k.z, 50);

    if (nearEdge) {
      bot.botTargetAngle = Math.atan2(k.x, k.z);
      bot.botDecisionTimer = 0.65;
    } else if (k.equippedWeapon && enemy) {
      bot.botTargetAngle = Math.atan2(-(enemy.kart.x - k.x), -(enemy.kart.z - k.z));
      const diff = Math.abs(normalizeAngle(bot.botTargetAngle - k.yaw));

      const distToEnemy = Math.hypot(enemy.kart.x - k.x, enemy.kart.z - k.z);
      if (
        k.equippedWeapon === 'shield' ||
        k.equippedWeapon === 'speed_boost' ||
        k.equippedWeapon === 'fake_lootbox' ||
        (k.equippedWeapon === 'invincibility' && distToEnemy < 20) ||
        (k.equippedWeapon === 'spikey_go_round' && distToEnemy < 14) ||
        (k.equippedWeapon === 'nuke' && distToEnemy < 18) ||
        (k.equippedWeapon === 'shockwave' && distToEnemy < 7)
      ) {
        shouldFire = true;
      } else if (diff < 0.28 && distToEnemy < 34) {
        shouldFire = true;
      }
    } else if (bot.botDecisionTimer <= 0) {
      let nearestBoxAngle: number | null = null;
      let nearestDist = Infinity;
      for (const mb of this.map.mysteryBoxes) {
        if ((this.boxTimers.get(mb.id) ?? 0) > 0) continue;
        // Prefer boxes on same elevation unless close to a ramp
        if (Math.abs(mb.y - k.y) > 1.5 && Math.hypot(mb.x - k.x, mb.z - k.z) > 22) continue;
        const d = Math.hypot(mb.x - k.x, mb.z - k.z);
        if (d < nearestDist) {
          nearestDist = d;
          nearestBoxAngle = Math.atan2(-(mb.x - k.x), -(mb.z - k.z));
        }
      }
      bot.botTargetAngle =
        nearestBoxAngle !== null ? nearestBoxAngle : k.yaw + (Math.random() - 0.5) * 1.5;
      bot.botDecisionTimer = 0.75 + Math.random() * 0.7;
    }

    if (k.abilityCooldown === 0 && enemy && Math.hypot(enemy.kart.x - k.x, enemy.kart.z - k.z) < 16) {
      shouldAbility = Math.random() < 0.05;
    }

    // 2. Forward 3-whisker obstacle avoidance
    let angleDiff = normalizeAngle(bot.botTargetAngle - k.yaw);
    const centerBlocked = this.isPathBlocked(k.x, k.y, k.z, k.yaw, 5.4);
    if (centerBlocked) {
      const leftBlocked = this.isPathBlocked(k.x, k.y, k.z, k.yaw + 0.65, 5.2);
      const rightBlocked = this.isPathBlocked(k.x, k.y, k.z, k.yaw - 0.65, 5.2);
      if (!leftBlocked && rightBlocked) {
        angleDiff = 1.0;
      } else if (!rightBlocked && leftBlocked) {
        angleDiff = -1.0;
      } else {
        angleDiff = angleDiff >= 0 ? 1.0 : -1.0;
      }
      bot.botTargetAngle = k.yaw + angleDiff;
    }

    const steer = Math.max(-1, Math.min(1, angleDiff * 1.8));
    const drift = Math.abs(angleDiff) > 0.85 && k.speed > 10 && !centerBlocked;

    return {
      seq: 0,
      throttle: 0.9,
      steer,
      drift,
      fire: shouldFire,
      ability: shouldAbility,
    };
  }

  public getSnapshot(flushEvents = true): WorldStateSnapshot {
    const karts: WorldKartSnapshot[] = Array.from(this.participants.values()).map((p) => ({
      ...p.kart,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      lastAckSeq: p.lastAckSeq,
    }));

    const projectiles: ProjectileSnapshot[] = this.projectiles.map((p) => ({
      id: p.id,
      ownerId: p.ownerId,
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
    }));

    const mines: MineSnapshot[] = this.mines.map((m) => ({
      id: m.id,
      ownerId: m.ownerId,
      x: m.x,
      y: m.y,
      z: m.z,
      armed: m.armed,
    }));

    const hazards: HazardSnapshot[] = this.hazards.map((h) => ({
      id: h.id,
      ownerId: h.ownerId,
      kind: h.kind,
      x: h.x,
      y: h.y,
      z: h.z,
    }));

    const turrets: TurretSnapshot[] = this.turrets.map((t) => ({
      id: t.id,
      ownerId: t.ownerId,
      x: t.x,
      y: t.y,
      z: t.z,
      yaw: t.yaw,
    }));

    const decoys: DecoySnapshot[] = this.decoys.map((d) => ({
      id: d.id,
      ownerId: d.ownerId,
      characterId: d.characterId,
      x: d.x,
      y: d.y,
      z: d.z,
      yaw: d.yaw,
    }));

    const carePackages: CarePackageSnapshot[] = this.carePackages.map((c) => ({
      id: c.id,
      ownerId: c.ownerId,
      x: c.x,
      y: c.y,
      z: c.z,
    }));

    const traps: TrapMarkerSnapshot[] = this.traps.map((t) => ({
      id: t.id,
      ownerId: t.ownerId,
      mark: t.mark,
      x: t.x,
      y: t.y,
      z: t.z,
    }));

    const boulders: BoulderSnapshot[] = this.boulders.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      x: b.x,
      y: b.y,
      z: b.z,
      hp: b.hp,
    }));

    const fakeBoxes: FakeBoxSnapshot[] = this.fakeBoxes.map((fb) => ({
      id: fb.id,
      ownerId: fb.ownerId,
      x: fb.x,
      y: fb.y,
      z: fb.z,
    }));

    const boxes: MysteryBoxState[] = this.map.mysteryBoxes.map((mb) => ({
      id: mb.id,
      active: (this.boxTimers.get(mb.id) ?? 0) === 0,
    }));

    const healPads: HealPadState[] = this.map.healPads.map((hp) => ({
      id: hp.id,
      active: (this.healPadTimers.get(hp.id) ?? 0) === 0,
    }));

    const events = flushEvents ? this.pendingEvents.splice(0, this.pendingEvents.length) : [];

    return {
      tick: this.tick,
      serverTime: Date.now(),
      matchTimeRemaining: this.matchTimeRemaining,
      karts,
      projectiles,
      mines,
      hazards,
      turrets,
      decoys,
      carePackages,
      traps,
      boulders,
      fakeBoxes,
      boxes,
      healPads,
      events,
    };
  }
}
