import { Server } from 'socket.io';
import {
  ARENA_MAP,
  CHARACTERS,
  ClientToServerEvents,
  DEFAULT_CHARACTER_ID,
  getCharacterById,
  LobbyPlayerInfo,
  MAX_PLAYERS_PER_ROOM,
  PHYSICS_FIXED_DT,
  PlayerInput,
  RoomPhase,
  RoomStateSnapshot,
  SERVER_BROADCAST_HZ,
  ServerToClientEvents,
  SimulationWorld,
} from '@bumper-blitz/shared';

const PLAYER_COLORS = [
  '#ef4444',
  '#38bdf8',
  '#22c55e',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#f97316',
  '#84cc16',
  '#6366f1',
];

const RECONNECT_GRACE_MS = 15_000;

interface ConnectionMeta {
  id: string;
  socketId: string | null;
  reconnectToken: string;
  name: string;
  color: string;
  characterId: string;
  ready: boolean;
  isBot: boolean;
  connected: boolean;
  disconnectTimer: NodeJS.Timeout | null;
  pendingInputs: PlayerInput[];
  latestInput: PlayerInput;
}

const NEUTRAL_INPUT: PlayerInput = {
  seq: 0,
  throttle: 0,
  steer: 0,
  drift: false,
  fire: false,
  ability: false,
};

/**
 * Authoritative multiplayer room powered by shared SimulationWorld.
 */
export class GameRoom {
  public readonly code: string;
  public readonly isPrivate: boolean;
  public phase: RoomPhase = 'lobby';
  public hostId = '';

  private readonly io: Server<ClientToServerEvents, ServerToClientEvents>;
  private readonly onEmpty: (code: string) => void;
  private readonly connections = new Map<string, ConnectionMeta>();
  private readonly sim = new SimulationWorld(ARENA_MAP);

  private countdownSeconds = 0;
  private countdownAccum = 0;
  private simInterval: NodeJS.Timeout | null = null;
  private lastTickAtMs = 0;
  private simAccum = 0;
  private broadcastAccum = 0;
  private botCounter = 0;

  constructor(
    code: string,
    isPrivate: boolean,
    io: Server<ClientToServerEvents, ServerToClientEvents>,
    onEmpty: (code: string) => void
  ) {
    this.code = code;
    this.isPrivate = isPrivate;
    this.io = io;
    this.onEmpty = onEmpty;
  }

  public get playerCount(): number {
    return this.connections.size;
  }

  public get humanCount(): number {
    let count = 0;
    for (const c of this.connections.values()) {
      if (!c.isBot) count++;
    }
    return count;
  }

  public isFull(): boolean {
    return this.connections.size >= MAX_PLAYERS_PER_ROOM;
  }

  public findByReconnectToken(token?: string): ConnectionMeta | undefined {
    if (!token) return undefined;
    for (const c of this.connections.values()) {
      if (!c.isBot && c.reconnectToken === token) return c;
    }
    return undefined;
  }

  public findBySocketId(socketId: string): ConnectionMeta | undefined {
    for (const c of this.connections.values()) {
      if (c.socketId === socketId) return c;
    }
    return undefined;
  }

  public addOrReconnectPlayer(
    socketId: string,
    playerName: string,
    reconnectToken: string,
    requestedCharId?: string
  ): { ok: true; playerId: string } | { ok: false; reason: 'ROOM_FULL'; message: string } {
    const existing = this.findByReconnectToken(reconnectToken);
    if (existing) {
      if (existing.disconnectTimer) {
        clearTimeout(existing.disconnectTimer);
        existing.disconnectTimer = null;
      }
      existing.socketId = socketId;
      existing.connected = true;
      existing.name = this.sanitizeName(playerName, existing.name);
      const simP = this.sim.participants.get(existing.id);
      if (simP) simP.name = existing.name;
      this.broadcastRoomState();
      return { ok: true, playerId: existing.id };
    }

    if (this.isFull()) {
      return {
        ok: false,
        reason: 'ROOM_FULL',
        message: `Room ${this.code} is full (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM} players). Create a new room or join another!`,
      };
    }

    const idx = this.connections.size;
    const id = `p-${Math.random().toString(36).slice(2, 9)}`;
    const charDef = getCharacterById(requestedCharId ?? DEFAULT_CHARACTER_ID);
    const color = charDef.bodyColor || this.pickAvailableColor();
    const name = this.sanitizeName(playerName, `Racer ${idx + 1}`);

    this.connections.set(id, {
      id,
      socketId,
      reconnectToken,
      name,
      color,
      characterId: charDef.id,
      ready: false,
      isBot: false,
      connected: true,
      disconnectTimer: null,
      pendingInputs: [],
      latestInput: { ...NEUTRAL_INPUT },
    });

    this.sim.addParticipant({
      id,
      name,
      color,
      characterId: charDef.id,
      isBot: false,
    });

    if (!this.hostId) {
      this.hostId = id;
    }

    this.evaluateLobbyCountdown();
    this.broadcastRoomState();
    return { ok: true, playerId: id };
  }

  public selectCharacter(socketId: string, characterId: string): void {
    const c = this.findBySocketId(socketId);
    if (!c || this.phase === 'playing') return;
    const charDef = getCharacterById(characterId);
    c.characterId = charDef.id;
    c.color = charDef.bodyColor;
    this.sim.setParticipantCharacter(c.id, charDef.id);
    this.broadcastRoomState();
  }

  public addBot(requesterSocketId: string): void {
    const requester = this.findBySocketId(requesterSocketId);
    if (!requester || requester.id !== this.hostId) return;
    if (this.isFull()) return;

    const id = `bot-${++this.botCounter}`;
    const botChar = CHARACTERS[this.botCounter % CHARACTERS.length];
    const name = `${botChar.name} (Bot)`;
    const color = botChar.bodyColor;

    this.connections.set(id, {
      id,
      socketId: null,
      reconnectToken: '',
      name,
      color,
      characterId: botChar.id,
      ready: true,
      isBot: true,
      connected: true,
      disconnectTimer: null,
      pendingInputs: [],
      latestInput: { ...NEUTRAL_INPUT },
    });

    this.sim.addParticipant({
      id,
      name,
      color,
      characterId: botChar.id,
      isBot: true,
    });
    this.broadcastRoomState();
  }

  public removeBot(requesterSocketId: string): void {
    const requester = this.findBySocketId(requesterSocketId);
    if (!requester || requester.id !== this.hostId) return;

    const bots = Array.from(this.connections.values()).filter((c) => c.isBot);
    const lastBot = bots[bots.length - 1];
    if (!lastBot) return;

    this.connections.delete(lastBot.id);
    this.sim.removeParticipant(lastBot.id);
    this.broadcastRoomState();
  }

  public setReady(socketId: string, ready: boolean): void {
    const c = this.findBySocketId(socketId);
    if (!c || this.phase === 'playing') return;
    c.ready = ready;
    this.evaluateLobbyCountdown();
    this.broadcastRoomState();
  }

  public startMatchByHost(socketId: string): void {
    const c = this.findBySocketId(socketId);
    if (!c || c.id !== this.hostId || this.phase === 'playing') return;
    this.beginMatch();
  }

  public playAgainByHost(socketId: string): void {
    const c = this.findBySocketId(socketId);
    if (!c || c.id !== this.hostId || this.phase !== 'finished') return;
    this.beginMatch();
  }

  public queueInput(socketId: string, input: PlayerInput): void {
    if (this.phase !== 'playing') return;
    const c = this.findBySocketId(socketId);
    if (!c) return;

    const sanitized: PlayerInput = {
      seq: input.seq,
      throttle: Math.max(-1, Math.min(1, Number(input.throttle) || 0)),
      steer: Math.max(-1, Math.min(1, Number(input.steer) || 0)),
      drift: Boolean(input.drift),
      fire: Boolean(input.fire),
      ability: Boolean(input.ability),
    };

    // Cap input buffer tightly (~5 frames = 83ms max) to avoid half-second lag spikes,
    // while preserving edge-triggered fire/ability presses across coalesced inputs.
    if (c.pendingInputs.length >= 6) {
      const preservedFire = c.pendingInputs.some((p) => p.fire);
      const preservedAbility = c.pendingInputs.some((p) => p.ability);
      sanitized.fire = sanitized.fire || preservedFire;
      sanitized.ability = sanitized.ability || preservedAbility;
      c.pendingInputs = [sanitized];
    } else {
      c.pendingInputs.push(sanitized);
    }
    c.latestInput = sanitized;
  }

  public handleDisconnect(socketId: string, immediate: boolean): void {
    const c = this.findBySocketId(socketId);
    if (!c) return;

    c.socketId = null;
    c.connected = false;

    if (immediate) {
      this.removeParticipant(c.id);
      return;
    }

    c.disconnectTimer = setTimeout(() => {
      this.removeParticipant(c.id);
    }, RECONNECT_GRACE_MS);

    this.broadcastRoomState();
  }

  private removeParticipant(id: string): void {
    const c = this.connections.get(id);
    if (!c) return;
    if (c.disconnectTimer) clearTimeout(c.disconnectTimer);
    this.connections.delete(id);
    this.sim.removeParticipant(id);

    if (this.humanCount === 0) {
      this.destroy();
      this.onEmpty(this.code);
      return;
    }

    if (this.hostId === id) {
      const nextHuman = Array.from(this.connections.values()).find((x) => !x.isBot);
      if (nextHuman) {
        this.hostId = nextHuman.id;
      }
    }

    this.evaluateLobbyCountdown();
    this.broadcastRoomState();
  }

  private evaluateLobbyCountdown(): void {
    if (this.phase === 'playing') return;
    const humans = Array.from(this.connections.values()).filter((c) => !c.isBot);
    const readyHumans = humans.filter((c) => c.ready).length;

    if (humans.length >= 2 && readyHumans >= 2) {
      if (this.phase === 'lobby') {
        this.phase = 'countdown';
        this.countdownSeconds = 5;
        this.countdownAccum = 0;
        this.ensureSimLoop();
      }
    } else if (this.phase === 'countdown') {
      this.phase = 'lobby';
      this.countdownSeconds = 0;
      this.stopSimLoopIfIdle();
    }
  }

  private beginMatch(): void {
    this.phase = 'playing';
    this.countdownSeconds = 0;
    this.sim.resetWorld();

    for (const c of this.connections.values()) {
      c.pendingInputs = [];
      c.latestInput = { ...NEUTRAL_INPUT };
    }

    this.ensureSimLoop();
    this.broadcastRoomState();
    this.broadcastWorldState();
  }

  private ensureSimLoop(): void {
    if (this.simInterval) return;
    this.lastTickAtMs = Date.now();
    this.simAccum = 0;
    this.simInterval = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.1, Math.max(0, (now - this.lastTickAtMs) / 1000));
      this.lastTickAtMs = now;
      this.simAccum += dt;
      let steps = 0;
      while (this.simAccum >= PHYSICS_FIXED_DT && steps < 4) {
        this.stepTick();
        this.simAccum -= PHYSICS_FIXED_DT;
        steps++;
      }
      if (steps >= 4) {
        this.simAccum = 0;
      }
    }, 1000 / 60);
  }

  private stopSimLoopIfIdle(): void {
    if ((this.phase === 'lobby' || this.phase === 'finished') && this.simInterval) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
  }

  private stepTick(): void {
    if (this.phase === 'countdown') {
      this.countdownAccum += PHYSICS_FIXED_DT;
      if (this.countdownAccum >= 1) {
        this.countdownAccum -= 1;
        this.countdownSeconds -= 1;
        if (this.countdownSeconds <= 0) {
          this.beginMatch();
          return;
        }
        this.broadcastRoomState();
      }
      return;
    }

    if (this.phase !== 'playing') return;

    const inputsById = new Map<string, PlayerInput>();
    for (const c of this.connections.values()) {
      if (c.isBot) continue;
      const nextInput = c.pendingInputs.shift() ?? c.latestInput;
      c.latestInput = { ...nextInput, fire: false, ability: false };
      inputsById.set(c.id, nextInput);
    }

    this.sim.step(PHYSICS_FIXED_DT, inputsById);

    this.broadcastAccum += PHYSICS_FIXED_DT;
    if (this.broadcastAccum >= 1 / SERVER_BROADCAST_HZ) {
      this.broadcastAccum -= 1 / SERVER_BROADCAST_HZ;
      this.broadcastWorldState();
    }

    if (this.sim.matchTimeRemaining <= 0) {
      this.phase = 'finished';
      this.stopSimLoopIfIdle();
      this.broadcastWorldState();
      this.broadcastRoomState();
    }
  }

  public getRoomState(): RoomStateSnapshot {
    const players: LobbyPlayerInfo[] = Array.from(this.connections.values()).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      characterId: c.characterId,
      ready: c.ready,
      isHost: c.id === this.hostId,
      isBot: c.isBot,
      connected: c.connected,
    }));

    return {
      roomCode: this.code,
      isPrivate: this.isPrivate,
      phase: this.phase,
      countdownSeconds: this.countdownSeconds,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      hostId: this.hostId,
      players,
    };
  }

  private broadcastRoomState(): void {
    this.io.to(this.code).emit('roomState', this.getRoomState());
  }

  private broadcastWorldState(): void {
    this.io.to(this.code).emit('worldState', this.sim.getSnapshot(true));
  }

  private pickAvailableColor(): string {
    const used = new Set(Array.from(this.connections.values()).map((c) => c.color));
    return (
      PLAYER_COLORS.find((c) => !used.has(c)) ??
      PLAYER_COLORS[this.connections.size % PLAYER_COLORS.length]
    );
  }

  private sanitizeName(raw: string, fallback: string): string {
    const trimmed = (raw || '').trim().slice(0, 16);
    return trimmed.length > 0 ? trimmed : fallback;
  }

  public destroy(): void {
    if (this.simInterval) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
    for (const c of this.connections.values()) {
      if (c.disconnectTimer) clearTimeout(c.disconnectTimer);
    }
    this.connections.clear();
  }
}
