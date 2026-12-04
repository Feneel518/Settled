// One online room: its seats, its game, its computer players and its clock.
// The server holds the only full copy of the game, so nobody can peek or cheat.
import { randomBytes, randomInt } from 'node:crypto';
import { decide } from '../bot/bot.ts';
import { apply, createGame, DEFAULT_SETTINGS, eventsFor, viewFor } from '../engine/game.ts';
import { shuffle } from '../engine/rng.ts';
import type { Action, BotLevel, GameEvent, GameState } from '../engine/types.ts';
import { MAX_CHAT, MAX_NAME, type ClientMessage, type RoomSettings, type ServerMessage } from '../shared/protocol.ts';

export interface Peer {
  send(data: string): void;
}

export interface Timing {
  /** Multiplies every pause the computer players take. */
  pace: number;
  /** How long a dropped player has before the computer steps in. */
  graceMs: number;
  /** How long a computer's trade offer waits for an answer. */
  offerMs: number;
}

export const DEFAULT_TIMING: Timing = { pace: 1, graceMs: 25_000, offerMs: 30_000 };

interface Seat {
  name: string;
  color: number;
  bot: BotLevel | null;
  token: string;
  peer: Peer | null;
  away: boolean;
  grace: ReturnType<typeof setTimeout> | null;
  lastChat: number;
}

const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;
const newToken = () => randomBytes(18).toString('base64url');

export function cleanName(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim() : '';
  return text.slice(0, MAX_NAME) || 'Player';
}

function cleanSettings(value: unknown): RoomSettings {
  const v = (value ?? {}) as Partial<RoomSettings>;
  const oneOf = (x: unknown, list: number[], fallback: number) => (list.includes(x as number) ? (x as number) : fallback);
  return {
    targetGlory: oneOf(v.targetGlory, [8, 10, 12], 10),
    balancedDice: v.balancedDice === true,
    mercyBandit: v.mercyBandit === true,
    handLimit: oneOf(v.handLimit, [7, 9], 7),
    turnSeconds: oneOf(v.turnSeconds, [0, 45, 90, 180], 90),
  };
}

export class Room {
  seats: Seat[] = [];
  game: GameState | null = null;
  settings: RoomSettings = { ...DEFAULT_SETTINGS, turnSeconds: 90 };
  idleSince = Date.now();
  private host = '';
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private clock: ReturnType<typeof setTimeout> | null = null;
  private clockKey = '';
  private deadline: number | null = null;

  readonly code: string;
  private timing: Timing;
  private onEmpty: () => void;

  constructor(code: string, timing: Timing, onEmpty: () => void) {
    this.code = code;
    this.timing = timing;
    this.onEmpty = onEmpty;
  }

  get connected(): number {
    return this.seats.filter((s) => s.peer).length;
  }

  private tell(peer: Peer | null, message: ServerMessage): void {
    peer?.send(JSON.stringify(message));
  }

  private freeColor(): number {
    return [0, 1, 2, 3].find((c) => !this.seats.some((s) => s.color === c))!;
  }

  private uniqueName(name: string): string {
    let candidate = name;
    for (let n = 2; this.seats.some((s) => s.name === candidate); n++) candidate = `${name.slice(0, MAX_NAME - 2)} ${n}`;
    return candidate;
  }

  private addSeat(name: string, bot: BotLevel | null, peer: Peer | null): Seat {
    const seat: Seat = { name: this.uniqueName(name), color: this.freeColor(), bot, token: newToken(), peer, away: false, grace: null, lastChat: 0 };
    this.seats.push(seat);
    return seat;
  }

  /** Returns the new player's token, or an explanation of why they cannot join. */
  join(name: unknown, peer: Peer): { token: string } | { error: string } {
    if (this.game) return { error: 'That game has already started.' };
    if (this.seats.length >= 4) return { error: 'That room is full.' };
    const seat = this.addSeat(cleanName(name), null, peer);
    if (!this.host) this.host = seat.token;
    this.tell(peer, { t: 'joined', code: this.code, token: seat.token });
    this.broadcast([]);
    return { token: seat.token };
  }

  resume(token: unknown, peer: Peer): boolean {
    const seat = this.seats.find((s) => !s.bot && s.token === token);
    if (!seat) return false;
    if (seat.grace) clearTimeout(seat.grace);
    seat.grace = null;
    seat.peer = peer;
    seat.away = false;
    this.tell(peer, { t: 'joined', code: this.code, token: seat.token });
    this.broadcast([]);
    this.drive([]);
    return true;
  }

  disconnect(token: string, peer: Peer): void {
    const seat = this.seats.find((s) => s.token === token);
    if (!seat || seat.peer !== peer) return;
    seat.peer = null;
    if (!this.connected) this.idleSince = Date.now();
    seat.grace = setTimeout(() => {
      seat.grace = null;
      if (!this.game) this.removeSeat(seat);
      else {
        seat.away = true;
        this.broadcast([]);
        this.drive([]);
      }
    }, this.timing.graceMs);
    this.broadcast([]);
  }

  private removeSeat(seat: Seat): void {
    if (seat.grace) clearTimeout(seat.grace);
    this.seats = this.seats.filter((s) => s !== seat);
    this.passHost();
    if (!this.seats.some((s) => !s.bot)) this.onEmpty();
    else this.broadcast([]);
  }

  private passHost(): void {
    if (this.seats.some((s) => s.token === this.host && !s.bot)) return;
    this.host = (this.seats.find((s) => !s.bot && s.peer) ?? this.seats.find((s) => !s.bot))?.token ?? '';
  }

  handle(token: string, message: ClientMessage): void {
    const index = this.seats.findIndex((s) => s.token === token);
    const seat = this.seats[index];
    if (!seat) return;
    const isHost = token === this.host;
    const refuse = (text: string) => this.tell(seat.peer, { t: 'error', message: text });

    switch (message.t) {
      case 'settings':
        if (!isHost || this.game) return;
        this.settings = cleanSettings(message.settings);
        return this.broadcast([]);
      case 'addBot': {
        if (!isHost || this.game || this.seats.length >= 4) return;
        const level: BotLevel = ['easy', 'medium', 'hard'].includes(message.level) ? message.level : 'medium';
        const names = ['Meera', 'Kabir', 'Tara', 'Arjun', 'Ila', 'Dev'];
        this.addSeat(names.find((n) => !this.seats.some((s) => s.name === n))!, level, null);
        return this.broadcast([]);
      }
      case 'remove': {
        const target = this.seats[message.seat];
        if (!isHost || this.game || !target || target === seat) return;
        this.tell(target.peer, { t: 'error', message: 'The host removed you from the room.', fatal: true });
        return this.removeSeat(target);
      }
      case 'color': {
        if (this.game || ![0, 1, 2, 3].includes(message.color)) return;
        const owner = this.seats.find((s) => s.color === message.color);
        if (owner === seat) return;
        if (owner && !owner.bot) return refuse('Someone else flies that colour.');
        if (owner) owner.color = seat.color;
        seat.color = message.color;
        return this.broadcast([]);
      }
      case 'start': {
        if (!isHost || this.game) return;
        if (this.seats.length < 2) return refuse('You need at least two players.');
        shuffle(this.seats, secureRandom);
        this.game = createGame(
          this.seats.map((s) => ({ name: s.name, color: s.color, bot: s.bot })),
          this.settings,
          randomInt(0, 2 ** 31),
          secureRandom,
        );
        this.clockKey = '';
        return this.drive([]);
      }
      case 'action': {
        if (!this.game) return;
        const action = message.action;
        if (typeof action !== 'object' || action === null || typeof action.type !== 'string') return refuse('Unknown action.');
        seat.away = false;
        const result = apply(this.game, index, action, secureRandom);
        if (!result.ok) return refuse(result.error);
        this.game = result.state;
        return this.drive(result.events);
      }
      case 'chat': {
        const text = typeof message.text === 'string' ? message.text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT) : '';
        if (!text || Date.now() - seat.lastChat < 700) return;
        seat.lastChat = Date.now();
        for (const s of this.seats) this.tell(s.peer, { t: 'chat', seat: index, name: seat.name, color: seat.color, text });
        return;
      }
      case 'rematch': {
        if (!isHost || this.game?.phase !== 'ended') return;
        this.stopTimers();
        this.game = null;
        this.seats = this.seats.filter((s) => s.bot || s.peer);
        for (const s of this.seats) s.away = false;
        return this.broadcast([]);
      }
      case 'leave': {
        const peer = seat.peer;
        seat.peer = null;
        if (!this.game) return this.removeSeat(seat);
        // Mid-game, the computer keeps the seat for good.
        seat.bot = 'medium';
        seat.token = newToken();
        if (seat.grace) clearTimeout(seat.grace);
        if (!this.seats.some((s) => !s.bot)) return this.onEmpty();
        this.passHost();
        if (peer && !this.connected) this.idleSince = Date.now();
        return this.drive([]);
      }
    }
  }

  private controller(index: number): BotLevel | null {
    const seat = this.seats[index]!;
    return seat.bot ?? (seat.away ? 'medium' : null);
  }

  private botMove(): { seat: number; action: Action } | null {
    const g = this.game;
    if (!g || g.phase === 'ended') return null;
    const n = g.players.length;
    for (let k = 1; k <= n; k++) {
      const seat = (g.current + k) % n;
      const level = this.controller(seat);
      if (!level) continue;
      const action = decide(viewFor(g, seat), seat, level, Math.random);
      if (action) return { seat, action };
    }
    return null;
  }

  /** Call after every change: informs players, then keeps the game moving. */
  private drive(events: GameEvent[]): void {
    this.setClock();
    this.broadcast(events);
    if (this.botTimer || !this.botMove()) return;
    const wait = events.some((e) => e.k === 'dice') ? 1500 : events.some((e) => e.k === 'build' || e.k === 'bandit') ? 1000 : 750;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      const move = this.botMove();
      if (!move) return;
      let result = apply(this.game!, move.seat, move.action, secureRandom);
      if (!result.ok) result = apply(this.game!, move.seat, { type: 'endTurn' }, secureRandom);
      if (!result.ok) return;
      this.game = result.state;
      this.drive(result.events);
    }, wait * this.timing.pace);
  }

  /** Which people the game is waiting on, and for how long. */
  private waiting(): { seats: number[]; ms: number; key: string } | null {
    const g = this.game;
    if (!g || g.phase === 'ended') return null;
    const human = (i: number) => this.controller(i) === null;
    const turnMs = this.settings.turnSeconds * 1000;
    const base = `${g.turn}:${g.setupStep}:${g.phase}`;
    if (g.phase === 'discard') {
      const seats = g.pendingDiscards.flatMap((n, i) => (n > 0 && human(i) ? [i] : []));
      return seats.length && turnMs ? { seats, ms: turnMs, key: base } : null;
    }
    if (human(g.current)) return turnMs ? { seats: [g.current], ms: turnMs, key: `${base}:${g.current}` } : null;
    const seats = g.trade ? g.trade.replies.flatMap((r, i) => (r === 'pending' && human(i) ? [i] : [])) : [];
    return seats.length ? { seats, ms: Math.min(turnMs || this.timing.offerMs, this.timing.offerMs), key: `offer:${g.trade!.id}` } : null;
  }

  private setClock(): void {
    const next = this.waiting();
    if ((next?.key ?? '') === this.clockKey) return;
    if (this.clock) clearTimeout(this.clock);
    this.clock = null;
    this.deadline = null;
    this.clockKey = next?.key ?? '';
    if (!next) return;
    this.deadline = Date.now() + next.ms;
    this.clock = setTimeout(() => this.timeUp(), next.ms);
  }

  /** Makes the smallest sensible move for anyone who ran out of time. */
  private timeUp(): void {
    this.clock = null;
    const waiting = this.waiting();
    this.clockKey = '';
    if (!waiting) return;
    const events: GameEvent[] = [];
    const force = (seat: number, action: Action | null) => {
      if (!action) return;
      const result = apply(this.game!, seat, action, secureRandom);
      if (!result.ok) return;
      this.game = result.state;
      events.push(...result.events);
    };
    for (const seat of waiting.seats) {
      const g = this.game!;
      if (g.phase === 'ended') break;
      if (g.current !== seat && g.phase !== 'discard') force(seat, { type: 'replyTrade', reply: 'no' });
      else if (g.phase === 'main') force(seat, { type: 'endTurn' });
      else if (g.phase === 'preRoll' && !g.freeRoads) force(seat, { type: 'roll' });
      else force(seat, decide(viewFor(g, seat), seat, 'medium'));
    }
    this.drive(events);
  }

  private broadcast(events: GameEvent[]): void {
    this.seats.forEach((seat, index) => {
      if (!seat.peer) return;
      if (this.game) {
        this.tell(seat.peer, {
          t: 'state',
          view: viewFor(this.game, index),
          events: eventsFor(events, index),
          remaining: this.deadline === null ? null : Math.max(0, this.deadline - Date.now()),
          away: this.seats.map((s) => s.away),
          isHost: seat.token === this.host,
        });
      } else {
        this.tell(seat.peer, {
          t: 'lobby',
          code: this.code,
          you: index,
          host: this.seats.findIndex((s) => s.token === this.host),
          seats: this.seats.map((s) => ({ name: s.name, color: s.color, bot: s.bot, connected: !!s.bot || !!s.peer })),
          settings: this.settings,
        });
      }
    });
  }

  private stopTimers(): void {
    if (this.botTimer) clearTimeout(this.botTimer);
    if (this.clock) clearTimeout(this.clock);
    this.botTimer = this.clock = null;
    this.clockKey = '';
    this.deadline = null;
  }

  destroy(): void {
    this.stopTimers();
    for (const seat of this.seats) if (seat.grace) clearTimeout(seat.grace);
    this.seats = [];
  }
}
