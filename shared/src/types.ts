/**
 * Core shared data structures for Bumper Blitz.
 */

export type AbilityId =
  | 'dash'
  | 'oil_slick'
  | 'decoy'
  | 'shield_pulse'
  | 'magnet'
  | 'turret'
  | 'reverse_missile'
  | 'invisibility'
  | 'emp'
  | 'overcharge'
  | 'ram_bumper'
  | 'drift_master'
  | 'repair'
  | 'cryo_mine'
  | 'twin_shot'
  | 'underdog'
  | 'care_package'
  | 'mind_games'
  | 'pirouette'
  | 'tic_tac_trap'
  | 'air_horn'
  | 'open_hand'
  | 'rock_solid'
  | 'thumbs_up'
  | 'cda_ping';

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  bodyColor: string;
  accentColor: string;
  helmetColor: string;
  modelUrl: string;
  avatarUrl?: string;
  bars: {
    speed: number;
    acceleration: number;
    handling: number;
    health: number;
  };
  stats: KartStats;
  ability: {
    id: AbilityId;
    name: string;
    kind: 'active' | 'passive';
    cooldown: number;
    description: string;
  };
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface KartStats {
  /** Maximum forward speed in world units/sec */
  maxSpeed: number;
  /** Acceleration rate in world units/sec^2 */
  acceleration: number;
  /** Base turning rate in radians/sec */
  handling: number;
  /** Maximum hit points */
  maxHealth: number;
}

export interface PlayerInput {
  /** Sequence number for client-side prediction & reconciliation */
  seq: number;
  /** -1 (reverse/brake) to +1 (throttle) */
  throttle: number;
  /** -1 (right) to +1 (left) in standard Y-up right-handed coordinates */
  steer: number;
  /** Holding Shift to drift */
  drift: boolean;
  /** Pressing Space to fire equipped weapon */
  fire: boolean;
  /** Pressing E / Q for character signature ability */
  ability: boolean;
}

export interface KartState {
  id: string;
  x: number;
  y: number;
  z: number;
  /** Heading angle in radians (0 = +Z or -Z? Let's define 0 = facing -Z (north) for intuitive Three.js camera) */
  yaw: number;
  /** Forward scalar speed along heading (can be negative when reversing) */
  speed: number;
  /** World horizontal velocity X/Z for smooth tire grip & drift momentum */
  vx: number;
  vz: number;
  /** Vertical velocity for ramps and jumps */
  vy: number;
  /** Whether the kart is currently touching the floor or a ramp */
  grounded: boolean;
  /** Current lateral drift direction: -1 right, 0 none, 1 left */
  driftDir: number;
  /** Accumulated drift charge time in seconds */
  driftCharge: number;
  /** Remaining turbo boost timer in seconds */
  boostTimer: number;
  /** Active boost speed multiplier */
  boostMultiplier: number;
  /** Visual wheel steer angle (-1..1) */
  steerVisual: number;
  /** Visual wheel spin angle in radians */
  wheelSpin: number;
  /** Current health */
  health: number;
  /** Maximum health */
  maxHealth: number;
  /** Current shield points */
  shield: number;
  /** Remaining spawn invulnerability timer */
  spawnProtection: number;
  /** Whether kart is alive (false during 3s respawn countdown) */
  alive: boolean;
  /** Remaining respawn countdown seconds */
  respawnTimer: number;
  /** Currently held weapon/power */
  equippedWeapon: WeaponType | null;
  /** Remaining ammo for equipped weapon */
  weaponAmmo: number;
  /** Eliminations scored */
  kills: number;
  /** Times eliminated */
  deaths: number;
  /** Selected character ID */
  characterId: string;
  /** Remaining ability cooldown seconds */
  abilityCooldown: number;
  /** Remaining invisibility seconds */
  invisibleTimer: number;
  /** Remaining slow/oil/cryo debuff seconds */
  slowTimer: number;
  /** Remaining overcharge (+40% dmg) seconds */
  overchargeTimer: number;
  /** Active passive tier (e.g., Srinath Underdog: 0 = inactive, 1 = +10%, 2 = +20%) */
  underdogTier: 0 | 1 | 2;
  /** Sakthi Mind Games: remaining reversed-steering seconds */
  reversedControlsTimer: number;
  /** Sakthi Mind Games post-hit immunity timer */
  mindGamesImmuneTimer: number;
  /** Ilakiya Pirouette: remaining projectile dodge frames (0.6s) */
  dodgeTimer: number;
  /** Ilakiya Showtime: style stacks (0..3) and refresh timer */
  styleStacks: number;
  styleTimer: number;
  /** Girish Tic-Tac-Trap: steering disabled while > 0 */
  slipTimer: number;
  /** Nagaraj Air Horn / combo spin-out: kart stunned while > 0 */
  stunTimer: number;
  /** Mano Forgive and Move On: next weapon pickup upgraded within 20s */
  forgiveUpgradeTimer: number;
  /** Keerthana CDA Ping: target marked for +25% incoming damage */
  markedTimer: number;
  /** Invincibility star power: immune to damage + ramming KO */
  invincibleTimer: number;
  /** Spikey-Go-Round: orbiting melee spikes around kart */
  spikeyTimer: number;
  /** Snowball Launcher freeze: immobile icy state */
  frozenTimer: number;
}

export type WeaponType =
  | 'rocket'
  | 'homing_rocket'
  | 'machine_gun'
  | 'bullets'
  | 'cannon_balls'
  | 'nuke'
  | 'lob_grenuke'
  | 'snowball_launcher'
  | 'mine'
  | 'spikey_go_round'
  | 'invincibility'
  | 'fake_lootbox'
  | 'shield'
  | 'speed_boost'
  | 'shockwave';

export interface BoxObstacle {
  id: string;
  x: number;
  y: number; // bottom Y
  z: number;
  width: number;  // full size along X
  height: number; // full size along Y
  depth: number;  // full size along Z
  color: string;
  kind: 'wall' | 'pillar' | 'alcove' | 'platform';
}

export interface RampDef {
  id: string;
  /** Center X, Z of the ramp footprint */
  x: number;
  z: number;
  /** Full width (perpendicular to slope) and length (along slope) */
  width: number;
  length: number;
  /** Height at the top end of the ramp */
  height: number;
  /** Direction the ramp climbs toward: '+z' | '-z' | '+x' | '-x' */
  climbDir: '+z' | '-z' | '+x' | '-x';
  color: string;
}

export interface MysteryBoxSpawn {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface SpawnPoint {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface BoostPadDef {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
}

export interface JumpPadDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  launchVy: number;
}

export interface BumperDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  color: string;
}

export interface HealPadDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface ArenaMap {
  name: string;
  halfWidth: number;
  halfDepth: number;
  wallHeight: number;
  obstacles: BoxObstacle[];
  ramps: RampDef[];
  /** Elevated flat decks connected to ramps */
  decks: BoxObstacle[];
  mysteryBoxes: MysteryBoxSpawn[];
  spawnPoints: SpawnPoint[];
  boostPads: BoostPadDef[];
  jumpPads: JumpPadDef[];
  bumpers: BumperDef[];
  healPads: HealPadDef[];
}

// ---------- Multiplayer Lobby & Sync Types (Milestone B+) ----------

export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'finished';

export interface LobbyPlayerInfo {
  id: string;
  name: string;
  color: string;
  characterId: string;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
}

export interface RoomStateSnapshot {
  roomCode: string;
  isPrivate: boolean;
  phase: RoomPhase;
  countdownSeconds: number;
  maxPlayers: number;
  hostId: string;
  players: LobbyPlayerInfo[];
}

export interface WorldKartSnapshot extends KartState {
  name: string;
  color: string;
  isBot: boolean;
  lastAckSeq: number;
}

export interface ProjectileSnapshot {
  id: string;
  ownerId: string;
  kind: 'rocket' | 'homing_rocket' | 'machine_gun' | 'bullet' | 'cannon_ball' | 'grenuke' | 'snowball';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy?: number;
  vz: number;
}

export interface FakeBoxSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
}

export interface MineSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  armed: boolean;
}

export interface HazardSnapshot {
  id: string;
  ownerId: string;
  kind: 'oil_slick' | 'cryo_mine';
  x: number;
  y: number;
  z: number;
}

export interface TurretSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface DecoySnapshot {
  id: string;
  ownerId: string;
  characterId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface CarePackageSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
}

export interface TrapMarkerSnapshot {
  id: string;
  ownerId: string;
  mark: 'X' | 'O';
  x: number;
  y: number;
  z: number;
}

export interface BoulderSnapshot {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  hp: number;
}

export interface MysteryBoxState {
  id: string;
  active: boolean;
}

export interface HealPadState {
  id: string;
  active: boolean;
}

export type CombatEvent =
  | {
      type: 'explosion';
      x: number;
      y: number;
      z: number;
      color: string;
      radius: number;
    }
  | {
      type: 'hit';
      targetId: string;
      attackerId: string;
      damage: number;
      x: number;
      y: number;
      z: number;
    }
  | {
      type: 'kill';
      killerId: string;
      killerName: string;
      victimId: string;
      victimName: string;
      weapon: WeaponType | 'ability';
    }
  | {
      type: 'pickup';
      playerId: string;
      boxId: string;
      weapon: WeaponType;
    }
  | {
      type: 'sfx';
      kind: 'squeak' | 'laugh' | 'airhorn' | 'heart' | 'cheer' | 'ping';
      x: number;
      y: number;
      z: number;
    };

export interface WorldStateSnapshot {
  tick: number;
  serverTime: number;
  matchTimeRemaining: number;
  karts: WorldKartSnapshot[];
  projectiles: ProjectileSnapshot[];
  mines: MineSnapshot[];
  hazards: HazardSnapshot[];
  turrets: TurretSnapshot[];
  decoys: DecoySnapshot[];
  carePackages: CarePackageSnapshot[];
  traps: TrapMarkerSnapshot[];
  boulders: BoulderSnapshot[];
  fakeBoxes: FakeBoxSnapshot[];
  boxes: MysteryBoxState[];
  healPads: HealPadState[];
  events: CombatEvent[];
}

export interface JoinRoomAck {
  ok: boolean;
  playerId?: string;
  roomState?: RoomStateSnapshot;
  reason?: 'ROOM_FULL' | 'ROOM_NOT_FOUND' | 'INVALID_REQUEST';
  message?: string;
}

export interface ClientToServerEvents {
  quickPlay: (
    payload: { playerName: string; characterId?: string; reconnectToken?: string },
    ack: (res: JoinRoomAck) => void
  ) => void;
  createPrivateRoom: (
    payload: { playerName: string; characterId?: string; reconnectToken?: string },
    ack: (res: JoinRoomAck) => void
  ) => void;
  joinRoom: (
    payload: { roomCode: string; playerName: string; characterId?: string; reconnectToken?: string },
    ack: (res: JoinRoomAck) => void
  ) => void;
  selectCharacter: (payload: { characterId: string }) => void;
  leaveRoom: () => void;
  setReady: (payload: { ready: boolean }) => void;
  startMatch: () => void;
  playAgain: () => void;
  addBot: () => void;
  removeBot: () => void;
  playerInput: (input: PlayerInput) => void;
}

export interface ServerToClientEvents {
  roomState: (state: RoomStateSnapshot) => void;
  worldState: (state: WorldStateSnapshot) => void;
  roomError: (payload: { message: string }) => void;
}
