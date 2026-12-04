// Online play, driven over real WebSockets the way a browser would.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { decide } from '../src/bot/bot.ts';
import { DEFAULT_SETTINGS } from '../src/engine/game.ts';
import { seeded } from '../src/engine/rng.ts';
import { startServer } from '../src/server/app.ts';
import { DEFAULT_TIMING, Room } from '../src/server/room.ts';
import type { ClientMessage, ServerMessage } from '../src/shared/protocol.ts';

type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const log: ServerMessage[] = [];
  const listeners = new Set<(m: ServerMessage) => void>();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    log.push(message);
    for (const listener of [...listeners]) listener(message);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  let cursor = 0;
  return {
    socket,
    log,
    listeners,
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    /** The next unread message of this type that passes the test. */
    wait<T extends ServerMessage['t']>(type: T, test: (m: Of<T>) => boolean = () => true, ms = 5000): Promise<Of<T>> {
      return new Promise((resolve, reject) => {
        const scan = () => {
          while (cursor < log.length) {
            const m = log[cursor++]!;
            if (m.t === type && test(m as Of<T>)) {
              listeners.delete(scan);
              clearTimeout(timer);
              resolve(m as Of<T>);
              return;
            }
          }
        };
        const timer = setTimeout(() => {
          listeners.delete(scan);
          reject(new Error(`No matching "${type}" message within ${ms} ms`));
        }, ms);
        listeners.add(scan);
        scan();
      });
    },
  };
}

type Client = Awaited<ReturnType<typeof connect>>;

/** Fails if a message tells a seat something it should not know. */
function assertPrivate(m: ServerMessage): void {
  if (m.t !== 'state') return;
  const { view, events } = m;
  for (const key of ['deck', 'rng', 'diceBag']) assert.ok(!(key in view), `view leaks ${key}`);
  if (view.phase === 'ended') return;
  view.players.forEach((p, seat) => {
    if (seat === view.you) return;
    assert.equal(p.hand, null, 'another hand is visible');
    assert.equal(p.cards, null, 'other cards are visible');
  });
  for (const e of events) {
    if (e.k === 'steal' && e.from !== view.you && e.to !== view.you) assert.equal(e.resource, null);
    if (e.k === 'buyCard' && e.player !== view.you) assert.equal(e.card, null);
  }
}

/** Plays a seat from what that seat is sent, one message at a time. */
function autoplay(client: Client, seed: number, errors: string[]): void {
  const random = seeded(seed);
  let latest: Of<'state'> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const plan = () => {
    timer ??= setTimeout(() => {
      timer = null;
      const view = latest?.view;
      if (!view || view.phase === 'ended' || client.socket.readyState !== WebSocket.OPEN) return;
      const action = decide(view, view.you!, 'medium', random);
      if (action) client.send({ t: 'action', action });
    }, 95);
  };
  client.listeners.add((m) => {
    if (m.t === 'state') latest = m;
    if (m.t === 'error') errors.push(m.message);
    if (m.t === 'state' || m.t === 'error') plan();
  });
}

async function room(port: number, names: string[]) {
  const clients: Client[] = [];
  const tokens: string[] = [];
  let code = '';
  for (const [i, name] of names.entries()) {
    const client = await connect(port);
    client.send(i === 0 ? { t: 'create', name } : { t: 'join', code, name });
    const joined = await client.wait('joined');
    code = joined.code;
    clients.push(client);
    tokens.push(joined.token);
  }
  return { code, clients, tokens };
}

describe('online rooms', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  before(async () => {
    server = await startServer({ port: 0, publicDir: 'dist/public', timing: { pace: 0.002, graceMs: 150 } });
  });
  after(() => server.close());

  it('plays a whole game between two people and two computers', { timeout: 150_000 }, async () => {
    const { clients, code } = await room(server.port, ['Asha', 'Ravi']);
    const [host, guest] = clients as [Client, Client];
    assert.match(code, /^[A-Z2-9]{5}$/);

    host.send({ t: 'settings', settings: { ...DEFAULT_SETTINGS, targetGlory: 8, turnSeconds: 0 } });
    host.send({ t: 'addBot', level: 'medium' });
    host.send({ t: 'addBot', level: 'hard' });
    const lobby = await guest.wait('lobby', (m) => m.seats.length === 4);
    assert.equal(new Set(lobby.seats.map((s) => s.color)).size, 4);
    assert.equal(lobby.settings.targetGlory, 8);
    assert.equal(lobby.seats[lobby.you]!.name, 'Ravi');

    const errors: string[] = [];
    for (const [i, client] of clients.entries()) {
      client.listeners.add(assertPrivate);
      autoplay(client, 40 + i, errors);
    }
    host.send({ t: 'start' });
    const ended = await Promise.all(clients.map((c) => c.wait('state', (m) => m.view.phase === 'ended', 140_000)));
    assert.equal(ended[0]!.view.winner, ended[1]!.view.winner);
    assert.ok(ended[0]!.view.players[ended[0]!.view.winner!]!.glory >= 8);
    assert.notEqual(ended[0]!.view.you, ended[1]!.view.you);
    assert.ok(errors.length < 5, `too many refused moves: ${errors.join(' | ')}`);

    host.send({ t: 'rematch' });
    const again = await host.wait('lobby');
    assert.equal(again.seats.length, 4);
    for (const c of clients) c.send({ t: 'leave' });
    for (const c of clients) c.socket.close();
  });

  it('keeps strangers and bad moves out', async () => {
    const stranger = await connect(server.port);
    stranger.socket.send('not json');
    stranger.send({ t: 'join', code: 'ZZZZZ', name: 'Nobody' });
    assert.equal((await stranger.wait('error')).fatal, true);

    const { clients, code } = await room(server.port, ['Asha', 'Ravi']);
    const [host, guest] = clients as [Client, Client];
    host.send({ t: 'color', color: 1 });
    assert.match((await host.wait('error')).message, /colour/);
    guest.send({ t: 'start' });
    guest.send({ t: 'addBot', level: 'easy' });
    await pause(100);
    assert.equal(server.rooms.get(code)!.game, null);
    assert.equal(server.rooms.get(code)!.seats.length, 2);

    host.send({ t: 'start' });
    const first = await host.wait('state');
    const waiting = first.view.you === first.view.current ? guest : host;
    waiting.send({ t: 'action', action: { type: 'placeVillage', vertex: 0 } });
    assert.match((await waiting.wait('error')).message, /not your turn/i);
    waiting.socket.send(JSON.stringify({ t: 'action', action: { type: 'discard', cards: 'all' } }));
    await waiting.wait('error');

    const late = await connect(server.port);
    late.send({ t: 'join', code, name: 'Late' });
    assert.match((await late.wait('error')).message, /already started/);
    for (const c of [...clients, late, stranger]) c.socket.close();
  });

  it('covers for a dropped player and lets them back in', async () => {
    const { clients, code, tokens } = await room(server.port, ['Asha', 'Ravi']);
    const [host, guest] = clients as [Client, Client];
    host.send({ t: 'start' });
    const seat = (await guest.wait('state')).view.you!;
    guest.socket.close();
    await host.wait('state', (m) => m.away[seat] === true);

    const back = await connect(server.port);
    back.send({ t: 'resume', code, token: tokens[1]! });
    const state = await back.wait('state');
    assert.equal(state.view.you, seat);
    assert.equal(state.away[seat], false);
    assert.ok(state.view.players[seat]!.hand);

    back.send({ t: 'leave' });
    await pause(100);
    assert.equal(server.rooms.get(code)!.seats[seat]!.bot, 'medium');
    const thief = await connect(server.port);
    thief.send({ t: 'resume', code, token: tokens[1]! });
    assert.equal((await thief.wait('error')).fatal, true);
    for (const c of [host, back, thief]) c.socket.close();
  });

  it('serves only its own files', async () => {
    const base = `http://127.0.0.1:${server.port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/../package.json`)).status, 404);
    assert.equal((await fetch(`${base}/server.js`)).status, 404);
  });
});

describe('turn timer', () => {
  it('moves for a player who runs out of time', async () => {
    const table = new Room('TEST1', DEFAULT_TIMING, () => {});
    const peer = () => ({ send: () => {} });
    const host = table.join('Asha', peer()) as { token: string };
    table.join('Ravi', peer());
    table.settings = { ...table.settings, turnSeconds: 0.04 };
    table.handle(host.token, { t: 'start' });
    await pause(400);
    assert.ok(table.game!.setupStep >= 2, `only ${table.game!.setupStep} placements happened`);
    table.destroy();
  });
});
