// Read-only rules questions. They work on the full state and on a player's view,
// so the server, the bots and the interface all agree on what is legal.
import { covers, total } from './bag.ts';
import { COSTS, type CardKind, type CoreState, type GameState, type GameView, type Resource, type Bag } from './types.ts';

type AnyState = GameState | GameView;

export function isOpenCorner(s: CoreState, vertex: number): boolean {
  if (s.buildings[vertex]) return false;
  return s.board.vertices[vertex]!.neighbors.every((n) => !s.buildings[n]);
}

export function hasOwnRoadAt(s: CoreState, player: number, vertex: number): boolean {
  return s.board.vertices[vertex]!.edges.some((e) => s.roads[e] === player);
}

export function villageSpots(s: CoreState, player: number, setup = false): number[] {
  return s.board.vertices.filter((v) => isOpenCorner(s, v.id) && (setup || hasOwnRoadAt(s, player, v.id))).map((v) => v.id);
}

export function roadSpots(s: CoreState, player: number, setupVertex: number | null = null): number[] {
  return s.board.edges
    .filter((e) => {
      if (s.roads[e.id] !== null) return false;
      if (setupVertex !== null) return e.a === setupVertex || e.b === setupVertex;
      return [e.a, e.b].some((v) => {
        const building = s.buildings[v];
        if (building) return building.owner === player;
        return hasOwnRoadAt(s, player, v);
      });
    })
    .map((e) => e.id);
}

export function fortSpots(s: CoreState, player: number): number[] {
  return s.buildings.flatMap((b, v) => (b && b.owner === player && b.type === 'village' ? [v] : []));
}

/** Longest unbroken trail through a player's roads. Rival buildings cut it. */
export function longestRoad(s: CoreState, player: number): number {
  const owned = s.board.edges.filter((e) => s.roads[e.id] === player);
  if (owned.length === 0) return 0;
  const used = new Set<number>();
  const walk = (vertex: number, isStart: boolean): number => {
    const building = s.buildings[vertex];
    if (!isStart && building && building.owner !== player) return 0;
    let best = 0;
    for (const id of s.board.vertices[vertex]!.edges) {
      if (s.roads[id] !== player || used.has(id)) continue;
      const edge = s.board.edges[id]!;
      used.add(id);
      best = Math.max(best, 1 + walk(edge.a === vertex ? edge.b : edge.a, false));
      used.delete(id);
    }
    return best;
  };
  const starts = new Set(owned.flatMap((e) => [e.a, e.b]));
  return Math.max(...[...starts].map((v) => walk(v, true)));
}

export function harborRate(s: CoreState, player: number, resource: Resource): number {
  let rate = 4;
  for (const harbor of s.board.harbors) {
    const edge = s.board.edges[harbor.edge]!;
    if (s.buildings[edge.a]?.owner !== player && s.buildings[edge.b]?.owner !== player) continue;
    if (harbor.kind === resource) return 2;
    if (harbor.kind === 'any') rate = 3;
  }
  return rate;
}

export function visibleGlory(s: CoreState, player: number): number {
  let glory = 0;
  for (const b of s.buildings) if (b && b.owner === player) glory += b.type === 'fort' ? 2 : 1;
  if (s.roadAward === player) glory += 2;
  if (s.armyAward === player) glory += 2;
  return glory;
}

export function handCount(s: AnyState, player: number): number {
  const p = s.players[player]!;
  return p.hand ? total(p.hand) : (p as { handCount: number }).handCount;
}

export function canAfford(hand: Bag, item: keyof typeof COSTS): boolean {
  return covers(hand, COSTS[item]);
}

/** Cards of a kind that may be played right now (not bought this turn). */
export function playableCount(s: AnyState, player: number, kind: CardKind): number {
  return s.players[player]!.cards?.filter((c) => c.kind === kind && c.boughtTurn < s.turn).length ?? 0;
}

export function canPlayCard(s: AnyState, player: number, kind: CardKind): boolean {
  if (kind === 'monument' || s.current !== player || s.playedCardThisTurn || s.trade || s.freeRoads > 0) return false;
  if (s.phase !== 'preRoll' && s.phase !== 'main') return false;
  if (playableCount(s, player, kind) === 0) return false;
  if (kind === 'builder') return s.players[player]!.roadsLeft > 0 && roadSpots(s, player).length > 0;
  if (kind === 'harvest') return total(s.bank) > 0;
  return true;
}

/** Rivals the bandit may rob on a tile. */
export function victimsAt(s: AnyState, mover: number, hex: number): number[] {
  const found = new Set<number>();
  for (const v of s.board.hexes[hex]!.vertices) {
    const b = s.buildings[v];
    if (b && b.owner !== mover && handCount(s, b.owner) > 0) found.add(b.owner);
  }
  return [...found];
}

export function banditSpots(s: CoreState, mover: number): number[] {
  const all = s.board.hexes.map((h) => h.id).filter((h) => h !== s.banditHex);
  if (!s.settings.mercyBandit) return all;
  const merciful = all.filter((h) =>
    s.board.hexes[h]!.vertices.every((v) => {
      const b = s.buildings[v];
      return !b || b.owner === mover || visibleGlory(s, b.owner) > 2;
    }),
  );
  return merciful.length ? merciful : all;
}
