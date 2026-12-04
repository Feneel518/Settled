// Player pieces and the bandit.
import * as THREE from 'three';
import { PLAYER_COLORS } from '../theme.ts';
import { Kit, shade, solidMaterial } from './kit.ts';

const material = solidMaterial();
const cache = new Map<string, THREE.BufferGeometry>();

function cached(key: string, build: (kit: Kit) => void): THREE.Mesh {
  let geometry = cache.get(key);
  if (!geometry) {
    const kit = new Kit();
    build(kit);
    geometry = kit.mesh(material).geometry;
    cache.set(key, geometry);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function village(color: number): THREE.Mesh {
  const c = PLAYER_COLORS[color]!.hex;
  const mesh = cached(`village-${color}`, (kit) => {
    kit.post(0.2, 0.22, 0.03, 8, '#ffffff', {});
    kit.post(0.175, 0.19, 0.03, 8, shade(c, -0.2), { y: 0.022 });
    kit.box(0.19, 0.12, 0.15, '#fffaf0', { x: -0.035, y: 0.105, z: 0.01 });
    kit.cone(0.165, 0.12, 4, c, { x: -0.035, y: 0.165, z: 0.01, ry: Math.PI / 4, sz: 0.82 });
    kit.box(0.042, 0.065, 0.012, '#5a3820', { x: -0.035, y: 0.078, z: 0.09 });
    kit.box(0.095, 0.075, 0.095, '#ffeecb', { x: 0.105, y: 0.082, z: -0.045 });
    kit.cone(0.088, 0.075, 4, shade(c, -0.15), { x: 0.105, y: 0.12, z: -0.045, ry: Math.PI / 4 });
    kit.post(0.007, 0.007, 0.26, 5, '#4a321c', { x: 0.095, y: 0.045, z: 0.08 });
    kit.box(0.082, 0.048, 0.008, c, { x: 0.137, y: 0.278, z: 0.08 });
  });
  mesh.scale.setScalar(1.12);
  return mesh;
}

export function fort(color: number): THREE.Mesh {
  const c = PLAYER_COLORS[color]!.hex;
  const mesh = cached(`fort-${color}`, (kit) => {
    const stone = '#ffe9bd';
    kit.post(0.32, 0.34, 0.032, 8, '#ffffff', { ry: Math.PI / 8 });
    kit.post(0.29, 0.31, 0.03, 8, shade(c, -0.2), { y: 0.024, ry: Math.PI / 8 });
    for (const [x, z, w, d] of [[0, 0.155, 0.31, 0.04], [0, -0.155, 0.31, 0.04], [0.155, 0, 0.04, 0.31], [-0.155, 0, 0.04, 0.31]] as const) {
      kit.box(w, 0.11, d, stone, { x, y: 0.105, z });
    }
    for (let i = -1; i <= 1; i++) {
      kit.box(0.038, 0.028, 0.042, stone, { x: i * 0.075, y: 0.172, z: 0.155 });
      kit.box(0.038, 0.028, 0.042, stone, { x: i * 0.075, y: 0.172, z: -0.155 });
    }
    kit.box(0.07, 0.075, 0.012, '#4c2f1c', { y: 0.085, z: 0.178 });
    for (const x of [-0.165, 0.165]) {
      for (const z of [-0.165, 0.165]) {
        kit.post(0.047, 0.056, 0.2, 7, shade(stone, -0.08), { x, y: 0.045, z });
        kit.dome(0.062, c, { x, y: 0.243, z, sy: 1.2 });
        kit.cone(0.012, 0.05, 4, '#ffd568', { x, y: 0.31, z });
      }
    }
    kit.box(0.16, 0.19, 0.16, '#fff4d6', { y: 0.145 });
    kit.box(0.19, 0.022, 0.19, shade(c, -0.1), { y: 0.25 });
    for (const x of [-0.06, 0.06]) for (const z of [-0.06, 0.06]) kit.box(0.018, 0.085, 0.018, '#fff4d6', { x, y: 0.303, z });
    kit.box(0.17, 0.018, 0.17, '#fff4d6', { y: 0.353 });
    kit.dome(0.088, c, { y: 0.36, sy: 1.15 });
    kit.cone(0.016, 0.085, 5, '#ffd568', { y: 0.455 });
  });
  mesh.scale.setScalar(1.08);
  return mesh;
}

/** A road lying along +x, centred on the origin. */
export function road(color: number): THREE.Mesh {
  const c = PLAYER_COLORS[color]!.hex;
  return cached(`road-${color}`, (kit) => {
    kit.box(0.74, 0.036, 0.19, '#ffffff', { y: 0.018 });
    kit.box(0.7, 0.05, 0.12, c, { y: 0.058 });
    for (let i = -2; i <= 2; i++) kit.box(0.07, 0.012, 0.06, shade(c, 0.45), { x: i * 0.132, y: 0.088 });
  });
}

export function bandit(): THREE.Group {
  const group = new THREE.Group();
  const body = cached('bandit', (kit) => {
    kit.post(0.17, 0.19, 0.035, 10, '#17101c', {});
    kit.cone(0.145, 0.34, 8, '#4b2a72', { y: 0.03 });
    kit.box(0.17, 0.035, 0.17, '#8f1d33', { y: 0.16, ry: Math.PI / 4 });
    kit.rock(0.078, '#b47a52', { y: 0.37 });
    kit.box(0.13, 0.032, 0.13, '#120c16', { y: 0.378, ry: Math.PI / 4 });
    kit.add(new THREE.SphereGeometry(0.09, 8, 5), '#c62a45', { y: 0.44, sy: 0.55 });
    kit.rock(0.032, '#c62a45', { y: 0.49, x: 0.03 });
    kit.box(0.018, 0.28, 0.034, '#dfe6f2', { x: 0.15, y: 0.29, rz: -0.22 });
    kit.box(0.075, 0.022, 0.045, '#e9b949', { x: 0.123, y: 0.17, rz: -0.22 });
  });
  body.scale.setScalar(1.15);
  group.add(body);
  return group;
}

export type MarkerKind = 'vertex' | 'edge' | 'hex' | 'upgrade';

export function marker(kind: MarkerKind, color: string): THREE.Group {
  const group = new THREE.Group();
  const flat = (geometry: THREE.BufferGeometry, tint: string, opacity: number) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    mesh.renderOrder = 3;
    group.add(mesh);
    return mesh;
  };
  if (kind === 'vertex') {
    flat(new THREE.CircleGeometry(0.13, 24), color, 0.55).rotation.x = -Math.PI / 2;
    flat(new THREE.RingGeometry(0.15, 0.2, 28), '#ffffff', 0.95).rotation.x = -Math.PI / 2;
  } else if (kind === 'upgrade') {
    flat(new THREE.RingGeometry(0.27, 0.34, 32), '#ffe58a', 0.95).rotation.x = -Math.PI / 2;
  } else if (kind === 'edge') {
    flat(new THREE.BoxGeometry(0.62, 0.035, 0.15), color, 0.72);
    flat(new THREE.BoxGeometry(0.68, 0.015, 0.21), '#ffffff', 0.55).position.y = -0.012;
  } else {
    const ring = flat(new THREE.RingGeometry(0.74, 0.86, 6), color, 0.9);
    ring.rotation.set(-Math.PI / 2, 0, Math.PI / 6);
    const fill = flat(new THREE.CircleGeometry(0.74, 6), color, 0.16);
    fill.rotation.set(-Math.PI / 2, 0, Math.PI / 6);
  }
  return group;
}

export function hintGem(rank: number): THREE.Group {
  const group = new THREE.Group();
  const size = 0.17 - rank * 0.022;
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(size, 0), new THREE.MeshBasicMaterial({ color: '#ffd23a', toneMapped: false }));
  gem.scale.y = 1.55;
  const rim = new THREE.LineSegments(new THREE.EdgesGeometry(gem.geometry), new THREE.LineBasicMaterial({ color: '#fffbe6', toneMapped: false }));
  rim.scale.copy(gem.scale);
  group.add(gem, rim);
  return group;
}

export function disposeMarker(object: THREE.Object3D): void {
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    (mesh.material as THREE.Material | undefined)?.dispose();
  });
}
