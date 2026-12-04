// A stand-in for Neon Auth that follows the same steps and cookie names.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';

export interface Person {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

const jar = (request: IncomingMessage) =>
  new Map((request.headers.cookie ?? '').split(';').flatMap((p): [string, string][] => (p.includes('=') ? [[p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim()]] : [])));

export async function fakeAuth() {
  const pending = new Map<string, { challenge: string; person: Person }>();
  const sessions = new Map<string, Person>();
  const seen: { path: string; origin?: string; cookie?: string; middleware?: string }[] = [];
  let next: Person = { id: 'u-asha', name: 'Asha Patel', email: 'asha@example.com', image: 'https://lh3.googleusercontent.com/a/asha' };
  let base = '';

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, base);
    const path = url.pathname.replace('/neondb/auth/', '');
    seen.push({ path, origin: request.headers.origin, cookie: request.headers.cookie, middleware: request.headers['x-neon-auth-middleware'] as string });
    let body = '';
    for await (const chunk of request) body += chunk;
    const send = (status: number, data: unknown, cookies: string[] = []) => {
      if (cookies.length) response.setHeader('set-cookie', cookies);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    const cookies = jar(request);
    const attributes = 'Path=/; Domain=auth.example; HttpOnly; Secure; SameSite=None; Partitioned';

    if (path === 'sign-in/social' && request.method === 'POST') {
      const input = JSON.parse(body) as { provider: string; callbackURL: string };
      if (input.provider !== 'google' || !request.headers.origin || !input.callbackURL.startsWith(request.headers.origin)) return send(403, { message: 'Invalid callbackURL' });
      const verifier = randomBytes(9).toString('base64url');
      const challenge = randomBytes(9).toString('base64url');
      pending.set(verifier, { challenge, person: next });
      const back = new URL(input.callbackURL);
      back.searchParams.set('neon_auth_session_verifier', verifier);
      return send(200, { url: `https://accounts.google.test/pick?then=${encodeURIComponent(back.href)}`, redirect: true }, [`__Secure-neon-auth.session_challenge=${challenge}; Max-Age=600; ${attributes}`]);
    }
    if (path === 'get-session') {
      const verifier = url.searchParams.get('neon_auth_session_verifier');
      if (verifier) {
        const waiting = pending.get(verifier);
        if (!waiting || cookies.get('__Secure-neon-auth.session_challenge') !== waiting.challenge) return send(401, { message: 'bad verifier' });
        pending.delete(verifier);
        const token = randomBytes(18).toString('base64url');
        sessions.set(token, waiting.person);
        return send(200, { session: { token }, user: waiting.person }, [`__Secure-neon-auth.session_token=${token}.signature; Max-Age=604800; ${attributes}`, `__Secure-neon-auth.session_challenge=; Max-Age=0; ${attributes}`]);
      }
      const token = cookies.get('__Secure-neon-auth.session_token')?.split('.')[0];
      const person = token ? sessions.get(token) : undefined;
      return send(200, person ? { session: { token }, user: person } : null);
    }
    if (path === 'sign-out' && request.method === 'POST') {
      const token = cookies.get('__Secure-neon-auth.session_token')?.split('.')[0];
      if (token) sessions.delete(token);
      return send(200, { success: true }, [`__Secure-neon-auth.session_token=; Max-Age=0; ${attributes}`]);
    }
    send(404, { message: 'not found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  base = `http://127.0.0.1:${address.port}`;
  return {
    url: `${base}/neondb/auth`,
    seen,
    sessions,
    /** Who the next trip to "Google" signs in as. */
    nextIs: (person: Person) => (next = person),
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
