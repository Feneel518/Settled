// Google sign-in through Neon's managed Better Auth.
//
// The browser only ever talks to Settled. This file passes the sign-in on to
// Neon Auth and hands its cookies back as first-party, script-proof cookies, so
// sign-in keeps working in browsers that block third-party cookies.
import { createHash } from 'node:crypto';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
}

export interface AuthRequest {
  /** The browser's Cookie header. */
  cookie: string;
  /** This site's own origin, such as https://settled.example. */
  origin: string;
  userAgent: string;
}

export interface Auth {
  /** Where to send the browser to sign in with Google. */
  google(request: AuthRequest, callbackURL: string): Promise<{ url: string; cookies: string[] }>;
  /** Completes a sign-in when Google sends the browser back with a one-time verifier. */
  finish(request: AuthRequest, verifier: string): Promise<{ user: AuthUser | null; cookies: string[] }>;
  session(request: AuthRequest): Promise<{ user: AuthUser | null; cookies: string[] }>;
  logout(request: AuthRequest): Promise<{ cookies: string[] }>;
}

const PREFIX = '__Secure-neon-auth';
const SESSION = `${PREFIX}.session_token`;
const CACHE_MS = 30_000;

function ours(cookie: string): [string, string][] {
  return cookie.split(';').flatMap((part): [string, string][] => {
    const at = part.indexOf('=');
    const name = part.slice(0, at).trim();
    return at > 0 && name.startsWith(PREFIX) ? [[name, part.slice(at + 1).trim()]] : [];
  });
}

/** Re-addresses a cookie from the auth service so the browser keeps it for this site. */
export function rehome(setCookie: string): string | null {
  const [pair, ...attributes] = setCookie.split(';').map((p) => p.trim());
  if (!pair?.startsWith(PREFIX)) return null;
  const kept = attributes.filter((a) => /^(max-age|expires)=/i.test(a));
  return [pair, 'Path=/', ...kept, 'HttpOnly', 'Secure', 'SameSite=Lax'].join('; ');
}

const expired = (name: string) => `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

function readUser(body: unknown): AuthUser | null {
  const user = (body as { user?: Record<string, unknown> } | null)?.user;
  if (!user || typeof user.id !== 'string' || !user.id) return null;
  return {
    id: user.id,
    email: typeof user.email === 'string' ? user.email : '',
    name: typeof user.name === 'string' && user.name ? user.name : 'Player',
    image: typeof user.image === 'string' ? user.image : null,
  };
}

export class AuthUnavailable extends Error {}

export function neonAuth(baseUrl: string, request: typeof fetch = fetch): Auth {
  const base = baseUrl.replace(/\/+$/, '');
  const known = new Map<string, { user: AuthUser; until: number }>();
  const key = (token: string) => createHash('sha256').update(token).digest('base64url');

  async function call(from: AuthRequest, path: string, body?: unknown) {
    let response: Response;
    try {
      response = await request(`${base}/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: from.origin,
          cookie: ours(from.cookie).map(([n, v]) => `${n}=${v}`).join('; '),
          'user-agent': from.userAgent,
          'x-neon-auth-middleware': 'true',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      });
    } catch (error) {
      throw new AuthUnavailable(`Sign-in service unreachable: ${(error as Error).message}`);
    }
    if (response.status >= 500) throw new AuthUnavailable(`Sign-in service answered ${response.status}`);
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* not every answer carries a body */
    }
    const cookies = response.headers.getSetCookie().flatMap((c) => rehome(c) ?? []);
    return { status: response.status, ok: response.status < 400, data, cookies, location: response.headers.get('location') };
  }

  return {
    async google(from, callbackURL) {
      const answer = await call(from, 'sign-in/social', { provider: 'google', callbackURL, disableRedirect: true });
      const url = (answer.data as { url?: unknown } | null)?.url ?? answer.location;
      if (!answer.ok || typeof url !== 'string' || !url.startsWith('https://')) {
        const reason = (answer.data as { message?: string } | null)?.message ?? `status ${answer.status}`;
        throw new AuthUnavailable(`Google sign-in could not start: ${reason}`);
      }
      return { url, cookies: answer.cookies };
    },

    async finish(from, verifier) {
      const answer = await call(from, `get-session?neon_auth_session_verifier=${encodeURIComponent(verifier)}`);
      return { user: answer.ok ? readUser(answer.data) : null, cookies: answer.cookies };
    },

    async session(from) {
      const token = ours(from.cookie).find(([name]) => name === SESSION)?.[1];
      if (!token) return { user: null, cookies: [] };
      const id = key(token);
      const cached = known.get(id);
      if (cached && cached.until > Date.now()) return { user: cached.user, cookies: [] };
      const answer = await call(from, 'get-session');
      const user = answer.ok ? readUser(answer.data) : null;
      if (user) {
        if (known.size > 500) known.clear();
        known.set(id, { user, until: Date.now() + CACHE_MS });
      } else known.delete(id);
      return { user, cookies: answer.cookies };
    },

    async logout(from) {
      const token = ours(from.cookie).find(([name]) => name === SESSION)?.[1];
      if (token) known.delete(key(token));
      // The browser's cookies are cleared even if the service cannot be told.
      const answer = await call(from, 'sign-out', {}).catch((error) => {
        console.error(error);
        return null;
      });
      const names = new Set([SESSION, ...ours(from.cookie).map(([name]) => name)]);
      return { cookies: [...(answer?.cookies ?? []), ...[...names].map(expired)] };
    },
  };
}
