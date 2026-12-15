import { io, Socket } from 'socket.io-client';
import {
  ClientToServerEvents,
  JoinRoomAck,
  PlayerInput,
  RoomStateSnapshot,
  ServerToClientEvents,
  WorldStateSnapshot,
} from '@bumper-blitz/shared';

const SERVER_URL = (
  import.meta.env.VITE_SERVER_URL || 'http://localhost:3001'
).replace(/\/+$/, '');

const RECONNECT_KEY = 'bumper_blitz_reconnect_token';

function getReconnectToken(): string {
  let token = sessionStorage.getItem(RECONNECT_KEY);
  if (!token) {
    token = `tk-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    sessionStorage.setItem(RECONNECT_KEY, token);
  }
  return token;
}

/**
 * Wraps Socket.IO connection, room lifecycle, and input streaming.
 */
export class NetworkClient {
  private socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
  public playerId: string | null = null;
  public roomState: RoomStateSnapshot | null = null;

  public onRoomState?: (state: RoomStateSnapshot) => void;
  public onWorldState?: (snapshot: WorldStateSnapshot) => void;
  public onConnectionChange?: (connected: boolean) => void;

  public connect(): Promise<void> {
    if (this.socket?.connected) return Promise.resolve();

    return new Promise((resolve, reject) => {
      if (!this.socket) {
        this.socket = io(SERVER_URL, {
          transports: ['websocket', 'polling'],
          reconnection: true,
        });

        this.socket.on('connect', () => {
          this.onConnectionChange?.(true);
          resolve();
        });

        this.socket.on('disconnect', () => {
          this.onConnectionChange?.(false);
        });

        this.socket.on('connect_error', (err) => {
          reject(err);
        });

        this.socket.on('roomState', (state) => {
          this.roomState = state;
          this.onRoomState?.(state);
        });

        this.socket.on('worldState', (snapshot) => {
          this.onWorldState?.(snapshot);
        });
      } else {
        this.socket.connect();
      }
    });
  }

  public async quickPlay(playerName: string, characterId: string): Promise<JoinRoomAck> {
    await this.connect();
    return new Promise((resolve) => {
      this.socket!.emit(
        'quickPlay',
        { playerName, characterId, reconnectToken: getReconnectToken() },
        (res) => {
          if (res.ok && res.playerId && res.roomState) {
            this.playerId = res.playerId;
            this.roomState = res.roomState;
          }
          resolve(res);
        }
      );
    });
  }

  public async createPrivateRoom(playerName: string, characterId: string): Promise<JoinRoomAck> {
    await this.connect();
    return new Promise((resolve) => {
      this.socket!.emit(
        'createPrivateRoom',
        { playerName, characterId, reconnectToken: getReconnectToken() },
        (res) => {
          if (res.ok && res.playerId && res.roomState) {
            this.playerId = res.playerId;
            this.roomState = res.roomState;
          }
          resolve(res);
        }
      );
    });
  }

  public async joinRoom(roomCode: string, playerName: string, characterId: string): Promise<JoinRoomAck> {
    await this.connect();
    return new Promise((resolve) => {
      this.socket!.emit(
        'joinRoom',
        { roomCode, playerName, characterId, reconnectToken: getReconnectToken() },
        (res) => {
          if (res.ok && res.playerId && res.roomState) {
            this.playerId = res.playerId;
            this.roomState = res.roomState;
          }
          resolve(res);
        }
      );
    });
  }

  public selectCharacter(characterId: string): void {
    this.socket?.emit('selectCharacter', { characterId });
  }

  public setReady(ready: boolean): void {
    this.socket?.emit('setReady', { ready });
  }

  public startMatch(): void {
    this.socket?.emit('startMatch');
  }

  public playAgain(): void {
    this.socket?.emit('playAgain');
  }

  public addBot(): void {
    this.socket?.emit('addBot');
  }

  public removeBot(): void {
    this.socket?.emit('removeBot');
  }

  public leaveRoom(): void {
    this.socket?.emit('leaveRoom');
    this.playerId = null;
    this.roomState = null;
  }

  public sendInput(input: PlayerInput): void {
    this.socket?.emit('playerInput', input);
  }
}
