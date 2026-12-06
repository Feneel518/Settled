// The flat board: the island seen from straight above, with painted tiles, pieces and
// harbour ships. It shows the same things and takes the same taps as the 3D island.
import { pips } from '../../engine/board.ts';
import type { Board, GameEvent, GameView, Harbor, Hex } from '../../engine/types.ts';
import type { BoardView, Insets, Target } from '../board.ts';
import { PLAYER_COLORS } from '../theme.ts';
import { BANDIT_IMG, PIECE_IMG, SHIP_IMG, TILE_IMG } from '../sprites.ts';

/** Drawing units per tile radius. */
const U = 100;
/** How far a harbour ship floats off the coast, in tile radii past the edge. */
const PORT_OUT = 0.82;
/** A harbour ship's size, in drawing units. */
const SHIP_W = 64;
const SHIP_H = 115;
/** A tile picture, rim included, spans this much around the tile's centre. */
const TILE_W = 177;
const TILE_H = 204;
const INK = '#1c2b45';

type Attrs = Record<string, string | number>;
type Point = { x: number; y: number };

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  parent?.appendChild(node);
  return node;
}

/** A pointed-top hexagon, matching the engine's corners. */
function hexagon(radius: number, dy = 0): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 30) * Math.PI) / 180;
    return `${(Math.cos(a) * radius).toFixed(1)},${(Math.sin(a) * radius + dy).toFixed(1)}`;
  }).join(' ');
}

/** Darkens a #rrggbb colour (amount below 0) or lightens it (above 0). */
export function tone(hex: string, amount: number): string {
  const to = amount < 0 ? 0 : 255;
  const k = Math.abs(amount);
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + to * k).toString(16).padStart(2, '0')).join('');
}

function label(parent: Element, text: string, x: number, y: number, size: number, fill: string): void {
  el('text', { x, y, 'font-size': size, fill, 'text-anchor': 'middle', class: 'figure' }, parent).textContent = text;
}

function image(parent: Element, href: string, x: number, y: number, width: number, height: number, attrs: Attrs = {}): SVGImageElement {
  return el('image', { href, x, y, width, height, preserveAspectRatio: 'none', ...attrs }, parent);
}

/** The number on a tile: a white square card with the odds shown as dots. */
function token(parent: Element, n: number): SVGGElement {
  const group = el('g', { class: 'token', transform: 'translate(0 22)' }, parent);
  const hot = n === 6 || n === 8;
  const ink = hot ? '#d62a2a' : INK;
  el('rect', { x: -27, y: -25, width: 54, height: 54, rx: 11, fill: '#000000', 'fill-opacity': 0.22 }, group);
  el('rect', { x: -27, y: -29, width: 54, height: 54, rx: 11, fill: '#ffffff', stroke: '#d5dce8', 'stroke-width': 2, class: 'face' }, group);
  label(group, String(n), 0, 7, 33, ink);
  const dots = pips(n);
  for (let i = 0; i < dots; i++) el('circle', { cx: (i - (dots - 1) / 2) * 6.6, cy: 15, r: 2.5, fill: ink }, group);
  return group;
}

/** Houses and forts stand with their base just below the corner they hold. */
const VILLAGE = { w: 47, h: 58 };
const FORT = { w: 88, h: 84 };

function village(parent: Element, color: number): void {
  image(parent, PIECE_IMG[color]!.village, -VILLAGE.w / 2, -VILLAGE.h * 0.86, VILLAGE.w, VILLAGE.h);
}

function fort(parent: Element, color: number): void {
  image(parent, PIECE_IMG[color]!.fort, -FORT.w / 2, -FORT.h * 0.86, FORT.w, FORT.h);
}

function ends(board: Board, edge: number, trim: number): [Point, Point] {
  const e = board.edges[edge]!;
  const a = board.vertices[e.a]!;
  const b = board.vertices[e.b]!;
  const at = (t: number) => ({ x: (a.x + (b.x - a.x) * t) * U, y: (a.z + (b.z - a.z) * t) * U });
  return [at(trim), at(1 - trim)];
}

function line(parent: Element, [a, b]: [Point, Point], attrs: Attrs): void {
  el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, 'stroke-linecap': 'round', ...attrs }, parent);
}

/** A road is a painted plank along its edge, with a soft shadow on the sand. */
const ROAD_TRIM = 0.07;
function roadShade(parent: Element, board: Board, edge: number): void {
  line(parent, ends(board, edge, 0.1), { stroke: '#2a1400', 'stroke-opacity': 0.25, 'stroke-width': 17, transform: 'translate(1 5)' });
}
function road(parent: Element, board: Board, edge: number, color: number): void {
  const [a, b] = ends(board, edge, 0);
  const length = Math.hypot(b.x - a.x, b.y - a.y) * (1 - 2 * ROAD_TRIM);
  let angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (angle > 90) angle -= 180;
  if (angle < -90) angle += 180;
  const thick = length * 0.255;
  image(parent, PIECE_IMG[color]!.road, -length / 2, -thick / 2, length, thick, { transform: `translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${angle.toFixed(1)})` });
}

function bandit(parent: Element): void {
  el('ellipse', { cy: 28, rx: 20, ry: 6, fill: '#000000', 'fill-opacity': 0.3 }, parent);
  image(parent, BANDIT_IMG, -21, 30 - 69, 42, 69);
}

/** Where a harbour's ship floats, off the coast beside its edge. */
function mooring(board: Board, harbor: Harbor): Point {
  const edge = board.edges[harbor.edge]!;
  const home = board.hexes[edge.hexes[0]!]!;
  const [a, b] = ends(board, harbor.edge, 0);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const out = { x: mid.x - home.x * U, y: mid.y - home.z * U };
  const length = Math.hypot(out.x, out.y);
  return { x: mid.x + (out.x / length) * PORT_OUT * U, y: mid.y + (out.y / length) * PORT_OUT * U };
}

export class FlatBoard implements BoardView {
  readonly turns = false;
  private svg: SVGSVGElement;
  private world: SVGGElement;
  private layers!: Record<'sea' | 'ports' | 'tiles' | 'shades' | 'roads' | 'buildings' | 'thief' | 'marks' | 'hints' | 'fx', SVGGElement>;
  private board: Board | null = null;
  private signature = '';
  private tiles: SVGGElement[] = [];
  private pieces = new Map<string, { key: string; node: SVGGElement }>();
  private thief!: SVGGElement;
  private thiefRing!: SVGCircleElement;
  private thiefHex = -1;
  private targets: Target[] = [];
  private color = 0;
  private pick: ((target: Target, byTouch: boolean) => void) | null = null;
  private hovered = -1;
  private selected = -1;
  private ghost: SVGGElement | null = null;
  private ghostFor = '';
  private bounds = { x: -520, y: -480, w: 1040, h: 960 };
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private zoom = 1;
  private pan = { x: 0, y: 0 };
  private frame = { x: 0, y: 0, s: 1 };
  private observer: ResizeObserver;

  constructor(host: Element) {
    this.svg = el('svg', { class: 'flatboard', role: 'img', 'aria-label': 'The island board' }, host);
    this.world = el('g', { class: 'world' }, this.svg);
    this.reset();
    this.bindInput();
    this.observer = new ResizeObserver(() => this.apply(false));
    this.observer.observe(this.svg);
  }

  show(visible: boolean): void {
    this.svg.style.display = visible ? '' : 'none';
    if (visible) this.apply(false);
  }

  setSky(name: string): void {
    this.svg.dataset.sky = name;
  }

  private reset(): void {
    this.world.textContent = '';
    const layer = () => el('g', {}, this.world);
    this.layers = { sea: layer(), ports: layer(), tiles: layer(), shades: layer(), roads: layer(), buildings: layer(), thief: layer(), marks: layer(), hints: layer(), fx: layer() };
    this.layers.marks.setAttribute('class', 'marks');
    this.pieces.clear();
    this.tiles = [];
    this.thiefHex = -1;
    this.targets = [];
    this.hovered = this.selected = -1;
    this.ghost = null;
    this.ghostFor = '';
    this.thiefRing = el('circle', { r: 40, fill: 'none', stroke: '#1c2b45', 'stroke-width': 5, 'stroke-dasharray': '10 7', class: 'thief-ring' }, this.layers.thief);
    this.thief = el('g', { class: 'thief' }, this.layers.thief);
    bandit(this.thief);
    this.thiefRing.style.display = this.thief.style.display = 'none';
  }

  private setBoard(board: Board): void {
    const signature = board.hexes.map((h) => `${h.terrain}${h.number}`).join() + board.harbors.map((h) => h.edge + h.kind).join();
    this.board = board;
    if (signature === this.signature) return;
    this.signature = signature;
    this.reset();
    this.drawSea(board);
    this.drawPorts(board);
    for (const hex of board.hexes) this.tiles.push(this.drawTile(hex));
    this.measureBounds(board);
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.apply(false);
  }

  private drawSea(board: Board): void {
    // Shallows, surf and a sandy shore: each band is one flat shape however many tiles overlap.
    for (const [radius, fill, opacity] of [[150, '#7fdcf6', 0.4], [128, '#ffffff', 0.35], [112, '#f3dca2', 1], [104, '#e7c784', 1]] as const) {
      const band = el('g', { opacity }, this.layers.sea);
      for (const h of board.hexes) el('polygon', { points: hexagon(radius), fill, transform: `translate(${h.x * U} ${h.z * U})` }, band);
    }
  }

  private drawTile(hex: Hex): SVGGElement {
    const group = el('g', { class: 'tile', transform: `translate(${hex.x * U} ${hex.z * U})` }, this.layers.tiles);
    el('polygon', { points: hexagon(95, 6), fill: '#4a3510', 'fill-opacity': 0.3 }, group);
    image(group, TILE_IMG[hex.terrain], -TILE_W / 2, -TILE_H / 2, TILE_W, TILE_H);
    el('polygon', { points: hexagon(84), fill: '#ffffff', class: 'flash' }, group);
    if (hex.number !== null) token(group, hex.number);
    return group;
  }

  private drawPorts(board: Board): void {
    for (const harbor of board.harbors) {
      const at = mooring(board, harbor);
      const hull = { x: at.x, y: at.y + SHIP_H * 0.3 };
      for (const corner of ends(board, harbor.edge, 0)) {
        // A jetty of pale planks from the shore to the ship.
        const tip = { x: corner.x + (hull.x - corner.x) * 0.78, y: corner.y + (hull.y - corner.y) * 0.78 };
        line(this.layers.ports, [corner, tip], { stroke: '#8a5a2b', 'stroke-width': 12 });
        line(this.layers.ports, [corner, tip], { stroke: '#f2cf94', 'stroke-width': 8 });
        line(this.layers.ports, [corner, tip], { stroke: '#b98447', 'stroke-width': 8, 'stroke-dasharray': '1.5 8', 'stroke-linecap': 'butt' });
      }
      const label = harbor.kind === 'any' ? 'Harbour: trade any 3 for 1' : `Harbour: trade 2 ${harbor.kind} for 1`;
      image(this.layers.ports, SHIP_IMG[harbor.kind], at.x - SHIP_W / 2, at.y - SHIP_H / 2, SHIP_W, SHIP_H, { 'aria-label': label });
    }
  }

  private measureBounds(board: Board): void {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    const take = (x: number, y: number, rx: number, ry: number) => {
      left = Math.min(left, x - rx);
      right = Math.max(right, x + rx);
      top = Math.min(top, y - ry);
      bottom = Math.max(bottom, y + ry);
    };
    for (const h of board.hexes) take(h.x * U, h.z * U, 102, 118);
    for (const harbor of board.harbors) {
      const at = mooring(board, harbor);
      take(at.x, at.y, SHIP_W / 2 + 4, SHIP_H / 2 + 4);
    }
    this.bounds = { x: left, y: top, w: right - left, h: bottom - top };
  }

  sync(view: GameView, animate: boolean): void {
    this.setBoard(view.board);
    const board = view.board;
    view.roads.forEach((owner, id) => {
      const color = owner === null ? -1 : view.players[owner]!.color;
      const key = color < 0 ? '' : String(color);
      this.put(`s${id}`, key, this.layers.shades, null, animate, (g) => roadShade(g, board, id));
      this.put(`e${id}`, key, this.layers.roads, null, animate, (g) => road(g, board, id, color));
    });
    view.buildings.forEach((b, id) => {
      const color = b ? view.players[b.owner]!.color : -1;
      const v = board.vertices[id]!;
      this.put(`v${id}`, b ? color + b.type : '', this.layers.buildings, { x: v.x * U, y: v.z * U }, animate, (g) => (b!.type === 'fort' ? fort(g, color) : village(g, color)));
    });
    this.moveBandit(view.banditHex, animate);
  }

  private put(slot: string, key: string, layer: SVGGElement, at: Point | null, animate: boolean, make: (group: SVGGElement) => void): void {
    const old = this.pieces.get(slot);
    if ((old?.key ?? '') === key) return;
    old?.node.remove();
    this.pieces.delete(slot);
    if (!key) return;
    const node = el('g', at ? { transform: `translate(${at.x} ${at.y})`, 'data-slot': slot } : { 'data-slot': slot }, layer);
    make(el('g', animate ? { class: 'drop' } : {}, node));
    // Corners further down the screen overlap the ones above them.
    if (at) {
      const after = [...layer.children].find((other) => other !== node && Number((other as SVGGElement).dataset.y ?? 0) > at.y);
      node.dataset.y = String(at.y);
      if (after) layer.insertBefore(node, after);
    }
    this.pieces.set(slot, { key, node });
  }

  private moveBandit(hex: number, animate: boolean): void {
    if (!this.board || hex === this.thiefHex) return;
    const to = this.board.hexes[hex]!;
    const known = this.thiefHex >= 0;
    this.thiefHex = hex;
    const number = to.number !== null;
    this.thief.style.display = '';
    this.thief.style.transition = animate && known ? '' : 'none';
    this.thief.style.transform = `translate(${to.x * U + (number ? 44 : 0)}px, ${to.z * U + (number ? -8 : -4)}px)`;
    this.thiefRing.style.display = number ? '' : 'none';
    this.thiefRing.setAttribute('cx', String(to.x * U));
    this.thiefRing.setAttribute('cy', String(to.z * U + 24));
    this.tiles.forEach((t, i) => t.classList.toggle('robbed', i === hex));
  }

  effects(events: GameEvent[], view: GameView): void {
    for (const e of events) {
      if (e.k === 'dice') {
        const sum = e.dice[0] + e.dice[1];
        for (const hex of view.board.hexes) if (hex.number === sum && hex.id !== view.banditHex) this.flash(hex.id);
      } else if (e.k === 'win') this.confetti(PLAYER_COLORS[view.players[e.player]!.color]!.hex);
    }
  }

  private flash(hex: number): void {
    const tile = this.tiles[hex];
    if (!tile) return;
    tile.classList.remove('paid');
    void tile.getBoundingClientRect();
    tile.classList.add('paid');
    setTimeout(() => tile.classList.remove('paid'), 2200);
  }

  private confetti(color: string): void {
    const colors = [color, '#ffd21f', '#ffffff', '#2fe3d2'];
    for (let i = 0; i < 110; i++) {
      const holder = el('g', { transform: `translate(${(Math.random() - 0.5) * 1100} ${-560 - Math.random() * 200})` }, this.layers.fx);
      const bit = el('rect', { x: -8, y: -12, width: 16, height: 24, rx: 3, fill: colors[i % colors.length]!, class: 'confetti' }, holder);
      bit.style.animationDelay = `${Math.random() * 1.8}s`;
      setTimeout(() => holder.remove(), 5400);
    }
  }

  // ---- Choosing spots ------------------------------------------------------

  setTargets(targets: Target[], color: number, onPick: ((target: Target, byTouch: boolean) => void) | null): void {
    const same = color === this.color && targets.length === this.targets.length && targets.every((t, i) => t.id === this.targets[i]!.id && t.kind === this.targets[i]!.kind);
    this.pick = onPick;
    if (same) return;
    this.color = color;
    this.targets = targets;
    this.hovered = this.selected = -1;
    this.showGhost(null);
    this.layers.marks.textContent = '';
    if (!this.board) return;
    for (const target of targets) {
      const at = this.anchor(target);
      if (target.kind === 'vertex') {
        // A white spot with a gold heart: a corner where a house can go.
        const group = el('g', { class: 'mark' }, this.layers.marks);
        el('circle', { cx: at.x, cy: at.y, r: 22, fill: '#ffffff', 'fill-opacity': 0.45 }, group);
        el('circle', { cx: at.x, cy: at.y, r: 13, fill: '#ffffff', stroke: INK, 'stroke-width': 3.5 }, group);
        el('circle', { cx: at.x, cy: at.y, r: 5.5, fill: '#ffc531' }, group);
      } else if (target.kind === 'upgrade') {
        // A gold ring with a plus: a house that can become a fort.
        const group = el('g', { class: 'mark' }, this.layers.marks);
        el('circle', { cx: at.x, cy: at.y - 18, r: 40, fill: 'none', stroke: '#ffd451', 'stroke-opacity': 0.55, 'stroke-width': 16 }, group);
        el('circle', { cx: at.x, cy: at.y - 18, r: 34, fill: 'none', stroke: INK, 'stroke-width': 7 }, group);
        el('circle', { cx: at.x, cy: at.y - 18, r: 34, fill: 'none', stroke: '#ffffff', 'stroke-width': 3.5 }, group);
        el('circle', { cx: at.x + 25, cy: at.y - 43, r: 12, fill: '#ffc531', stroke: INK, 'stroke-width': 2.5 }, group);
        el('path', { d: `M${at.x + 19} ${at.y - 43}h12M${at.x + 25} ${at.y - 49}v12`, stroke: INK, 'stroke-width': 3.2, 'stroke-linecap': 'round' }, group);
      } else if (target.kind === 'edge') {
        // A white bar along an edge where a road can go.
        const group = el('g', { class: 'mark' }, this.layers.marks);
        const span = ends(this.board, target.id, 0.2);
        line(group, span, { stroke: '#ffffff', 'stroke-opacity': 0.45, 'stroke-width': 30 });
        line(group, span, { stroke: INK, 'stroke-width': 17 });
        line(group, span, { stroke: '#ffffff', 'stroke-width': 11 });
        el('circle', { cx: (span[0].x + span[1].x) / 2, cy: (span[0].y + span[1].y) / 2, r: 3.6, fill: '#ffc531' }, group);
      } else {
        // A glowing gold rim marks a tile the bandit can move to.
        const h = this.board.hexes[target.id]!;
        const group = el('g', { class: 'tile-mark', transform: `translate(${h.x * U} ${h.z * U})` }, this.layers.marks);
        el('polygon', { points: hexagon(92), fill: 'none', stroke: '#ffd451', 'stroke-opacity': 0.5, 'stroke-width': 18 }, group);
        el('polygon', { points: hexagon(90), fill: 'none', stroke: '#ffc531', 'stroke-width': 7 }, group);
        el('polygon', { points: hexagon(85), fill: 'none', stroke: '#fff6c8', 'stroke-width': 2.5 }, group);
      }
    }
  }

  select(target: Target | null): void {
    this.selected = target ? this.targets.findIndex((t) => t.id === target.id && t.kind === target.kind) : -1;
    this.showGhost(this.selected >= 0 ? this.targets[this.selected]! : null);
  }

  private showGhost(target: Target | null): void {
    const key = target ? `${target.kind}${target.id}` : '';
    if (key === this.ghostFor) return;
    this.ghostFor = key;
    this.ghost?.remove();
    this.ghost = null;
    if (!target || !this.board) return;
    const at = this.anchor(target);
    const ghost = el('g', { class: 'ghost' }, this.layers.hints);
    if (target.kind === 'edge') {
      line(ghost, ends(this.board, target.id, ROAD_TRIM), { stroke: '#ffd451', 'stroke-width': 40, class: 'halo-line' });
      road(el('g', { opacity: 0.85 }, ghost), this.board, target.id, this.color);
    } else if (target.kind === 'hex') {
      el('polygon', { points: hexagon(88, -2), transform: `translate(${this.board.hexes[target.id]!.x * U} ${this.board.hexes[target.id]!.z * U})`, fill: '#ffc531', 'fill-opacity': 0.25, stroke: '#ffffff', 'stroke-width': 8 }, ghost);
    } else {
      el('circle', { cx: at.x, cy: at.y - 14, r: 44, fill: '#ffd451', 'fill-opacity': 0.45, class: 'halo' }, ghost);
      const piece = el('g', { transform: `translate(${at.x} ${at.y})`, opacity: 0.88 }, ghost);
      (target.kind === 'upgrade' ? fort : village)(piece, this.color);
    }
    this.ghost = ghost;
  }

  setHints(vertices: number[]): void {
    for (const old of this.layers.hints.querySelectorAll('.hint')) old.remove();
    if (!this.board) return;
    vertices.forEach((id, rank) => {
      const v = this.board!.vertices[id]!;
      const holder = el('g', { class: 'hint', transform: `translate(${v.x * U} ${v.z * U}) scale(${1.35 - rank * 0.2})` }, this.layers.hints);
      el('path', { d: 'M0 -24L7 -8L24 -6L11 6L15 23L0 14L-15 23L-11 6L-24 -6L-7 -8Z', fill: '#ffd21f', stroke: '#7a4a00', 'stroke-width': 4, 'stroke-linejoin': 'round', class: 'bob' }, holder);
    });
  }

  private anchor(target: Target): Point {
    const board = this.board!;
    if (target.kind === 'hex') {
      const h = board.hexes[target.id]!;
      return { x: h.x * U, y: h.z * U };
    }
    if (target.kind === 'edge') {
      const [a, b] = ends(board, target.id, 0);
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    const v = board.vertices[target.id]!;
    return { x: v.x * U, y: v.z * U };
  }

  screenPoint(kind: 'hex' | 'vertex', id: number): Point | null {
    if (!this.board) return null;
    return this.toScreen(this.anchor({ kind, id }));
  }

  private toScreen(p: Point): Point {
    return { x: this.frame.x + p.x * this.frame.s, y: this.frame.y + p.y * this.frame.s };
  }

  private nearest(x: number, y: number): number {
    let best = -1;
    let reach = Infinity;
    this.targets.forEach((t, i) => {
      const p = this.toScreen(this.anchor(t));
      const d = Math.hypot(p.x - x, p.y - y);
      const limit = t.kind === 'hex' ? 0.92 * U * this.frame.s : Math.max(26, 0.45 * U * this.frame.s);
      if (d < limit && d < reach) {
        reach = d;
        best = i;
      }
    });
    return best;
  }

  // ---- Framing -------------------------------------------------------------

  setInsets(insets: Insets): void {
    const same = (Object.keys(insets) as (keyof Insets)[]).every((k) => Math.abs(insets[k] - this.insets[k]) < 2);
    if (same) return;
    this.insets = insets;
    this.apply(true);
  }

  turnBy(): void {}

  resetView(): void {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.apply(true);
  }

  /** Fits the island into the space the panels leave, then applies zoom and drag. */
  private apply(glide: boolean): void {
    const width = this.svg.clientWidth || window.innerWidth;
    const height = this.svg.clientHeight || window.innerHeight;
    const { top, right, bottom, left } = this.insets;
    const w = Math.max(120, width - left - right);
    const h = Math.max(120, height - top - bottom);
    const b = this.bounds;
    const s = Math.min((w - 8) / b.w, (h - 8) / b.h) * this.zoom;
    const reach = { x: (b.w * s) / 2, y: (b.h * s) / 2 };
    this.pan.x = Math.max(-reach.x, Math.min(reach.x, this.pan.x));
    this.pan.y = Math.max(-reach.y, Math.min(reach.y, this.pan.y));
    this.frame = { x: left + w / 2 + this.pan.x - (b.x + b.w / 2) * s, y: top + h / 2 + this.pan.y - (b.y + b.h / 2) * s, s };
    this.world.style.transition = glide ? '' : 'none';
    this.world.style.transform = `translate(${this.frame.x}px, ${this.frame.y}px) scale(${s})`;
  }

  private zoomAt(factor: number, x: number, y: number): void {
    const next = Math.max(0.8, Math.min(2.6, this.zoom * factor));
    const grow = next / this.zoom;
    // Keeps whatever is under the fingers where it is.
    const centre = this.toScreen({ x: this.bounds.x + this.bounds.w / 2, y: this.bounds.y + this.bounds.h / 2 });
    this.pan.x += (x - centre.x) * (1 - grow);
    this.pan.y += (y - centre.y) * (1 - grow);
    this.zoom = next;
    this.apply(false);
  }

  private bindInput(): void {
    const pointers = new Map<number, Point>();
    let travelled = 0;
    let spread = 0;
    const local = (e: PointerEvent | WheelEvent) => {
      const box = this.svg.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    this.svg.addEventListener('pointerdown', (e) => {
      this.svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      travelled = pointers.size === 1 ? 0 : 999;
      spread = 0;
    });
    this.svg.addEventListener('pointermove', (e) => {
      const now = local(e);
      const before = pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType !== 'mouse') return;
        this.hovered = this.nearest(now.x, now.y);
        this.svg.style.cursor = this.hovered >= 0 ? 'pointer' : '';
        if (this.selected < 0) this.showGhost(this.hovered >= 0 ? this.targets[this.hovered]! : null);
        return;
      }
      pointers.set(e.pointerId, now);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const apart = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (spread) this.zoomAt(apart / spread, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        spread = apart;
        return;
      }
      travelled += Math.abs(now.x - before.x) + Math.abs(now.y - before.y);
      if (travelled > 10) {
        this.pan.x += now.x - before.x;
        this.pan.y += now.y - before.y;
        this.apply(false);
      }
    });
    const release = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      spread = 0;
      if (e.type !== 'pointerup' || travelled > 10 || pointers.size) return;
      const p = local(e);
      const index = this.nearest(p.x, p.y);
      if (index >= 0) this.pick?.(this.targets[index]!, e.pointerType !== 'mouse');
    };
    this.svg.addEventListener('pointerup', release);
    this.svg.addEventListener('pointercancel', release);
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      this.zoomAt(Math.exp(-e.deltaY * 0.0012), p.x, p.y);
    }, { passive: false });
    this.svg.addEventListener('dblclick', () => {
      if (!this.targets.length) this.resetView();
    });
  }

  dispose(): void {
    this.observer.disconnect();
    this.svg.remove();
  }
}
