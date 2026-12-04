import { shuffle, type Random } from './rng.ts';
import { RESOURCES, type Board, type Edge, type Harbor, type Hex, type Terrain, type Vertex } from './types.ts';

const SQRT3 = Math.sqrt(3);
const TERRAINS: Terrain[] = [
  ...Array<Terrain>(4).fill('forest'),
  ...Array<Terrain>(4).fill('pasture'),
  ...Array<Terrain>(4).fill('fields'),
  ...Array<Terrain>(3).fill('clay'),
  ...Array<Terrain>(3).fill('mountain'),
  'desert',
];
const NUMBERS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
const HARBOR_SLOTS = [0, 3, 7, 10, 13, 17, 20, 23, 27];

/** Ways (out of 36) to roll a number with two dice. */
export function pips(n: number | null): number {
  return n === null ? 0 : 6 - Math.abs(7 - n);
}

function geometry(): Board {
  const hexes: Hex[] = [];
  const vertices: Vertex[] = [];
  const edges: Edge[] = [];
  const vertexAt = new Map<string, number>();
  const edgeAt = new Map<string, number>();

  for (let r = -2; r <= 2; r++) {
    for (let q = -2; q <= 2; q++) {
      if (Math.abs(q + r) > 2) continue;
      const hex: Hex = { id: hexes.length, q, r, x: SQRT3 * (q + r / 2), z: 1.5 * r, terrain: 'desert', number: null, vertices: [], edges: [] };
      for (let i = 0; i < 6; i++) {
        const angle = ((60 * i - 30) * Math.PI) / 180;
        const x = hex.x + Math.cos(angle);
        const z = hex.z + Math.sin(angle);
        const key = `${Math.round(x * 100)},${Math.round(z * 100)}`;
        let id = vertexAt.get(key);
        if (id === undefined) {
          id = vertices.length;
          vertexAt.set(key, id);
          vertices.push({ id, x, z, hexes: [], edges: [], neighbors: [], harbor: null });
        }
        hex.vertices.push(id);
        vertices[id]!.hexes.push(hex.id);
      }
      for (let i = 0; i < 6; i++) {
        const a = hex.vertices[i]!;
        const b = hex.vertices[(i + 1) % 6]!;
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        let id = edgeAt.get(key);
        if (id === undefined) {
          id = edges.length;
          edgeAt.set(key, id);
          edges.push({ id, a, b, hexes: [] });
          vertices[a]!.edges.push(id);
          vertices[b]!.edges.push(id);
          vertices[a]!.neighbors.push(b);
          vertices[b]!.neighbors.push(a);
        }
        hex.edges.push(id);
        edges[id]!.hexes.push(hex.id);
      }
      hexes.push(hex);
    }
  }
  return { hexes, vertices, edges, harbors: [] };
}

function adjacent(a: Hex, b: Hex): boolean {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2 === 1;
}

function numbersAreFair(hexes: Hex[]): boolean {
  const red = (n: number | null) => n === 6 || n === 8;
  for (const a of hexes) {
    for (const b of hexes) {
      if (a.id >= b.id || !adjacent(a, b)) continue;
      if (red(a.number) && red(b.number)) return false;
      if (a.number !== null && a.number === b.number) return false;
    }
  }
  return true;
}

function terrainIsMixed(board: Board): boolean {
  // No corner where all three touching tiles share a terrain.
  return board.vertices.every((v) => v.hexes.length < 3 || new Set(v.hexes.map((h) => board.hexes[h]!.terrain)).size > 1);
}

export function createBoard(random: Random): Board {
  const board = geometry();
  do {
    const terrains = shuffle([...TERRAINS], random);
    board.hexes.forEach((h, i) => (h.terrain = terrains[i]!));
  } while (!terrainIsMixed(board));

  do {
    const numbers = shuffle([...NUMBERS], random);
    for (const h of board.hexes) h.number = h.terrain === 'desert' ? null : numbers.pop()!;
  } while (!numbersAreFair(board.hexes));

  const midAngle = (e: Edge) => {
    const a = board.vertices[e.a]!;
    const b = board.vertices[e.b]!;
    return Math.atan2((a.z + b.z) / 2, (a.x + b.x) / 2);
  };
  const coast = board.edges.filter((e) => e.hexes.length === 1).sort((a, b) => midAngle(a) - midAngle(b));
  const offset = Math.floor(random() * coast.length);
  const kinds = shuffle<Harbor['kind']>(['any', 'any', 'any', 'any', ...RESOURCES], random);
  board.harbors = HARBOR_SLOTS.map((slot, id) => ({ id, edge: coast[(slot + offset) % coast.length]!.id, kind: kinds[id]! }));
  for (const harbor of board.harbors) {
    const edge = board.edges[harbor.edge]!;
    board.vertices[edge.a]!.harbor = harbor.id;
    board.vertices[edge.b]!.harbor = harbor.id;
  }
  return board;
}

// ---- On the wire ------------------------------------------------------------

/** Everything that differs between two boards. The shape of the island never does. */
export interface PackedBoard {
  /** One letter per tile. */
  t: string;
  /** Number per tile; 0 on the desert. */
  n: number[];
  /** Harbours as [edge, kind]. */
  h: [number, Harbor['kind']][];
}

const LETTERS: Record<Terrain, string> = { forest: 'F', clay: 'C', pasture: 'P', fields: 'G', mountain: 'M', desert: 'D' };
const TERRAIN_OF = Object.fromEntries(Object.entries(LETTERS).map(([terrain, letter]) => [letter, terrain])) as Record<string, Terrain>;

export function packBoard(board: Board): PackedBoard {
  return {
    t: board.hexes.map((h) => LETTERS[h.terrain]).join(''),
    n: board.hexes.map((h) => h.number ?? 0),
    h: board.harbors.map((h) => [h.edge, h.kind]),
  };
}

export function unpackBoard(packed: PackedBoard): Board {
  const board = geometry();
  board.hexes.forEach((hex, i) => {
    hex.terrain = TERRAIN_OF[packed.t[i]!]!;
    hex.number = packed.n[i] || null;
  });
  board.harbors = packed.h.map(([edge, kind], id) => ({ id, edge, kind }));
  for (const harbor of board.harbors) {
    const edge = board.edges[harbor.edge]!;
    board.vertices[edge.a]!.harbor = harbor.id;
    board.vertices[edge.b]!.harbor = harbor.id;
  }
  return board;
}
