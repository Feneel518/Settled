// The 3D table: camera, lights, effects and picking. The interface tells it what
// to show; it never changes game state itself.
import * as THREE from 'three';
import type { Board, GameEvent, GameView } from '../../engine/types.ts';
import type { BoardView, Insets, Target } from '../board.ts';
import { PLAYER_COLORS } from '../theme.ts';
import { buildIsland, TOKEN_Y, TOP, type Island } from './island.ts';
import { time } from './kit.ts';
import { bandit, disposeMarker, fort, hintGem, marker, road, village } from './pieces.ts';
import { createWater } from './water.ts';

export type Scenery = 'day' | 'dusk' | 'storm';

const SCENERY = {
  day: { far: '#0786e6', deep: '#0fb2f4', shallow: '#52f5e4', foam: '#ffffff', sun: '#fff6dc', sunPower: 2.75, sky: '#e4f6ff', ground: '#d8b070', skyPower: 1.75, from: [-6, 11, 5] },
  dusk: { far: '#4a2a9c', deep: '#8a3fc0', shallow: '#ff9a7a', foam: '#fff0d6', sun: '#ffb25c', sunPower: 2.9, sky: '#ffd2c2', ground: '#8a5aa8', skyPower: 1.6, from: [-10, 6, 3] },
  storm: { far: '#0a1826', deep: '#12354a', shallow: '#2d7784', foam: '#b9e2e4', sun: '#a9c4ff', sunPower: 1.55, sky: '#8fadd6', ground: '#2c3038', skyPower: 1.25, from: [4, 11, 3] },
} as const;

const DEFAULT_POLAR = 0.7;

interface Tween {
  start: number;
  length: number;
  step: (p: number) => void;
  done?: () => void;
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;
const bounce = (p: number) => {
  const n = 7.5625;
  const d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
};

export class IslandScene implements BoardView {
  readonly turns = true;
  private active = true;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 200);
  private sun = new THREE.DirectionalLight();
  private hemi = new THREE.HemisphereLight();
  private water = createWater();
  private island: Island | null = null;
  private board: Board | null = null;
  private signature = '';
  private pieces = new Map<string, { key: string; object: THREE.Object3D }>();
  private thief = bandit();
  private thiefHex = -1;
  private thiefRing = new THREE.Mesh(
    new THREE.RingGeometry(0.37, 0.45, 32),
    new THREE.MeshBasicMaterial({ color: '#e0294a', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
  );
  private markers: { target: Target; object: THREE.Group }[] = [];
  private hints: THREE.Object3D[] = [];
  private ghost: THREE.Mesh | null = null;
  private ghostFor = '';
  private hovered = -1;
  private selected = -1;
  private ghostColor = 0;
  private pickHandler: ((target: Target, byTouch: boolean) => void) | null = null;
  private tweens: Tween[] = [];
  private rain: THREE.LineSegments;
  private rainUntil = 0;
  private smoke: THREE.Mesh[] = [];
  private birds: THREE.Group[] = [];
  private scenery: Scenery = 'day';
  private mode: 'menu' | 'game' = 'menu';
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private view = { azimuth: 0.35, polar: 0.82, zoom: 1 };
  private goal = { azimuth: 0.35, polar: 0.82, zoom: 1 };
  private distance = 24;
  private offset = { x: 0, y: 0 };
  private shownOffset = { x: 0, y: 0, d: 24 };
  private last = performance.now();
  private width = 1;
  private height = 1;
  private observer: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -7;
    cam.right = cam.top = 7;
    cam.near = 1;
    cam.far = 36;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.025;
    this.thiefRing.rotation.x = -Math.PI / 2;
    this.thiefRing.visible = this.thief.visible = false;
    this.rain = this.makeRain();
    this.scene.add(this.sun, this.hemi, this.water, this.thief, this.thiefRing, this.rain);
    this.makeSmoke();
    this.makeBirds();
    this.setScenery('day');
    this.bindInput();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** Hides the table and stops drawing it while the flat board is in use. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.canvas.style.display = on ? '' : 'none';
    if (!on) {
      this.renderer.setAnimationLoop(null);
      return;
    }
    this.last = performance.now();
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setScenery(name: Scenery): void {
    this.scenery = name;
    const s = SCENERY[name];
    const u = this.water.material.uniforms;
    u.uFar!.value.set(s.far);
    u.uDeep!.value.set(s.deep);
    u.uShallow!.value.set(s.shallow);
    u.uFoam!.value.set(s.foam);
    this.scene.background = new THREE.Color(s.far);
    this.sun.color.set(s.sun);
    this.sun.intensity = s.sunPower;
    this.sun.position.set(s.from[0], s.from[1], s.from[2]);
    this.hemi.color.set(s.sky);
    this.hemi.groundColor.set(s.ground);
    this.hemi.intensity = s.skyPower;
  }

  setMode(mode: 'menu' | 'game'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.goal = mode === 'game' ? { azimuth: 0, polar: DEFAULT_POLAR, zoom: 1 } : { azimuth: this.view.azimuth, polar: 0.82, zoom: 1 };
    this.refit();
  }

  setInsets(insets: Insets): void {
    const same = (Object.keys(insets) as (keyof Insets)[]).every((k) => Math.abs(insets[k] - this.insets[k]) < 2);
    if (same) return;
    this.insets = insets;
    this.refit();
  }

  resetView(): void {
    this.goal = { azimuth: 0, polar: DEFAULT_POLAR, zoom: 1 };
  }

  zoomBy(factor: number): void {
    this.goal.zoom = THREE.MathUtils.clamp(this.goal.zoom * factor, 0.5, 1.6);
  }

  turnBy(radians: number): void {
    this.goal.azimuth += radians;
  }

  setBoard(board: Board): void {
    const signature = board.hexes.map((h) => `${h.terrain}${h.number}`).join() + board.harbors.map((h) => h.edge + h.kind).join();
    this.board = board;
    if (signature === this.signature) return;
    this.signature = signature;
    this.clearPieces();
    if (this.island) {
      this.scene.remove(this.island.group);
      this.island.dispose();
    }
    let seed = 0;
    for (let i = 0; i < signature.length; i++) seed = (seed * 31 + signature.charCodeAt(i)) | 0;
    this.island = buildIsland(board, seed);
    this.scene.add(this.island.group);
    const centres = this.water.material.uniforms.uHexes!.value as THREE.Vector2[];
    board.hexes.forEach((h, i) => centres[i]!.set(h.x, h.z));
    this.refit();
  }

  private clearPieces(): void {
    for (const piece of this.pieces.values()) this.scene.remove(piece.object);
    this.pieces.clear();
    this.thiefHex = -1;
    this.tweens = [];
    this.setTargets([], 0, null);
    this.setHints([]);
  }

  sync(view: GameView, animate: boolean): void {
    this.setBoard(view.board);
    const board = view.board;
    view.buildings.forEach((b, id) => {
      const colour = b ? view.players[b.owner]!.color : 0;
      this.place(`v${id}`, b ? `${colour}${b.type}` : '', animate, () => {
        const v = board.vertices[id]!;
        const object = b!.type === 'fort' ? fort(colour) : village(colour);
        object.position.set(v.x, TOP - 0.008, v.z);
        return object;
      });
    });
    view.roads.forEach((owner, id) => {
      const colour = owner === null ? 0 : view.players[owner]!.color;
      this.place(`e${id}`, owner === null ? '' : `${colour}`, animate, () => {
        const object = road(colour);
        this.alignToEdge(object, id);
        return object;
      });
    });
    this.moveBandit(view.banditHex, animate);
  }

  private alignToEdge(object: THREE.Object3D, id: number): void {
    const e = this.board!.edges[id]!;
    const a = this.board!.vertices[e.a]!;
    const b = this.board!.vertices[e.b]!;
    object.position.set((a.x + b.x) / 2, TOP - 0.012, (a.z + b.z) / 2);
    object.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
  }

  private place(slot: string, key: string, animate: boolean, make: () => THREE.Object3D): void {
    const existing = this.pieces.get(slot);
    if ((existing?.key ?? '') === key) return;
    if (existing) {
      this.scene.remove(existing.object);
      this.pieces.delete(slot);
    }
    if (!key) return;
    const object = make();
    this.scene.add(object);
    this.pieces.set(slot, { key, object });
    if (!animate) return;
    const rest = object.position.y;
    object.position.y = rest + 1.8;
    this.tween(620, (p) => (object.position.y = rest + 1.8 * (1 - bounce(p))), () => this.pulse(object.position.x, object.position.z, '#fff3c4', 0.55));
  }

  private moveBandit(hex: number, animate: boolean): void {
    if (hex === this.thiefHex || !this.board) return;
    const to = this.board.hexes[hex]!;
    const target = new THREE.Vector3(to.x - 0.4, TOP, to.z + 0.3);
    const from = this.thief.position.clone();
    const known = this.thiefHex >= 0;
    this.thiefHex = hex;
    this.thief.visible = true;
    this.thiefRing.position.set(to.x, TOKEN_Y + 0.012, to.z);
    this.thiefRing.visible = to.number !== null;
    if (!animate || !known) {
      this.thief.position.copy(target);
      return;
    }
    this.tween(850, (p) => {
      const e = easeOut(p);
      this.thief.position.lerpVectors(from, target, e);
      this.thief.position.y = TOP + Math.sin(p * Math.PI) * 1.8;
      this.thief.rotation.y = p * Math.PI * 4;
    }, () => this.pulse(to.x, to.z, '#ff4d6d', 1));
  }

  effects(events: GameEvent[], view: GameView): void {
    for (const e of events) {
      if (e.k === 'dice') {
        const sum = e.dice[0] + e.dice[1];
        for (const hex of view.board.hexes) {
          if (hex.number === sum && hex.id !== view.banditHex) {
            this.pulse(hex.x, hex.z, '#ffe27a', 0.95, TOKEN_Y + 0.02);
            this.pulse(hex.x, hex.z, '#ffffff', 0.7, TOKEN_Y + 0.03, 350);
          }
        }
      } else if (e.k === 'harvest') {
        this.rainUntil = performance.now() + 4200;
      } else if (e.k === 'win') {
        this.fireworks(PLAYER_COLORS[view.players[e.player]!.color]!.hex);
      }
    }
  }

  private tween(length: number, step: (p: number) => void, done?: () => void, delay = 0): void {
    this.tweens.push({ start: performance.now() + delay, length, step, done });
  }

  private pulse(x: number, z: number, color: string, size: number, y = TOP + 0.05, delay = 0): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.34, 0.42, 36),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y, z);
    this.scene.add(ring);
    this.tween(950, (p) => {
      ring.scale.setScalar(0.85 + easeOut(p) * size * 1.3);
      ring.material.opacity = (1 - p) * 0.95;
    }, () => {
      this.scene.remove(ring);
      disposeMarker(ring);
    }, delay);
  }

  private fireworks(color: string): void {
    for (let burst = 0; burst < 9; burst++) {
      const count = 80;
      const centre = new THREE.Vector3((Math.random() - 0.5) * 7, 2 + Math.random() * 2, (Math.random() - 0.5) * 5);
      const velocity = Array.from({ length: count }, () => new THREE.Vector3().randomDirection().multiplyScalar(0.8 + Math.random() * 0.6));
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: burst % 3 === 0 ? '#ffe27a' : color, size: 0.13, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      points.frustumCulled = false;
      this.scene.add(points);
      this.tween(1700, (p) => {
        const position = geometry.getAttribute('position');
        velocity.forEach((v, i) => position.setXYZ(i, centre.x + v.x * easeOut(p) * 1.5, centre.y + v.y * easeOut(p) * 1.5 - p * p * 0.9, centre.z + v.z * easeOut(p) * 1.5));
        position.needsUpdate = true;
        points.material.opacity = 1 - p * p;
      }, () => {
        this.scene.remove(points);
        geometry.dispose();
        points.material.dispose();
      }, burst * 420);
    }
  }

  private makeRain(): THREE.LineSegments {
    const drops = 700;
    const data = new Float32Array(drops * 6);
    for (let i = 0; i < drops; i++) {
      const x = (Math.random() - 0.5) * 16;
      const y = Math.random() * 7;
      const z = (Math.random() - 0.5) * 14;
      data.set([x, y, z, x + 0.04, y + 0.28, z], i * 6);
    }
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(data, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#cfeaff', transparent: true, opacity: 0.4, depthWrite: false }));
    lines.visible = false;
    lines.frustumCulled = false;
    return lines;
  }

  private makeSmoke(): void {
    const geometry = new THREE.IcosahedronGeometry(0.06, 0);
    for (let i = 0; i < 12; i++) {
      const puff = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: '#e8e2da', transparent: true, depthWrite: false, flatShading: true }));
      puff.userData = { chimney: Math.floor(i / 4), phase: (i % 4) / 4 };
      this.smoke.push(puff);
      this.scene.add(puff);
    }
  }

  private makeBirds(): void {
    // A swept gull wing: broad at the body, bent back to a fine tip.
    const wing = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0.035, 0, 0, -0.025, 0.12, 0, 0.045,
      0, 0, -0.025, 0.12, 0, 0.012, 0.12, 0, 0.045,
      0.12, 0, 0.045, 0.12, 0, 0.012, 0.26, 0, -0.05,
    ]), 3));
    const material = new THREE.MeshBasicMaterial({ color: '#eef6f8', side: THREE.DoubleSide });
    for (let i = 0; i < 5; i++) {
      const bird = new THREE.Group();
      const left = new THREE.Mesh(wing, material);
      const right = new THREE.Mesh(wing, material);
      right.scale.x = -1;
      bird.add(left, right);
      bird.scale.setScalar(0.62);
      bird.userData = { phase: i * 1.35, radius: 5.4 + (i % 3) * 0.7, height: 1.7 + (i % 2) * 0.45 };
      this.birds.push(bird);
      this.scene.add(bird);
    }
  }

  // ---- Choosing spots ------------------------------------------------------

  setTargets(targets: Target[], color: number, onPick: ((target: Target, byTouch: boolean) => void) | null): void {
    const same = targets.length === this.markers.length && targets.every((t, i) => t.id === this.markers[i]!.target.id && t.kind === this.markers[i]!.target.kind);
    this.pickHandler = onPick;
    this.ghostColor = color;
    if (same) return;
    for (const m of this.markers) {
      this.scene.remove(m.object);
      disposeMarker(m.object);
    }
    this.markers = [];
    this.hovered = this.selected = -1;
    this.showGhost(null);
    for (const target of targets) {
      const tint = target.kind === 'hex' ? '#ff4668' : PLAYER_COLORS[color]!.hex;
      const object = marker(target.kind, tint);
      const p = this.anchor(target);
      object.position.copy(p);
      if (target.kind === 'edge') {
        this.alignToEdge(object, target.id);
        object.position.y = TOP + 0.075;
      }
      this.scene.add(object);
      this.markers.push({ target, object });
    }
  }

  select(target: Target | null): void {
    this.selected = target ? this.markers.findIndex((m) => m.target.id === target.id && m.target.kind === target.kind) : -1;
    this.showGhost(this.selected >= 0 ? this.markers[this.selected]!.target : null);
  }

  setHints(vertices: number[]): void {
    for (const h of this.hints) {
      this.scene.remove(h);
      disposeMarker(h);
    }
    this.hints = [];
    if (!this.board) return;
    vertices.forEach((id, rank) => {
      const v = this.board!.vertices[id]!;
      const gem = hintGem(rank);
      gem.position.set(v.x, TOP + 0.58, v.z);
      this.scene.add(gem);
      this.hints.push(gem);
    });
  }

  private anchor(target: Target): THREE.Vector3 {
    const board = this.board!;
    if (target.kind === 'hex') {
      const h = board.hexes[target.id]!;
      return new THREE.Vector3(h.x, TOP + 0.045, h.z);
    }
    if (target.kind === 'edge') {
      const e = board.edges[target.id]!;
      const a = board.vertices[e.a]!;
      const b = board.vertices[e.b]!;
      return new THREE.Vector3((a.x + b.x) / 2, TOP + 0.075, (a.z + b.z) / 2);
    }
    const v = board.vertices[target.id]!;
    return new THREE.Vector3(v.x, TOP + (target.kind === 'upgrade' ? 0.07 : 0.055), v.z);
  }

  private showGhost(target: Target | null): void {
    const key = target && target.kind !== 'hex' ? `${target.kind}${target.id}` : '';
    if (key === this.ghostFor) return;
    this.ghostFor = key;
    if (this.ghost) {
      this.scene.remove(this.ghost);
      (this.ghost.material as THREE.Material).dispose();
      this.ghost = null;
    }
    if (!key || !target) return;
    const ghost = target.kind === 'edge' ? road(this.ghostColor) : target.kind === 'upgrade' ? fort(this.ghostColor) : village(this.ghostColor);
    const material = (ghost.material as THREE.Material).clone();
    material.transparent = true;
    material.opacity = 0.72;
    material.onBeforeCompile = (ghost.material as THREE.Material).onBeforeCompile;
    material.customProgramCacheKey = (ghost.material as THREE.Material).customProgramCacheKey;
    ghost.material = material;
    if (target.kind === 'edge') {
      this.alignToEdge(ghost, target.id);
      ghost.position.y += 0.09;
    } else {
      const v = this.board!.vertices[target.id]!;
      ghost.position.set(v.x, TOP + 0.09, v.z);
    }
    this.ghost = ghost;
    this.scene.add(ghost);
  }

  /** Screen position (CSS pixels, relative to the canvas) of a tile or corner. */
  screenPoint(kind: 'hex' | 'vertex', id: number): { x: number; y: number } | null {
    if (!this.board) return null;
    return this.project(this.anchor({ kind, id }));
  }

  private project(point: THREE.Vector3): { x: number; y: number } {
    const p = point.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height };
  }

  private nearestTarget(x: number, y: number): number {
    if (!this.markers.length) return -1;
    if (this.markers[0]!.target.kind === 'hex') {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2), this.camera);
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP), new THREE.Vector3());
      if (!hit) return -1;
      return this.markers.findIndex((m) => Math.hypot(m.object.position.x - hit.x, m.object.position.z - hit.z) < 0.9);
    }
    let best = -1;
    let reach = 34;
    this.markers.forEach((m, i) => {
      const p = this.project(m.object.position);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < reach) {
        reach = d;
        best = i;
      }
    });
    return best;
  }

  private bindInput(): void {
    const pointers = new Map<number, { x: number; y: number }>();
    let travelled = 0;
    let pinch = 0;
    const local = (e: PointerEvent) => {
      const box = this.canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) travelled = 0;
      else travelled = 999;
      pinch = 0;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const now = local(e);
      const before = pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType === 'mouse') {
          this.hovered = this.nearestTarget(now.x, now.y);
          this.canvas.style.cursor = this.hovered >= 0 ? 'pointer' : 'grab';
          if (this.selected < 0) this.showGhost(this.hovered >= 0 ? this.markers[this.hovered]!.target : null);
        }
        return;
      }
      pointers.set(e.pointerId, now);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const spread = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch) this.zoomBy(pinch / spread);
        pinch = spread;
        return;
      }
      const dx = now.x - before.x;
      const dy = now.y - before.y;
      travelled += Math.abs(dx) + Math.abs(dy);
      if (travelled > 8 && this.mode === 'game') {
        this.goal.azimuth -= dx * 0.006;
        this.goal.polar = THREE.MathUtils.clamp(this.goal.polar - dy * 0.004, 0.12, 1.12);
      }
    });
    const release = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      pinch = 0;
      if (e.type !== 'pointerup' || travelled > 8 || pointers.size) return;
      const p = local(e);
      const index = this.nearestTarget(p.x, p.y);
      if (index >= 0) this.pickHandler?.(this.markers[index]!.target, e.pointerType !== 'mouse');
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
    this.canvas.addEventListener('dblclick', () => {
      if (!this.markers.length) this.resetView();
    });
  }

  // ---- Camera --------------------------------------------------------------

  private resize(): void {
    this.width = Math.max(1, this.canvas.clientWidth);
    this.height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.refit();
    this.shownOffset = { x: this.offset.x, y: this.offset.y, d: this.distance };
  }

  /** Finds the camera distance that fits the whole island inside the free area. */
  private refit(): void {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(a) * 5.05, 0.3, Math.sin(a) * 4.75));
    }
    // Harbour signs reach past the shore, and a narrow screen would cut them off.
    if (this.mode === 'game') {
      for (const { position: p } of this.island?.boats ?? []) points.push(new THREE.Vector3(p.x - 0.42, 0.8, p.z), new THREE.Vector3(p.x + 0.42, 0.8, p.z));
    }
    const { top, right, bottom, left } = this.insets;
    const safeW = Math.max(120, this.width - left - right);
    const safeH = Math.max(120, this.height - top - bottom);
    const probe = this.camera.clone();
    probe.clearViewOffset();
    const polar = this.mode === 'game' ? DEFAULT_POLAR : 0.82;
    let near = 8;
    let far = 140;
    let centre = 0;
    for (let i = 0; i < 24; i++) {
      const d = (near + far) / 2;
      probe.position.set(0, Math.cos(polar) * d, Math.sin(polar) * d);
      probe.lookAt(0, 0.1, 0);
      probe.updateMatrixWorld();
      probe.updateProjectionMatrix();
      let wide = 0;
      let low = Infinity;
      let high = -Infinity;
      for (const point of points) {
        const p = point.clone().project(probe);
        wide = Math.max(wide, Math.abs(p.x) * this.width);
        const y = (-p.y * this.height) / 2;
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
      if (wide <= safeW && high - low <= safeH) {
        far = d;
        centre = (low + high) / 2;
      } else near = d;
    }
    this.distance = far;
    this.offset = { x: this.width / 2 - (left + safeW / 2), y: this.height / 2 - (top + safeH / 2) + centre };
  }

  private frame(): void {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    time.value += dt;
    const t = time.value;

    if (this.mode === 'menu') this.goal.azimuth += dt * 0.055;
    const k = 1 - Math.exp(-dt * 9);
    this.view.azimuth += (this.goal.azimuth - this.view.azimuth) * k;
    this.view.polar += (this.goal.polar - this.view.polar) * k;
    this.view.zoom += (this.goal.zoom - this.view.zoom) * k;
    const glide = 1 - Math.exp(-dt * 5);
    this.shownOffset.x += (this.offset.x - this.shownOffset.x) * glide;
    this.shownOffset.y += (this.offset.y - this.shownOffset.y) * glide;
    this.shownOffset.d += (this.distance - this.shownOffset.d) * glide;
    const d = this.shownOffset.d * this.view.zoom;
    const { azimuth, polar } = this.view;
    this.camera.position.set(Math.sin(polar) * Math.sin(azimuth) * d, Math.cos(polar) * d, Math.sin(polar) * Math.cos(azimuth) * d);
    this.camera.lookAt(0, 0.1, 0);
    this.camera.setViewOffset(this.width, this.height, this.shownOffset.x, this.shownOffset.y, this.width, this.height);

    this.tweens = this.tweens.filter((tween) => {
      if (now < tween.start) return true;
      const p = Math.min(1, (now - tween.start) / tween.length);
      tween.step(p);
      if (p >= 1) tween.done?.();
      return p < 1;
    });

    if (this.island) {
      for (const seal of this.island.seals) seal.rotation.y = azimuth;
      for (const boat of this.island.boats) {
        const phase = boat.userData.phase as number;
        boat.position.y = Math.sin(t * 1.4 + phase) * 0.025;
        boat.rotation.z = Math.sin(t * 1.1 + phase) * 0.035;
      }
    }
    for (const puff of this.smoke) {
      const chimney = this.island?.chimneys[puff.userData.chimney as number];
      puff.visible = !!chimney;
      if (!chimney) continue;
      const p = (t * 0.28 + (puff.userData.phase as number)) % 1;
      puff.position.set(chimney.x + p * 0.28, chimney.y + p * 0.6, chimney.z + Math.sin(p * 6) * 0.04);
      puff.scale.setScalar(0.5 + p * 1.1);
      (puff.material as THREE.MeshLambertMaterial).opacity = 0.75 * (1 - p);
    }
    for (const bird of this.birds) {
      const { phase, radius, height } = bird.userData as { phase: number; radius: number; height: number };
      const a = t * 0.13 + phase;
      bird.position.set(Math.cos(a) * radius, height + Math.sin(t * 0.7 + phase) * 0.2, Math.sin(a) * radius * 0.85);
      bird.rotation.y = -a;
      const flap = Math.sin(t * 7 + phase * 3) * 0.5;
      bird.children[0]!.rotation.z = flap;
      bird.children[1]!.rotation.z = -flap;
    }
    const raining = this.scenery === 'storm' || now < this.rainUntil;
    this.rain.visible = raining;
    if (raining) {
      this.rain.position.y -= dt * 8;
      if (this.rain.position.y < -1.4) this.rain.position.y += 1.4;
    }
    if (this.thief.visible && !this.tweens.length) this.thief.position.y = TOP + Math.abs(Math.sin(t * 2.2)) * 0.045;
    (this.thiefRing.material as THREE.MeshBasicMaterial).opacity = 0.65 + Math.sin(t * 4) * 0.3;
    this.markers.forEach((m, i) => {
      const active = i === this.hovered || i === this.selected;
      m.object.scale.setScalar((active ? 1.22 : 1) * (1 + Math.sin(t * 5 + i * 0.4) * (m.target.kind === 'hex' ? 0.02 : 0.07)));
    });
    this.hints.forEach((hint, i) => {
      hint.rotation.y = t * 2.4;
      hint.position.y = TOP + 0.58 + Math.sin(t * 3 + i) * 0.07;
    });

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.observer.disconnect();
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }
}
