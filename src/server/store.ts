// Where rooms are kept. In production that is Postgres, where locking the room's
// row makes sure two players' requests can never change a table at once. Without
// a database, rooms live in this process (local play and tests).
import type { RatingChange, SeatUpdate } from '../shared/protocol.ts';
import type { Accounts } from './accounts.ts';
import type { Db, Sql } from './db.ts';
import type { MatchResult, RoomData } from './room.ts';

export interface RoomTx {
  /** Writes down a finished match; returns each seat's rating change when ratings are kept. */
  record(result: MatchResult): Promise<(RatingChange | null)[] | null>;
  /** Replaces the rows that browsers watch for this room. */
  publish(rows: { seat: string; body: SeatUpdate }[]): Promise<void>;
}

export interface RoomStore {
  /** Saves a new room; false when the code is already taken. */
  insert(room: RoomData): Promise<boolean>;
  /** Locks a room, hands it to `work`, then saves it (or drops it once closed). Null if there is no such room. */
  with<T>(code: string, work: (room: RoomData, tx: RoomTx) => Promise<T>): Promise<T | null>;
  /** Public rooms visited since the given moment, newest first. */
  listed(since: number, limit: number): Promise<RoomData[]>;
  /** A room in which this account holds a seat. */
  seatedIn(user: string, since: number): Promise<string | null>;
  /** Rooms nobody has visited since the given moment. */
  idle(before: number, limit: number): Promise<string[]>;
  count(): Promise<number>;
}

/** Accounts with a room to come back to: a finished game is not offered again. */
const accountsIn = (room: RoomData) => (room.game?.phase === 'ended' ? [] : room.seats.flatMap((s) => (!s.bot && s.user ? [s.user] : [])));

export class MemoryStore implements RoomStore {
  readonly rooms = new Map<string, RoomData>();
  private queues = new Map<string, Promise<unknown>>();
  /** The rows a live query would see; tests look at these. */
  readonly views = new Map<string, { seat: string; body: SeatUpdate }[]>();

  async insert(room: RoomData): Promise<boolean> {
    if (this.rooms.has(room.code)) return false;
    this.rooms.set(room.code, structuredClone(room));
    return true;
  }

  with<T>(code: string, work: (room: RoomData, tx: RoomTx) => Promise<T>): Promise<T | null> {
    const run = async () => {
      const stored = this.rooms.get(code);
      if (!stored) return null;
      const room = structuredClone(stored);
      const result = await work(room, {
        record: async () => null,
        publish: async (rows) => void this.views.set(code, rows),
      });
      if (room.closed) {
        this.rooms.delete(code);
        this.views.delete(code);
      } else this.rooms.set(code, room);
      return result;
    };
    const next = (this.queues.get(code) ?? Promise.resolve()).then(run, run);
    const settled = next.catch(() => {});
    this.queues.set(code, settled);
    void settled.then(() => this.queues.get(code) === settled && this.queues.delete(code));
    return next;
  }

  async listed(since: number, limit: number): Promise<RoomData[]> {
    return [...this.rooms.values()].filter((r) => r.listed && r.active >= since).sort((a, b) => b.active - a.active).slice(0, limit);
  }

  async seatedIn(user: string, since: number): Promise<string | null> {
    return [...this.rooms.values()].find((r) => r.active >= since && accountsIn(r).includes(user))?.code ?? null;
  }

  async idle(before: number, limit: number): Promise<string[]> {
    return [...this.rooms.values()].filter((r) => r.active < before).slice(0, limit).map((r) => r.code);
  }

  async count(): Promise<number> {
    return this.rooms.size;
  }
}

export class PostgresStore implements RoomStore {
  private db: Db;
  private accounts: Accounts;
  constructor(db: Db, accounts: Accounts) {
    this.db = db;
    this.accounts = accounts;
  }

  async insert(room: RoomData): Promise<boolean> {
    const rows = await this.db.query(
      'insert into rooms (code, data, listed, users, active_at) values ($1, $2, $3, $4, $5) on conflict (code) do nothing returning code',
      [room.code, JSON.stringify(room), room.listed, accountsIn(room), new Date(room.active)],
    );
    return rows.length > 0;
  }

  with<T>(code: string, work: (room: RoomData, tx: RoomTx) => Promise<T>): Promise<T | null> {
    return this.db.tx(async (sql) => {
      const [row] = await sql.query<{ data: RoomData }>('select data from rooms where code = $1 for update', [code]);
      if (!row) return null;
      const room = row.data;
      const result = await work(room, this.in(sql, code));
      if (room.closed) {
        await sql.query('delete from rooms where code = $1', [code]);
        await sql.query('delete from seat_views where room = $1', [code]);
      } else {
        await sql.query('update rooms set data = $2, listed = $3, users = $4, active_at = $5, touched_at = now() where code = $1', [
          code, JSON.stringify(room), room.listed && !room.game, accountsIn(room), new Date(room.active),
        ]);
      }
      return result;
    });
  }

  private in(sql: Sql, code: string): RoomTx {
    return {
      record: (result) => this.accounts.record(sql, result),
      publish: async (rows) => {
        const seats = rows.map((r) => r.seat);
        await sql.query('delete from seat_views where room = $1 and not (seat = any($2::text[]))', [code, seats]);
        if (!rows.length) return;
        await sql.query(
          `insert into seat_views (room, seat, seq, body)
           select $1, v.seat, v.seq, v.body::jsonb from unnest($2::text[], $3::int[], $4::text[]) as v(seat, seq, body)
           on conflict (room, seat) do update set seq = excluded.seq, body = excluded.body`,
          [code, seats, rows.map((r) => r.body.seq), rows.map((r) => JSON.stringify(r.body))],
        );
      },
    };
  }

  async listed(since: number, limit: number): Promise<RoomData[]> {
    const rows = await this.db.query<{ data: RoomData }>('select data from rooms where listed and active_at >= $1 order by active_at desc limit $2', [new Date(since), limit]);
    return rows.map((r) => r.data);
  }

  async seatedIn(user: string, since: number): Promise<string | null> {
    const [row] = await this.db.query<{ code: string }>('select code from rooms where users @> array[$1]::text[] and active_at >= $2 order by active_at desc limit 1', [user, new Date(since)]);
    return row?.code ?? null;
  }

  async idle(before: number, limit: number): Promise<string[]> {
    const rows = await this.db.query<{ code: string }>('select code from rooms where active_at < $1 order by active_at limit $2', [new Date(before), limit]);
    return rows.map((r) => r.code);
  }

  async count(): Promise<number> {
    const [row] = await this.db.query<{ n: string }>('select count(*) as n from rooms');
    return Number(row!.n);
  }
}
