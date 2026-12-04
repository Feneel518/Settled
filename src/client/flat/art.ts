// Original drawings for the flat board, one per kind of land. Each sits in a box
// about 80 wide and 66 tall around the origin, where a tile's radius is 100.
import type { Terrain } from '../../engine/types.ts';
import { ICONS, type Shape } from '../theme.ts';

export interface Drawing {
  shapes: Shape[];
  /** Placed on the shapes as a whole. */
  transform?: string;
}

const pine = (x: number, y: number, k: number): Shape[] => {
  const p = (px: number, py: number) => `${+(x + px * k).toFixed(1)} ${+(y + py * k).toFixed(1)}`;
  return [
    { d: `M${p(-4, 12)}L${p(4, 12)}L${p(4, 24)}L${p(-4, 24)}Z`, fill: '#8a4a17' },
    { d: `M${p(0, -32)}L${p(15, -10)}L${p(8, -10)}L${p(20, 14)}L${p(-20, 14)}L${p(-8, -10)}L${p(-15, -10)}Z`, fill: '#12843c', stroke: '#e9ffd9', width: 2.5 },
    { d: `M${p(0, -32)}L${p(15, -10)}L${p(8, -10)}L${p(20, 14)}L${p(0, 14)}Z`, fill: '#0b6b30' },
  ];
};

export const TILE_ART: Record<Terrain, Drawing> = {
  forest: { shapes: [...pine(-23, 6, 0.82), ...pine(23, 6, 0.82), ...pine(0, 2, 1.08)] },
  // The same drawings as on the cards, so each tile shows what it gives.
  pasture: { shapes: ICONS.sheep, transform: 'translate(-44 -44) scale(1.25)' },
  fields: { shapes: ICONS.wheat, transform: 'translate(-36 -36) scale(1.13)' },
  clay: { shapes: ICONS.brick, transform: 'translate(-40 -46) scale(1.25)' },
  mountain: {
    shapes: [
      { d: 'M-42 26L-13 -30L18 26Z', fill: '#4f589c' },
      { d: 'M-13 -30L-26 -5L-18 -9L-12 -3L-6 -10L0 -5Z', fill: '#ffffff' },
      { d: 'M-8 26L18 -15L43 26Z', fill: '#6f7ac2', stroke: '#c9d1ff', width: 2.5 },
      { d: 'M18 -15L8 1L14 -2L19 3L24 -2L28 1Z', fill: '#ffffff' },
      { d: 'M-36 30L-39 20L-32 12L-27 21L-29 30Z', fill: '#e29bff', stroke: '#6b2aa8', width: 2.5 },
    ],
  },
  desert: {
    shapes: [
      { d: 'M-46 30C-30 14 -8 16 4 30Z M-4 30C10 18 34 18 46 30Z', fill: '#f3c562' },
      { d: 'M-7 30V-24a7 7 0 0 1 14 0V30Z', fill: '#1f9e4d' },
      { d: 'M-6 8H-20a7 7 0 0 1-7-7V-10a5 5 0 0 1 10 0V-2H-6Z M6 2H20a7 7 0 0 0 7-7V-16a5 5 0 0 0-10 0V-8H6Z', fill: '#1f9e4d' },
    ],
  },
};
