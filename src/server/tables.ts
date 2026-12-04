// Runs requests against rooms: load, act, let the room catch up, record any
// finished match, and publish what each seat may now see.
import type { OpenRoom } from '../shared/api.ts';
import { CODE_LENGTH, type Command, type Reply } from '../shared/protocol.ts';
import type { Live } from './live.ts';
import {
  arrive, createRoom, depart, fingerprint, handle, isOpen, join, linger, newCode, nextDue, openRoom, resultOf, resume, tick, updateFor,
  type Identity, type RoomData, type Seat, type Timing,
} from './room.ts';
import type { RoomStore, RoomTx } from './store.ts';

const MAX_ROOMS = 2000;
const SWEEP_EVERY_MS = 60_000;

const gone = (error: string): Reply => ({ now: Date.now(), error, fatal: true });
const NO_ROOM = 'No room has that code.';
const NO_SEAT = 'Your seat in that room is gone.';

interface Outcome {
  /** The seat to answer. */
  seat: Seat | null;
  error?: string;
  fatal?: boolean;
  /** Tell the caller how to come back to this seat. */
  welcome?: boolean;
  /** Only send the picture if it is newer than this. */
  since?: number;
}

export class Tables {
  private store: RoomStore;
  private live: Live | null;
  readonly timing: Timing;
  private swept = 0;

  constructor(store: RoomStore, live: Live | null, timing: Timing) {
    this.store = store;
    this.live = live;
    this.timing = timing;
  }

  private async settle(room: RoomData, tx: RoomTx, before: string, now: number): Promise<void> {
    const result = resultOf(room, now);
    if (result) {
      room.match!.ratings = await tx.record(result);
      room.match!.recorded = true;
    }
    if (fingerprint(room) === before) return;
    room.seq++;
    await tx.publish(room.closed ? [] : room.seats.flatMap((s, i) => (s.bot ? [] : [{ seat: s.id, body: updateFor(room, i, this.timing) }])));
  }

  private async visit(code: unknown, act: (room: RoomData, now: number) => Outcome): Promise<Reply> {
    const wanted = typeof code === 'string' ? code.toUpperCase() : '';
    if (wanted.length !== CODE_LENGTH || !/^[A-Z0-9]+$/.test(wanted)) return gone(NO_ROOM);
    const reply = await this.store.with(wanted, async (room, tx): Promise<Reply> => {
      const now = Date.now();
      const before = fingerprint(room);
      const outcome = act(room, now);
      tick(room, now, { timing: this.timing });
      await this.settle(room, tx, before, now);
      const answer: Reply = { now: Date.now() };
      if (outcome.error) answer.error = outcome.error;
      if (outcome.fatal) answer.fatal = true;
      const index = outcome.seat ? room.seats.findIndex((s) => s.id === outcome.seat!.id) : -1;
      if (index < 0 || room.closed) return answer;
      const seat = room.seats[index]!;
      if (outcome.welcome) answer.joined = { code: room.code, token: seat.token, conn: seat.conn };
      if (room.seq > (outcome.since ?? -1)) answer.update = updateFor(room, index, this.timing);
      answer.due = nextDue(room, this.timing);
      if (this.live) answer.live = await this.live.seal(room.code, seat.id);
      return answer;
    });
    return reply ?? gone(NO_ROOM);
  }

  async create(name: unknown, listed: unknown, who: Identity | null): Promise<Reply> {
    await this.sweep();
    if ((await this.store.count()) >= MAX_ROOMS) return gone('The server is full. Try again shortly.');
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      if (await this.store.insert(createRoom(code, listed === true, Date.now()))) return this.join(code, name, who);
    }
    return gone('Could not open a room. Try again.');
  }

  join(code: unknown, name: unknown, who: Identity | null): Promise<Reply> {
    return this.visit(code, (room, now) => {
      const joined = join(room, name, who, now, this.timing);
      return 'error' in joined ? { seat: null, error: joined.error, fatal: true } : { seat: joined.seat, welcome: true };
    });
  }

  /** Joins a public room that is waiting for players, or opens one. */
  async quick(name: unknown, who: Identity | null): Promise<Reply> {
    await this.sweep();
    for (const room of (await this.openRooms()).slice(0, 5)) {
      const reply = await this.join(room.code, name, who);
      if (!reply.error) return reply;
    }
    return this.create(name, true, who);
  }

  resume(code: unknown, token: unknown, who: Identity | null): Promise<Reply> {
    return this.visit(code, (room, now) => {
      const seat = resume(room, token, who, now, this.timing);
      return seat ? { seat, welcome: true } : { seat: null, error: NO_SEAT, fatal: true };
    });
  }

  private seatOf(room: RoomData, token: unknown): Seat | undefined {
    return typeof token === 'string' && token ? room.seats.find((s) => !s.bot && s.token === token) : undefined;
  }

  /** A heartbeat: says "still here", and lets the room do whatever is due. */
  sync(code: unknown, token: unknown, conn: unknown, since: unknown, bye: unknown, pause?: unknown): Promise<Reply> {
    return this.visit(code, (room, now) => {
      const seat = this.seatOf(room, token);
      if (!seat) return { seat: null, error: NO_SEAT, fatal: true };
      if (seat.conn !== conn) return { seat: null, error: 'This seat was opened in another window.', fatal: true };
      if (bye === true || pause === true) {
        if (pause === true) linger(room, seat, now);
        else depart(room, seat, now);
        return { seat: null };
      }
      arrive(room, seat, now, this.timing);
      return { seat, since: typeof since === 'number' ? since : -1 };
    });
  }

  command(code: unknown, token: unknown, conn: unknown, since: unknown, command: unknown): Promise<Reply> {
    return this.visit(code, (room, now) => {
      const seat = this.seatOf(room, token);
      if (!seat) return { seat: null, error: NO_SEAT, fatal: true };
      if (seat.conn !== conn) return { seat: null, error: 'This seat was opened in another window.', fatal: true };
      arrive(room, seat, now, this.timing);
      if (typeof command !== 'object' || command === null) return { seat, error: 'Unknown request.' };
      const refused = handle(room, room.seats.indexOf(seat), command as Command, now, { timing: this.timing });
      return { seat, error: refused ?? undefined, since: typeof since === 'number' ? since : -1 };
    });
  }

  async openRooms(): Promise<OpenRoom[]> {
    const rooms = await this.store.listed(Date.now() - this.timing.staleMs, 40);
    return rooms.filter(isOpen).slice(0, 20).map(openRoom);
  }

  seatedIn(user: string): Promise<string | null> {
    return this.store.seatedIn(user, Date.now() - this.timing.idleMs);
  }

  /** Clears away abandoned rooms. A game walked out on still counts. */
  async sweep(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.swept < SWEEP_EVERY_MS) return;
    this.swept = now;
    try {
      for (const code of await this.store.idle(now - this.timing.idleMs, 5)) {
        await this.store.with(code, async (room, tx) => {
          if (now - room.active <= this.timing.idleMs) return false;
          const before = fingerprint(room);
          room.closed = true;
          await this.settle(room, tx, before, now);
          await tx.publish([]);
          return true;
        });
      }
    } catch (error) {
      console.error('Could not clear old rooms:', error);
    }
  }
}
