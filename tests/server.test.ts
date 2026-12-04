// Online play, driven over HTTP the way a browser would, with rooms kept in memory.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/engine/game.ts';
import { startServer } from '../src/server/app.ts';
import { createRoom, DEFAULT_TIMING, handle, join, resultOf, tick } from '../src/server/room.ts';
import type { MemoryStore } from '../src/server/store.ts';
import type { LobbyPicture, Reply } from '../src/shared/protocol.ts';
import { assertPrivate, Browser, pause, Player, playOut } from './client.ts';

const lobby = (p: Player) => p.picture as LobbyPicture;

describe('online rooms', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let base = '';
  let store: MemoryStore;
  before(async () => {
    server = await startServer({ port: 0, publicDir: 'dist/public', env: {}, timing: { pace: 0.002, graceMs: 150 }, limits: { requests: 1e9, rooms: 1e9 } });
    base = `http://127.0.0.1:${server.port}`;
    store = server.services.store as MemoryStore;
  });
  after(() => server.close());

  const pair = async () => {
    const host = new Player(base);
    const guest = new Player(base);
    await host.create('Asha');
    await guest.join(host.code, 'Ravi');
    await host.sync();
    return [host, guest] as const;
  };

  it('plays a whole game between two people and two computers', { timeout: 150_000 }, async () => {
    const [host, guest] = await pair();
    assert.match(host.code, /^[A-Z2-9]{5}$/);
    await host.send({ t: 'settings', settings: { ...DEFAULT_SETTINGS, targetGlory: 8, turnSeconds: 0 } });
    await host.send({ t: 'addBot', level: 'medium' });
    await host.send({ t: 'addBot', level: 'hard' });
    await guest.sync();
    assert.equal(lobby(guest).seats.length, 4);
    assert.equal(new Set(lobby(guest).seats.map((s) => s.color)).size, 4);
    assert.equal(lobby(guest).settings.targetGlory, 8);
    assert.equal(lobby(guest).seats[lobby(guest).you]!.name, 'Ravi');

    await host.send({ t: 'start' });
    const { refused } = await playOut([host, guest]);
    assert.equal(host.table.view.winner, guest.table.view.winner);
    assert.ok(host.table.view.players[host.table.view.winner!]!.glory >= 8);
    assert.notEqual(host.table.view.you, guest.table.view.you);
    assert.equal(host.table.ranked, false);
    assert.equal(host.table.ratings, null);
    assert.ok(refused.length < 5, `too many refused moves: ${refused.join(' | ')}`);
    // The rows a live query would watch hold each person's own picture, and nothing for computers.
    const rows = store.views.get(host.code)!;
    assert.equal(rows.length, 2);
    for (const row of rows) assertPrivate(row.body);

    await host.send({ t: 'rematch' });
    assert.equal(lobby(host).seats.length, 4);
    await guest.send({ t: 'leave' });
    await host.send({ t: 'leave' });
    assert.ok(!store.rooms.has(host.code), 'an empty room is closed');
  });

  it('keeps strangers and bad moves out', async () => {
    const stranger = new Player(base);
    assert.equal((await stranger.join('ZZZZZ', 'Nobody')).fatal, true);
    assert.equal((await stranger.join('no', 'Nobody')).fatal, true);

    const [host, guest] = await pair();
    assert.match((await host.send({ t: 'color', color: 1 })).error!, /colour/);
    await guest.send({ t: 'start' });
    await guest.send({ t: 'addBot', level: 'easy' });
    await guest.send({ t: 'remove', seat: 0 });
    await host.sync();
    assert.equal(host.picture.t, 'lobby');
    assert.equal(lobby(host).seats.length, 2);

    await host.send({ t: 'start' });
    await guest.sync();
    const waiting = host.table.view.you === host.table.view.current ? guest : host;
    assert.match((await waiting.send({ t: 'action', action: { type: 'placeVillage', vertex: 0 } })).error!, /not your turn/i);
    assert.ok((await waiting.send({ t: 'action', action: { type: 'discard', cards: 'all' } as never })).error);
    assert.ok((await waiting.send({ t: 'action', action: null as never })).error);
    assert.ok((await waiting.send({ t: 'fly' } as never)).error);

    const late = new Player(base);
    assert.match((await late.join(host.code, 'Late')).error!, /already started/);

    // A borrowed token cannot play, and neither can a made-up one.
    const intruder = new Player(base);
    intruder.code = host.code;
    intruder.token = 'guess';
    assert.equal((await intruder.sync()).fatal, true);
    intruder.token = host.token;
    assert.equal((await intruder.send({ t: 'chat', text: 'hi' })).fatal, true);
  });

  it('accepts changes only from its own pages', async () => {
    const browser = new Browser(base);
    const elsewhere = await browser.request('POST', '/api/rooms', { name: 'x' }, { origin: 'https://example.com' });
    assert.equal(elsewhere.status, 403);
    assert.equal((await browser.request('POST', '/api/rooms', 'not json')).status, 400);
    assert.equal((await browser.request('POST', '/api/rooms', { name: 'x'.repeat(20_000) })).status, 413);
    assert.equal((await browser.request('GET', '/api/leaderboard')).status, 404);
    assert.equal((await browser.request('POST', '/api/auth/google', {})).status, 404);
    assert.equal((await browser.request('GET', '/api/nothing')).status, 404);
    const config = await browser.request<{ accounts: boolean; realtimeUrl: null; me: null }>('GET', '/api/config');
    assert.deepEqual(config.data, { accounts: false, realtimeUrl: null, me: null, resume: null } as never);
  });

  it('shares chat with everyone, and cleans it', async () => {
    const [host, guest] = await pair();
    await guest.send({ t: 'chat', text: '  hello‮   there \n' + 'x'.repeat(500) });
    await host.sync();
    const line = host.update!.chat.at(-1)!;
    assert.equal(line.name, 'Ravi');
    assert.ok(line.text.startsWith('hello there x'));
    assert.equal(line.text.length, 140);
    await guest.send({ t: 'chat', text: 'too soon' });
    await host.sync();
    assert.equal(host.update!.chat.length, 1);
  });

  it('covers for a dropped player and lets them back in', async () => {
    const [host, guest] = await pair();
    await host.send({ t: 'start' });
    await guest.sync();
    const seat = guest.table.view.you!;
    await guest.sync({ bye: true });
    await pause(200);
    await host.until((p) => p.t === 'table' && p.away[seat] === true);

    const old = new Player(base);
    Object.assign(old, { code: guest.code, token: guest.token, conn: guest.conn });
    const back = new Player(base);
    await back.resume(host.code, guest.token);
    assert.equal(back.table.view.you, seat);
    assert.equal(back.table.away[seat], false);
    assert.ok(back.table.view.players[seat]!.hand);
    // The older window is told to stand down.
    assert.match((await old.sync()).error!, /another window/);

    await back.send({ t: 'leave' });
    assert.equal(store.rooms.get(host.code)!.seats[seat]!.bot, 'medium');
    const thief = new Player(base);
    assert.equal((await thief.resume(host.code, guest.token)).fatal, true);
  });

  it('frees a lobby seat and passes on the host', async () => {
    const [host, guest] = await pair();
    await host.sync({ bye: true });
    await pause(200);
    const seen = await guest.until((p) => p.t === 'lobby' && p.seats.length === 1);
    assert.equal((seen.picture as LobbyPicture).host, 0);
    assert.equal((await host.resume()).fatal, true);
  });

  it('lets strangers find public rooms', async () => {
    const first = new Player(base);
    await first.quick('Asha');
    assert.equal(lobby(first).listed, true);
    const hidden = new Player(base);
    await hidden.create('Private');
    const list = await new Browser(base).request<{ rooms: { code: string; host: string }[] }>('GET', '/api/rooms');
    assert.ok(list.data.rooms.some((r) => r.code === first.code && r.host === 'Asha'));
    assert.ok(!list.data.rooms.some((r) => r.code === hidden.code));
    const second = new Player(base);
    await second.quick('Ravi');
    assert.equal(second.code, first.code);
    await first.send({ t: 'listed', listed: false });
    const third = new Player(base);
    await third.quick('Tara');
    assert.notEqual(third.code, first.code);
  });

  it('takes turns safely when requests arrive together', async () => {
    const host = new Player(base);
    await host.create('Asha');
    const guests = Array.from({ length: 6 }, () => new Player(base));
    const replies: Reply[] = await Promise.all(guests.map((g, i) => g.join(host.code, `G${i}`)));
    assert.equal(replies.filter((r) => r.joined).length, 3);
    await host.sync();
    assert.equal(lobby(host).seats.length, 4);
  });

  it('serves only its own files', async () => {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/../package.json`)).status, 404);
    assert.equal((await fetch(`${base}/server.js`)).status, 404);
  });
});

describe('a room without a server', () => {
  const context = { timing: DEFAULT_TIMING };
  const seated = (now: number) => {
    const room = createRoom('TEST1', false, now);
    const first = join(room, 'Asha', { user: 'u1', name: 'Asha', photo: null }, now, DEFAULT_TIMING);
    join(room, 'Ravi', null, now, DEFAULT_TIMING);
    assert.ok('seat' in first);
    return room;
  };

  it('moves for a player who runs out of time', () => {
    let now = 1_000_000;
    const room = seated(now);
    handle(room, 0, { t: 'start' }, now, context);
    for (let i = 0; i < 4; i++) {
      for (const s of room.seats) s.seen = now;
      assert.ok(room.clock, 'a person is on the clock');
      now = room.clock!.deadline + 1;
      for (const s of room.seats) s.seen = now;
      tick(room, now, context);
    }
    assert.ok(room.game!.setupStep >= 2, `only ${room.game!.setupStep} placements happened`);
  });

  it('writes down an abandoned game once, as walked out on', () => {
    let now = 5_000_000;
    const room = seated(now);
    handle(room, 0, { t: 'start' }, now, context);
    assert.equal(resultOf(room, now), null);
    // Let the clock play through the opening.
    while (room.game!.phase === 'setupVillage' || room.game!.phase === 'setupRoad') {
      now = room.clock!.deadline + 1;
      for (const s of room.seats) s.seen = now;
      tick(room, now, context);
    }
    room.closed = true;
    const result = resultOf(room, now)!;
    assert.equal(result.abandoned, true);
    const mine = result.players.find((p) => p.user === 'u1')!;
    assert.equal(mine.forfeit, true);
    assert.equal(mine.place, 2);
    room.match!.recorded = true;
    assert.equal(resultOf(room, now), null);
  });

  it('forgets a lobby once nobody is left', () => {
    let now = 9_000_000;
    const room = seated(now);
    now += DEFAULT_TIMING.staleMs + DEFAULT_TIMING.graceMs + 1;
    tick(room, now, context);
    assert.equal(room.seats.length, 0);
    assert.equal(room.closed, true);
  });
});
