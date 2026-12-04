// A session is where the game lives: in this browser (computer opponents, pass
// and play) or on the room server. The interface treats both the same way.
import { createRealtimeClient, type MaterializedLiveQuerySubscription, type RealtimeClient } from '@neon/realtime/client';
import { decide } from '../bot/bot.ts';
import { apply, createGame, eventsFor, viewFor, type Seat } from '../engine/game.ts';
import { shuffle } from '../engine/rng.ts';
import type { Action, Board, GameEvent, GameState, GameView, Settings } from '../engine/types.ts';
import { unpackBoard } from '../engine/board.ts';
import { unpackView, type Command, type LobbyPicture, type RatingChange, type Reply, type Sealed, type SeatUpdate, type TablePicture } from '../shared/protocol.ts';
import { api, ApiError } from './api.ts';
import { store } from './store.ts';

export interface ChatLine {
  name: string;
  color: number;
  text: string;
}

export type SessionMessage =
  | { type: 'update'; events: GameEvent[]; fresh: boolean }
  | { type: 'lobby' }
  | { type: 'chat'; line: ChatLine }
  | { type: 'error'; message: string }
  | { type: 'closed'; message: string };

export abstract class Session {
  abstract readonly kind: 'local' | 'online';
  view: GameView | null = null;
  /** Pass and play: the seat that must take the device before cards are shown. */
  cover: number | null = null;
  deadline: number | null = null;
  away: boolean[] = [];
  chat: ChatLine[] = [];
  private listeners = new Set<(m: SessionMessage) => void>();

  on(listener: (m: SessionMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  protected emit(m: SessionMessage): void {
    for (const listener of [...this.listeners]) listener(m);
  }
  abstract act(action: Action): void;
  abstract close(): void;
}

// ---- In this browser --------------------------------------------------------

export type Speed = 'relaxed' | 'normal' | 'fast';
const PACE: Record<Speed, number> = { relaxed: 1.45, normal: 1, fast: 0.4 };
const SAVE_KEY = 'settled.save.v1';

export class LocalSession extends Session {
  readonly kind = 'local' as const;
  speed: Speed = 'normal';
  private revealed: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastEvents: GameEvent[] = [];
  private closed = false;

  private constructor(public state: GameState, private persist: boolean) {
    super();
    this.refresh();
    this.schedule();
  }

  static create(seats: Seat[], settings: Settings, options: { persist?: boolean } = {}): LocalSession {
    const seed = crypto.getRandomValues(new Int32Array(1))[0]!;
    const order = shuffle([...seats], Math.random);
    return new LocalSession(createGame(order, settings, seed), options.persist ?? true);
  }

  static restore(state: GameState): LocalSession {
    return new LocalSession(state, true);
  }

  static saved(): GameState | null {
    const state = store.read<GameState | null>(SAVE_KEY, null);
    const looksRight = state && state.board?.hexes?.length === 19 && Array.isArray(state.players) && state.phase !== 'ended';
    return looksRight ? state : null;
  }

  get humans(): number[] {
    return this.state.players.flatMap((p, i) => (p.bot ? [] : [i]));
  }

  /** The human the game is currently waiting for, if any. */
  private waitingOn(): number | null {
    const s = this.state;
    if (s.phase === 'ended') return null;
    if (s.phase === 'discard') return this.humans.find((i) => s.pendingDiscards[i]! > 0) ?? null;
    if (!s.players[s.current]!.bot) return s.current;
    return this.humans.find((i) => s.trade?.replies[i] === 'pending') ?? null;
  }

  private refresh(): void {
    const humans = this.humans;
    let viewer: number | null = humans[0] ?? null;
    this.cover = null;
    if (humans.length > 1) {
      const next = this.waitingOn();
      if (this.state.phase !== 'ended') {
        if (next === null) this.revealed = null;
        else if (next !== this.revealed) this.cover = next;
      }
      viewer = this.cover === null ? this.revealed : null;
    }
    this.view = viewFor(this.state, viewer);
  }

  reveal(): void {
    if (this.cover === null) return;
    this.revealed = this.cover;
    this.refresh();
    this.emit({ type: 'update', events: [], fresh: false });
  }

  act(action: Action): void {
    const seat = this.view?.you;
    if (seat === null || seat === undefined) return;
    this.perform(seat, action, true);
  }

  /** Pass and play: another person at the table answers an offer. */
  actFor(seat: number, action: Action): void {
    if (this.state.players[seat]?.bot === null) this.perform(seat, action, true);
  }

  private perform(seat: number, action: Action, report: boolean): boolean {
    const result = apply(this.state, seat, action);
    if (!result.ok) {
      if (report) this.emit({ type: 'error', message: result.error });
      return false;
    }
    this.state = result.state;
    this.lastEvents = result.events;
    this.refresh();
    if (this.persist) {
      if (this.state.phase === 'ended') store.remove(SAVE_KEY);
      else store.write(SAVE_KEY, this.state);
    }
    this.emit({ type: 'update', events: eventsFor(result.events, this.view!.you), fresh: true });
    this.schedule();
    return true;
  }

  private botMove(): { seat: number; action: Action } | null {
    const s = this.state;
    const n = s.players.length;
    // Others answer discards and offers before the player on turn moves on.
    for (let k = 1; k <= n; k++) {
      const seat = (s.current + k) % n;
      const level = s.players[seat]!.bot;
      if (!level) continue;
      const action = decide(viewFor(s, seat), seat, level);
      if (action) return { seat, action };
    }
    return null;
  }

  private schedule(): void {
    if (this.timer || this.closed || !this.botMove()) return;
    const kinds = new Set(this.lastEvents.map((e) => e.k));
    const wait = kinds.has('dice') ? 1500 : kinds.has('bandit') ? 1100 : kinds.has('build') ? 850 : kinds.has('trade') ? 900 : 650;
    this.timer = setTimeout(() => {
      this.timer = null;
      const move = this.botMove();
      if (!move) return;
      if (!this.perform(move.seat, move.action, false) && move.seat === this.state.current) this.perform(move.seat, { type: 'endTurn' }, false);
    }, wait * PACE[this.speed]);
  }

  /** Plays computer moves instantly. Used to dress the island behind the menus. */
  fastForward(moves: number): void {
    for (let i = 0; i < moves; i++) {
      const move = this.botMove();
      if (!move) break;
      const result = apply(this.state, move.seat, move.action);
      if (!result.ok) break;
      this.state = result.state;
    }
    this.refresh();
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

// ---- On the room server -----------------------------------------------------
//
// Requests go over ordinary HTTPS. Neon Realtime pushes this seat's picture as
// soon as it changes; without it, the browser simply asks more often. The room
// has no clock of its own, so each browser also knocks when something is due
// there: a computer's turn, or a timer running out.

const ROOM_KEY = 'settled.room';
/** How often to say "still here" while live updates are flowing, and how often to ask without them. */
const BEAT_MS = 15_000;
const POLL_MS = 1_200;
const GIVE_UP_AFTER = 24;

export type Intent =
  | { t: 'create'; name: string; listed: boolean }
  | { t: 'quick'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'resume'; code: string; token: string };

interface Row extends Record<string, unknown> {
  seq: number;
  body: SeatUpdate;
}

export class OnlineSession extends Session {
  readonly kind = 'online' as const;
  lobby: LobbyPicture | null = null;
  code = '';
  isHost = false;
  /** This seat's result will count on the leaderboard. */
  ranked = false;
  ratings: (RatingChange | null)[] | null = null;
  private token = '';
  private conn = '';
  private seq = -1;
  private lastMove = -1;
  private lastLine = -1;
  /** How far the server's clock is ahead of this one. */
  private skew = 0;
  private due: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private client: RealtimeClient | null = null;
  private watch: MaterializedLiveQuerySubscription<Row> | null = null;
  private watching = false;
  /** When the current live-query permit runs out, and when to try again after a failure. */
  private permit = 0;
  private retryWatch = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private failures = 0;
  private closed = false;
  private steppingOut = false;
  private board: { key: string; value: Board } | null = null;

  constructor(private intent: Intent, private realtimeUrl: string | null) {
    super();
    if (intent.t === 'resume' || intent.t === 'join') this.code = intent.code;
    window.addEventListener('pagehide', this.farewell);
    window.addEventListener('pageshow', this.wake);
    document.addEventListener('visibilitychange', this.wake);
    void this.run(() => this.open());
  }

  static remembered(): { code: string; token: string } | null {
    return store.read<{ code: string; token: string } | null>(ROOM_KEY, null, true);
  }

  /** Requests go one at a time, so moves arrive in the order they were made. */
  private run(task: () => Promise<void>): Promise<void> {
    this.busy++;
    const next = this.queue.then(() => (this.closed ? undefined : task())).catch((error) => console.error(error)).finally(() => {
      this.busy--;
      this.schedule();
    });
    this.queue = next;
    return next;
  }

  private async open(): Promise<void> {
    const intent = this.intent;
    const path = intent.t === 'create' ? 'rooms' : intent.t === 'quick' ? 'rooms/quick' : `rooms/${intent.code}/${intent.t}`;
    const body = intent.t === 'create' ? { name: intent.name, listed: intent.listed } : intent.t === 'resume' ? { token: intent.token } : { name: intent.name };
    for (let attempt = 1; !this.closed; attempt++) {
      try {
        const reply = await api<Reply>(path, { body });
        // Left the screen while the seat was being found: give it straight back.
        if (this.closed && reply.joined) this.giveUp(reply.joined);
        this.take(reply);
        return;
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        // Asking twice for a new seat could take two, so only a return is retried.
        if (intent.t !== 'resume' || (status >= 400 && status < 500) || attempt >= 4) return this.end((error as Error).message);
        await new Promise((r) => setTimeout(r, attempt * 700));
      }
    }
  }

  private take(reply: Reply): void {
    if (this.closed) return;
    this.skew = reply.now - Date.now();
    if (reply.error) {
      if (reply.fatal) return this.end(reply.error);
      this.emit({ type: 'error', message: reply.error });
    }
    if (reply.joined) {
      this.code = reply.joined.code;
      this.token = reply.joined.token;
      this.conn = reply.joined.conn;
      store.write(ROOM_KEY, { code: this.code, token: this.token }, true);
      history.replaceState(null, '', `?room=${this.code}`);
    }
    if (reply.update) this.apply(reply.update);
    if (reply.due !== undefined) this.due = reply.due;
    if (reply.live) this.follow(reply.live);
  }

  private apply(update: SeatUpdate): void {
    if (update.seq <= this.seq) return;
    const first = this.seq < 0;
    this.seq = update.seq;
    this.due = update.due;
    for (const line of update.chat) {
      if (line.n <= this.lastLine) continue;
      this.lastLine = line.n;
      const entry = { name: line.name, color: line.color, text: line.text };
      this.chat = [...this.chat.slice(-59), entry];
      if (!first) this.emit({ type: 'chat', line: entry });
    }
    if (update.picture.t === 'lobby') this.sit(update.picture);
    else this.deal(update, update.picture, first);
  }

  private sit(picture: LobbyPicture): void {
    this.lobby = picture;
    this.isHost = picture.you === picture.host;
    this.view = null;
    this.deadline = null;
    this.ratings = null;
    this.emit({ type: 'lobby' });
  }

  private deal(update: SeatUpdate, picture: TablePicture, first: boolean): void {
    const key = JSON.stringify(picture.view.board);
    if (this.board?.key !== key) this.board = { key, value: unpackBoard(picture.view.board) };
    const unseen = update.moves.filter((m) => m.n > this.lastMove);
    // After a long gap, jump to the present instead of replaying half of what was missed.
    const gap = this.lastMove >= 0 && unseen.length > 0 && unseen[0]!.n > this.lastMove + 1;
    const events = first || gap ? [] : unseen.flatMap((m) => m.events);
    this.lastMove = update.moves.at(-1)?.n ?? this.lastMove;
    const fresh = this.view !== null && !gap;
    this.view = unpackView(picture.view, this.board.value);
    this.away = picture.away;
    this.isHost = picture.isHost;
    this.ranked = picture.ranked;
    this.ratings = picture.ratings;
    this.deadline = picture.deadline === null ? null : picture.deadline - this.skew;
    this.emit({ type: 'update', events, fresh });
  }

  /** Starts watching this seat's row, or extends the watch with a newer permit. */
  private follow(sealed: Sealed): void {
    if (!this.realtimeUrl || Date.now() < this.retryWatch) return;
    if (this.watch) {
      // Every reply carries a fresh permit; pass one on only when it adds real time.
      if (sealed.expiresAt < this.permit + 12_000) return;
      this.permit = sealed.expiresAt;
      this.watch.renew(sealed).catch(() => this.drop());
      return;
    }
    this.permit = sealed.expiresAt;
    try {
      this.client ??= createRealtimeClient({ url: this.realtimeUrl, logLevel: 'silent' });
      const watch = this.client.subscribe<Row>(sealed);
      this.watch = watch;
      let had = false;
      watch.onChange((snapshot) => {
        if (this.watch !== watch || this.closed) return;
        const live = snapshot.status === 'live';
        if (snapshot.status === 'error') return this.drop();
        const row = snapshot.data?.[0];
        if (row) {
          had = true;
          if (row.body.seq > this.seq) {
            this.apply(row.body);
            this.schedule();
          }
        } else if (had && live) {
          // The row is gone: ask the server why.
          had = false;
          void this.run(() => this.knock());
        }
        if (live !== this.watching) {
          this.watching = live;
          this.schedule();
        }
      });
    } catch (error) {
      console.error('Live updates are unavailable:', error);
      this.drop();
    }
  }

  /** Live updates failed: carry on by asking, and try watching again a little later. */
  private drop(): void {
    this.retryWatch = Date.now() + 20_000;
    this.unfollow();
    this.schedule();
  }

  private unfollow(): void {
    const { watch, client } = this;
    this.watch = null;
    this.client = null;
    this.watching = false;
    try {
      watch?.unsubscribe();
      client?.close();
    } catch {
      /* already closed */
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.closed || this.busy || !this.token) return;
    let wait = this.watching ? BEAT_MS : POLL_MS;
    if (this.due !== null) {
      // The host knocks first; the others only if the table has not moved by then.
      const lead = this.isHost ? 40 : 350 + Math.random() * 600;
      wait = Math.min(wait, Math.max(150, this.due - this.skew - Date.now() + lead));
    }
    if (this.failures) wait = Math.min(5_000, 600 * this.failures);
    this.timer = setTimeout(() => void this.run(() => this.knock()), wait);
  }

  private async knock(): Promise<void> {
    try {
      const reply = await api<Reply>(`rooms/${this.code}/sync`, { body: { token: this.token, conn: this.conn, since: this.seq } });
      if (this.failures >= 2) this.emit({ type: 'error', message: 'Back online.' });
      this.failures = 0;
      this.take(reply);
    } catch (error) {
      if (++this.failures === 2) this.emit({ type: 'error', message: 'Connection lost. Reconnecting…' });
      if (this.failures > GIVE_UP_AFTER) this.end((error as Error).message);
    }
  }

  send(command: Command): void {
    void this.run(async () => {
      try {
        this.take(await api<Reply>(`rooms/${this.code}/command`, { body: { token: this.token, conn: this.conn, since: this.seq, command } }));
      } catch (error) {
        this.emit({ type: 'error', message: `That did not go through. ${(error as Error).message}` });
      }
    });
  }

  act(action: Action): void {
    this.send({ t: 'action', action });
  }

  /** About to leave for Google and come back: the room will be asked to hold the seat meanwhile. */
  stepOut(): void {
    this.steppingOut = true;
    // If the browser never leaves, closing the page means closing it again.
    setTimeout(() => (this.steppingOut = false), 20_000);
  }

  private beacon(extra: { bye?: boolean; pause?: boolean }): void {
    const body = JSON.stringify({ token: this.token, conn: this.conn, since: this.seq, ...extra });
    navigator.sendBeacon?.(`/api/rooms/${this.code}/sync`, new Blob([body], { type: 'application/json' }));
  }

  private farewell = (): void => {
    if (this.closed || !this.token) return;
    this.beacon(this.steppingOut ? { pause: true } : { bye: true });
  };

  private wake = (): void => {
    if (!this.closed && this.token && document.visibilityState === 'visible' && !this.busy) void this.run(() => this.knock());
  };

  private stop(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unfollow();
    window.removeEventListener('pagehide', this.farewell);
    window.removeEventListener('pageshow', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    store.remove(ROOM_KEY, true);
  }

  private end(message: string): void {
    if (this.closed) return;
    this.stop();
    history.replaceState(null, '', location.pathname);
    this.emit({ type: 'closed', message });
  }

  private giveUp(seat: { code: string; token: string; conn: string }): void {
    const body = { token: seat.token, conn: seat.conn, since: -1, command: { t: 'leave' } };
    api(`rooms/${seat.code}/command`, { body, keepalive: true }).catch((error) => console.error(error));
  }

  close(): void {
    if (this.closed) return;
    if (this.token) this.giveUp({ code: this.code, token: this.token, conn: this.conn });
    this.stop();
    history.replaceState(null, '', location.pathname);
  }
}
