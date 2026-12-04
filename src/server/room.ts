// One online room: its seats, its game, its computer players and its clock.
//
// A room is plain data. Nothing here holds a timer or a socket, so any server
// instance can load a room from the database, act on it and put it back. Every
// wait is stored as a moment in time, and `tick` does whatever has fallen due.
// The server holds the only full copy of the game, so nobody can peek or cheat.
import { randomBytes, randomInt } from 'node:crypto';
import { decide } from '../bot/bot.ts';
import { apply, createGame, DEFAULT_SETTINGS, eventsFor, totalGlory, viewFor } from '../engine/game.ts';
import { shuffle } from '../engine/rng.ts';
import type { Action, BotLevel, GameEvent, GameState } from '../engine/types.ts';
import {
  CODE_LENGTH, MAX_CHAT, MAX_NAME, packView,
  type ChatEntry, type Command, type Move, type Picture, type RatingChange, type RoomSettings, type SeatUpdate,
} from '../shared/protocol.ts';
import type { OpenRoom } from '../shared/api.ts';

export interface Timing {
  /** Multiplies every pause the computer players take. */
  pace: number;
  /** How long a player who dropped has before the computer steps in. */
  graceMs: number;
  /** How long a computer's trade offer waits for an answer. */
  offerMs: number;
  /** Silence for this long means a player has dropped. */
  staleMs: number;
  /** A room nobody has visited for this long is cleared away. */
  idleMs: number;
}

export const DEFAULT_TIMING: Timing = { pace: 1, graceMs: 25_000, offerMs: 30_000, staleMs: 90_000, idleMs: 30 * 60_000 };

export interface Seat {
  /** Names this seat's live-query row. */
  id: string;
  name: string;
  color: number;
  bot: BotLevel | null;
  /** The secret that lets a browser play this seat. Empty for computers. */
  token: string;
  /** Changes each time the seat is picked up, so an older window stands down. */
  conn: string;
  /** Account id when signed in. */
  user: string | null;
  photo: string | null;
  seen: number;
  goneAt: number | null;
  away: boolean;
  lastChat: number;
}

export interface Match {
  id: string;
  /** Who sat where when the game began. */
  seats: { user: string | null; name: string; bot: BotLevel | null }[];
  /** Seats whose player walked out. */
  forfeits: number[];
  recorded: boolean;
  ratings: (RatingChange | null)[] | null;
}

export interface RoomData {
  code: string;
  seats: Seat[];
  /** Seat id of the host. */
  host: string;
  settings: RoomSettings;
  listed: boolean;
  game: GameState | null;
  clock: { key: string; deadline: number } | null;
  botAt: number | null;
  moves: Move[];
  moveCount: number;
  chat: ChatEntry[];
  chatCount: number;
  seq: number;
  /** Last time a person was here. */
  active: number;
  match: Match | null;
  closed: boolean;
}

export interface MatchResult {
  id: string;
  endedAt: number;
  turns: number;
  target: number;
  abandoned: boolean;
  players: {
    seat: number;
    user: string | null;
    name: string;
    bot: BotLevel | null;
    glory: number;
    place: number;
    forfeit: boolean;
    longestRoad: boolean;
    largestArmy: boolean;
  }[];
}

/** Who is asking, when they are signed in. */
export interface Identity {
  user: string;
  name: string;
  photo: string | null;
}

const LINGER_MS = 3 * 60_000;
const KEPT_MOVES = 8;
const KEPT_CHAT = 30;
const BOT_NAMES = ['Meera', 'Kabir', 'Tara', 'Arjun', 'Ila', 'Dev'];
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;
export const newId = (bytes = 12) => randomBytes(bytes).toString('base64url');
export const newCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');

export function cleanName(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim() : '';
  return [...text].slice(0, MAX_NAME).join('').trim() || 'Player';
}

export function cleanSettings(value: unknown): RoomSettings {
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

export function createRoom(code: string, listed: boolean, now: number): RoomData {
  return {
    code, seats: [], host: '', settings: { ...DEFAULT_SETTINGS, turnSeconds: 90 }, listed,
    game: null, clock: null, botAt: null, moves: [], moveCount: 0, chat: [], chatCount: 0, seq: 0, active: now, match: null, closed: false,
  };
}

function freeColor(room: RoomData): number {
  return [0, 1, 2, 3].find((c) => !room.seats.some((s) => s.color === c))!;
}

function uniqueName(room: RoomData, name: string): string {
  let candidate = name;
  for (let n = 2; room.seats.some((s) => s.name === candidate); n++) candidate = `${name.slice(0, MAX_NAME - 2)} ${n}`;
  return candidate;
}

function addSeat(room: RoomData, name: string, bot: BotLevel | null, who: Identity | null, now: number): Seat {
  const seat: Seat = {
    id: newId(9), name: uniqueName(room, name), color: freeColor(room), bot,
    token: bot ? '' : newId(18), conn: bot ? '' : newId(9),
    user: who?.user ?? null, photo: who?.photo ?? null, seen: now, goneAt: null, away: false, lastChat: 0,
  };
  room.seats.push(seat);
  return seat;
}

const humans = (room: RoomData) => room.seats.filter((s) => !s.bot);

function passHost(room: RoomData): void {
  if (room.seats.some((s) => s.id === room.host && !s.bot)) return;
  room.host = (humans(room).find((s) => s.goneAt === null) ?? humans(room)[0])?.id ?? '';
}

function removeSeat(room: RoomData, seat: Seat): void {
  room.seats = room.seats.filter((s) => s !== seat);
  passHost(room);
  if (!humans(room).length) room.closed = true;
}

/** Sits a new player down, or hands a signed-in player their own seat back. */
export function join(room: RoomData, name: unknown, who: Identity | null, now: number, timing: Timing): { seat: Seat } | { error: string } {
  if (who) {
    const own = room.seats.find((s) => !s.bot && s.user === who.user);
    if (own) {
      own.conn = newId(9);
      arrive(room, own, now, timing);
      return { seat: own };
    }
  }
  if (room.game) return { error: 'That game has already started.' };
  if (room.seats.length >= 4) return { error: 'That room is full.' };
  const seat = addSeat(room, cleanName(who?.name ?? name), null, who, now);
  if (!room.host) room.host = seat.id;
  room.active = now;
  return { seat };
}

/** Picks a seat back up after a reload or a dropped connection. */
export function resume(room: RoomData, token: unknown, who: Identity | null, now: number, timing: Timing): Seat | null {
  const seat = typeof token === 'string' && token ? room.seats.find((s) => !s.bot && s.token === token) : undefined;
  if (!seat) return null;
  seat.conn = newId(9);
  // Signing in while still in the lobby puts the seat on the leaderboard.
  if (who && !room.game && !seat.user && !room.seats.some((s) => s.user === who.user)) {
    seat.user = who.user;
    seat.photo = who.photo;
  }
  arrive(room, seat, now, timing);
  return seat;
}

/** A person is looking at their seat right now. */
export function arrive(room: RoomData, seat: Seat, now: number, timing: Timing): void {
  const wasAway = seat.away;
  seat.seen = now;
  seat.goneAt = null;
  seat.away = false;
  room.active = now;
  // The computer hands the seat back, so the waits have to be worked out again.
  if (wasAway && room.game) {
    room.botAt = null;
    refreshWaits(room, now, timing);
  }
}

/** Away signing in: not counted as gone for a few minutes. */
export function linger(room: RoomData, seat: Seat, now: number): void {
  seat.seen = now + LINGER_MS;
  seat.goneAt = null;
  room.active = now;
}

/** The page is closing: start counting down to the computer stepping in. */
export function depart(room: RoomData, seat: Seat, now: number): void {
  seat.goneAt ??= now;
}

export interface Context {
  timing: Timing;
}

/** Carries out one request from the player in `room.seats[index]`. Returns why not, if it was refused. */
export function handle(room: RoomData, index: number, command: Command, now: number, context: Context): string | null {
  const seat = room.seats[index]!;
  const isHost = seat.id === room.host;
  switch (command.t) {
    case 'settings':
      if (!isHost || room.game) return null;
      room.settings = cleanSettings(command.settings);
      return null;
    case 'listed':
      if (!isHost || room.game) return null;
      room.listed = command.listed === true;
      return null;
    case 'addBot': {
      if (!isHost || room.game || room.seats.length >= 4) return null;
      const level: BotLevel = ['easy', 'medium', 'hard'].includes(command.level) ? command.level : 'medium';
      addSeat(room, BOT_NAMES.find((n) => !room.seats.some((s) => s.name === n))!, level, null, now);
      return null;
    }
    case 'remove': {
      const target = room.seats[command.seat];
      if (!isHost || room.game || !target || target === seat) return null;
      removeSeat(room, target);
      return null;
    }
    case 'color': {
      if (room.game || ![0, 1, 2, 3].includes(command.color)) return null;
      const owner = room.seats.find((s) => s.color === command.color);
      if (owner === seat) return null;
      if (owner && !owner.bot) return 'Someone else flies that colour.';
      if (owner) owner.color = seat.color;
      seat.color = command.color;
      return null;
    }
    case 'start': {
      if (!isHost || room.game) return null;
      if (room.seats.length < 2) return 'You need at least two players.';
      shuffle(room.seats, secureRandom);
      room.game = createGame(
        room.seats.map((s) => ({ name: s.name, color: s.color, bot: s.bot })),
        room.settings,
        randomInt(0, 2 ** 31),
        secureRandom,
      );
      room.match = { id: newId(), seats: room.seats.map((s) => ({ user: s.user, name: s.name, bot: s.bot })), forfeits: [], recorded: false, ratings: null };
      room.moves = [];
      room.clock = null;
      room.botAt = null;
      drive(room, [], now, context.timing);
      return null;
    }
    case 'action': {
      if (!room.game) return null;
      const action = command.action;
      if (typeof action !== 'object' || action === null || typeof action.type !== 'string') return 'Unknown action.';
      let result;
      try {
        result = apply(room.game, index, action, secureRandom);
      } catch {
        return 'Unknown action.';
      }
      if (!result.ok) return result.error;
      room.game = result.state;
      drive(room, result.events, now, context.timing);
      return null;
    }
    case 'chat': {
      const text = typeof command.text === 'string' ? [...command.text.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, MAX_CHAT).join('') : '';
      if (!text || now - seat.lastChat < 700) return null;
      seat.lastChat = now;
      room.chat = [...room.chat, { n: ++room.chatCount, seat: index, name: seat.name, color: seat.color, text }].slice(-KEPT_CHAT);
      return null;
    }
    case 'rematch': {
      if (!isHost || room.game?.phase !== 'ended') return null;
      room.game = null;
      room.match = null;
      room.clock = null;
      room.botAt = null;
      room.moves = [];
      room.seats = room.seats.filter((s) => s.bot || s.goneAt === null);
      for (const s of room.seats) s.away = false;
      return null;
    }
    case 'leave':
      leave(room, index, now, context.timing);
      return null;
    default:
      return 'Unknown request.';
  }
}

function leave(room: RoomData, index: number, now: number, timing: Timing): void {
  const seat = room.seats[index]!;
  const game = room.game;
  if (!game) return removeSeat(room, seat);
  const setup = game.phase === 'setupVillage' || game.phase === 'setupRoad';
  if (game.phase !== 'ended' && !setup && seat.user) room.match?.forfeits.push(index);
  // Mid-game, the computer keeps the seat for good. A fresh id and no token mean
  // whoever left can neither play it nor watch it.
  room.seats[index] = { ...seat, id: newId(9), bot: 'medium', token: '', conn: '', user: null, photo: null, away: false, goneAt: null };
  if (!humans(room).length) {
    room.closed = true;
    return;
  }
  passHost(room);
  drive(room, [], now, timing);
}

function controller(room: RoomData, index: number): BotLevel | null {
  const seat = room.seats[index]!;
  return seat.bot ?? (seat.away ? 'medium' : null);
}

function botMove(room: RoomData): { seat: number; action: Action } | null {
  const g = room.game;
  if (!g || g.phase === 'ended') return null;
  const n = g.players.length;
  for (let k = 1; k <= n; k++) {
    const seat = (g.current + k) % n;
    const level = controller(room, seat);
    if (!level) continue;
    const action = decide(viewFor(g, seat), seat, level, Math.random);
    if (action) return { seat, action };
  }
  return null;
}

/** Which people the game is waiting on, and for how long. */
function waiting(room: RoomData, timing: Timing): { seats: number[]; ms: number; key: string } | null {
  const g = room.game;
  if (!g || g.phase === 'ended') return null;
  const human = (i: number) => controller(room, i) === null;
  const turnMs = room.settings.turnSeconds * 1000;
  const base = `${g.turn}:${g.setupStep}:${g.phase}`;
  if (g.phase === 'discard') {
    const seats = g.pendingDiscards.flatMap((n, i) => (n > 0 && human(i) ? [i] : []));
    return seats.length && turnMs ? { seats, ms: turnMs, key: base } : null;
  }
  if (human(g.current)) return turnMs ? { seats: [g.current], ms: turnMs, key: `${base}:${g.current}` } : null;
  const seats = g.trade ? g.trade.replies.flatMap((r, i) => (r === 'pending' && human(i) ? [i] : [])) : [];
  return seats.length ? { seats, ms: Math.min(turnMs || timing.offerMs, timing.offerMs), key: `offer:${g.trade!.id}` } : null;
}

/** Sets the human clock and the computer's next moment, after anything that could change them. */
function refreshWaits(room: RoomData, now: number, timing: Timing, events: GameEvent[] = []): void {
  const next = waiting(room, timing);
  if ((next?.key ?? '') !== (room.clock?.key ?? '')) room.clock = next ? { key: next.key, deadline: now + next.ms } : null;
  if (!botMove(room)) {
    room.botAt = null;
    return;
  }
  const pause = events.some((e) => e.k === 'dice') ? 1500 : events.some((e) => e.k === 'build' || e.k === 'bandit') ? 1000 : 750;
  room.botAt ??= now + pause * timing.pace;
}

/** Call after every change to the game. */
function drive(room: RoomData, events: GameEvent[], now: number, timing: Timing): void {
  if (events.length) room.moves = [...room.moves, { n: ++room.moveCount, events }].slice(-KEPT_MOVES);
  refreshWaits(room, now, timing, events);
}

/** Makes the smallest sensible move for anyone who ran out of time. */
function timeUp(room: RoomData, now: number, timing: Timing): void {
  const due = waiting(room, timing);
  room.clock = null;
  const events: GameEvent[] = [];
  const force = (seat: number, action: Action | null) => {
    if (!action) return;
    const result = apply(room.game!, seat, action, secureRandom);
    if (!result.ok) return;
    room.game = result.state;
    events.push(...result.events);
  };
  for (const seat of due?.seats ?? []) {
    const g = room.game!;
    if (g.phase === 'ended') break;
    if (g.current !== seat && g.phase !== 'discard') force(seat, { type: 'replyTrade', reply: 'no' });
    else if (g.phase === 'main') force(seat, { type: 'endTurn' });
    else if (g.phase === 'preRoll' && !g.freeRoads) force(seat, { type: 'roll' });
    else force(seat, decide(viewFor(g, seat), seat, 'medium', Math.random));
  }
  drive(room, events, now, timing);
}

/** Does whatever has fallen due: notices who has gone, and moves the game along by one step. */
export function tick(room: RoomData, now: number, context: Context): void {
  const { timing } = context;
  for (const seat of [...room.seats]) {
    if (seat.bot) continue;
    if (seat.goneAt === null && now - seat.seen > timing.staleMs) seat.goneAt = seat.seen + timing.staleMs;
    if (seat.goneAt === null || now - seat.goneAt < timing.graceMs) continue;
    if (!room.game) removeSeat(room, seat);
    else if (!seat.away) {
      seat.away = true;
      refreshWaits(room, now, timing);
    }
  }
  if (room.closed || !room.game) return;
  if (room.clock && now >= room.clock.deadline) timeUp(room, now, timing);
  else if (room.botAt !== null && now >= room.botAt) {
    room.botAt = null;
    const move = botMove(room);
    if (!move) return;
    let result = apply(room.game, move.seat, move.action, secureRandom);
    if (!result.ok) result = apply(room.game, move.seat, { type: 'endTurn' }, secureRandom);
    if (!result.ok) return;
    room.game = result.state;
    drive(room, result.events, now, timing);
  }
}

/** The next moment at which `tick` would find something to do. */
export function nextDue(room: RoomData, timing: Timing): number | null {
  const times: number[] = [];
  if (room.game && room.botAt !== null) times.push(room.botAt);
  if (room.game && room.clock) times.push(room.clock.deadline);
  for (const s of room.seats) if (!s.bot && s.goneAt !== null && !(room.game && s.away)) times.push(s.goneAt + timing.graceMs);
  return times.length ? Math.min(...times) : null;
}

export function pictureFor(room: RoomData, index: number): Picture {
  const seat = room.seats[index]!;
  const isHost = seat.id === room.host;
  if (room.game) {
    return {
      t: 'table',
      code: room.code,
      view: packView(viewFor(room.game, index)),
      deadline: room.clock?.deadline ?? null,
      away: room.seats.map((s) => s.away),
      isHost,
      ranked: !!room.match?.seats[index]?.user,
      ratings: room.match?.ratings ?? null,
    };
  }
  return {
    t: 'lobby',
    code: room.code,
    you: index,
    host: room.seats.findIndex((s) => s.id === room.host),
    seats: room.seats.map((s) => ({ name: s.name, color: s.color, bot: s.bot, connected: !!s.bot || s.goneAt === null, member: !!s.user, photo: s.photo })),
    settings: room.settings,
    listed: room.listed,
  };
}

export function updateFor(room: RoomData, index: number, timing: Timing): SeatUpdate {
  return {
    seq: room.seq,
    picture: pictureFor(room, index),
    moves: room.moves.map((m) => ({ n: m.n, events: eventsFor(m.events, index) })),
    chat: room.chat,
    due: nextDue(room, timing),
  };
}

/** Changes whenever anything a player can see changes. */
export function fingerprint(room: RoomData): string {
  return JSON.stringify([
    room.host, room.listed, room.settings,
    room.seats.map((s) => [s.id, s.name, s.color, s.bot, s.user, s.photo, s.goneAt === null, s.away]),
    room.game?.version ?? null, room.clock?.deadline ?? null, room.botAt,
    room.moveCount, room.chatCount, room.match?.ratings ?? null,
  ]);
}

/** A room strangers may be sent to. */
export function isOpen(room: RoomData): boolean {
  return room.listed && !room.closed && !room.game && room.seats.length < 4 && room.seats.some((s) => !s.bot && s.goneAt === null);
}

export function openRoom(room: RoomData): OpenRoom {
  return {
    code: room.code,
    host: room.seats.find((s) => s.id === room.host)?.name ?? 'Player',
    people: humans(room).length,
    bots: room.seats.length - humans(room).length,
    targetGlory: room.settings.targetGlory,
    turnSeconds: room.settings.turnSeconds,
  };
}

/**
 * The result to write down, once: when a game finishes, or when everyone
 * abandons one that was past its opening.
 */
export function resultOf(room: RoomData, now: number): MatchResult | null {
  const { game, match } = room;
  if (!game || !match || match.recorded) return null;
  const over = game.phase === 'ended';
  if (!over && !room.closed) return null;
  if (!over && (game.phase === 'setupVillage' || game.phase === 'setupRoad')) return null;
  if (!match.seats.some((s) => s.user)) return null;
  const rows = match.seats.map((s, i) => {
    const quit = match.forfeits.indexOf(i);
    const forfeit = quit >= 0 || (!over && !!s.user);
    const glory = totalGlory(game, i);
    // Walking out ranks below finishing, and the first to walk out ranks lowest.
    const score = quit >= 0 ? -1000 + quit : forfeit ? -500 : over && game.winner === i ? 1000 : glory;
    return { ...s, seat: i, glory, forfeit, score };
  });
  return {
    id: match.id,
    endedAt: now,
    turns: game.turn,
    target: game.settings.targetGlory,
    abandoned: !over,
    players: rows.map((r) => ({
      seat: r.seat, user: r.user, name: r.name, bot: r.bot, glory: r.glory, forfeit: r.forfeit,
      place: 1 + rows.filter((o) => o.score > r.score).length,
      longestRoad: game.roadAward === r.seat,
      largestArmy: game.armyAward === r.seat,
    })),
  };
}
