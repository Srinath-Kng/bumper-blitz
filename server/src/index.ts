import cors from 'cors';
import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { ClientToServerEvents, MAX_PLAYERS_PER_ROOM, ServerToClientEvents } from '@bumper-blitz/shared';
import { RoomManager } from './RoomManager';

const PORT = Number(process.env.PORT || 3001);
const ALLOWED_ORIGINS = (
  process.env.CLIENT_ORIGIN ||
  'http://localhost:5173,http://127.0.0.1:5173,https://*.vercel.app'
)
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function isOriginAllowed(origin: string | undefined): boolean {
  // Allow same-origin / server-to-server / curl health probes without Origin header
  if (!origin) return true;
  const clean = origin.replace(/\/+$/, '');
  for (const rule of ALLOWED_ORIGINS) {
    if (rule === '*' || rule === clean) return true;
    if (rule.startsWith('https://*.')) {
      const suffix = rule.slice('https://*'.length); // e.g. ".vercel.app"
      if (clean.startsWith('https://') && clean.endsWith(suffix)) return true;
    }
  }
  return false;
}

const corsOriginHandler = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void
) => {
  if (isOriginAllowed(origin)) {
    callback(null, true);
  } else {
    callback(new Error(`CORS blocked for origin: ${origin}`));
  }
};

const app = express();
app.set('trust proxy', 1);
app.use(
  cors({
    origin: corsOriginHandler,
    credentials: true,
  })
);

app.get('/', (_req, res) => {
  res.json({
    service: 'bumper-blitz-server',
    status: 'ok',
    health: '/health',
  });
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    rooms: roomManager.getRoomCount(),
    maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
  });
});

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: corsOriginHandler,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  pingInterval: 10000,
  pingTimeout: 10000,
});

const roomManager = new RoomManager(io);

io.on('connection', (socket) => {
  const leaveCurrentRoom = (immediate: boolean) => {
    const prev = roomManager.getRoomForSocket(socket.id);
    if (prev) {
      socket.leave(prev.code);
      prev.handleDisconnect(socket.id, immediate);
      roomManager.unbindSocket(socket.id);
    }
  };

  socket.on('quickPlay', ({ playerName, characterId, reconnectToken }, ack) => {
    leaveCurrentRoom(true);
    const room = roomManager.findOrCreatePublicRoom();
    const res = room.addOrReconnectPlayer(
      socket.id,
      playerName,
      reconnectToken || socket.id,
      characterId
    );
    if (!res.ok) {
      ack({ ok: false, reason: res.reason, message: res.message });
      return;
    }
    socket.join(room.code);
    roomManager.bindSocketToRoom(socket.id, room.code);
    ack({ ok: true, playerId: res.playerId, roomState: room.getRoomState() });
  });

  socket.on('createPrivateRoom', ({ playerName, characterId, reconnectToken }, ack) => {
    leaveCurrentRoom(true);
    const room = roomManager.createRoom(true);
    const res = room.addOrReconnectPlayer(
      socket.id,
      playerName,
      reconnectToken || socket.id,
      characterId
    );
    if (!res.ok) {
      ack({ ok: false, reason: res.reason, message: res.message });
      return;
    }
    socket.join(room.code);
    roomManager.bindSocketToRoom(socket.id, room.code);
    ack({ ok: true, playerId: res.playerId, roomState: room.getRoomState() });
  });

  socket.on('joinRoom', ({ roomCode, playerName, characterId, reconnectToken }, ack) => {
    const code = (roomCode || '').trim().toUpperCase();
    const room = roomManager.getRoom(code);
    if (!room) {
      ack({
        ok: false,
        reason: 'ROOM_NOT_FOUND',
        message: `Room "${code}" was not found. Check the code or create a new room.`,
      });
      return;
    }

    // Check capacity BEFORE leaving previous room, unless reconnecting to own slot
    const isReconnecting = Boolean(room.findByReconnectToken(reconnectToken));
    if (!isReconnecting && room.isFull()) {
      ack({
        ok: false,
        reason: 'ROOM_FULL',
        message: `Room ${room.code} is full (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM} players). Create a new room or join another!`,
      });
      return;
    }

    leaveCurrentRoom(true);
    const res = room.addOrReconnectPlayer(
      socket.id,
      playerName,
      reconnectToken || socket.id,
      characterId
    );
    if (!res.ok) {
      ack({ ok: false, reason: res.reason, message: res.message });
      return;
    }

    socket.join(room.code);
    roomManager.bindSocketToRoom(socket.id, room.code);
    ack({ ok: true, playerId: res.playerId, roomState: room.getRoomState() });
  });

  socket.on('selectCharacter', ({ characterId }) => {
    roomManager.getRoomForSocket(socket.id)?.selectCharacter(socket.id, characterId);
  });

  socket.on('leaveRoom', () => {
    leaveCurrentRoom(true);
  });

  socket.on('setReady', ({ ready }) => {
    roomManager.getRoomForSocket(socket.id)?.setReady(socket.id, ready);
  });

  socket.on('startMatch', () => {
    roomManager.getRoomForSocket(socket.id)?.startMatchByHost(socket.id);
  });

  socket.on('playAgain', () => {
    roomManager.getRoomForSocket(socket.id)?.playAgainByHost(socket.id);
  });

  socket.on('addBot', () => {
    roomManager.getRoomForSocket(socket.id)?.addBot(socket.id);
  });

  socket.on('removeBot', () => {
    roomManager.getRoomForSocket(socket.id)?.removeBot(socket.id);
  });

  socket.on('playerInput', (input) => {
    roomManager.getRoomForSocket(socket.id)?.queueInput(socket.id, input);
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(false);
  });
});

httpServer.listen(PORT, () => {
  console.log(`Bumper Blitz server listening on http://localhost:${PORT}`);
});
