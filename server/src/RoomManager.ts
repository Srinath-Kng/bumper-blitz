import { Server } from 'socket.io';
import { ClientToServerEvents, ServerToClientEvents } from '@bumper-blitz/shared';
import { GameRoom } from './GameRoom';

/**
 * Manages active public (Quick Play) and private rooms.
 */
export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly socketToRoom = new Map<string, string>();

  constructor(private readonly io: Server<ClientToServerEvents, ServerToClientEvents>) {}

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getRoomForSocket(socketId: string): GameRoom | undefined {
    const code = this.socketToRoom.get(socketId);
    return code ? this.rooms.get(code) : undefined;
  }

  public findOrCreatePublicRoom(): GameRoom {
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && !room.isFull()) {
        return room;
      }
    }
    return this.createRoom(false);
  }

  public createRoom(isPrivate: boolean): GameRoom {
    let code = '';
    do {
      code = Math.random().toString(36).slice(2, 8).toUpperCase();
    } while (this.rooms.has(code));

    const room = new GameRoom(code, isPrivate, this.io, (emptyCode) => {
      this.rooms.delete(emptyCode);
    });
    this.rooms.set(code, room);
    return room;
  }

  public getRoom(code: string): GameRoom | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  public bindSocketToRoom(socketId: string, code: string): void {
    this.socketToRoom.set(socketId, code);
  }

  public unbindSocket(socketId: string): void {
    this.socketToRoom.delete(socketId);
  }
}
