// The web requests Settled answers, all under /api. The same handler runs inside
// the local server and as a Vercel function.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config, Me } from '../shared/api.ts';
import { CODE_LENGTH, type Reply } from '../shared/protocol.ts';
import { Accounts, cleanPhoto } from './accounts.ts';
import { AuthUnavailable, neonAuth, type Auth, type AuthRequest, type AuthUser } from './auth.ts';
import { databaseUrl, openDb, type Db } from './db.ts';
import { SECURITY_HEADERS } from './headers.ts';
import { neonLive, type Live } from './live.ts';
import { DEFAULT_TIMING, type Identity, type Timing } from './room.ts';
import { MemoryStore, PostgresStore, type RoomStore } from './store.ts';
import { Tables } from './tables.ts';

export interface Services {
  tables: Tables;
  store: RoomStore;
  accounts: Accounts | null;
  auth: Auth | null;
  live: Live | null;
  db: Db | null;
  limits: Limits;
}

export interface Limits {
  /** Requests from one address in ten seconds. */
  requests: number;
  /** New rooms from one address in a minute. */
  rooms: number;
}

export interface Setup {
  env?: NodeJS.ProcessEnv;
  timing?: Partial<Timing>;
  /** Replaces the sign-in service; tests use this. */
  auth?: Auth;
  live?: Live;
  limits?: Limits;
  onPool?: Parameters<typeof openDb>[1];
}

/** Builds whatever the environment allows: without a database there are no accounts, but rooms still work. */
export function services(setup: Setup = {}): Services {
  const env = setup.env ?? process.env;
  const url = databaseUrl(env);
  const db = url ? openDb(url, setup.onPool) : null;
  const accounts = db ? new Accounts(db) : null;
  const store: RoomStore = db && accounts ? new PostgresStore(db, accounts) : new MemoryStore();
  const auth = !accounts ? null : (setup.auth ?? (env.NEON_AUTH_BASE_URL ? neonAuth(env.NEON_AUTH_BASE_URL) : null));
  const live = !db ? null : (setup.live ?? (env.NEON_REALTIME_SECRET && env.NEON_REALTIME_URL ? neonLive({ secret: env.NEON_REALTIME_SECRET, url: env.NEON_REALTIME_URL, database: db.name }) : null));
  const tables = new Tables(store, live, { ...DEFAULT_TIMING, ...setup.timing });
  return { tables, store, accounts, auth, live, db, limits: setup.limits ?? { requests: 200, rooms: 12 } };
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_BODY = 8192;

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const parsed = (request as { body?: unknown }).body;
  let value: unknown = parsed;
  if (parsed === undefined || typeof parsed === 'string' || Buffer.isBuffer(parsed)) {
    let text = parsed === undefined ? '' : String(parsed);
    if (parsed === undefined) {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) throw new HttpError(413, 'That request is too large.');
        chunks.push(chunk as Buffer);
      }
      text = Buffer.concat(chunks).toString('utf8');
    }
    if (text.length > MAX_BODY) throw new HttpError(413, 'That request is too large.');
    try {
      value = text ? JSON.parse(text) : {};
    } catch {
      throw new HttpError(400, 'That request could not be read.');
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new HttpError(400, 'That request could not be read.');
  return value as Record<string, unknown>;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim() ?? '';

function origin(request: IncomingMessage): { host: string; origin: string } {
  const host = first(request.headers['x-forwarded-host']) || first(request.headers.host);
  const proto = first(request.headers['x-forwarded-proto']) || ((request.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
  return { host, origin: `${proto}://${host}` };
}

/** Only pages served by this site may change anything. */
function sameOrigin(request: IncomingMessage): boolean {
  const from = first(request.headers.origin);
  if (!from) return false;
  try {
    return new URL(from).host === origin(request).host;
  } catch {
    return false;
  }
}

/** The path after /api, whether it arrived directly or through a rewrite. */
function routeOf(request: IncomingMessage): { parts: string[]; query: URLSearchParams } {
  const url = new URL(request.url ?? '/', 'http://settled');
  const route = url.searchParams.get('route') ?? url.pathname.replace(/^\/api(\/|$)/, '');
  return { parts: route.split('/').filter(Boolean), query: url.searchParams };
}

/** A generous per-address limit, enough to stop one machine hammering an instance. */
function limiter(windowMs: number, most: number) {
  const seen = new Map<string, { count: number; until: number }>();
  return (who: string): boolean => {
    const now = Date.now();
    let entry = seen.get(who);
    if (!entry || entry.until <= now) {
      if (seen.size > 5000) seen.clear();
      seen.set(who, (entry = { count: 0, until: now + windowMs }));
    }
    return ++entry.count <= most;
  };
}

export function createApi(deps: Services) {
  const { tables, accounts, auth, live } = deps;
  const anyRequest = limiter(10_000, deps.limits.requests);
  const newRooms = limiter(60_000, deps.limits.rooms);

  const authRequest = (request: IncomingMessage): AuthRequest => ({
    cookie: request.headers.cookie ?? '',
    origin: origin(request).origin,
    userAgent: first(request.headers['user-agent']),
  });

  function setCookies(response: ServerResponse, cookies: string[]) {
    if (!cookies.length) return;
    const present = response.getHeader('set-cookie');
    response.setHeader('set-cookie', [...(Array.isArray(present) ? present : []), ...cookies]);
  }

  async function user(request: IncomingMessage, response: ServerResponse): Promise<AuthUser | null> {
    if (!auth) return null;
    const answer = await auth.session(authRequest(request));
    setCookies(response, answer.cookies);
    return answer.user;
  }

  async function profileOf(request: IncomingMessage, response: ServerResponse): Promise<Me | null> {
    const who = await user(request, response);
    return who && accounts ? accounts.welcome(who) : null;
  }

  /** Who is sitting down. If sign-in is having a bad moment, they play as a guest. */
  async function identity(request: IncomingMessage, response: ServerResponse): Promise<Identity | null> {
    try {
      const me = await profileOf(request, response);
      return me ? { user: me.id, name: me.name, photo: me.showPhoto ? cleanPhoto(me.photo) : null } : null;
    } catch (error) {
      if (!(error instanceof AuthUnavailable)) throw error;
      console.error(error.message);
      return null;
    }
  }

  async function signedIn(request: IncomingMessage, response: ServerResponse): Promise<AuthUser> {
    const who = await user(request, response);
    if (!who) throw new HttpError(401, 'Sign in first.');
    return who;
  }

  const needAccounts = () => {
    if (!accounts) throw new HttpError(404, 'This server does not keep accounts.');
    return accounts;
  };
  const needAuth = () => {
    if (!auth) throw new HttpError(404, 'Sign-in is not switched on for this server.');
    return auth;
  };

  async function route(request: IncomingMessage, response: ServerResponse): Promise<unknown> {
    const { parts, query } = routeOf(request);
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(request)) throw new HttpError(403, 'That request came from somewhere else.');
    const ip = first(request.headers['x-real-ip']) || first(request.headers['x-forwarded-for']) || request.socket.remoteAddress || 'unknown';
    if (!anyRequest(ip)) throw new HttpError(429, 'Slow down a moment.');
    const [area, a, b, ...rest] = parts;
    if (rest.length) throw new HttpError(404, 'Not found.');
    const on = (m: string, ...path: (string | undefined)[]) => method === m && path[0] === area && path[1] === a && path[2] === b;

    // The region helps check that the function runs next to its database.
    if (on('GET', 'health')) return { ok: true, accounts: !!accounts, signIn: !!auth, live: !!live, region: process.env.VERCEL_REGION };

    if (on('GET', 'config')) {
      let me: Me | null = null;
      try {
        me = await profileOf(request, response);
      } catch (error) {
        if (!(error instanceof AuthUnavailable)) throw error;
        console.error(error.message);
      }
      const config: Config = { accounts: !!auth, realtimeUrl: live?.url ?? null, me, resume: me ? await tables.seatedIn(me.id) : null };
      return config;
    }

    if (on('POST', 'auth', 'google')) {
      const body = await readBody(request);
      const room = typeof body.room === 'string' && new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`).test(body.room) ? body.room : '';
      const started = await needAuth().google(authRequest(request), `${origin(request).origin}/${room ? `?room=${room}` : ''}`);
      setCookies(response, started.cookies);
      return { url: started.url };
    }
    if (on('POST', 'auth', 'finish')) {
      const body = await readBody(request);
      if (typeof body.verifier !== 'string' || !/^[\w.~-]{1,512}$/.test(body.verifier)) throw new HttpError(400, 'That sign-in link is not valid.');
      const done = await needAuth().finish(authRequest(request), body.verifier);
      setCookies(response, done.cookies);
      if (!done.user) throw new HttpError(401, 'Sign-in did not complete. Please try again.');
      return { me: await needAccounts().welcome(done.user) };
    }
    if (on('POST', 'auth', 'logout')) {
      setCookies(response, (await needAuth().logout(authRequest(request))).cookies);
      return { ok: true };
    }

    if (on('PATCH', 'me')) {
      const who = await signedIn(request, response);
      return { me: await needAccounts().update(who, await readBody(request)) };
    }
    if (on('DELETE', 'me')) {
      const who = await signedIn(request, response);
      await needAccounts().remove(who.id);
      setCookies(response, (await needAuth().logout(authRequest(request))).cookies);
      return { ok: true };
    }

    if (on('GET', 'leaderboard')) {
      const kept = needAccounts();
      const who = await user(request, response).catch(() => null);
      return kept.leaderboard(query.get('period') === 'week' ? 'week' : 'all', who?.id ?? null);
    }
    if (method === 'GET' && area === 'players' && a && !b) {
      const found = await needAccounts().profile(a);
      if (!found) throw new HttpError(404, 'No such player.');
      return found;
    }

    if (on('GET', 'rooms')) {
      await tables.sweep();
      return { rooms: await tables.openRooms() };
    }
    if (method === 'POST' && area === 'rooms') {
      const body = await readBody(request);
      if (!a || (a === 'quick' && !b)) {
        if (!newRooms(ip)) throw new HttpError(429, 'That is a lot of new rooms. Wait a minute.');
        const who = await identity(request, response);
        return a ? tables.quick(body.name, who) : tables.create(body.name, body.listed, who);
      }
      let reply: Promise<Reply> | null = null;
      if (b === 'join') reply = tables.join(a, body.name, await identity(request, response));
      else if (b === 'resume') reply = tables.resume(a, body.token, await identity(request, response));
      else if (b === 'sync') reply = tables.sync(a, body.token, body.conn, body.since, body.bye, body.pause);
      else if (b === 'command') reply = tables.command(a, body.token, body.conn, body.since, body.command);
      if (reply) return reply;
    }
    throw new HttpError(404, 'Not found.');
  }

  return async function api(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let status = 200;
    let body: unknown;
    try {
      body = await route(request, response);
    } catch (error) {
      if (error instanceof HttpError) status = error.status;
      else if (error instanceof AuthUnavailable) status = 503;
      else status = 500;
      if (status >= 500) console.error(error);
      body = { error: status === 500 ? 'Something went wrong on the server.' : status === 503 ? 'Sign-in is not answering. Try again shortly.' : (error as Error).message };
    }
    if (status === 413) response.setHeader('connection', 'close');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
    response.statusCode = status;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.setHeader('cache-control', 'no-store');
    response.end(JSON.stringify(body));
  };
}
