// Computer opponents. A bot only ever sees a GameView, the same information a
// human in that seat would have, so it cannot cheat.
import { addInto, bag, covers, emptyBag, toList, total } from '../engine/bag.ts';
import { pips } from '../engine/board.ts';
import { TERRAIN_YIELD } from '../engine/game.ts';
import {
  banditSpots, canPlayCard, fortSpots, harborRate, isOpenCorner, longestRoad, roadSpots, victimsAt, villageSpots,
} from '../engine/queries.ts';
import type { Random } from '../engine/rng.ts';
import { COSTS, RESOURCES, type Action, type Bag, type BotLevel, type GameView, type Resource, type Terms } from '../engine/types.ts';

type Goal = { item: 'road' | 'village' | 'fort' | 'card'; cost: Bag; value: number };

const NOISE: Record<BotLevel, number> = { easy: 5, medium: 1.2, hard: 0.15 };
const WEIGHT: Record<Resource, number> = { wood: 1.05, brick: 1.05, sheep: 0.9, wheat: 1.15, ore: 1.05 };

/** Expected cards per resource (in 36ths) from a player's buildings. */
export function income(v: GameView, p: number): Bag {
  const out = emptyBag();
  v.buildings.forEach((b, id) => {
    if (!b || b.owner !== p) return;
    for (const h of v.board.vertices[id]!.hexes) {
      const hex = v.board.hexes[h]!;
      const r = TERRAIN_YIELD[hex.terrain];
      if (r) out[r] += pips(hex.number) * (b.type === 'fort' ? 2 : 1);
    }
  });
  return out;
}

export function spotScore(v: GameView, p: number, vertex: number): number {
  const have = income(v, p);
  const spot = v.board.vertices[vertex]!;
  let score = 0;
  const seen = new Set<Resource>();
  for (const h of spot.hexes) {
    const hex = v.board.hexes[h]!;
    const r = TERRAIN_YIELD[hex.terrain];
    if (!r) continue;
    const n = pips(hex.number);
    score += n * WEIGHT[r];
    if (have[r] === 0 && !seen.has(r) && n > 0) score += 1.8;
    seen.add(r);
  }
  if (spot.harbor !== null) {
    const kind = v.board.harbors[spot.harbor]!.kind;
    score += kind === 'any' ? 1.2 : 0.4 + have[kind] * 0.3;
  }
  return score;
}

/** Cards still missing for a cost, after what bank and harbour trades could cover. */
function shortfall(v: GameView, p: number, hand: Bag, cost: Bag): number {
  let missing = 0;
  let spare = 0;
  for (const r of RESOURCES) {
    if (hand[r] < cost[r]) missing += cost[r] - hand[r];
    else spare += Math.floor((hand[r] - cost[r]) / harborRate(v, p, r));
  }
  return Math.max(0, missing - spare);
}

/** Best open corners reachable by extending the road network, with the first road to lay. */
function roadPlan(v: GameView, p: number): { edge: number; distance: number; score: number } | null {
  let best: { edge: number; distance: number; score: number; rank: number } | null = null;
  for (const first of roadSpots(v, p)) {
    const e = v.board.edges[first]!;
    const queue: { vertex: number; distance: number }[] = [e.a, e.b].map((vertex) => ({ vertex, distance: 1 }));
    const seen = new Set<number>();
    while (queue.length) {
      const { vertex, distance } = queue.shift()!;
      if (seen.has(vertex)) continue;
      seen.add(vertex);
      const owner = v.buildings[vertex]?.owner;
      if (owner !== undefined && owner !== p) continue;
      const connected = v.board.vertices[vertex]!.edges.some((id) => v.roads[id] === p);
      if (isOpenCorner(v, vertex) && !connected) {
        const score = spotScore(v, p, vertex);
        const rank = score / (distance + 0.6);
        if (!best || rank > best.rank) best = { edge: first, distance, score, rank };
      }
      if (distance >= 3) continue;
      for (const id of v.board.vertices[vertex]!.edges) {
        if (v.roads[id] !== null || id === first) continue;
        const edge = v.board.edges[id]!;
        queue.push({ vertex: edge.a === vertex ? edge.b : edge.a, distance: distance + 1 });
      }
    }
  }
  return best;
}

/** A road that makes the longest trail longer, if any. */
function lengtheningRoad(v: GameView, p: number): number | null {
  const now = longestRoad(v, p);
  for (const id of roadSpots(v, p)) {
    const roads = [...v.roads];
    roads[id] = p;
    if (longestRoad({ ...v, roads }, p) > now) return id;
  }
  return null;
}

function goals(v: GameView, p: number): Goal[] {
  const me = v.players[p]!;
  const list: Goal[] = [];
  if (me.fortsLeft > 0 && fortSpots(v, p).length) list.push({ item: 'fort', cost: COSTS.fort, value: 10 });
  const open = me.villagesLeft > 0 ? villageSpots(v, p) : [];
  if (open.length) list.push({ item: 'village', cost: COSTS.village, value: 12 });
  else if (me.villagesLeft > 0 && me.roadsLeft > 0 && roadPlan(v, p)) list.push({ item: 'road', cost: COSTS.road, value: 7 });
  if (v.deckCount > 0) list.push({ item: 'card', cost: COSTS.card, value: 4.5 });
  return list;
}

function mainGoal(v: GameView, p: number, hand: Bag): Goal | null {
  let best: Goal | null = null;
  let rank = -Infinity;
  const inc = income(v, p);
  for (const g of goals(v, p)) {
    const missing = shortfall(v, p, hand, g.cost);
    // Slow-to-earn ingredients make a goal less attractive.
    const drought = RESOURCES.reduce((sum, r) => sum + (hand[r] < g.cost[r] && inc[r] === 0 ? 0.7 : 0), 0);
    const score = g.value / (1 + missing + drought);
    if (score > rank) {
      rank = score;
      best = g;
    }
  }
  return best;
}

function discardChoice(v: GameView, p: number, owed: number): Bag {
  const hand = { ...v.players[p]!.hand! };
  const cost = mainGoal(v, p, hand)?.cost ?? emptyBag();
  const out = emptyBag();
  for (let i = 0; i < owed; i++) {
    const r = RESOURCES.filter((x) => hand[x] > 0).sort((a, b) => hand[b] - cost[b] - (hand[a] - cost[a]))[0]!;
    hand[r]--;
    out[r]++;
  }
  return out;
}

function threat(v: GameView, q: number): number {
  const p = v.players[q]!;
  return p.glory * p.glory + p.cardCount * 2 + 4;
}

function banditMove(v: GameView, p: number, level: BotLevel, random: Random): Action {
  let best: { hex: number; victim: number | null; score: number } | null = null;
  for (const h of banditSpots(v, p)) {
    const hex = v.board.hexes[h]!;
    let score = 0;
    for (const vertex of hex.vertices) {
      const b = v.buildings[vertex];
      if (!b) continue;
      const harm = pips(hex.number) * (b.type === 'fort' ? 2 : 1);
      score += b.owner === p ? -harm * 60 : harm * (level === 'hard' ? threat(v, b.owner) : 20);
    }
    const victims = victimsAt(v, p, h).sort((a, b) => threat(v, b) - threat(v, a));
    const victim = victims.length ? (level === 'easy' ? victims[Math.floor(random() * victims.length)]! : victims[0]!) : null;
    if (victim !== null) score += 25;
    score += random() * NOISE[level] * 60;
    if (!best || score > best.score) best = { hex: h, victim, score };
  }
  return { type: 'moveBandit', hex: best!.hex, victim: best!.victim };
}

/** How much closer to the goal a hand is. Higher is better. */
function handValue(v: GameView, p: number, hand: Bag): number {
  let value = total(hand) * 0.25;
  const inc = income(v, p);
  for (const g of goals(v, p)) {
    let have = 0;
    for (const r of RESOURCES) have += Math.min(hand[r], g.cost[r]) * (inc[r] === 0 ? 1.5 : 1);
    const share = have / total(g.cost);
    value += g.value * share * share * 0.55;
  }
  return value;
}

function evaluateOffer(v: GameView, p: number, level: BotLevel, random: Random): 'yes' | 'no' | Terms {
  const t = v.trade!;
  const hand = v.players[p]!.hand!;
  const proposer = v.players[v.current]!;
  if (level !== 'easy' && proposer.glory >= v.settings.targetGlory - 2) return 'no';
  const gainFor = (terms: Terms) => {
    const next = { ...hand };
    addInto(next, terms.want, -1);
    addInto(next, terms.give);
    return handValue(v, p, next) - handValue(v, p, hand);
  };
  const margin = level === 'easy' ? -0.4 + random() : level === 'hard' ? 0.45 : 0.25;
  if (covers(hand, t.want) && gainFor(t) > margin) return 'yes';
  // Sometimes ask for one card more instead of refusing outright.
  if (level !== 'easy' && random() < 0.35 && covers(hand, t.want)) {
    for (const r of RESOURCES) {
      if (t.want[r] > 0 || (proposer.handCount <= total(t.give))) continue;
      const counter = { give: { ...t.give, [r]: t.give[r] + 1 }, want: t.want };
      if (gainFor(counter) > margin) return counter;
    }
  }
  return 'no';
}

/** Chooses among replies to the bot's own offer. */
function settleOffer(v: GameView, p: number): Action | null {
  const t = v.trade!;
  const hand = v.players[p]!.hand!;
  let best: { partner: number; gain: number } | null = null;
  t.replies.forEach((reply, partner) => {
    if (!reply || reply === 'pending' || reply === 'no') return;
    const terms = reply === 'yes' ? t : reply;
    if (!covers(hand, terms.give)) return;
    const next = { ...hand };
    addInto(next, terms.give, -1);
    addInto(next, terms.want);
    const gain = handValue(v, p, next) - handValue(v, p, hand) - v.players[partner]!.glory * 0.01;
    if (gain > 0 && (!best || gain > best.gain)) best = { partner, gain };
  });
  if (t.replies.some((r) => r === 'pending')) return null;
  const chosen = best as { partner: number } | null;
  return chosen ? { type: 'confirmTrade', partner: chosen.partner } : { type: 'cancelTrade' };
}

function makeOffer(v: GameView, p: number, goal: Goal): Action | null {
  const hand = v.players[p]!.hand!;
  const need = RESOURCES.filter((r) => hand[r] < goal.cost[r]);
  const spare = RESOURCES.filter((r) => hand[r] > goal.cost[r]).sort((a, b) => hand[b] - goal.cost[b] - (hand[a] - goal.cost[a]));
  if (!need.length || !spare.length) return null;
  const wantRes = need[v.offersThisTurn % need.length]!;
  const giveRes = spare[0]!;
  const extra = v.offersThisTurn > 0 && hand[giveRes] - goal.cost[giveRes] >= 2 ? 2 : 1;
  return { type: 'offerTrade', give: bag({ [giveRes]: extra }), want: bag({ [wantRes]: 1 }) };
}

function bankMove(v: GameView, p: number, goal: Goal): Action | null {
  const hand = v.players[p]!.hand!;
  if (shortfall(v, p, hand, goal.cost) > 0) return null;
  const get = RESOURCES.find((r) => hand[r] < goal.cost[r] && v.bank[r] > 0);
  if (!get) return null;
  const give = RESOURCES.filter((r) => r !== get && hand[r] - goal.cost[r] >= harborRate(v, p, r))
    .sort((a, b) => harborRate(v, p, a) - harborRate(v, p, b))[0];
  return give ? { type: 'bankTrade', give, get, count: 1 } : null;
}

function bestVillage(v: GameView, p: number, spots: number[], level: BotLevel, random: Random): number {
  return spots
    .map((id) => ({ id, s: spotScore(v, p, id) + random() * NOISE[level] * 2 }))
    .sort((a, b) => b.s - a.s)[0]!.id;
}

function roadChoice(v: GameView, p: number, level: BotLevel, random: Random): number {
  const spots = roadSpots(v, p);
  if (level === 'easy' && random() < 0.4) return spots[Math.floor(random() * spots.length)]!;
  return roadPlan(v, p)?.edge ?? lengtheningRoad(v, p) ?? spots[Math.floor(random() * spots.length)]!;
}

function setupRoadChoice(v: GameView, p: number, level: BotLevel, random: Random): number {
  const from = v.lastSetupVillage!;
  let best = { edge: -1, score: -Infinity };
  for (const id of roadSpots(v, p, from)) {
    const e = v.board.edges[id]!;
    const next = e.a === from ? e.b : e.a;
    let score = random() * NOISE[level] * 2;
    for (const beyond of v.board.vertices[next]!.neighbors) {
      if (beyond !== from && isOpenCorner(v, beyond)) score = Math.max(score, spotScore(v, p, beyond) + random() * NOISE[level]);
    }
    if (score > best.score) best = { edge: id, score };
  }
  return best.edge;
}

function playTurn(v: GameView, p: number, level: BotLevel, random: Random): Action {
  const me = v.players[p]!;
  const hand = me.hand!;
  if (v.freeRoads > 0) return { type: 'buildRoad', edge: roadChoice(v, p, level, random) };

  const forts = me.fortsLeft > 0 && covers(hand, COSTS.fort) ? fortSpots(v, p) : [];
  const villages = me.villagesLeft > 0 && covers(hand, COSTS.village) ? villageSpots(v, p) : [];
  if (villages.length) return { type: 'buildVillage', vertex: bestVillage(v, p, villages, level, random) };
  if (forts.length) return { type: 'buildFort', vertex: bestVillage(v, p, forts, level, random) };

  const goal = mainGoal(v, p, hand);

  if (canPlayCard(v, p, 'harvest') && goal) {
    const wanted = toList(bag(Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, goal.cost[r] - hand[r])]))));
    if (wanted.length >= 1 && wanted.length <= 2) {
      const pick: [Resource, Resource] = [wanted[0]!, wanted[1] ?? 'wheat'];
      if (pick.every((r) => v.bank[r] >= 2)) return { type: 'playHarvest', resources: pick };
    }
  }
  if (canPlayCard(v, p, 'market')) {
    // Card counting is public: whatever is not in the bank or my hand is held by rivals.
    const held = RESOURCES.map((r) => ({ r, n: 19 - v.bank[r] - hand[r] })).sort((a, b) => b.n - a.n)[0]!;
    if (held.n >= (level === 'easy' ? 1 : 4)) return { type: 'playMarket', resource: held.r };
  }
  if (canPlayCard(v, p, 'builder') && (goal?.item === 'road' || (me.roadLength >= 3 && lengtheningRoad(v, p) !== null))) {
    return { type: 'playBuilder' };
  }
  if (canPlayCard(v, p, 'knight') && shouldPlayKnight(v, p, level)) return { type: 'playKnight' };

  if (goal) {
    const swap = bankMove(v, p, goal);
    if (swap) return swap;
    const offers = level === 'easy' ? 0 : level === 'medium' ? 1 : 2;
    if (v.offersThisTurn < offers && total(hand) >= 3 && shortfall(v, p, hand, goal.cost) <= 2 && random() < 0.8) {
      const offer = makeOffer(v, p, goal);
      if (offer) return offer;
    }
  }

  if (me.roadsLeft > 0 && covers(hand, COSTS.road)) {
    if (goal?.item === 'road') return { type: 'buildRoad', edge: roadChoice(v, p, level, random) };
    const chasing = v.roadAward !== p && me.roadLength >= 4;
    const surplus = hand.wood >= 2 && hand.brick >= 2;
    if ((chasing || surplus) && random() < 0.75) {
      const edge = chasing ? lengtheningRoad(v, p) : roadPlan(v, p)?.edge ?? null;
      if (edge !== null && edge !== undefined) return { type: 'buildRoad', edge };
    }
  }
  if (v.deckCount > 0 && covers(hand, COSTS.card) && (goal?.item === 'card' || total(hand) >= 7 || random() < 0.2)) {
    return { type: 'buyCard' };
  }
  return { type: 'endTurn' };
}

function shouldPlayKnight(v: GameView, p: number, level: BotLevel): boolean {
  const me = v.players[p]!;
  const blocked = v.board.hexes[v.banditHex]!.vertices.some((x) => v.buildings[x]?.owner === p);
  if (blocked) return true;
  if (v.armyAward === p) return false;
  const rival = v.armyAward === null ? 2 : v.players[v.armyAward]!.knights;
  return level === 'easy' ? false : me.knights + 1 > rival || me.knights < 2;
}

/**
 * The next thing this seat should do, or null when it has nothing to do
 * (not its turn, or waiting for others).
 */
export function decide(v: GameView, p: number, level: BotLevel, random: Random = Math.random): Action | null {
  if (v.phase === 'ended') return null;
  if (v.phase === 'discard') {
    const owed = v.pendingDiscards[p]!;
    return owed > 0 ? { type: 'discard', cards: discardChoice(v, p, owed) } : null;
  }
  if (v.current !== p) {
    return v.trade && v.trade.replies[p] === 'pending' ? { type: 'replyTrade', reply: evaluateOffer(v, p, level, random) } : null;
  }
  switch (v.phase) {
    case 'setupVillage':
      return { type: 'placeVillage', vertex: bestVillage(v, p, villageSpots(v, p, true), level, random) };
    case 'setupRoad':
      return { type: 'placeRoad', edge: setupRoadChoice(v, p, level, random) };
    case 'bandit':
      return banditMove(v, p, level, random);
    case 'preRoll':
      if (v.freeRoads > 0) return { type: 'buildRoad', edge: roadChoice(v, p, level, random) };
      if (canPlayCard(v, p, 'knight') && level !== 'easy' && v.board.hexes[v.banditHex]!.vertices.some((x) => v.buildings[x]?.owner === p)) {
        return { type: 'playKnight' };
      }
      return { type: 'roll' };
    case 'main':
      return v.trade ? settleOffer(v, p) : playTurn(v, p, level, random);
    default:
      return null;
  }
}
