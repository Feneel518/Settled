// Animated sea with a foam line that follows the island's real coastline.
import * as THREE from 'three';
import { time } from './kit.ts';

const vertexShader = /* glsl */ `
uniform float uTime;
varying vec2 vPos;
varying float vWave;
void main() {
  vec3 p = position;
  float w = sin(p.x * 1.3 + uTime * 1.1) * 0.5 + sin(p.z * 1.7 - uTime * 0.9) * 0.35 + sin((p.x + p.z) * 2.6 + uTime * 1.7) * 0.15;
  p.y += w * 0.026;
  vPos = p.xz;
  vWave = w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uFar;
uniform vec3 uFoam;
uniform vec2 uHexes[19];
varying vec2 vPos;
varying float vWave;

float hexDistance(vec2 p, float r) {
  p = abs(p.yx);
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  float d = 100.0;
  for (int i = 0; i < 19; i++) d = min(d, hexDistance(vPos - uHexes[i], 0.985));
  vec3 color = mix(uShallow, uDeep, smoothstep(0.02, 1.7, d + noise(vPos * 1.4) * 0.25));
  float away = length(vPos);
  color = mix(color, uFar, smoothstep(5.5, 14.0, away));
  float wobble = noise(vPos * 4.0 + vec2(uTime * 0.35, 0.0));
  float shoreline = 1.0 - smoothstep(0.045, 0.105, d + (wobble - 0.5) * 0.07);
  float rings = smoothstep(0.88, 1.0, sin(d * 14.0 - uTime * 1.9 + noise(vPos * 2.2) * 3.0)) * (1.0 - smoothstep(0.14, 0.72, d));
  color = mix(color, uFoam, clamp(shoreline * 0.92 + rings * 0.4, 0.0, 1.0));
  color += uFoam * smoothstep(0.7, 0.98, vWave) * 0.035;
  vec2 stretched = vPos * vec2(2.6, 6.5);
  float glint = max(0.0, noise(stretched + vec2(uTime * 0.5, -uTime * 0.25)) - 0.7) * noise(vPos * 5.0 - uTime * 0.3);
  color += uFoam * glint * 0.42 * (1.0 - smoothstep(6.0, 13.0, away));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

export function createWater(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const geometry = new THREE.PlaneGeometry(90, 90, 180, 180);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uTime: time,
      uShallow: { value: new THREE.Color() },
      uDeep: { value: new THREE.Color() },
      uFar: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color() },
      uHexes: { value: Array.from({ length: 19 }, () => new THREE.Vector2(999, 999)) },
    },
  });
  return new THREE.Mesh(geometry, material);
}
