// HTTP for the web client, WebSocket for the rooms.
import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { DEFAULT_TIMING, Room, type Peer, type Timing } from './room.ts';

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 500;
const IDLE_MS = 30 * 60_000;

export interface Options {
  port: number;
  publicDir: string;
  timing?: Partial<Timing>;
}

export async function startServer(options: Options): Promise<{ port: number; rooms: Map<string, Room>; close: () => Promise<void> }> {
  const timing = { ...DEFAULT_TIMING, ...options.timing };
  const rooms = new Map<string, Room>();
  const files: Record<string, [string, string]> = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/index.html': ['index.html', 'text/html; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  };

  const http = createServer(async (request, response) => {
    const path = (request.url ?? '/').split('?')[0]!;
    if (path === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    const file = files[path];
    if (!file) {
      response.writeHead(404).end('Not found');
      return;
    }
    try {
      const body = await readFile(join(options.publicDir, file[0]));
      response.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      response.end(body);
    } catch {
      response.writeHead(500).end('The client has not been built. Run: npm run build');
    }
  });

  const sockets = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096 });

  const createRoom = (): Room => {
    let code: string;
    do code = Array.from({ length: 5 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    while (rooms.has(code));
    const room = new Room(code, timing, () => {
      room.destroy();
      rooms.delete(code);
    });
    rooms.set(code, room);
    return room;
  };

  sockets.on('connection', (socket: WebSocket) => {
    let room: Room | null = null;
    let token = '';
    let budget = 60;
    const refill = setInterval(() => (budget = 60), 5000);
    const peer: Peer = { send: (data) => socket.readyState === socket.OPEN && socket.send(data) };
    const fatal = (message: string) => peer.send(JSON.stringify({ t: 'error', message, fatal: true } satisfies ServerMessage));

    socket.on('message', (data) => {
      if (--budget < 0) return socket.close(1008, 'Too many messages');
      try {
        const message = JSON.parse(String(data)) as ClientMessage;
        if (!message || typeof message.t !== 'string') return;
        if (message.t === 'create' || message.t === 'join' || message.t === 'resume') {
          if (room) return;
          if (message.t === 'create') {
            if (rooms.size >= MAX_ROOMS) return fatal('The server is full. Try again shortly.');
            const made = createRoom();
            const joined = made.join(message.name, peer);
            if ('token' in joined) [room, token] = [made, joined.token];
            return;
          }
          const found = rooms.get(String(message.code).toUpperCase());
          if (!found) return fatal('No room has that code.');
          if (message.t === 'resume') {
            if (!found.resume(message.token, peer)) return fatal('Your seat in that room is gone.');
            [room, token] = [found, message.token];
          } else {
            const joined = found.join(message.name, peer);
            if ('error' in joined) return fatal(joined.error);
            [room, token] = [found, joined.token];
          }
          return;
        }
        room?.handle(token, message);
        if (message.t === 'leave') room = null;
      } catch (error) {
        console.error('Bad message:', error);
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearInterval(refill);
      room?.disconnect(token, peer);
    });
  });

  const sweep = setInterval(() => {
    for (const [code, room] of rooms) {
      if (!room.connected && Date.now() - room.idleSince > IDLE_MS) {
        room.destroy();
        rooms.delete(code);
      }
    }
  }, 60_000);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, resolve);
  });
  const address = http.address();

  return {
    port: typeof address === 'object' && address ? address.port : options.port,
    rooms,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(sweep);
        for (const room of rooms.values()) room.destroy();
        rooms.clear();
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        http.close(() => resolve());
      }),
  };
}
