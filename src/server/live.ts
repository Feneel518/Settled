// Live updates with Neon Realtime. The server seals one query per seat; a
// browser can run exactly that query and nothing else, and Neon pushes the
// seat's new row whenever it changes.
import { createRealtime, rawSql } from '@neon/realtime/server';
import type { Sealed } from '../shared/protocol.ts';

export interface Live {
  /** Where browsers connect. */
  url: string;
  seal(room: string, seat: string): Promise<Sealed>;
}

export const SEAT_QUERY = 'SELECT seq, body FROM public.seat_views WHERE room = $1 AND seat = $2';

export function neonLive(options: { secret: string; url: string; database: string }): Live {
  const realtime = createRealtime({ secret: options.secret, db: options.database });
  return {
    url: options.url,
    async seal(room, seat) {
      const sealed = await realtime.seal({ query: rawSql(SEAT_QUERY, [room, seat]) });
      return { capability: sealed.capability, queryFingerprint: sealed.queryFingerprint, expiresAt: sealed.expiresAt };
    },
  };
}
