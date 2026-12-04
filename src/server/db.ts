// A small door to Postgres (Neon in production), and the tables Settled keeps.
import pg from 'pg';

export interface Sql {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<R[]>;
}

export interface Db extends Sql {
  /** Runs everything in one transaction. */
  tx<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Database name, which live queries have to name. */
  readonly name: string;
  readonly pool: pg.Pool;
}

const SCHEMA = `
create table if not exists players (
  id text primary key,
  name text not null,
  picture text,
  show_photo boolean not null default true,
  rating integer not null default 1000,
  games integer not null default 0,
  wins integer not null default 0,
  glory integer not null default 0,
  roads integer not null default 0,
  armies integer not null default 0,
  forfeits integer not null default 0,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists players_rank on players (rating desc, wins desc) where games > 0;

create table if not exists matches (
  id text primary key,
  ended_at timestamptz not null,
  turns integer not null,
  target integer not null,
  abandoned boolean not null
);
create index if not exists matches_recent on matches (ended_at desc);

create table if not exists match_players (
  match_id text not null references matches (id) on delete cascade,
  seat integer not null,
  user_id text references players (id) on delete set null,
  name text not null,
  bot text,
  glory integer not null,
  place integer not null,
  forfeit boolean not null,
  longest_road boolean not null,
  largest_army boolean not null,
  rating_before integer,
  rating_after integer,
  primary key (match_id, seat)
);
create index if not exists match_players_user on match_players (user_id);

create table if not exists rooms (
  code text primary key,
  data json not null,
  listed boolean not null default false,
  users text[] not null default '{}',
  active_at timestamptz not null,
  touched_at timestamptz not null default now()
);
create index if not exists rooms_listed on rooms (active_at desc) where listed;
create index if not exists rooms_users on rooms using gin (users);
create index if not exists rooms_idle on rooms (active_at);

-- One row per seated person, holding only what that person may see.
-- Browsers watch their own row through a live query sealed by the server.
create table if not exists seat_views (
  room text not null,
  seat text not null,
  seq integer not null,
  body jsonb not null,
  primary key (room, seat)
);
`;

/** The first connection string found. Vercel's storage integrations use a few names. */
export function databaseUrl(env: NodeJS.ProcessEnv): string | null {
  const url = env.DATABASE_URL || env.POSTGRES_URL || env.STORAGE_DATABASE_URL || env.STORAGE_URL;
  // `require` already means full verification in this driver; saying so keeps it quiet.
  return url ? url.replace(/([?&]sslmode=)require\b/, '$1verify-full') : null;
}

export function openDb(url: string, onPool?: (pool: pg.Pool) => void): Db {
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 8_000 });
  // A dropped idle connection is replaced on the next query; it must not crash the process.
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  onPool?.(pool);

  const on = (client: pg.Pool | pg.PoolClient): Sql => ({
    async query<R>(text: string, params: unknown[] = []) {
      return (await client.query(text, params)).rows as R[];
    },
  });

  async function transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query('begin');
      const result = await work(on(client));
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => (broken = true));
      throw error;
    } finally {
      client.release(broken);
    }
  }

  let ready: Promise<void> | null = null;
  const ensure = () =>
    (ready ??= transaction(async (sql) => {
      // Several instances may start at once; only one at a time may change the schema.
      await sql.query('select pg_advisory_xact_lock(727274)');
      await sql.query(SCHEMA);
    }).catch((error) => {
      ready = null;
      throw error;
    }));

  return {
    pool,
    name: decodeURIComponent(new URL(url).pathname.slice(1)) || 'neondb',
    async query<R>(text: string, params?: unknown[]) {
      await ensure();
      return on(pool).query<R>(text, params);
    },
    async tx(work) {
      await ensure();
      return transaction(work);
    },
    close: () => pool.end(),
  };
}
