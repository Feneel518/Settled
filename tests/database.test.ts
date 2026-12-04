// Accounts, the leaderboard and rooms against a real Postgres.
// Set TEST_DATABASE_URL to run these; they empty Settled's tables first.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/engine/game.ts';
import { ratingChanges } from '../src/server/accounts.ts';
import { startServer } from '../src/server/app.ts';
import { neonAuth } from '../src/server/auth.ts';
import { databaseUrl } from '../src/server/db.ts';
import { neonLive, SEAT_QUERY } from '../src/server/live.ts';
import type { Config, Leaderboard, Me, Profile } from '../src/shared/api.ts';
import type { LobbyPicture, SeatUpdate } from '../src/shared/protocol.ts';
import { assertPrivate, Browser, pause, Player, playOut } from './client.ts';
import { fakeAuth, type Person } from './fake-auth.ts';

const url = process.env.TEST_DATABASE_URL;
const VERIFIER = 'neon_auth_session_verifier';

describe('ratings', () => {
  it('rewards beating stronger players more', () => {
    const [low, high] = ratingChanges([{ rating: 900, place: 1, person: true }, { rating: 1100, place: 2, person: true }]);
    assert.ok(low! - 900 > 16);
    assert.equal(low! - 900, 1100 - high!);
  });
  it('counts games against computers for half', () => {
    const [vsBot] = ratingChanges([{ rating: 1000, place: 1, person: true }, { rating: 1000, place: 2, person: false }]);
    const [vsPerson] = ratingChanges([{ rating: 1000, place: 1, person: true }, { rating: 1000, place: 2, person: true }]);
    assert.equal(vsBot! - 1000, 8);
    assert.equal(vsPerson! - 1000, 16);
  });
  it('never falls below the floor', () => {
    const [bottom] = ratingChanges([{ rating: 101, place: 2, person: true }, { rating: 100, place: 1, person: true }]);
    assert.equal(bottom, 100);
  });
});

describe('connection strings', () => {
  it('finds the database under the names hosts use', () => {
    assert.equal(databaseUrl({}), null);
    assert.equal(databaseUrl({ POSTGRES_URL: 'postgres://u:p@h/db?sslmode=require&x=1' }), 'postgres://u:p@h/db?sslmode=verify-full&x=1');
  });
});

describe('accounts and rooms in Postgres', { skip: url ? false : 'TEST_DATABASE_URL is not set' }, () => {
  let auth: Awaited<ReturnType<typeof fakeAuth>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let base = '';
  const secret = `nrt_live_1${randomBytes(32).toString('base64url')}`;

  before(async () => {
    auth = await fakeAuth();
    server = await startServer({
      port: 0,
      publicDir: 'dist/public',
      env: { DATABASE_URL: url },
      auth: neonAuth(auth.url),
      live: neonLive({ secret, url: 'wss://live.example', database: 'settled_test' }),
      timing: { pace: 0.001, graceMs: 150 },
      limits: { requests: 1e9, rooms: 1e9 },
    });
    base = `http://127.0.0.1:${server.port}`;
    const db = server.services.db!;
    await db.query('select 1');
    await db.query('truncate match_players, matches, players, rooms, seat_views');
  });
  after(async () => {
    await server.close();
    await auth.close();
  });

  const db = () => server.services.db!;

  /** Signs a browser in the way the page does: leave for Google, come back, finish. */
  async function signedIn(person: Person): Promise<Browser> {
    const browser = new Browser(base);
    auth.nextIs(person);
    const start = await browser.request<{ url: string }>('POST', '/api/auth/google', { room: 'ABCDE' });
    assert.equal(start.status, 200);
    assert.ok(start.cookies.every((c) => c.includes('SameSite=Lax') && c.includes('HttpOnly') && !/domain=|partitioned/i.test(c)), 'cookies are re-addressed to this site');
    const back = new URL(new URL(start.data.url).searchParams.get('then')!);
    assert.equal(back.origin, base);
    assert.equal(back.searchParams.get('room'), 'ABCDE');
    const done = await browser.request<{ me: Me }>('POST', '/api/auth/finish', { verifier: back.searchParams.get(VERIFIER) });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.me.id, person.id);
    return browser;
  }
  const asha: Person = { id: 'u-asha', name: 'Asha Patel', email: 'asha@example.com', image: 'https://lh3.googleusercontent.com/a/asha' };
  const ravi: Person = { id: 'u-ravi', name: 'Ravi', email: 'ravi@example.com', image: 'https://evil.example/x.png' };

  it('signs in through the auth service and remembers who you are', async () => {
    const browser = await signedIn(asha);
    const config = (await browser.request<Config>('GET', '/api/config')).data;
    assert.equal(config.accounts, true);
    assert.equal(config.realtimeUrl, 'wss://live.example');
    assert.equal(config.me!.name, 'Asha Patel');
    assert.equal(config.me!.rating, 1000);
    const forwarded = auth.seen.at(-1)!;
    assert.equal(forwarded.middleware, 'true');

    // A verifier works once, and only for the browser that asked.
    const thief = new Browser(base);
    auth.nextIs(ravi);
    const start = await thief.request<{ url: string }>('POST', '/api/auth/google', {});
    const verifier = new URL(new URL(start.data.url).searchParams.get('then')!).searchParams.get(VERIFIER);
    assert.equal((await new Browser(base).request('POST', '/api/auth/finish', { verifier })).status, 401);

    await browser.request('POST', '/api/auth/logout', {});
    assert.equal((await browser.request<Config>('GET', '/api/config')).data.me, null);
    assert.equal(browser.jar.size, 0);
  });

  it('keeps a changed name, and only a Google photo', async () => {
    const browser = await signedIn(asha);
    const renamed = (await browser.request<{ me: Me }>('PATCH', '/api/me', { name: '  Captain‮ Asha  ', showPhoto: false })).data.me;
    assert.equal(renamed.name, 'Captain Asha');
    assert.equal(renamed.showPhoto, false);
    const again = await signedIn(asha);
    assert.equal((await again.request<Config>('GET', '/api/config')).data.me!.name, 'Captain Asha');
    const other = await signedIn(ravi);
    assert.equal((await other.request<Config>('GET', '/api/config')).data.me!.photo, null);
    assert.equal((await new Browser(base).request('PATCH', '/api/me', { name: 'x' })).status, 401);
  });

  it('plays a whole ranked game and writes it down once', { timeout: 150_000 }, async () => {
    const host = new Player(base, await signedIn(asha));
    const guest = new Player(base);
    await host.create('ignored');
    await guest.join(host.code, 'Guest');
    assert.ok(host.reply);
    await host.send({ t: 'settings', settings: { ...DEFAULT_SETTINGS, targetGlory: 8, turnSeconds: 0 } });
    await host.send({ t: 'addBot', level: 'easy' });
    const picture = host.picture as LobbyPicture;
    assert.equal(picture.seats[picture.you]!.name, 'Captain Asha');
    assert.equal(picture.seats[picture.you]!.member, true);
    assert.equal(picture.seats.find((s) => s.name === 'Guest')!.member, false);

    // Each seated person has exactly one watched row, holding their own picture.
    const rows = await db().query<{ seat: string; seq: number; body: SeatUpdate }>('select seat, seq, body from seat_views where room = $1', [host.code]);
    assert.equal(rows.length, 2);
    const live = host.reply!.live!;
    assert.ok(live.capability.split('.').length === 5 && live.expiresAt > Date.now());
    assert.match(SEAT_QUERY, /^SELECT seq, body FROM public\.seat_views/);
    const watched = await db().query(SEAT_QUERY, [host.code, rows[0]!.seat]);
    assert.equal(watched.length, 1);

    assert.equal((await host.browser.request<Config>('GET', '/api/config')).data.resume, host.code);

    await host.send({ t: 'start' });
    await playOut([host, guest]);
    await host.sync();
    assert.equal(host.table.ranked, true);
    assert.equal(guest.table.ranked, false);
    const mine = host.table.view.you!;
    const change = host.table.ratings![mine]!;
    assert.equal(change.before, 1000);
    assert.notEqual(change.after, 1000);
    for (const row of await db().query<{ body: SeatUpdate }>('select body from seat_views where room = $1', [host.code])) assertPrivate(row.body);
    await host.sync();
    await guest.sync();
    assert.equal((await db().query('select 1 from matches')).length, 1);

    const board = (await host.browser.request<Leaderboard>('GET', '/api/leaderboard')).data;
    assert.equal(board.players.length, 1);
    assert.equal(board.me!.rating, change.after);
    assert.equal(board.me!.games, 1);
    assert.equal(board.me!.photo, null, 'a hidden photo stays hidden');
    const week = (await new Browser(base).request<Leaderboard>('GET', '/api/leaderboard?period=week')).data;
    assert.equal(week.players[0]!.gain, change.after - 1000);
    assert.equal(week.me, null);
    const profile = (await new Browser(base).request<Profile>('GET', '/api/players/u-asha')).data;
    assert.equal(profile.games, 1);
    assert.equal(profile.place, 1);
    assert.equal(profile.matches[0]!.players.length, 3);
    assert.ok(!JSON.stringify(profile).includes('asha@example.com'), 'a profile does not show an email address');

    await guest.send({ t: 'leave' });
    await host.send({ t: 'leave' });
    assert.equal((await db().query('select 1 from rooms where code = $1', [host.code])).length, 0);
    assert.equal((await db().query('select 1 from seat_views where room = $1', [host.code])).length, 0);
  });

  it('counts walking out, and games abandoned by closing the page', { timeout: 90_000 }, async () => {
    const pastSetup = async (players: Player[]) => {
      const { seeded } = await import('../src/engine/rng.ts');
      const { decide } = await import('../src/bot/bot.ts');
      const { unpackView } = await import('../src/shared/protocol.ts');
      const random = seeded(3);
      for (let i = 0; i < 400; i++) {
        for (const p of players) {
          await p.sync();
          const view = unpackView(p.table.view);
          if (view.phase !== 'setupVillage' && view.phase !== 'setupRoad') return;
          const action = decide(view, view.you!, 'medium', random);
          if (action) await p.send({ t: 'action', action });
        }
        await pause(5);
      }
      assert.fail('the opening did not finish');
    };
    const before = (await new Browser(base).request<Profile>('GET', '/api/players/u-asha')).data;

    const host = new Player(base, await signedIn(asha));
    const other = new Player(base, await signedIn(ravi));
    await host.create('a');
    await other.join(host.code, 'r');
    await host.send({ t: 'start' });
    await pastSetup([host, other]);
    await other.send({ t: 'leave' });
    await host.sync();
    await host.send({ t: 'leave' });
    let after = (await new Browser(base).request<Profile>('GET', '/api/players/u-asha')).data;
    assert.equal(after.games, before.games + 1);
    assert.equal(after.forfeits, before.forfeits + 1);
    assert.equal(after.matches[0]!.abandoned, true);
    assert.equal((await new Browser(base).request<Profile>('GET', '/api/players/u-ravi')).data.forfeits, 1);

    // Closing the page without leaving: the room is cleared later and still counts.
    const quitter = new Player(base, await signedIn(asha));
    await quitter.create('a');
    await quitter.send({ t: 'addBot', level: 'easy' });
    await quitter.send({ t: 'start' });
    await pastSetup([quitter]);
    await db().query(`update rooms set active_at = now() - interval '2 hours', data = jsonb_set(data::jsonb, '{active}', to_jsonb((extract(epoch from now()) * 1000 - 7200000)::bigint))::json where code = $1`, [quitter.code]);
    await server.services.tables.sweep(true);
    assert.equal((await db().query('select 1 from rooms where code = $1', [quitter.code])).length, 0);
    after = (await new Browser(base).request<Profile>('GET', '/api/players/u-asha')).data;
    assert.equal(after.forfeits, before.forfeits + 2);
  });

  it('lets only four people into a room, however fast they knock', async () => {
    const host = new Player(base);
    await host.create('Asha');
    const knocking = Array.from({ length: 8 }, () => new Player(base));
    const replies = await Promise.all(knocking.map((p, i) => p.join(host.code, `G${i}`)));
    assert.equal(replies.filter((r) => r.joined).length, 3);
    await host.sync();
    assert.equal((host.picture as LobbyPicture).seats.length, 4);
    assert.equal((await db().query('select 1 from seat_views where room = $1', [host.code])).length, 4);
  });

  it('hands a signed-in player their seat back on any device', async () => {
    const first = new Player(base, await signedIn(asha));
    await first.create('a');
    await first.send({ t: 'addBot', level: 'easy' });
    await first.send({ t: 'start' });
    const second = new Player(base, await signedIn(asha));
    await second.join(first.code, 'a');
    assert.equal(second.table.view.you, first.table.view.you);
    assert.match((await first.sync()).error!, /another window/);
    await second.send({ t: 'leave' });
  });

  it('forgets an account on request', async () => {
    const browser = await signedIn(asha);
    assert.equal((await browser.request('DELETE', '/api/me')).status, 200);
    assert.equal(browser.jar.size, 0);
    assert.equal((await new Browser(base).request('GET', '/api/players/u-asha')).status, 404);
    assert.equal((await db().query(`select 1 from match_players where name ilike '%asha%'`)).length, 0);
    assert.ok((await db().query(`select 1 from match_players where name = 'Former player'`)).length > 0);
  });
});
