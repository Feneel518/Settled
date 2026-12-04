// The island: tiles, landscapes, number seals and harbours. The 3D art is all procedural.
import * as THREE from 'three';
import { pips } from '../../engine/board.ts';
import { seeded, type Random } from '../../engine/rng.ts';
import type { Board, Harbor, Hex } from '../../engine/types.ts';
import { ICON_BOX, ICONS, RESOURCE_INFO, TERRAIN_COLOR } from '../theme.ts';
import { Kit, shade, solidMaterial } from './kit.ts';

export const TOP = 0.34;
export const TOKEN_Y = TOP + 0.13;
const SAND = '#ffe08a';

type Spot = { x: number; z: number };

/** Points scattered in the ring between the number seal and the tile edge. */
function scatter(random: Random, count: number, gap: number, inner = 0.42, outer = 0.72, taken: Spot[] = []): Spot[] {
  const spots: Spot[] = [];
  for (let tries = 0; spots.length < count && tries < count * 40; tries++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(inner * inner + random() * (outer * outer - inner * inner));
    const s = { x: Math.cos(a) * r, z: Math.sin(a) * r };
    if ([...spots, ...taken].every((o) => Math.hypot(o.x - s.x, o.z - s.z) >= gap)) spots.push(s);
  }
  return spots;
}

function grid(random: Random, step: number, inner = 0.42, outer = 0.74, taken: Spot[] = []): Spot[] {
  const spots: Spot[] = [];
  for (let x = -outer; x <= outer; x += step) {
    for (let z = -outer; z <= outer; z += step) {
      const s = { x: x + (random() - 0.5) * step * 0.3, z: z + (random() - 0.5) * step * 0.3 };
      const r = Math.hypot(s.x, s.z);
      if (r < inner || r > outer) continue;
      if (taken.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 0.2)) continue;
      spots.push(s);
    }
  }
  return spots;
}

function tree(kit: Kit, x: number, z: number, scale: number, random: Random): void {
  const at = (y: number) => ({ x, y: TOP + y * scale, z, sx: scale, sy: scale, sz: scale, ry: random() * 6 });
  kit.post(0.016, 0.024, 0.08, 5, '#9a5a24', at(0));
  if (random() < 0.6) {
    const leaf = random() < 0.5 ? '#0d8f38' : '#17a840';
    kit.cone(0.105, 0.17, 6, leaf, { ...at(0.05), sway: 0.012 });
    kit.cone(0.08, 0.15, 6, shade(leaf, 0.12), { ...at(0.13), sway: 0.02 });
    kit.cone(0.052, 0.12, 6, shade(leaf, 0.24), { ...at(0.21), sway: 0.028 });
  } else {
    const leaf = random() < 0.22 ? '#ffa317' : '#3fcc32';
    kit.rock(0.105, leaf, { ...at(0.17), sway: 0.016 });
    kit.rock(0.066, shade(leaf, 0.18), { ...at(0.26), x: x + 0.035 * scale, sway: 0.022 });
  }
}

function sheepAt(kit: Kit, x: number, z: number, ry: number, k = 1): void {
  const local = (dx: number, dy: number, dz: number) => ({
    x: x + (dx * Math.cos(ry) + dz * Math.sin(ry)) * k, y: TOP + dy * k, z: z + (-dx * Math.sin(ry) + dz * Math.cos(ry)) * k, ry, sx: k, sy: k, sz: k,
  });
  const wool = '#ffffff';
  kit.rock(0.072, wool, local(0, 0.1, 0));
  kit.rock(0.056, wool, local(-0.055, 0.108, 0.016));
  kit.rock(0.056, wool, local(0.045, 0.116, -0.016));
  kit.rock(0.044, '#fff6e6', local(-0.012, 0.15, 0));
  kit.box(0.05, 0.056, 0.05, '#4a3124', local(0.108, 0.124, 0));
  kit.rock(0.026, wool, local(0.098, 0.166, 0));
  for (const side of [-0.036, 0.036]) kit.box(0.018, 0.014, 0.034, '#4a3124', local(0.1, 0.14, side));
  for (const fx of [-0.045, 0.04]) for (const side of [-0.03, 0.03]) kit.box(0.018, 0.062, 0.018, '#4a3124', local(fx, 0.03, side));
}

function camel(kit: Kit, x: number, z: number): void {
  const tan = '#e0933a';
  kit.box(0.19, 0.085, 0.085, tan, { x, y: TOP + 0.16, z });
  kit.rock(0.058, shade(tan, -0.1), { x: x - 0.015, y: TOP + 0.215, z, sy: 0.9 });
  kit.box(0.036, 0.14, 0.04, tan, { x: x + 0.11, y: TOP + 0.225, z, rz: -0.4 });
  kit.box(0.082, 0.045, 0.047, tan, { x: x + 0.155, y: TOP + 0.298, z });
  for (const dx of [-0.07, 0.07]) for (const dz of [-0.028, 0.028]) kit.box(0.021, 0.125, 0.021, shade(tan, -0.22), { x: x + dx, y: TOP + 0.062, z: z + dz });
  kit.box(0.09, 0.012, 0.095, '#ff2f55', { x: x - 0.045, y: TOP + 0.207, z });
}

function peak(kit: Kit, x: number, z: number, radius: number, height: number, random: Random): void {
  const turn = random() * 6;
  const stone = random() < 0.5 ? '#6f7fd0' : '#8b93dd';
  kit.cone(radius, height, 6, stone, { x, y: TOP - 0.01, z, ry: turn });
  kit.cone(radius * 0.72, height * 0.62, 5, shade(stone, -0.16), { x: x + radius * 0.4, y: TOP - 0.01, z: z + radius * 0.2, ry: turn + 1 });
  if (height > 0.42) kit.cone(radius * 0.37, height * 0.36, 6, '#ffffff', { x, y: TOP - 0.01 + height * 0.652, z, ry: turn });
}

const LANDSCAPES: Record<Hex['terrain'], (kit: Kit, random: Random) => void> = {
  forest(kit, random) {
    for (const s of scatter(random, 20, 0.14, 0.4, 0.75)) tree(kit, s.x, s.z, (s.z > 0.2 ? 0.68 : 0.98) + random() * 0.25, random);
  },
  fields(kit, random) {
    const hay = { x: -0.36, z: -0.45 };
    kit.post(0.095, 0.11, 0.09, 8, '#f09d12', { x: hay.x, y: TOP, z: hay.z });
    kit.cone(0.12, 0.13, 8, '#ffbe1c', { x: hay.x, y: TOP + 0.09, z: hay.z });
    const crow = { x: 0.45, z: -0.38 };
    kit.box(0.018, 0.22, 0.018, '#8a4f20', { x: crow.x, y: TOP + 0.11, z: crow.z });
    kit.box(0.15, 0.05, 0.025, '#ff3355', { x: crow.x, y: TOP + 0.16, z: crow.z });
    kit.rock(0.032, '#f0d9a8', { x: crow.x, y: TOP + 0.235, z: crow.z });
    kit.cone(0.052, 0.045, 7, '#a8601c', { x: crow.x, y: TOP + 0.252, z: crow.z });
    for (const s of grid(random, 0.082, 0.4, 0.76, [hay, crow])) {
      const gold = random() < 0.5 ? '#ffe94a' : '#ffb800';
      kit.cone(0.021, 0.1 + random() * 0.045, 4, gold, { x: s.x, y: TOP, z: s.z, sway: 0.028 });
    }
    for (let z = -0.6; z <= 0.6; z += 0.164) {
      const half = Math.sqrt(0.7 * 0.7 - z * z);
      if (Math.abs(z) > 0.4) kit.box(half * 2, 0.008, 0.035, '#e89400', { y: TOP + 0.003, z });
    }
  },
  pasture(kit, random) {
    const flock = [{ x: -0.42, z: -0.4 }, { x: 0.3, z: -0.54 }, { x: 0.55, z: 0.12 }, { x: -0.54, z: 0.2 }, { x: 0.18, z: 0.55 }];
    flock.forEach((spot, i) => sheepAt(kit, spot.x, spot.z, random() * 6.3, i < 3 ? 1.08 : 0.95));
    for (let i = 0; i < 5; i++) {
      const x = -0.4 + i * 0.1;
      kit.box(0.02, 0.085, 0.02, '#c9772c', { x, y: TOP + 0.04, z: 0.53 });
      if (i < 4) for (const y of [0.045, 0.072]) kit.box(0.1, 0.012, 0.012, '#e8973f', { x: x + 0.05, y: TOP + y, z: 0.53 });
    }
    for (const s of scatter(random, 22, 0.1, 0.38, 0.76, flock)) {
      if (random() < 0.62) kit.cone(0.025, 0.05, 4, random() < 0.5 ? '#4fc41c' : '#6fd92a', { x: s.x, y: TOP, z: s.z, ry: random() * 6, sway: 0.016 });
      else kit.rock(0.017, ['#ffffff', '#ff6fb5', '#ffe83a'][Math.floor(random() * 3)]!, { x: s.x, y: TOP + 0.012, z: s.z });
    }
  },
  clay(kit, random) {
    const mounds: [number, number, number][] = [[-0.34, -0.45, 1], [0.2, -0.55, 0.78], [-0.56, 0.12, 0.6]];
    for (const [x, z, k] of mounds) {
      const turn = random() * 6;
      kit.post(0.2 * k, 0.25 * k, 0.07 * k, 8, '#dd4416', { x, y: TOP, z, ry: turn });
      kit.post(0.13 * k, 0.17 * k, 0.07 * k, 7, '#f85a20', { x: x + 0.01, y: TOP + 0.07 * k, z, ry: turn + 0.6 });
      kit.post(0.06 * k, 0.1 * k, 0.065 * k, 6, '#ff8238', { x, y: TOP + 0.14 * k, z: z + 0.01, ry: turn + 1.3 });
    }
    const kiln = { x: 0.52, z: -0.2 };
    kit.post(0.1, 0.12, 0.1, 8, '#c23a18', { x: kiln.x, y: TOP, z: kiln.z });
    kit.post(0.04, 0.062, 0.26, 7, '#e04c22', { x: kiln.x, y: TOP + 0.09, z: kiln.z });
    kit.post(0.05, 0.05, 0.03, 7, '#6a2410', { x: kiln.x, y: TOP + 0.35, z: kiln.z });
    for (const [bx, bz] of [[0.22, 0.52], [-0.28, 0.55], [0.5, 0.28]] as const) {
      for (let layer = 0; layer < 3; layer++) {
        for (let i = 0; i < 3 - layer; i++) {
          kit.box(0.062, 0.036, 0.046, (i + layer) % 2 ? '#ff5a24' : '#e53c12', { x: bx + (i - (2 - layer) / 2) * 0.067, y: TOP + 0.019 + layer * 0.038, z: bz });
        }
      }
    }
    for (const s of scatter(random, 9, 0.12)) kit.rock(0.022 + random() * 0.02, '#e2551f', { x: s.x, y: TOP + 0.008, z: s.z });
  },
  mountain(kit, random) {
    peak(kit, -0.08, -0.5, 0.25, 0.66, random);
    peak(kit, -0.48, -0.22, 0.21, 0.46, random);
    peak(kit, 0.42, -0.34, 0.2, 0.52, random);
    peak(kit, -0.56, 0.24, 0.14, 0.24, random);
    const mine = { x: 0.52, z: 0.22 };
    kit.rock(0.15, '#5d6ab8', { x: mine.x, y: TOP + 0.02, z: mine.z - 0.05, sy: 0.85 });
    kit.box(0.1, 0.1, 0.04, '#241a18', { x: mine.x, y: TOP + 0.05, z: mine.z + 0.075 });
    for (const dx of [-0.058, 0.058]) kit.box(0.022, 0.12, 0.05, '#c87a30', { x: mine.x + dx, y: TOP + 0.06, z: mine.z + 0.08 });
    kit.box(0.15, 0.025, 0.055, '#c87a30', { x: mine.x, y: TOP + 0.125, z: mine.z + 0.08 });
    for (const s of scatter(random, 8, 0.14, 0.45, 0.72)) {
      if (s.z > 0.2) kit.rock(0.028 + random() * 0.025, random() < 0.5 ? '#c25cff' : '#c3ccff', { x: s.x, y: TOP + 0.012, z: s.z, ry: random() * 6 });
    }
  },
  desert(kit, random) {
    for (const s of scatter(random, 5, 0.3, 0.3, 0.65)) kit.add(new THREE.SphereGeometry(0.19, 9, 5), '#ffd566', { x: s.x, y: TOP - 0.02, z: s.z, sy: 0.28, sz: 0.7, ry: 0.4 });
    camel(kit, 0.05, -0.28);
    for (const [x, z, k] of [[-0.46, -0.25, 1], [0.5, 0.18, 0.8], [-0.3, 0.46, 0.65]] as const) {
      kit.post(0.03 * k, 0.034 * k, 0.24 * k, 7, '#22ad4e', { x, y: TOP, z });
      kit.box(0.09 * k, 0.026 * k, 0.026 * k, '#22ad4e', { x: x + 0.045 * k, y: TOP + 0.1 * k, z });
      kit.post(0.018 * k, 0.018 * k, 0.09 * k, 6, '#38c862', { x: x + 0.085 * k, y: TOP + 0.1 * k, z });
      kit.box(0.07 * k, 0.026 * k, 0.026 * k, '#22ad4e', { x: x - 0.036 * k, y: TOP + 0.15 * k, z });
      kit.post(0.016 * k, 0.016 * k, 0.065 * k, 6, '#38c862', { x: x - 0.065 * k, y: TOP + 0.15 * k, z });
    }
    kit.cone(0.14, 0.15, 4, '#ff3b6b', { x: 0.3, y: TOP, z: 0.5, ry: 0.5 });
    kit.cone(0.03, 0.04, 4, '#ffe45c', { x: 0.3, y: TOP + 0.14, z: 0.5, ry: 0.5 });
  },
};

export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function sealTexture(n: number): THREE.CanvasTexture {
  return canvasTexture(256, 256, (c) => {
    const glow = c.createRadialGradient(108, 96, 20, 128, 128, 128);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(1, '#fff0bf');
    c.fillStyle = glow;
    c.beginPath();
    c.arc(128, 128, 127, 0, Math.PI * 2);
    c.fill();
    const hot = n === 6 || n === 8;
    c.strokeStyle = hot ? '#f0143c' : '#ffae00';
    c.lineWidth = 13;
    c.beginPath();
    c.arc(128, 128, 112, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = hot ? '#f0143c' : '#12305c';
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.font = "700 126px 'Fredoka', system-ui, sans-serif";
    c.fillText(String(n), 128, 156);
    const dots = pips(n);
    for (let i = 0; i < dots; i++) {
      c.beginPath();
      c.arc(128 + (i - (dots - 1) / 2) * 25, 196, 9.5, 0, Math.PI * 2);
      c.fill();
    }
  });
}

export function drawIcon(c: CanvasRenderingContext2D, kind: keyof typeof ICONS, x: number, y: number, size: number): void {
  c.save();
  c.translate(x, y);
  c.scale(size / ICON_BOX, size / ICON_BOX);
  c.lineCap = c.lineJoin = 'round';
  for (const shape of ICONS[kind]) {
    const path = new Path2D(shape.d);
    if (shape.stroke) {
      c.strokeStyle = shape.stroke;
      c.lineWidth = shape.width ?? 2.5;
      c.stroke(path);
    }
    if (shape.fill !== 'none') {
      c.fillStyle = shape.fill;
      c.fill(path);
    }
  }
  c.restore();
}

function harborSign(kind: Harbor['kind']): THREE.CanvasTexture {
  return canvasTexture(256, 128, (c) => {
    c.fillStyle = '#ffffff';
    c.strokeStyle = kind === 'any' ? '#ff9d00' : RESOURCE_INFO[kind].color;
    c.lineWidth = 11;
    c.beginPath();
    c.roundRect(6, 14, 244, 100, 50);
    c.fill();
    c.stroke();
    c.font = "800 50px 'Nunito', system-ui, sans-serif";
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.fillStyle = '#12305c';
    if (kind === 'any') {
      c.fillText('Any 3:1', 128, 68);
    } else {
      c.fillStyle = RESOURCE_INFO[kind].color;
      c.beginPath();
      c.arc(72, 64, 40, 0, Math.PI * 2);
      c.fill();
      drawIcon(c, kind, 44, 36, 56);
      c.fillStyle = '#12305c';
      c.fillText('2:1', 170, 68);
    }
  });
}

export interface Island {
  group: THREE.Group;
  seals: THREE.Object3D[];
  boats: THREE.Object3D[];
  chimneys: THREE.Vector3[];
  dispose(): void;
}

export function buildIsland(board: Board, seed: number): Island {
  const group = new THREE.Group();
  const seals: THREE.Object3D[] = [];
  const boats: THREE.Object3D[] = [];
  const chimneys: THREE.Vector3[] = [];
  const land = new Kit();
  const material = solidMaterial();

  for (const hex of board.hexes) {
    const random = seeded(seed + hex.id * 977 + 13);
    const base = TERRAIN_COLOR[hex.terrain];
    land.post(1.1, 1.2, 0.34, 6, SAND, { x: hex.x, y: -0.22, z: hex.z });
    land.post(0.962, 0.985, 0.18, 6, shade(base, -0.24), { x: hex.x, y: 0.12, z: hex.z });
    land.post(0.915, 0.962, 0.04, 6, base, { x: hex.x, y: TOP - 0.04, z: hex.z });
    const decor = new Kit();
    LANDSCAPES[hex.terrain](decor, random);
    const mesh = decor.mesh(material);
    mesh.position.set(hex.x, 0, hex.z);
    group.add(mesh);
    if (hex.terrain === 'clay') chimneys.push(new THREE.Vector3(hex.x + 0.52, TOP + 0.4, hex.z - 0.2));

    if (hex.number !== null) {
      const seal = new THREE.Group();
      seal.position.set(hex.x, 0, hex.z);
      const stand = new Kit().post(0.34, 0.37, TOKEN_Y - TOP - 0.012, 24, '#e09a1f', { y: TOP }).mesh(material);
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.335, 32), new THREE.MeshBasicMaterial({ map: sealTexture(hex.number), toneMapped: false, color: '#ffffff' }));
      face.rotation.x = -Math.PI / 2;
      face.position.y = TOKEN_Y;
      seal.add(stand, face);
      group.add(seal);
      seals.push(seal);
    }
  }

  // Loose boulders along the shore.
  const shore = seeded(seed + 4242);
  for (const edge of board.edges.filter((e) => e.hexes.length === 1)) {
    const a = board.vertices[edge.a]!;
    const b = board.vertices[edge.b]!;
    const home = board.hexes[edge.hexes[0]!]!;
    if (shore() < 0.5) continue;
    const t = shore();
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const k = 1.17 + shore() * 0.14;
    land.rock(0.055 + shore() * 0.07, shore() < 0.5 ? '#f0bd74' : '#c9b2a0', { x: home.x + (x - home.x) * k, y: 0.02, z: home.z + (z - home.z) * k, ry: shore() * 6, sy: 0.7 });
  }
  group.add(land.mesh(material));

  for (const harbor of board.harbors) {
    const edge = board.edges[harbor.edge]!;
    const home = board.hexes[edge.hexes[0]!]!;
    const a = board.vertices[edge.a]!;
    const b = board.vertices[edge.b]!;
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    const length = Math.hypot(mx - home.x, mz - home.z);
    const nx = (mx - home.x) / length;
    const nz = (mz - home.z) / length;
    const dock = { x: mx + nx * 0.82, z: mz + nz * 0.82 };
    const pier = new Kit();
    for (const v of [a, b]) {
      const dx = dock.x - v.x;
      const dz = dock.z - v.z;
      const span = Math.hypot(dx, dz);
      const ry = -Math.atan2(dz, dx);
      for (let t = 0.14; t < 0.74; t += 0.09) {
        pier.box(0.068, 0.03, 0.17, Math.round(t * 100) % 2 ? '#e09444' : '#c97c30', { x: v.x + dx * t, y: 0.13, z: v.z + dz * t, ry });
      }
      for (const t of [0.34, 0.7]) pier.post(0.022, 0.022, 0.22, 6, '#9a5c24', { x: v.x + (dx / span) * span * t, y: -0.07, z: v.z + (dz / span) * span * t });
    }
    group.add(pier.mesh(material));

    const boat = new THREE.Group();
    const hull = new Kit();
    hull.box(0.34, 0.09, 0.17, '#c9611f', { y: 0.07 });
    hull.cone(0.085, 0.14, 4, '#c9611f', { x: 0.175, y: 0.0, rz: -Math.PI / 2 });
    hull.add(new THREE.ConeGeometry(0.085, 0.14, 4), '#c9611f', { x: 0.24, y: 0.07, rz: -Math.PI / 2 });
    hull.add(new THREE.ConeGeometry(0.085, 0.1, 4), '#a84c16', { x: -0.22, y: 0.07, rz: Math.PI / 2 });
    hull.box(0.38, 0.02, 0.19, '#ffc766', { y: 0.12 });
    hull.post(0.011, 0.011, 0.36, 5, '#8a4a18', { y: 0.12 });
    const sail = new THREE.Shape([new THREE.Vector2(0.015, 0), new THREE.Vector2(0.24, 0.02), new THREE.Vector2(0.015, 0.31)]);
    const cloth = harbor.kind === 'any' ? '#ffffff' : RESOURCE_INFO[harbor.kind].color;
    hull.add(new THREE.ShapeGeometry(sail), cloth, { y: 0.15 });
    const body = hull.mesh(solidMaterial({ side: THREE.DoubleSide }));
    body.rotation.y = -Math.atan2(nz, nx) + Math.PI / 2;
    boat.add(body);
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: harborSign(harbor.kind), depthWrite: false, toneMapped: false }));
    sign.scale.set(0.76, 0.38, 1);
    sign.position.y = 0.72;
    boat.add(sign);
    boat.position.set(dock.x + nx * 0.07, 0, dock.z + nz * 0.07);
    boat.userData.phase = harbor.id * 1.7;
    group.add(boat);
    boats.push(boat);
  }

  return {
    group, seals, boats, chimneys,
    dispose() {
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const m = mesh.material as THREE.MeshBasicMaterial | undefined;
        m?.map?.dispose();
        m?.dispose();
      });
    },
  };
}
