import { RESOURCES, type Bag, type Resource } from './types.ts';

export const emptyBag = (): Bag => ({ wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 });

export function bag(partial: Partial<Bag>): Bag {
  return { ...emptyBag(), ...partial };
}

export function total(b: Bag): number {
  return RESOURCES.reduce((sum, r) => sum + b[r], 0);
}

export function covers(have: Bag, need: Bag): boolean {
  return RESOURCES.every((r) => have[r] >= need[r]);
}

export function addInto(target: Bag, delta: Bag, sign = 1): void {
  for (const r of RESOURCES) target[r] += sign * delta[r];
}

export function isResource(value: unknown): value is Resource {
  return typeof value === 'string' && (RESOURCES as readonly string[]).includes(value);
}

/** Accepts untrusted input and returns a clean bag, or null if it is malformed. */
export function parseBag(value: unknown): Bag | null {
  if (typeof value !== 'object' || value === null) return null;
  const out = emptyBag();
  for (const r of RESOURCES) {
    const n = (value as Record<string, unknown>)[r] ?? 0;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 99) return null;
    out[r] = n;
  }
  return out;
}

export function toList(b: Bag): Resource[] {
  return RESOURCES.flatMap((r) => Array<Resource>(b[r]).fill(r));
}
