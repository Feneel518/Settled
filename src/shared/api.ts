// Accounts, the leaderboard and the list of open rooms.
import type { BotLevel } from '../engine/types.ts';

export interface Me {
  id: string;
  name: string;
  email: string;
  photo: string | null;
  showPhoto: boolean;
  rating: number;
  games: number;
  wins: number;
}

export interface Config {
  /** Sign-in and the leaderboard are switched on for this server. */
  accounts: boolean;
  /** Where browsers watch live queries; null means they ask repeatedly instead. */
  realtimeUrl: string | null;
  me: Me | null;
  /** A room this signed-in player still has a seat in. */
  resume: string | null;
}

export interface Ranked {
  id: string;
  place: number;
  name: string;
  photo: string | null;
  rating: number;
  games: number;
  wins: number;
  /** Rating gained during the period. */
  gain: number;
}

export type Period = 'all' | 'week';

export interface Leaderboard {
  period: Period;
  players: Ranked[];
  /** The signed-in player's own line, even when it is far down. */
  me: Ranked | null;
}

export interface MatchPlayer {
  user: string | null;
  name: string;
  bot: BotLevel | null;
  glory: number;
  place: number;
  forfeit: boolean;
  ratingBefore: number | null;
  ratingAfter: number | null;
}

export interface MatchSummary {
  id: string;
  endedAt: number;
  turns: number;
  target: number;
  abandoned: boolean;
  players: MatchPlayer[];
}

export interface Profile {
  id: string;
  name: string;
  photo: string | null;
  rating: number;
  place: number | null;
  games: number;
  wins: number;
  averageGlory: number;
  longestRoads: number;
  largestArmies: number;
  forfeits: number;
  joined: number;
  matches: MatchSummary[];
}

export interface OpenRoom {
  code: string;
  host: string;
  people: number;
  bots: number;
  targetGlory: number;
  turnSeconds: number;
}

export const START_RATING = 1000;
