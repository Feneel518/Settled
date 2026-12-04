import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decide } from '../src/bot/bot.ts';
import { bag, total } from '../src/engine/bag.ts';
import { apply, createGame, eventsFor, totalGlory, viewFor, type Seat } from '../src/engine/game.ts';
import { longestRoad, roadSpots, villageSpots } from '../src/engine/queries.ts';
import { seeded } from '../src/engine/rng.ts';
import { BANK_SIZE, RESOURCES, type Action, type BotLevel, type GameState, type Settings } from '../src/engine/types.ts';

const seats = (n: number, level: BotLevel = 'medium'): Seat[] =>
  Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: i, bot: level }));

function must(s: GameState, p: number, a: Action): GameState {
  const result = apply(s, p, a);
  assert.ok(result.ok, result.ok ? '' : `${a.type}: ${result.error}`);
  return result.state;
}

function refuses(s: GameState, p: number, a: Action, message?: RegExp): void {
  const result = apply(s, p, a);
  assert.equal(result.ok, false, `${a?.type} should be refused`);
  if (!result.ok && message) assert.match(result.error, message);
}

function nextBotAction(s: GameState, random: () => number): { p: number; a: Action } {
  for (let i = 0; i < s.players.length; i++) {
    const p = (s.current + 1 + i) % s.players.length;
    const a = decide(viewFor(s, p), p, s.players[p]!.bot!, random);
    if (a) return { p, a };
  }
  throw new Error(`Nobody can act in phase ${s.phase}`);
}

function setUp(s: GameState, random = seeded(1)): GameState {
  while (s.phase === 'setupVillage' || s.phase === 'setupRoad') {
    const { p, a } = nextBotAction(s, random);
    s = must(s, p, a);
  }
  return s;
}

function invariants(s: GameState): void {
  for (const r of RESOURCES) {
    const held = s.players.reduce((sum, p) => sum + p.hand[r], 0);
    assert.equal(held + s.bank[r], BANK_SIZE, `${r} must be conserved`);
    assert.ok(s.bank[r] >= 0);
    for (const p of s.players) assert.ok(p.hand[r] >= 0);
  }
  s.players.forEach((p, i) => {
    const mine = s.buildings.filter((b) => b?.owner === i);
    assert.equal(mine.filter((b) => b!.type === 'village').length, 5 - p.villagesLeft);
    assert.equal(mine.filter((b) => b!.type === 'fort').length, 4 - p.fortsLeft);
    assert.equal(s.roads.filter((o) => o === i).length, 15 - p.roadsLeft);
    assert.ok(p.roadsLeft >= 0 && p.villagesLeft >= 0 && p.fortsLeft >= 0);
  });
  s.buildings.forEach((b, v) => {
    if (b) for (const n of s.board.vertices[v]!.neighbors) assert.equal(s.buildings[n], null, 'distance rule');
  });
  const cards = s.players.reduce((sum, p) => sum + p.cards.length, 0);
  assert.ok(cards + s.deck.length <= 25);
}

describe('board', () => {
  it('has the expected shape and fair numbers for many seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const { board } = createGame(seats(4), {}, seed);
      assert.equal(board.hexes.length, 19);
      assert.equal(board.vertices.length, 54);
      assert.equal(board.edges.length, 72);
      assert.equal(board.harbors.length, 9);
      assert.equal(board.vertices.filter((v) => v.harbor !== null).length, 18, 'harbours never share a corner');
      for (const h of board.hexes) {
        for (const o of board.hexes) {
          const near = Math.hypot(h.x - o.x, h.z - o.z) < 1.8 && h !== o;
          if (near && (h.number === 6 || h.number === 8)) assert.ok(o.number !== 6 && o.number !== 8);
        }
      }
    }
  });
});

describe('rules', () => {
  it('runs setup in snake order and pays for the second village', () => {
    let s = createGame(seats(3), {}, 5);
    const order: number[] = [];
    const random = seeded(2);
    while (s.phase === 'setupVillage' || s.phase === 'setupRoad') {
      if (s.phase === 'setupVillage') order.push(s.current);
      const { p, a } = nextBotAction(s, random);
      s = must(s, p, a);
    }
    assert.deepEqual(order, [0, 1, 2, 2, 1, 0]);
    assert.equal(s.phase, 'preRoll');
    assert.ok(s.players.every((p) => total(p.hand) >= 1 && total(p.hand) <= 3));
    invariants(s);
  });

  it('refuses villages next to each other, wrong turns and malformed input', () => {
    let s = createGame(seats(2), {}, 9);
    refuses(s, 1, { type: 'placeVillage', vertex: 0 }, /turn/);
    s = must(s, 0, { type: 'placeVillage', vertex: 0 });
    s = must(s, 0, { type: 'placeRoad', edge: s.board.vertices[0]!.edges[0]! });
    refuses(s, 1, { type: 'placeVillage', vertex: s.board.vertices[0]!.neighbors[0]! }, /space/);
    refuses(s, 1, { type: 'placeVillage', vertex: 999 });
    refuses(s, 1, { type: 'placeVillage', vertex: 'a' as unknown as number });
    refuses(s, 9, { type: 'roll' });
    refuses(s, 1, { type: 'nonsense' } as unknown as Action);
    refuses(s, 1, null as unknown as Action);
  });

  it('never changes the state passed in', () => {
    const s = createGame(seats(2), {}, 3);
    const before = JSON.stringify(s);
    must(s, 0, { type: 'placeVillage', vertex: 10 });
    assert.equal(JSON.stringify(s), before);
  });

  it('rejects bad trades and completes good ones', () => {
    let s = setUp(createGame(seats(2), {}, 11));
    s.phase = 'main';
    for (const p of s.players) for (const r of RESOURCES) { s.bank[r] += p.hand[r]; p.hand[r] = 0; }
    s.players[0]!.hand = bag({ wood: 5 }); s.bank.wood -= 5;
    s.players[1]!.hand = bag({ ore: 1 }); s.bank.ore -= 1;
    refuses(s, 0, { type: 'offerTrade', give: bag({ wood: 1 }), want: bag({}) });
    refuses(s, 0, { type: 'offerTrade', give: bag({ wood: 1 }), want: bag({ wood: 1 }) });
    refuses(s, 0, { type: 'offerTrade', give: bag({ wood: -1 }), want: bag({ ore: 1 }) });
    refuses(s, 0, { type: 'offerTrade', give: bag({ brick: 1 }), want: bag({ ore: 1 }) });
    refuses(s, 0, { type: 'bankTrade', give: 'wood', get: 'ore', count: -1 });
    refuses(s, 0, { type: 'bankTrade', give: 'wood', get: 'ore', count: 0.5 });
    s = must(s, 0, { type: 'offerTrade', give: bag({ wood: 1 }), want: bag({ ore: 1 }) });
    refuses(s, 0, { type: 'confirmTrade', partner: 1 }, /agreed/);
    s = must(s, 1, { type: 'replyTrade', reply: { give: bag({ wood: 2 }), want: bag({ ore: 1 }) } });
    s = must(s, 0, { type: 'confirmTrade', partner: 1 });
    assert.equal(s.players[0]!.hand.wood, 3);
    assert.equal(s.players[0]!.hand.ore, 1);
    assert.equal(s.players[1]!.hand.wood, 2);
    invariants(s);
  });

  it('makes big hands discard half on a seven', () => {
    const base = setUp(createGame(seats(2), {}, 21));
    for (const r of RESOURCES) { base.bank[r] += base.players[1]!.hand[r]; base.players[1]!.hand[r] = 0; }
    base.players[1]!.hand = bag({ wheat: 9 });
    base.bank.wheat -= 9;
    let s: GameState | null = null;
    for (let seed = 0; seed < 500 && !s; seed++) {
      const r = apply(base, 0, { type: 'roll' }, seeded(seed));
      if (r.ok && r.state.dice![0] + r.state.dice![1] === 7) s = r.state;
    }
    assert.ok(s);
    assert.equal(s.phase, 'discard');
    assert.equal(s.pendingDiscards[1], 4);
    refuses(s, 1, { type: 'discard', cards: bag({ wheat: 3 }) });
    s = must(s, 1, { type: 'discard', cards: bag({ wheat: 4 }) });
    assert.equal(s.phase, 'bandit');
  });

  it('measures the longest road and lets rival villages cut it', () => {
    const s = createGame(seats(2), {}, 4);
    const ring = s.board.hexes[9]!;
    for (const e of ring.edges) s.roads[e] = 0;
    assert.equal(longestRoad(s, 0), 6);
    s.buildings[ring.vertices[0]!] = { owner: 1, type: 'village' };
    assert.equal(longestRoad(s, 0), 6, 'one cut in a loop leaves a full path');
    s.buildings[ring.vertices[3]!] = { owner: 1, type: 'village' };
    assert.equal(longestRoad(s, 0), 3);
  });

  it('keeps hidden information out of views and events', () => {
    const s = setUp(createGame(seats(3), {}, 8));
    s.players[1]!.cards.push({ kind: 'monument', boughtTurn: 0 });
    const view = viewFor(s, 0);
    assert.equal(view.players[1]!.hand, null);
    assert.equal(view.players[1]!.cards, null);
    assert.ok(view.players[0]!.hand);
    assert.ok(!('deck' in view) && !('rng' in view) && !('diceBag' in view));
    assert.equal(view.players[1]!.glory, totalGlory(s, 1) - 1);
    const events = eventsFor([{ k: 'steal', from: 1, to: 2, resource: 'ore' }, { k: 'buyCard', player: 1, card: 'monument' }], 0);
    assert.deepEqual(events, [{ k: 'steal', from: 1, to: 2, resource: null }, { k: 'buyCard', player: 1, card: null }]);
  });

  it('only offers legal spots', () => {
    const s = setUp(createGame(seats(4), {}, 31));
    for (let p = 0; p < 4; p++) {
      for (const e of roadSpots(s, p)) assert.equal(s.roads[e], null);
      for (const v of villageSpots(s, p)) assert.equal(s.buildings[v], null);
    }
  });
});

describe('full games', () => {
  const run = (seed: number, players: number, settings: Partial<Settings>, levels: BotLevel[]) => {
    const list = seats(players).map((seat, i) => ({ ...seat, bot: levels[i % levels.length]! }));
    let s = createGame(list, settings, seed);
    const random = seeded(seed + 77);
    let steps = 0;
    while (s.phase !== 'ended') {
      const { p, a } = nextBotAction(s, random);
      const result = apply(s, p, a);
      assert.ok(result.ok, `seed ${seed} step ${steps} ${a.type}: ${result.ok ? '' : result.error}`);
      s = result.state;
      if (steps % 7 === 0) invariants(s);
      assert.ok(++steps < 6000, `seed ${seed} did not finish (turn ${s.turn})`);
    }
    invariants(s);
    assert.ok(totalGlory(s, s.winner!) >= s.settings.targetGlory);
    return s;
  };

  it('finishes hundreds of bot games without an illegal move', () => {
    let turns = 0;
    const games = 400;
    for (let seed = 0; seed < games; seed++) {
      turns += run(seed, 2 + (seed % 3), {
        targetGlory: [8, 10, 12][seed % 3]!, balancedDice: seed % 2 === 0, mercyBandit: seed % 5 === 0,
      }, ['easy', 'medium', 'hard']).turn;
    }
    console.log(`average turns per game: ${Math.round(turns / games)}`);
  });

  it('rewards stronger bots', () => {
    const wins = { easy: 0, hard: 0 };
    for (let seed = 0; seed < 200; seed++) {
      const levels: BotLevel[] = seed % 2 ? ['easy', 'hard', 'easy', 'hard'] : ['hard', 'easy', 'hard', 'easy'];
      const s = run(seed + 5000, 4, {}, levels);
      wins[s.players[s.winner!]!.bot as 'easy' | 'hard']++;
    }
    console.log(`hard vs easy wins: ${wins.hard} to ${wins.easy}`);
    assert.ok(wins.hard > wins.easy * 1.5);
  });
});
