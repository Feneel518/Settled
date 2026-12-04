// What travels between a browser and the room server. Players send requests over
// ordinary HTTPS; the same picture of the table comes back in the reply and, when
// live updates are on, through a database query the browser watches.
import { packBoard, unpackBoard, type PackedBoard } from '../engine/board.ts';
import type { Action, Board, BotLevel, GameEvent, GameView, Settings } from '../engine/types.ts';

export interface RoomSettings extends Settings {
  /** Seconds each decision may take before the computer makes it. 0 turns the timer off. */
  turnSeconds: number;
}

export interface LobbySeat {
  name: string;
  color: number;
  bot: BotLevel | null;
  connected: boolean;
  /** Signed in, so their results count on the leaderboard. */
  member: boolean;
  photo: string | null;
}

export interface RatingChange {
  before: number;
  after: number;
}

/** What a seated player may ask of their room. */
export type Command =
  | { t: 'settings'; settings: RoomSettings }
  | { t: 'listed'; listed: boolean }
  | { t: 'addBot'; level: BotLevel }
  | { t: 'remove'; seat: number }
  | { t: 'color'; color: number }
  | { t: 'start' }
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string }
  | { t: 'rematch' }
  | { t: 'leave' };

export type PackedView = Omit<GameView, 'board'> & { board: PackedBoard };

export interface LobbyPicture {
  t: 'lobby';
  code: string;
  you: number;
  host: number;
  seats: LobbySeat[];
  settings: RoomSettings;
  /** Shown in the list of open rooms, so strangers can join. */
  listed: boolean;
}

export interface TablePicture {
  t: 'table';
  code: string;
  view: PackedView;
  /** Server time by which the current decision is due. */
  deadline: number | null;
  away: boolean[];
  isHost: boolean;
  /** This seat's result will count on the leaderboard. */
  ranked: boolean;
  /** Filled in once the result has been recorded. */
  ratings: (RatingChange | null)[] | null;
}

export type Picture = LobbyPicture | TablePicture;

/** One thing that happened at the table, as this seat saw it. */
export interface Move {
  n: number;
  events: GameEvent[];
}

export interface ChatEntry {
  n: number;
  seat: number;
  name: string;
  color: number;
  text: string;
}

/** Everything one seat needs, as of one moment. */
export interface SeatUpdate {
  /** Grows with every change. Anything not newer than what is on screen is ignored. */
  seq: number;
  picture: Picture;
  moves: Move[];
  chat: ChatEntry[];
  /** Server time at which the room next has something to do on its own. */
  due: number | null;
}

/** An encrypted live query: only the server can write one. */
export interface Sealed {
  capability: string;
  queryFingerprint: string;
  expiresAt: number;
}

export interface Reply {
  /** The server's clock, so deadlines can be shown correctly. */
  now: number;
  joined?: { code: string; token: string; conn: string };
  update?: SeatUpdate;
  due?: number | null;
  live?: Sealed;
  error?: string;
  /** The seat is gone: stop asking. */
  fatal?: boolean;
}

export interface CreateRequest {
  name: string;
  listed?: boolean;
}
export interface JoinRequest {
  name: string;
}
export interface ResumeRequest {
  token: string;
}
export interface SyncRequest {
  token: string;
  conn: string;
  since: number;
  /** The page is closing. */
  bye?: boolean;
  /** Leaving briefly to sign in: hold the seat a little longer. */
  pause?: boolean;
}
export interface CommandRequest {
  token: string;
  conn: string;
  since: number;
  command: Command;
}

export const packView = (view: GameView): PackedView => ({ ...view, board: packBoard(view.board) });
export const unpackView = (view: PackedView, board: Board = unpackBoard(view.board)): GameView => ({ ...view, board });

export const MAX_NAME = 16;
export const MAX_CHAT = 140;
export const CODE_LENGTH = 5;
export const QUICK_CHAT = ['Nice move!', 'Anyone trading?', 'Ouch!', 'Your turn', 'Good game'];
