/**
 * Global game constants shared by client prediction and server authority.
 * Edit these values to tune match rules, physics feel, and networking.
 */

export const GAME_TITLE = 'Bumper Blitz';

// Match & room rules
export const MAX_PLAYERS_PER_ROOM = 10;
export const MATCH_DURATION_SECONDS = 180; // 3 minutes
export const RESPAWN_DELAY_SECONDS = 3;
export const SPAWN_PROTECTION_SECONDS = 2.5;
export const MYSTERY_BOX_RESPAWN_SECONDS = 8;

// Simulation & networking
export const PHYSICS_TICK_HZ = 60;
export const PHYSICS_FIXED_DT = 1 / PHYSICS_TICK_HZ;
export const SERVER_BROADCAST_HZ = 20;

// Kart collision & world physics
export const KART_RADIUS = 1.35;
export const KART_HEIGHT = 1.2;
export const GRAVITY = 34;

// Drift & boost tuning
export const DRIFT_CHARGE_TIME_TIER1 = 0.7; // seconds holding drift for mini-boost
export const DRIFT_CHARGE_TIME_TIER2 = 1.5; // seconds holding drift for super-boost
export const DRIFT_BOOST_DURATION_TIER1 = 0.75;
export const DRIFT_BOOST_DURATION_TIER2 = 1.25;
export const DRIFT_BOOST_MULTIPLIER = 1.28;
export const PICKUP_BOOST_MULTIPLIER = 1.38;
export const PICKUP_BOOST_DURATION = 2.2;

// Default kart base stats (tuned for crisp, controllable arena combat)
export const DEFAULT_KART_STATS = {
  maxSpeed: 20,
  acceleration: 26,
  handling: 2.25,
  maxHealth: 100,
} as const;

export const WEAPON_META = {
  rocket: { label: 'Rockets', ammo: 1, color: '#f97316', damage: 110, speed: 42, cooldown: 0.28 },
  homing_rocket: { label: 'Homing Missile', ammo: 1, color: '#ef4444', damage: 95, speed: 34, cooldown: 0.28 },
  machine_gun: { label: 'Machine Gun', ammo: 12, color: '#facc15', damage: 22, speed: 56, cooldown: 0.09 },
  bullets: { label: 'Bullets', ammo: 4, color: '#fde047', damage: 45, speed: 64, cooldown: 0.16 },
  cannon_balls: { label: 'Cannon Balls', ammo: 2, color: '#fb923c', damage: 105, speed: 34, cooldown: 0.34 },
  nuke: { label: 'Nuke', ammo: 1, color: '#facc15', damage: 160, speed: 0, cooldown: 0.35 },
  lob_grenuke: { label: 'Lob-Grenuke', ammo: 1, color: '#22c55e', damage: 135, speed: 24, cooldown: 0.32 },
  snowball_launcher: { label: 'Snowball Launcher', ammo: 2, color: '#38bdf8', damage: 45, speed: 38, cooldown: 0.26 },
  mine: { label: 'Mining', ammo: 2, color: '#a855f7', damage: 115, speed: 0, cooldown: 0.28 },
  spikey_go_round: { label: 'Spikey-Go-Round', ammo: 1, color: '#e2e8f0', damage: 60, speed: 0, cooldown: 0.25 },
  invincibility: { label: 'Invincibility', ammo: 1, color: '#fde047', damage: 120, speed: 0, cooldown: 0.25 },
  fake_lootbox: { label: 'Fake Lootbox', ammo: 1, color: '#f43f5e', damage: 120, speed: 0, cooldown: 0.25 },
  shield: { label: 'Energy Shield', ammo: 1, color: '#38bdf8', damage: 0, speed: 0, cooldown: 0.2 },
  speed_boost: { label: 'Turbo Nitro', ammo: 1, color: '#22c55e', damage: 0, speed: 0, cooldown: 0.2 },
  shockwave: { label: 'Pulse Wave', ammo: 1, color: '#ec4899', damage: 65, speed: 0, cooldown: 0.25 },
} as const;

export const SHIELD_AMOUNT = 60;
export const SHOCKWAVE_RADIUS = 8.0;
export const ROCKET_SPLASH_RADIUS = 4.0;
export const CANNON_SPLASH_RADIUS = 5.2;
export const GRENUKE_SPLASH_RADIUS = 9.5;
export const NUKE_RADIUS = 22.0;
export const MINE_TRIGGER_RADIUS = 2.4;
export const MINE_TTL_SECONDS = 22;
