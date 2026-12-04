// Core data model for Settled. Pure data: no DOM, no network.

export const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'] as const;
export type Resource = (typeof RESOURCES)[number];
export type Bag = Record<Resource, number>;

export type Terrain = 'forest' | 'clay' | 'pasture' | 'fields' | 'mountain' | 'desert';

export const CARD_KINDS = ['knight', 'builder', 'harvest', 'market', 'monument'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export type BotLevel = 'easy' | 'medium' | 'hard';

export interface Hex {
  id: number;
  q: number;
  r: number;
  x: number;
  z: number;
  terrain: Terrain;
  number: number | null;
  vertices: number[];
  edges: number[];
}
export interface Vertex {
  id: number;
  x: number;
  z: number;
  hexes: number[];
  edges: number[];
  neighbors: number[];
  harbor: number | null;
}
export interface Edge {
  id: number;
  a: number;
  b: number;
  hexes: number[];
}
export interface Harbor {
  id: number;
  edge: number;
  kind: Resource | 'any';
}
export interface Board {
  hexes: Hex[];
  vertices: Vertex[];
  edges: Edge[];
  harbors: Harbor[];
}

export interface Settings {
  targetGlory: number;
  balancedDice: boolean;
  mercyBandit: boolean;
  handLimit: number;
}

export interface HeldCard {
  kind: CardKind;
  boughtTurn: number;
}

export interface Building {
  owner: number;
  type: 'village' | 'fort';
}

export interface PlayerPublic {
  name: string;
  color: number;
  bot: BotLevel | null;
  knights: number;
  roadsLeft: number;
  villagesLeft: number;
  fortsLeft: number;
  roadLength: number;
}

export interface PlayerState extends PlayerPublic {
  hand: Bag;
  cards: HeldCard[];
}

export interface PlayerView extends PlayerPublic {
  hand: Bag | null;
  handCount: number;
  cards: HeldCard[] | null;
  cardCount: number;
  /** Glory everyone can see (excludes hidden monuments until the game ends). */
  glory: number;
}

export type Phase = 'setupVillage' | 'setupRoad' | 'preRoll' | 'discard' | 'bandit' | 'main' | 'ended';

export interface Terms {
  /** What the player whose turn it is hands over. */
  give: Bag;
  /** What the player whose turn it is receives. */
  want: Bag;
}

export type Reply = null | 'pending' | 'yes' | 'no' | Terms;

export interface TradeOffer extends Terms {
  id: number;
  replies: Reply[];
}

export interface Stats {
  rolls: number[];
  produced: number[];
  stolen: number[];
  trades: number[];
  blocked: number[];
}

export interface CoreState {
  board: Board;
  settings: Settings;
  buildings: (Building | null)[];
  roads: (number | null)[];
  bank: Bag;
  banditHex: number;
  phase: Phase;
  turn: number;
  current: number;
  setupStep: number;
  lastSetupVillage: number | null;
  dice: [number, number] | null;
  freeRoads: number;
  playedCardThisTurn: boolean;
  pendingDiscards: number[];
  banditReturn: 'preRoll' | 'main';
  trade: TradeOffer | null;
  offersThisTurn: number;
  roadAward: number | null;
  armyAward: number | null;
  winner: number | null;
  stats: Stats;
  version: number;
}

export interface GameState extends CoreState {
  players: PlayerState[];
  deck: CardKind[];
  diceBag: number[];
  rng: number;
}

export interface GameView extends CoreState {
  players: PlayerView[];
  deckCount: number;
  /** Seat this view was made for; null for spectators. */
  you: number | null;
}

export type Action =
  | { type: 'placeVillage'; vertex: number }
  | { type: 'placeRoad'; edge: number }
  | { type: 'roll' }
  | { type: 'discard'; cards: Bag }
  | { type: 'moveBandit'; hex: number; victim: number | null }
  | { type: 'buildRoad'; edge: number }
  | { type: 'buildVillage'; vertex: number }
  | { type: 'buildFort'; vertex: number }
  | { type: 'buyCard' }
  | { type: 'playKnight' }
  | { type: 'playBuilder' }
  | { type: 'playHarvest'; resources: [Resource, Resource] }
  | { type: 'playMarket'; resource: Resource }
  | { type: 'bankTrade'; give: Resource; get: Resource; count: number }
  | { type: 'offerTrade'; give: Bag; want: Bag }
  | { type: 'replyTrade'; reply: 'yes' | 'no' | Terms }
  | { type: 'confirmTrade'; partner: number }
  | { type: 'cancelTrade' }
  | { type: 'endTurn' };

export type GameEvent =
  | { k: 'dice'; player: number; dice: [number, number] }
  | { k: 'gain'; gains: { player: number; resource: Resource; n: number; hex: number }[] }
  | { k: 'shortage'; resource: Resource }
  | { k: 'build'; player: number; what: 'road' | 'village' | 'fort'; at: number; free: boolean }
  | { k: 'discard'; player: number; count: number }
  | { k: 'bandit'; player: number; hex: number }
  | { k: 'steal'; from: number; to: number; resource: Resource | null }
  | { k: 'buyCard'; player: number; card: CardKind | null }
  | { k: 'playCard'; player: number; card: CardKind }
  | { k: 'harvest'; player: number; resources: Resource[] }
  | { k: 'market'; player: number; resource: Resource; total: number }
  | { k: 'bankTrade'; player: number; give: Resource; paid: number; get: Resource; count: number }
  | { k: 'offer'; player: number }
  | { k: 'trade'; from: number; to: number; give: Bag; want: Bag }
  | { k: 'award'; award: 'road' | 'army'; player: number | null }
  | { k: 'turn'; player: number }
  | { k: 'win'; player: number };

export const COSTS: Record<'road' | 'village' | 'fort' | 'card', Bag> = {
  road: { wood: 1, brick: 1, sheep: 0, wheat: 0, ore: 0 },
  village: { wood: 1, brick: 1, sheep: 1, wheat: 1, ore: 0 },
  fort: { wood: 0, brick: 0, sheep: 0, wheat: 2, ore: 3 },
  card: { wood: 0, brick: 0, sheep: 1, wheat: 1, ore: 1 },
};

export const BANK_SIZE = 19;
export const MAX_OFFERS_PER_TURN = 12;
