// The authoritative rules. Every change to a game goes through apply().
import { addInto, covers, emptyBag, isResource, parseBag, toList, total } from './bag.ts';
import { createBoard } from './board.ts';
import {
  banditSpots, canAfford, canPlayCard, harborRate, isOpenCorner, longestRoad, roadSpots, victimsAt, villageSpots, visibleGlory,
} from './queries.ts';
import { shuffle, stepRandom, type Random } from './rng.ts';
import {
  BANK_SIZE, COSTS, MAX_OFFERS_PER_TURN, RESOURCES,
  type Action, type BotLevel, type CardKind, type GameEvent, type GameState, type GameView, type PlayerState, type Resource, type Settings, type Terrain,
} from './types.ts';

export const TERRAIN_YIELD: Record<Terrain, Resource | null> = {
  forest: 'wood', clay: 'brick', pasture: 'sheep', fields: 'wheat', mountain: 'ore', desert: null,
};

export const DEFAULT_SETTINGS: Settings = { targetGlory: 10, balancedDice: false, mercyBandit: false, handLimit: 7 };

export interface Seat {
  name: string;
  color: number;
  bot: BotLevel | null;
}

export function createGame(seats: Seat[], settings: Partial<Settings>, seed: number, random?: Random): GameState {
  if (seats.length < 2 || seats.length > 4) throw new Error('A game needs 2 to 4 players.');
  const holder = { rng: seed | 0 };
  const rand = random ?? (() => stepRandom(holder));
  const board = createBoard(rand);
  const deck = shuffle<CardKind>(
    [
      ...Array<CardKind>(14).fill('knight'),
      ...Array<CardKind>(5).fill('monument'),
      ...Array<CardKind>(2).fill('builder'),
      ...Array<CardKind>(2).fill('harvest'),
      ...Array<CardKind>(2).fill('market'),
    ],
    rand,
  );
  const players: PlayerState[] = seats.map((s) => ({
    name: s.name, color: s.color, bot: s.bot, knights: 0, roadsLeft: 15, villagesLeft: 5, fortsLeft: 4, roadLength: 0,
    hand: emptyBag(), cards: [],
  }));
  const zeros = () => seats.map(() => 0);
  return {
    board,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    players,
    buildings: board.vertices.map(() => null),
    roads: board.edges.map(() => null),
    bank: { wood: BANK_SIZE, brick: BANK_SIZE, sheep: BANK_SIZE, wheat: BANK_SIZE, ore: BANK_SIZE },
    deck,
    diceBag: [],
    rng: holder.rng,
    banditHex: board.hexes.find((h) => h.terrain === 'desert')!.id,
    phase: 'setupVillage',
    turn: 0,
    current: 0,
    setupStep: 0,
    lastSetupVillage: null,
    dice: null,
    freeRoads: 0,
    playedCardThisTurn: false,
    pendingDiscards: zeros(),
    banditReturn: 'main',
    trade: null,
    offersThisTurn: 0,
    roadAward: null,
    armyAward: null,
    winner: null,
    stats: { rolls: Array<number>(13).fill(0), produced: zeros(), stolen: zeros(), trades: zeros(), blocked: zeros() },
    version: 0,
  };
}

export function totalGlory(s: GameState, player: number): number {
  return visibleGlory(s, player) + s.players[player]!.cards.filter((c) => c.kind === 'monument').length;
}

function cloneState(s: GameState): GameState {
  const { board, ...rest } = s;
  return { ...structuredClone(rest), board };
}

class Illegal extends Error {}
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Illegal(message);
}

export type Result = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };

/** Applies one action for one player. The input state is never modified. */
export function apply(state: GameState, player: number, action: Action, random?: Random): Result {
  const s = cloneState(state);
  const events: GameEvent[] = [];
  const rand = random ?? (() => stepRandom(s));
  try {
    need(Number.isInteger(player) && player >= 0 && player < s.players.length, 'Unknown player.');
    need(s.phase !== 'ended', 'The game is over.');
    need(action && typeof action === 'object', 'Unknown action.');
    perform(s, player, action, events, rand);
    checkWin(s, events);
    s.version++;
    return { ok: true, state: s, events };
  } catch (error) {
    if (error instanceof Illegal) return { ok: false, error: error.message };
    throw error;
  }
}

function perform(s: GameState, p: number, a: Action, events: GameEvent[], rand: Random): void {
  const me = s.players[p]!;
  const myTurn = () => need(s.current === p, "It's not your turn.");
  const inPhase = (...phases: GameState['phase'][]) => need(phases.includes(s.phase), "You can't do that right now.");
  const noPendingRoads = () => need(s.freeRoads === 0, 'Place your free roads first.');
  const index = (n: unknown, length: number) => need(typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < length, 'That spot does not exist.');
  const pay = (item: keyof typeof COSTS) => {
    need(canAfford(me.hand, item), "You don't have the resources for that.");
    addInto(me.hand, COSTS[item], -1);
    addInto(s.bank, COSTS[item]);
  };

  switch (a.type) {
    case 'placeVillage': {
      myTurn();
      inPhase('setupVillage');
      index(a.vertex, s.buildings.length);
      need(isOpenCorner(s, a.vertex), 'Villages need at least two roads of space between them.');
      s.buildings[a.vertex] = { owner: p, type: 'village' };
      me.villagesLeft--;
      s.lastSetupVillage = a.vertex;
      s.phase = 'setupRoad';
      events.push({ k: 'build', player: p, what: 'village', at: a.vertex, free: true });
      if (s.setupStep >= s.players.length) {
        const gains: Extract<GameEvent, { k: 'gain' }>['gains'] = [];
        for (const h of s.board.vertices[a.vertex]!.hexes) {
          const resource = TERRAIN_YIELD[s.board.hexes[h]!.terrain];
          if (!resource || s.bank[resource] === 0) continue;
          s.bank[resource]--;
          me.hand[resource]++;
          gains.push({ player: p, resource, n: 1, hex: h });
        }
        events.push({ k: 'gain', gains });
      }
      return;
    }
    case 'placeRoad': {
      myTurn();
      inPhase('setupRoad');
      index(a.edge, s.roads.length);
      need(roadSpots(s, p, s.lastSetupVillage).includes(a.edge), 'The road must start at your new village.');
      s.roads[a.edge] = p;
      me.roadsLeft--;
      events.push({ k: 'build', player: p, what: 'road', at: a.edge, free: true });
      updateRoads(s, events);
      s.setupStep++;
      s.lastSetupVillage = null;
      const n = s.players.length;
      if (s.setupStep >= 2 * n) {
        s.phase = 'preRoll';
        s.current = 0;
        s.turn = 1;
        events.push({ k: 'turn', player: 0 });
      } else {
        s.phase = 'setupVillage';
        s.current = s.setupStep < n ? s.setupStep : 2 * n - 1 - s.setupStep;
      }
      return;
    }
    case 'roll': {
      myTurn();
      inPhase('preRoll');
      noPendingRoads();
      const dice = rollDice(s, rand);
      s.dice = dice;
      const sum = dice[0] + dice[1];
      s.stats.rolls[sum]!++;
      events.push({ k: 'dice', player: p, dice });
      if (sum === 7) {
        s.pendingDiscards = s.players.map((q) => {
          const count = total(q.hand);
          return count > s.settings.handLimit ? Math.floor(count / 2) : 0;
        });
        s.banditReturn = 'main';
        s.phase = s.pendingDiscards.some((n) => n > 0) ? 'discard' : 'bandit';
      } else {
        produce(s, sum, events);
        s.phase = 'main';
      }
      return;
    }
    case 'discard': {
      inPhase('discard');
      const owed = s.pendingDiscards[p]!;
      need(owed > 0, "You don't need to discard.");
      const cards = parseBag(a.cards);
      need(cards && total(cards) === owed, `Choose exactly ${owed} cards.`);
      need(covers(me.hand, cards), "You don't hold those cards.");
      addInto(me.hand, cards, -1);
      addInto(s.bank, cards);
      s.pendingDiscards[p] = 0;
      events.push({ k: 'discard', player: p, count: owed });
      if (s.pendingDiscards.every((n) => n === 0)) s.phase = 'bandit';
      return;
    }
    case 'moveBandit': {
      myTurn();
      inPhase('bandit');
      index(a.hex, s.board.hexes.length);
      need(banditSpots(s, p).includes(a.hex), 'The bandit cannot go there.');
      const victims = victimsAt(s, p, a.hex);
      if (victims.length) need(a.victim !== null && victims.includes(a.victim), 'Choose a rival on that tile to rob.');
      else need(a.victim === null, 'There is nobody to rob there.');
      s.banditHex = a.hex;
      events.push({ k: 'bandit', player: p, hex: a.hex });
      if (a.victim !== null) {
        const victim = s.players[a.victim]!;
        const cards = toList(victim.hand);
        const resource = cards[Math.floor(rand() * cards.length)]!;
        victim.hand[resource]--;
        me.hand[resource]++;
        s.stats.stolen[p]!++;
        events.push({ k: 'steal', from: a.victim, to: p, resource });
      }
      s.phase = s.banditReturn;
      return;
    }
    case 'buildRoad': {
      myTurn();
      const free = s.freeRoads > 0;
      if (free) inPhase('main', 'preRoll');
      else inPhase('main');
      index(a.edge, s.roads.length);
      need(me.roadsLeft > 0, 'You have no roads left.');
      need(roadSpots(s, p).includes(a.edge), 'Roads must connect to your network.');
      if (free) s.freeRoads--;
      else pay('road');
      s.roads[a.edge] = p;
      me.roadsLeft--;
      if (s.freeRoads > 0 && (me.roadsLeft === 0 || roadSpots(s, p).length === 0)) s.freeRoads = 0;
      events.push({ k: 'build', player: p, what: 'road', at: a.edge, free });
      updateRoads(s, events);
      return;
    }
    case 'buildVillage': {
      myTurn();
      inPhase('main');
      noPendingRoads();
      index(a.vertex, s.buildings.length);
      need(me.villagesLeft > 0, 'You have no villages left. Upgrade one to a fort first.');
      need(villageSpots(s, p).includes(a.vertex), 'A village needs your road and two roads of space.');
      pay('village');
      s.buildings[a.vertex] = { owner: p, type: 'village' };
      me.villagesLeft--;
      events.push({ k: 'build', player: p, what: 'village', at: a.vertex, free: false });
      updateRoads(s, events);
      return;
    }
    case 'buildFort': {
      myTurn();
      inPhase('main');
      noPendingRoads();
      index(a.vertex, s.buildings.length);
      const b = s.buildings[a.vertex];
      need(b && b.owner === p && b.type === 'village', 'Forts are built over your own villages.');
      need(me.fortsLeft > 0, 'You have no forts left.');
      pay('fort');
      s.buildings[a.vertex] = { owner: p, type: 'fort' };
      me.fortsLeft--;
      me.villagesLeft++;
      events.push({ k: 'build', player: p, what: 'fort', at: a.vertex, free: false });
      return;
    }
    case 'buyCard': {
      myTurn();
      inPhase('main');
      noPendingRoads();
      need(s.deck.length > 0, 'No action cards are left.');
      pay('card');
      const kind = s.deck.pop()!;
      me.cards.push({ kind, boughtTurn: s.turn });
      events.push({ k: 'buyCard', player: p, card: kind });
      return;
    }
    case 'playKnight':
    case 'playBuilder':
    case 'playHarvest':
    case 'playMarket': {
      myTurn();
      const kind = ({ playKnight: 'knight', playBuilder: 'builder', playHarvest: 'harvest', playMarket: 'market' } as const)[a.type];
      need(canPlayCard(s, p, kind), "You can't play that card right now.");
      me.cards.splice(me.cards.findIndex((c) => c.kind === kind && c.boughtTurn < s.turn), 1);
      s.playedCardThisTurn = true;
      events.push({ k: 'playCard', player: p, card: kind });
      if (a.type === 'playKnight') {
        me.knights++;
        s.banditReturn = s.phase === 'preRoll' ? 'preRoll' : 'main';
        s.phase = 'bandit';
        const holder = s.armyAward;
        if (me.knights >= 3 && holder !== p && (holder === null || me.knights > s.players[holder]!.knights)) {
          s.armyAward = p;
          events.push({ k: 'award', award: 'army', player: p });
        }
      } else if (a.type === 'playBuilder') {
        s.freeRoads = Math.min(2, me.roadsLeft);
      } else if (a.type === 'playHarvest') {
        need(Array.isArray(a.resources) && a.resources.length === 2 && a.resources.every(isResource), 'Choose two resources.');
        const taken: Resource[] = [];
        // With a single card left in the whole bank, only one can be taken.
        const wanted = total(s.bank) === 1 ? a.resources.filter((r) => s.bank[r] > 0).slice(0, 1) : a.resources;
        need(wanted.length > 0, 'The bank does not have that.');
        for (const r of wanted) {
          need(s.bank[r] > 0, 'The bank has run out of that resource.');
          s.bank[r]--;
          me.hand[r]++;
          taken.push(r);
        }
        events.push({ k: 'harvest', player: p, resources: taken });
      } else {
        need(isResource(a.resource), 'Choose a resource.');
        let sum = 0;
        s.players.forEach((q, i) => {
          if (i === p) return;
          sum += q.hand[a.resource];
          me.hand[a.resource] += q.hand[a.resource];
          q.hand[a.resource] = 0;
        });
        events.push({ k: 'market', player: p, resource: a.resource, total: sum });
      }
      return;
    }
    case 'bankTrade': {
      myTurn();
      inPhase('main');
      noPendingRoads();
      need(isResource(a.give) && isResource(a.get) && a.give !== a.get, 'Pick two different resources.');
      need(Number.isInteger(a.count) && a.count >= 1 && a.count <= BANK_SIZE, 'Pick how many to receive.');
      const paid = harborRate(s, p, a.give) * a.count;
      need(me.hand[a.give] >= paid, `You need ${paid} ${a.give} for that.`);
      need(s.bank[a.get] >= a.count, 'The bank has run out of that resource.');
      me.hand[a.give] -= paid;
      s.bank[a.give] += paid;
      me.hand[a.get] += a.count;
      s.bank[a.get] -= a.count;
      events.push({ k: 'bankTrade', player: p, give: a.give, paid, get: a.get, count: a.count });
      return;
    }
    case 'offerTrade': {
      myTurn();
      inPhase('main');
      noPendingRoads();
      need(s.offersThisTurn < MAX_OFFERS_PER_TURN, 'That is enough offers for one turn.');
      const terms = parseTerms(a);
      need(terms, 'Offer at least one card and ask for at least one different card.');
      need(covers(me.hand, terms.give), "You don't hold what you're offering.");
      s.offersThisTurn++;
      s.trade = { id: s.version + 1, ...terms, replies: s.players.map((_, i) => (i === p ? null : 'pending')) };
      events.push({ k: 'offer', player: p });
      return;
    }
    case 'replyTrade': {
      need(s.trade && p !== s.current, 'There is no offer for you.');
      if (a.reply === 'no') s.trade.replies[p] = 'no';
      else if (a.reply === 'yes') {
        need(covers(me.hand, s.trade.want), "You don't have the cards they want.");
        s.trade.replies[p] = 'yes';
      } else {
        const terms = parseTerms(a.reply);
        need(terms, 'A counter-offer needs cards on both sides.');
        need(covers(me.hand, terms.want), "You don't hold what you're offering back.");
        s.trade.replies[p] = terms;
      }
      return;
    }
    case 'confirmTrade': {
      myTurn();
      need(s.trade, 'There is no open offer.');
      index(a.partner, s.players.length);
      const reply = s.trade.replies[a.partner];
      need(reply && reply !== 'pending' && reply !== 'no', 'That player has not agreed.');
      const terms = reply === 'yes' ? s.trade : reply;
      const other = s.players[a.partner]!;
      need(covers(me.hand, terms.give), "You don't have those cards.");
      need(covers(other.hand, terms.want), 'They no longer have those cards.');
      addInto(me.hand, terms.give, -1);
      addInto(other.hand, terms.give);
      addInto(other.hand, terms.want, -1);
      addInto(me.hand, terms.want);
      s.stats.trades[p]!++;
      s.stats.trades[a.partner]!++;
      events.push({ k: 'trade', from: p, to: a.partner, give: { ...terms.give }, want: { ...terms.want } });
      s.trade = null;
      return;
    }
    case 'cancelTrade': {
      myTurn();
      need(s.trade, 'There is no open offer.');
      s.trade = null;
      return;
    }
    case 'endTurn': {
      myTurn();
      inPhase('main');
      s.trade = null;
      s.freeRoads = 0;
      s.offersThisTurn = 0;
      s.playedCardThisTurn = false;
      s.current = (s.current + 1) % s.players.length;
      s.turn++;
      s.phase = 'preRoll';
      events.push({ k: 'turn', player: s.current });
      return;
    }
    default:
      need(false, 'Unknown action.');
  }
}

function parseTerms(value: unknown) {
  const v = value as { give?: unknown; want?: unknown };
  const give = parseBag(v?.give);
  const want = parseBag(v?.want);
  if (!give || !want || total(give) === 0 || total(want) === 0) return null;
  if (RESOURCES.some((r) => give[r] > 0 && want[r] > 0)) return null;
  return { give, want };
}

function rollDice(s: GameState, rand: Random): [number, number] {
  let code: number;
  if (s.settings.balancedDice) {
    // Draw from a deck of all 36 combinations, reshuffling before it runs dry.
    if (s.diceBag.length <= 8) s.diceBag = shuffle(Array.from({ length: 36 }, (_, i) => i), rand);
    code = s.diceBag.pop()!;
  } else {
    code = Math.floor(rand() * 36);
  }
  return [Math.floor(code / 6) + 1, (code % 6) + 1];
}

function produce(s: GameState, sum: number, events: GameEvent[]): void {
  const gains: Extract<GameEvent, { k: 'gain' }>['gains'] = [];
  for (const hex of s.board.hexes) {
    const resource = TERRAIN_YIELD[hex.terrain];
    if (hex.number !== sum || !resource) continue;
    for (const v of hex.vertices) {
      const b = s.buildings[v];
      if (!b) continue;
      const n = b.type === 'fort' ? 2 : 1;
      if (hex.id === s.banditHex) s.stats.blocked[b.owner]! += n;
      else gains.push({ player: b.owner, resource, n, hex: hex.id });
    }
  }
  const paid: typeof gains = [];
  for (const resource of RESOURCES) {
    const claims = gains.filter((g) => g.resource === resource);
    const wanted = claims.reduce((sum, g) => sum + g.n, 0);
    if (wanted === 0) continue;
    if (wanted > s.bank[resource]) {
      events.push({ k: 'shortage', resource });
      // A shortage pays nobody, unless only one player is waiting.
      if (new Set(claims.map((g) => g.player)).size > 1) continue;
    }
    for (const claim of claims) {
      const n = Math.min(claim.n, s.bank[resource]);
      if (n === 0) continue;
      s.bank[resource] -= n;
      s.players[claim.player]!.hand[resource] += n;
      s.stats.produced[claim.player]! += n;
      paid.push({ ...claim, n });
    }
  }
  if (paid.length) events.push({ k: 'gain', gains: paid });
}

function updateRoads(s: GameState, events: GameEvent[]): void {
  s.players.forEach((p, i) => (p.roadLength = longestRoad(s, i)));
  const best = Math.max(...s.players.map((p) => p.roadLength));
  const holder = s.roadAward;
  if (holder !== null && s.players[holder]!.roadLength >= 5 && s.players[holder]!.roadLength >= best) return;
  const leaders = s.players.flatMap((p, i) => (p.roadLength === best && best >= 5 ? [i] : []));
  const next = leaders.length === 1 ? leaders[0]! : null;
  if (next !== holder) {
    s.roadAward = next;
    events.push({ k: 'award', award: 'road', player: next });
  }
}

/** A player can only win during their own turn. */
function checkWin(s: GameState, events: GameEvent[]): void {
  if (s.phase === 'setupVillage' || s.phase === 'setupRoad') return;
  if (totalGlory(s, s.current) < s.settings.targetGlory) return;
  s.winner = s.current;
  s.phase = 'ended';
  s.trade = null;
  s.freeRoads = 0;
  events.push({ k: 'win', player: s.current });
}

/** What one seat is allowed to know. Never send a GameState to a player. */
export function viewFor(s: GameState, you: number | null): GameView {
  const { players, deck, diceBag: _bag, rng: _rng, ...core } = s;
  const over = s.phase === 'ended';
  return {
    ...core,
    you,
    deckCount: deck.length,
    players: players.map((p, i) => {
      const { hand, cards, ...open } = p;
      const mine = i === you || over;
      return {
        ...open,
        hand: mine ? { ...hand } : null,
        handCount: total(hand),
        cards: mine ? cards.map((c) => ({ ...c })) : null,
        cardCount: cards.length,
        glory: over ? totalGlory(s, i) : visibleGlory(s, i),
      };
    }),
  };
}

/** Hides what a seat did not witness. */
export function eventsFor(events: GameEvent[], you: number | null): GameEvent[] {
  return events.map((e) => {
    if (e.k === 'steal' && e.from !== you && e.to !== you) return { ...e, resource: null };
    if (e.k === 'buyCard' && e.player !== you) return { ...e, card: null };
    return e;
  });
}
