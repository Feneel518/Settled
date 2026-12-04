// Players, finished matches and the leaderboard.
import type { BotLevel } from '../engine/types.ts';
import { START_RATING, type Leaderboard, type MatchPlayer, type MatchSummary, type Me, type Period, type Profile, type Ranked } from '../shared/api.ts';
import type { RatingChange } from '../shared/protocol.ts';
import type { AuthUser } from './auth.ts';
import type { Db, Sql } from './db.ts';
import { cleanName, type MatchResult } from './room.ts';

export const BOT_RATING: Record<BotLevel, number> = { easy: 800, medium: 1000, hard: 1150 };
const WEEK_MS = 7 * 24 * 60 * 60_000;
const TOP = 50;

/**
 * Elo for a table of several players: each pair counts as one small match, won by
 * whoever placed higher, and the sum is averaged over the opponents.
 */
export function ratingChanges(players: { rating: number; place: number; person: boolean }[]): number[] {
  const n = players.length;
  // Playing only computers is worth half as much.
  const k = players.filter((p) => p.person).length > 1 ? 32 : 16;
  return players.map((me, i) => {
    if (n < 2) return me.rating;
    let sum = 0;
    players.forEach((other, j) => {
      if (i === j) return;
      const expected = 1 / (1 + 10 ** ((other.rating - me.rating) / 400));
      const actual = me.place < other.place ? 1 : me.place === other.place ? 0.5 : 0;
      sum += actual - expected;
    });
    return Math.max(100, Math.round(me.rating + (k * sum) / (n - 1)));
  });
}

interface PlayerRow {
  id: string;
  name: string;
  picture: string | null;
  show_photo: boolean;
  rating: number;
  games: number;
  wins: number;
  glory: number;
  roads: number;
  armies: number;
  forfeits: number;
  created_at: Date;
}

const shownPhoto = (row: { picture: string | null; show_photo: boolean }) => (row.show_photo ? row.picture : null);

/** Google photo addresses only; anything else is not displayed. */
export function cleanPhoto(url: unknown): string | null {
  return typeof url === 'string' && url.length <= 500 && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//i.test(url) ? url : null;
}

export class Accounts {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  private me(row: PlayerRow, email: string): Me {
    return { id: row.id, name: row.name, email, photo: row.picture, showPhoto: row.show_photo, rating: row.rating, games: row.games, wins: row.wins };
  }

  /** Remembers a signed-in person. A name they have changed here is kept. */
  async welcome(user: AuthUser): Promise<Me> {
    const [row] = await this.db.query<PlayerRow>(
      `insert into players (id, name, picture) values ($1, $2, $3)
       on conflict (id) do update set picture = excluded.picture, seen_at = now()
       returning *`,
      [user.id, cleanName(user.name), cleanPhoto(user.image)],
    );
    return this.me(row!, user.email);
  }

  async update(user: AuthUser, change: { name?: unknown; showPhoto?: unknown }): Promise<Me> {
    await this.welcome(user);
    const name = typeof change.name === 'string' && change.name.trim() ? cleanName(change.name) : null;
    const show = typeof change.showPhoto === 'boolean' ? change.showPhoto : null;
    const [row] = await this.db.query<PlayerRow>('update players set name = coalesce($2, name), show_photo = coalesce($3, show_photo) where id = $1 returning *', [user.id, name, show]);
    return this.me(row!, user.email);
  }

  /** Forgets a player. Their past games stay in other people's histories, unnamed. */
  async remove(id: string): Promise<void> {
    await this.db.tx(async (sql) => {
      await sql.query(`update match_players set name = 'Former player' where user_id = $1`, [id]);
      await sql.query('delete from players where id = $1', [id]);
      // The sign-in records Neon Auth keeps, when they live in this database.
      const [found] = await sql.query<{ there: boolean }>(`select to_regclass('neon_auth."user"') is not null as there`);
      if (found?.there) await sql.query('delete from neon_auth."user" where id::text = $1', [id]);
    });
  }

  /** Writes a finished match and moves ratings, once, inside the caller's transaction. */
  async record(sql: Sql, result: MatchResult): Promise<(RatingChange | null)[]> {
    const fresh = await sql.query(
      'insert into matches (id, ended_at, turns, target, abandoned) values ($1, $2, $3, $4, $5) on conflict (id) do nothing returning id',
      [result.id, new Date(result.endedAt), result.turns, result.target, result.abandoned],
    );
    if (!fresh.length) {
      const rows = await sql.query<{ seat: number; rating_before: number | null; rating_after: number | null }>(
        'select seat, rating_before, rating_after from match_players where match_id = $1 order by seat',
        [result.id],
      );
      return rows.map((r) => (r.rating_before === null || r.rating_after === null ? null : { before: r.rating_before, after: r.rating_after }));
    }
    const ids = result.players.flatMap((p) => (p.user ? [p.user] : []));
    // Locked in a fixed order, so two matches finishing together cannot deadlock.
    const rows = await sql.query<{ id: string; rating: number }>('select id, rating from players where id = any($1) order by id for update', [ids]);
    const ratings = new Map(rows.map((r) => [r.id, r.rating]));
    const person = (user: string | null) => !!user && ratings.has(user);
    const table = result.players.map((p) => ({
      rating: person(p.user) ? ratings.get(p.user!)! : p.bot ? BOT_RATING[p.bot] : START_RATING,
      place: p.place,
      person: !p.bot,
    }));
    const after = ratingChanges(table);
    const changes: (RatingChange | null)[] = [];
    for (const [i, p] of result.players.entries()) {
      const counted = person(p.user);
      const change = counted ? { before: table[i]!.rating, after: after[i]! } : null;
      changes.push(change);
      if (change) {
        const won = p.place === 1 && !p.forfeit && !result.abandoned;
        await sql.query(
          `update players set rating = $2, games = games + 1, wins = wins + $3, glory = glory + $4,
             roads = roads + $5, armies = armies + $6, forfeits = forfeits + $7, seen_at = now() where id = $1`,
          [p.user, change.after, won ? 1 : 0, p.glory, p.longestRoad ? 1 : 0, p.largestArmy ? 1 : 0, p.forfeit ? 1 : 0],
        );
      }
      await sql.query(
        `insert into match_players (match_id, seat, user_id, name, bot, glory, place, forfeit, longest_road, largest_army, rating_before, rating_after)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [result.id, p.seat, counted ? p.user : null, p.user && !counted ? 'Former player' : p.name, p.bot, p.glory, p.place, p.forfeit, p.longestRoad, p.largestArmy, change?.before ?? null, change?.after ?? null],
      );
    }
    return changes;
  }

  async leaderboard(period: Period, me: string | null, now = Date.now()): Promise<Leaderboard> {
    type Row = PlayerRow & { place: string; gain: string | null };
    const rows =
      period === 'week'
        ? await this.db.query<Row>(
            `with week as (
               select mp.user_id as id, count(*)::int as games,
                      count(*) filter (where mp.place = 1 and not mp.forfeit and not m.abandoned)::int as wins,
                      coalesce(sum(mp.rating_after - mp.rating_before), 0)::int as gain
               from match_players mp join matches m on m.id = mp.match_id
               where m.ended_at > $2 and mp.user_id is not null
               group by mp.user_id
             ), ranked as (
               select p.id, p.name, p.picture, p.show_photo, p.rating, w.games, w.wins, w.gain,
                      rank() over (order by w.wins desc, w.gain desc) as place
               from week w join players p on p.id = w.id
             )
             select * from ranked where place <= ${TOP} or id = $1 order by place, name`,
            [me, new Date(now - WEEK_MS)],
          )
        : await this.db.query<Row>(
            `with ranked as (
               select id, name, picture, show_photo, rating, games, wins, 0 as gain,
                      rank() over (order by rating desc, wins desc) as place
               from players where games > 0
             )
             select * from ranked where place <= ${TOP} or id = $1 order by place, name`,
            [me],
          );
    const players: Ranked[] = rows.map((r) => ({
      id: r.id, place: Number(r.place), name: r.name, photo: shownPhoto(r), rating: r.rating, games: r.games, wins: r.wins, gain: Number(r.gain ?? 0),
    }));
    // A long tie at the cut-off must not make the list endless.
    return { period, players: players.filter((p) => p.place <= TOP).slice(0, TOP * 2), me: players.find((p) => p.id === me) ?? null };
  }

  async profile(id: string): Promise<Profile | null> {
    const [row] = await this.db.query<PlayerRow>('select * from players where id = $1', [id]);
    if (!row) return null;
    let place: number | null = null;
    if (row.games > 0) {
      const [above] = await this.db.query<{ n: string }>('select count(*) as n from players where games > 0 and (rating, wins) > ($1::int, $2::int)', [row.rating, row.wins]);
      place = Number(above!.n) + 1;
    }
    const played = await this.db.query<{ id: string; ended_at: Date; turns: number; target: number; abandoned: boolean }>(
      `select m.* from matches m join match_players mp on mp.match_id = m.id
       where mp.user_id = $1 order by m.ended_at desc limit 15`,
      [id],
    );
    const seats = await this.db.query<{ match_id: string; user_id: string | null; name: string; bot: BotLevel | null; glory: number; place: number; forfeit: boolean; rating_before: number | null; rating_after: number | null }>(
      'select * from match_players where match_id = any($1) order by place, seat',
      [played.map((m) => m.id)],
    );
    const matches: MatchSummary[] = played.map((m) => ({
      id: m.id, endedAt: m.ended_at.getTime(), turns: m.turns, target: m.target, abandoned: m.abandoned,
      players: seats.filter((s) => s.match_id === m.id).map((s): MatchPlayer => ({
        user: s.user_id, name: s.name, bot: s.bot, glory: s.glory, place: s.place, forfeit: s.forfeit, ratingBefore: s.rating_before, ratingAfter: s.rating_after,
      })),
    }));
    return {
      id: row.id, name: row.name, photo: shownPhoto(row), rating: row.rating, place, games: row.games, wins: row.wins,
      averageGlory: row.games ? Math.round((row.glory / row.games) * 10) / 10 : 0,
      longestRoads: row.roads, largestArmies: row.armies, forfeits: row.forfeits, joined: row.created_at.getTime(), matches,
    };
  }
}
