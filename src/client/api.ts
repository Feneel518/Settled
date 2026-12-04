// Calls to Settled's own server, and starting up with whatever it offers.
import type { Config } from '../shared/api.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; keepalive?: boolean } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      keepalive: options.keepalive,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection.');
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || data === null) throw new ApiError(response.status, data?.error ?? 'The server did not answer properly.');
  return data;
}

const VERIFIER = 'neon_auth_session_verifier';

/** Finishes a Google sign-in if the browser has just come back from one, then asks what this server offers. */
export async function startUp(): Promise<{ config: Config | null; notice: string }> {
  const url = new URL(location.href);
  const verifier = url.searchParams.get(VERIFIER);
  const failed = url.searchParams.get('error');
  let notice = '';
  if (verifier || failed) {
    url.searchParams.delete(VERIFIER);
    url.searchParams.delete('error');
    url.searchParams.delete('error_description');
    history.replaceState(null, '', url.pathname + url.search);
    if (failed) notice = 'Google sign-in was cancelled or did not work.';
  }
  try {
    if (verifier) await api('auth/finish', { body: { verifier } }).catch((error: Error) => (notice = error.message));
    return { config: await api<Config>('config'), notice };
  } catch (error) {
    return { config: null, notice: notice || (error as Error).message };
  }
}

/** Leaves for Google; the browser comes back to this room, signed in. */
export async function signIn(room?: string): Promise<void> {
  const { url } = await api<{ url: string }>('auth/google', { body: { room } });
  location.assign(url);
}

export async function signOut(): Promise<void> {
  await api('auth/logout', { body: {} });
}
