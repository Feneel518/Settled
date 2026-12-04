// A stand-in for a browser: keeps cookies, takes a seat and plays it over HTTP.
import assert from 'node:assert/strict';
import { decide } from '../src/bot/bot.ts';
import { seeded } from '../src/engine/rng.ts';
import type { Command, Picture, Reply, SeatUpdate, TablePicture } from '../src/shared/protocol.ts';
import { unpackView } from '../src/shared/protocol.ts';

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Browser {
  jar = new Map<string, string>();
  base: string;
  constructor(base: string) {
    this.base = base;
  }

  get cookie(): string {
    return [...this.jar].map(([n, v]) => `${n}=${v}`).join('; ');
  }

  async request<T = Reply>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T; cookies: string[] }> {
    const response = await fetch(this.base + path, {
      method,
      headers: { origin: this.base, cookie: this.cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const cookies = response.headers.getSetCookie();
    for (const line of cookies) {
      const [pair] = line.split(';');
      const at = pair!.indexOf('=');
      if (/max-age=0/i.test(line)) this.jar.delete(pair!.slice(0, at));
      else this.jar.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    const text = await response.text();
    return { status: response.status, data: (text.startsWith('{') ? JSON.parse(text) : text) as T, cookies };
  }
}

/** Fails if an update tells a seat something it should not know. */
export function assertPrivate(update: SeatUpdate): void {
  const picture = update.picture;
  const text = JSON.stringify(update);
  assert.ok(!/"(deck|rng|diceBag|token|conn)":/.test(text), 'a secret reached a player');
  if (picture.t !== 'table' || picture.view.phase === 'ended') return;
  picture.view.players.forEach((p, seat) => {
    if (seat === picture.view.you) return;
    assert.equal(p.hand, null, 'another hand is visible');
    assert.equal(p.cards, null, 'other cards are visible');
  });
  for (const e of update.moves.flatMap((m) => m.events)) {
    if (e.k === 'steal' && e.from !== picture.view.you && e.to !== picture.view.you) assert.equal(e.resource, null);
    if (e.k === 'buyCard' && e.player !== picture.view.you) assert.equal(e.card, null);
  }
}

export class Player {
  browser: Browser;
  code = '';
  token = '';
  conn = '';
  update: SeatUpdate | null = null;
  reply: Reply | null = null;

  constructor(base: string, browser = new Browser(base)) {
    this.browser = browser;
  }

  get picture(): Picture {
    return this.update!.picture;
  }
  get table(): TablePicture {
    assert.equal(this.picture.t, 'table');
    return this.picture as TablePicture;
  }

  private take(reply: Reply): Reply {
    this.reply = reply;
    if (reply.joined) {
      this.code = reply.joined.code;
      this.token = reply.joined.token;
      this.conn = reply.joined.conn;
      this.update = null;
    }
    if (reply.update && reply.update.seq >= (this.update?.seq ?? -1)) {
      assertPrivate(reply.update);
      this.update = reply.update;
    }
    return reply;
  }

  private async post(path: string, body: unknown): Promise<Reply> {
    const answer = await this.browser.request('POST', path, body);
    assert.equal(answer.status, 200, `${path} answered ${answer.status}: ${JSON.stringify(answer.data)}`);
    return this.take(answer.data);
  }

  create(name: string, listed = false): Promise<Reply> {
    return this.post('/api/rooms', { name, listed });
  }
  quick(name: string): Promise<Reply> {
    return this.post('/api/rooms/quick', { name });
  }
  join(code: string, name: string): Promise<Reply> {
    return this.post(`/api/rooms/${code}/join`, { name });
  }
  resume(code = this.code, token = this.token): Promise<Reply> {
    return this.post(`/api/rooms/${code}/resume`, { token });
  }
  sync(extra: { bye?: boolean } = {}): Promise<Reply> {
    return this.post(`/api/rooms/${this.code}/sync`, { token: this.token, conn: this.conn, since: this.update?.seq ?? -1, ...extra });
  }
  send(command: Command): Promise<Reply> {
    return this.post(`/api/rooms/${this.code}/command`, { token: this.token, conn: this.conn, since: this.update?.seq ?? -1, command });
  }

  /** Keeps asking until the picture satisfies the test. */
  async until(test: (p: Picture) => boolean, ms = 5000): Promise<SeatUpdate> {
    const end = Date.now() + ms;
    for (;;) {
      if (this.update && test(this.update.picture)) return this.update;
      assert.ok(Date.now() < end, `nothing matched within ${ms} ms`);
      await pause(10);
      await this.sync();
    }
  }
}

/** Plays every given seat from what that seat is sent, until the game ends. */
export async function playOut(players: Player[], ms = 120_000): Promise<{ refused: string[] }> {
  const refused: string[] = [];
  const randoms = players.map((_, i) => seeded(40 + i));
  const end = Date.now() + ms;
  for (;;) {
    let finished = 0;
    for (const [i, player] of players.entries()) {
      await player.sync();
      const picture = player.picture;
      if (picture.t !== 'table') continue;
      if (picture.view.phase === 'ended') {
        finished++;
        continue;
      }
      const view = unpackView(picture.view);
      const action = decide(view, view.you!, 'medium', randoms[i]!);
      if (action) {
        const reply = await player.send({ t: 'action', action });
        if (reply.error) refused.push(reply.error);
      }
    }
    if (finished === players.length) return { refused };
    assert.ok(Date.now() < end, 'the game did not finish in time');
    await pause(3);
  }
}
