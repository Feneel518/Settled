// Builds low-poly models from primitives and merges them into a single mesh,
// with colour stored per vertex. Keeps the whole island to a handful of draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const time = { value: 0 };

export interface Place {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  /** How far the top of this part moves in the breeze. */
  sway?: number;
}

export function solidMaterial(options: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...options });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader =
      'attribute float sway;\nuniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed.x += sin(uTime * 1.7 + position.x * 2.3 + position.z * 1.9) * sway;
        transformed.z += cos(uTime * 1.3 + position.z * 2.7 + position.x) * sway * 0.6;`,
      );
  };
  material.customProgramCacheKey = () => 'settled-sway';
  return material;
}

const color = new THREE.Color();

export class Kit {
  private parts: THREE.BufferGeometry[] = [];

  add(source: THREE.BufferGeometry, hex: string, at: Place = {}): this {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute('uv');
    const position = geometry.getAttribute('position');
    const count = position.count;
    const sway = new Float32Array(count);
    if (at.sway) {
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const height = box.max.y - box.min.y || 1;
      for (let i = 0; i < count; i++) sway[i] = at.sway * ((position.getY(i) - box.min.y) / height);
    }
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(at.x ?? 0, at.y ?? 0, at.z ?? 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(at.rx ?? 0, at.ry ?? 0, at.rz ?? 0)),
      new THREE.Vector3(at.sx ?? 1, at.sy ?? 1, at.sz ?? 1),
    );
    geometry.applyMatrix4(matrix);
    geometry.computeVertexNormals();
    color.set(hex);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
    this.parts.push(geometry);
    return this;
  }

  box(w: number, h: number, d: number, hex: string, at: Place = {}): this {
    return this.add(new THREE.BoxGeometry(w, h, d), hex, at);
  }
  /** A cylinder or cone standing on its base at the given height. */
  post(top: number, bottom: number, h: number, sides: number, hex: string, at: Place = {}): this {
    return this.add(new THREE.CylinderGeometry(top, bottom, h, sides), hex, { ...at, y: (at.y ?? 0) + (h * (at.sy ?? 1)) / 2 });
  }
  cone(r: number, h: number, sides: number, hex: string, at: Place = {}): this {
    return this.add(new THREE.ConeGeometry(r, h, sides), hex, { ...at, y: (at.y ?? 0) + (h * (at.sy ?? 1)) / 2 });
  }
  rock(r: number, hex: string, at: Place = {}): this {
    return this.add(new THREE.IcosahedronGeometry(r, 0), hex, at);
  }
  dome(r: number, hex: string, at: Place = {}): this {
    return this.add(new THREE.SphereGeometry(r, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), hex, at);
  }

  mesh(material: THREE.Material, shadows = true): THREE.Mesh {
    const merged = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    this.parts = [];
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    return mesh;
  }
}

export function shade(hex: string, amount: number): string {
  const c = new THREE.Color(hex);
  const target = new THREE.Color(amount > 0 ? '#ffffff' : '#000000');
  return `#${c.lerp(target, Math.abs(amount)).getHexString()}`;
}
