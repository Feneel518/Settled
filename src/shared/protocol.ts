// Messages between the browser and the room server.
import type { Action, BotLevel, GameEvent, GameView, Settings } from '../engine/types.ts';

export interface RoomSettings extends Settings {
  /** Seconds each decision may take before the computer makes it. 0 turns the timer off. */
  turnSeconds: number;
}

export interface LobbySeat {
  name: string;
  color: number;
  bot: BotLevel | null;
  connected: boolean;
}

export type ClientMessage =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'resume'; code: string; token: string }
  | { t: 'settings'; settings: RoomSettings }
  | { t: 'addBot'; level: BotLevel }
  | { t: 'remove'; seat: number }
  | { t: 'color'; color: number }
  | { t: 'start' }
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string }
  | { t: 'rematch' }
  | { t: 'leave' };

export type ServerMessage =
  | { t: 'joined'; code: string; token: string }
  | { t: 'lobby'; code: string; you: number; host: number; seats: LobbySeat[]; settings: RoomSettings }
  | { t: 'state'; view: GameView; events: GameEvent[]; remaining: number | null; away: boolean[]; isHost: boolean }
  | { t: 'chat'; seat: number; name: string; color: number; text: string }
  | { t: 'error'; message: string; fatal?: boolean };

export const MAX_NAME = 16;
export const MAX_CHAT = 140;
export const QUICK_CHAT = ['Nice move!', 'Anyone trading?', 'Ouch!', 'Your turn', 'Good game'];
