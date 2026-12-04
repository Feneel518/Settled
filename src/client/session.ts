// A session is where the game lives: in this browser (computer opponents, pass
// and play) or on the room server. The interface treats both the same way.
import { decide } from '../bot/bot.ts';
import { apply, createGame, eventsFor, viewFor, type Seat } from '../engine/game.ts';
import { shuffle } from '../engine/rng.ts';
import type { Action, GameEvent, GameState, GameView, Settings } from '../engine/types.ts';
import type { ClientMessage, LobbySeat, RoomSettings, ServerMessage } from '../shared/protocol.ts';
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

const ROOM_KEY = 'settled.room';

export interface Lobby {
  code: string;
  you: number;
  host: number;
  seats: LobbySeat[];
  settings: RoomSettings;
}

export class OnlineSession extends Session {
  readonly kind = 'online' as const;
  lobby: Lobby | null = null;
  isHost = false;
  connected = false;
  private socket: WebSocket | null = null;
  private token = '';
  code = '';
  private retries = 0;
  private closed = false;

  constructor(private intent: ClientMessage) {
    super();
    if (intent.t === 'resume') {
      this.code = intent.code;
      this.token = intent.token;
    }
    this.connect();
  }

  static remembered(): { code: string; token: string } | null {
    return store.read<{ code: string; token: string } | null>(ROOM_KEY, null, true);
  }

  private connect(): void {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      this.connected = true;
      this.retries = 0;
      this.send(this.token ? { t: 'resume', code: this.code, token: this.token } : this.intent);
    };
    socket.onmessage = (event) => this.receive(JSON.parse(event.data as string) as ServerMessage);
    socket.onclose = () => {
      this.connected = false;
      if (this.closed) return;
      if (++this.retries > 8) {
        this.emit({ type: 'closed', message: 'Lost the connection to the game server.' });
        return;
      }
      this.emit({ type: 'error', message: 'Connection lost. Reconnecting…' });
      setTimeout(() => !this.closed && this.connect(), Math.min(5000, 500 * this.retries));
    };
  }

  private receive(m: ServerMessage): void {
    switch (m.t) {
      case 'joined':
        this.code = m.code;
        this.token = m.token;
        store.write(ROOM_KEY, { code: m.code, token: m.token }, true);
        history.replaceState(null, '', `?room=${m.code}`);
        break;
      case 'lobby':
        this.lobby = m;
        this.view = null;
        this.emit({ type: 'lobby' });
        break;
      case 'state': {
        const first = this.view === null;
        this.view = m.view;
        this.away = m.away;
        this.isHost = m.isHost;
        this.deadline = m.remaining === null ? null : Date.now() + m.remaining;
        this.emit({ type: 'update', events: m.events, fresh: !first });
        break;
      }
      case 'chat':
        this.chat = [...this.chat.slice(-59), { name: m.name, color: m.color, text: m.text }];
        this.emit({ type: 'chat', line: this.chat.at(-1)! });
        break;
      case 'error':
        if (m.fatal) {
          this.closed = true;
          store.remove(ROOM_KEY, true);
          this.socket?.close();
          this.emit({ type: 'closed', message: m.message });
        } else this.emit({ type: 'error', message: m.message });
        break;
    }
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  act(action: Action): void {
    this.send({ t: 'action', action });
  }

  close(): void {
    this.send({ t: 'leave' });
    this.closed = true;
    store.remove(ROOM_KEY, true);
    history.replaceState(null, '', location.pathname);
    this.socket?.close();
  }
}
