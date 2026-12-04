// Names, colours and original icon artwork shared by the 3D island and the interface.
import type { CardKind, Resource, Terrain } from '../engine/types.ts';

export const PLAYER_COLORS = [
  { name: 'Red', hex: '#f21f3f' },
  { name: 'Blue', hex: '#0f62ff' },
  { name: 'Orange', hex: '#ff8a00' },
  { name: 'Purple', hex: '#a321f0' },
] as const;

export const BOT_NAMES = ['Meera', 'Kabir', 'Tara', 'Arjun', 'Ila', 'Dev'];

export const RESOURCE_INFO: Record<Resource, { label: string; color: string; from: string }> = {
  wood: { label: 'Wood', color: '#17a53a', from: 'Forests' },
  brick: { label: 'Brick', color: '#f4511e', from: 'Clay hills' },
  sheep: { label: 'Sheep', color: '#62c414', from: 'Pastures' },
  wheat: { label: 'Wheat', color: '#f5a800', from: 'Wheat fields' },
  ore: { label: 'Ore', color: '#6366f1', from: 'Mountains' },
};

export const TERRAIN_COLOR: Record<Terrain, string> = {
  forest: '#2fbb45',
  clay: '#f9743a',
  pasture: '#9be52f',
  fields: '#ffcd17',
  mountain: '#9aa9e8',
  desert: '#ffdf8a',
};

export const CARD_INFO: Record<CardKind, { label: string; text: string }> = {
  knight: { label: 'Knight', text: 'Move the bandit and take a card. Play three to earn Largest Army.' },
  builder: { label: 'Road Builder', text: 'Lay two roads for free.' },
  harvest: { label: 'Bumper Harvest', text: 'Take any two resources from the bank.' },
  market: { label: 'Market Grab', text: 'Name a resource. Every rival hands you all of theirs.' },
  monument: { label: 'Monument', text: 'Worth 1 glory. It stays secret until someone wins.' },
};

export interface Shape {
  d: string;
  fill: string;
  stroke?: string;
  width?: number;
}

const f = (n: number) => +n.toFixed(1);
export const circle = (cx: number, cy: number, r: number) => `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const oval = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** A log running back and to the right, with its sawn end facing us. */
function log(x: number, y: number) {
  const r = 10;
  const [vx, vy] = [19, -11];
  const length = Math.hypot(vx, vy);
  const [nx, ny] = [(-vy / length) * r, (vx / length) * r];
  const p = (px: number, py: number) => `${f(px)} ${f(py)}`;
  const edge = '#4a2308';
  return {
    body: [
      { d: `M${p(x + nx, y + ny)}L${p(x + vx + nx, y + vy + ny)}A${r} ${r} 0 0 0 ${p(x + vx - nx, y + vy - ny)}L${p(x - nx, y - ny)}Z`, fill: '#a2581f', stroke: edge, width: 3 },
      { d: `M${p(x - nx * 0.5, y - ny * 0.5)}L${p(x + vx - nx * 0.5, y + vy - ny * 0.5)}`, fill: 'none', stroke: '#d58a45', width: 3.2 },
    ],
    end: [
      { d: circle(x, y, r), fill: '#ffd591', stroke: edge, width: 3 },
      { d: circle(x, y, 5.8), fill: 'none', stroke: '#cf8b3d', width: 2.2 },
      { d: circle(x, y, 2), fill: '#cf8b3d' },
    ],
  };
}

function brick(x: number, y: number): Shape[] {
  const [w, h, d] = [25, 14, 7];
  const edge = '#6b1d05';
  return [
    { d: `M${x} ${y}l${d} ${-d}h${w}l${-d} ${d}Z`, fill: '#ffb486', stroke: edge, width: 2.6 },
    { d: `M${x + w} ${y}l${d} ${-d}v${h}l${-d} ${d}Z`, fill: '#b5360c', stroke: edge, width: 2.6 },
    { d: `M${x} ${y}h${w}v${h}h${-w}Z`, fill: '#f0602a', stroke: edge, width: 2.6 },
    { d: `M${x + 4} ${y + 4}h10`, fill: 'none', stroke: '#ffa675', width: 2.6 },
  ];
}

/** An ear of grain: one seed at the tip and two pairs below, leaning as a whole. */
function ear(x: number, y: number, lean: number): Shape[] {
  const turn = (px: number, py: number, a: number) => {
    const r = (a * Math.PI) / 180;
    return [px * Math.cos(r) - py * Math.sin(r), px * Math.sin(r) + py * Math.cos(r)] as const;
  };
  return ([[0, -13, 0], [-5.2, -5, -34], [5.2, -5, 34], [-5.2, 4, -34], [5.2, 4, 34]] as const).map(([gx, gy, a]) => {
    const [cx, cy] = turn(gx, gy, lean);
    const p = (px: number, py: number) => {
      const [qx, qy] = turn(px, py, a + lean);
      return `${f(x + cx + qx)} ${f(y + cy + qy)}`;
    };
    return { d: `M${p(0, -7.5)}C${p(5.8, -4)} ${p(5.8, 4)} ${p(0, 7.5)}C${p(-5.8, 4)} ${p(-5.8, -4)} ${p(0, -7.5)}Z`, fill: '#ffdc3c', stroke: '#7d4a00', width: 2.1 };
  });
}

const STALKS = 'M30 59C30 47 23 39 16 32M32 59V23M34 59C34 47 41 39 48 32';
const WOOL: [number, number, number][] = [[18, 32, 11], [29, 24, 12], [39, 29, 10], [40, 39, 10], [29, 41, 11], [18, 41, 9], [29, 32, 14]];

/** The side of the square grid the icons are drawn on. */
export const ICON_BOX = 64;

/** Original artwork for the five resources, shared by the cards, both boards and the interface. */
export const ICONS: Record<Resource, Shape[]> = (() => {
  const near = log(14, 47);
  const far = log(33, 47);
  const top = log(23.5, 30);
  const rock = '#2c3157';
  const gem = '#3d1670';
  return {
    wood: [...near.body, ...far.body, ...near.end, ...far.end, ...top.body, ...top.end],
    brick: [...brick(3, 41), ...brick(29.5, 41), ...brick(16, 27)],
    sheep: [
      { d: 'M18 43h5.500v15H18Z M27 46h5.500v13H27Z M37 43h5.500v15H37Z', fill: '#47332a' },
      // The outline goes down first and wide, so the puffs share one edge.
      ...WOOL.map(([x, y, r]) => ({ d: circle(x, y, r), fill: '#ffffff', stroke: '#3d3d63', width: 5.6 })),
      ...WOOL.map(([x, y, r]) => ({ d: circle(x, y, r), fill: '#ffffff' })),
      { d: 'M14 36q5 5 11 1M25 22q5-3.500 10 0M31 44q4 3 8 0', fill: 'none', stroke: '#c9d0ec', width: 2.4 },
      { d: 'M39 22c-8-1-11 3-11 7c5 3 10 1 13-3Z M54 21c6-2 9 1 9 5c-4 3-9 2-11-2Z', fill: '#5b4336', stroke: '#241710', width: 2.2 },
      { d: oval(47, 30, 10, 12), fill: '#5b4336', stroke: '#241710', width: 2.6 },
      // A forelock: outlined first, then filled over, so it reads as one tuft.
      { d: circle(42.500, 20, 4) + circle(48, 17.500, 5) + circle(53.500, 20.500, 3.500), fill: '#ffffff', stroke: '#3d3d63', width: 4 },
      { d: circle(42.500, 20, 4) + circle(48, 17.500, 5) + circle(53.500, 20.500, 3.500), fill: '#ffffff' },
      { d: circle(43.500, 28, 3) + circle(51.500, 28, 3), fill: '#ffffff' },
      { d: circle(44.300, 28.500, 1.500) + circle(50.800, 28.500, 1.500), fill: '#1c1210' },
      { d: 'M43.500 36q3.500 2.500 7 0', fill: 'none', stroke: '#ffb7a6', width: 2.2 },
    ],
    wheat: [
      { d: STALKS, fill: 'none', stroke: '#7d4a00', width: 6.4 },
      { d: STALKS, fill: 'none', stroke: '#e8a91c', width: 3 },
      ...ear(15.5, 31, -40),
      ...ear(48.5, 31, 40),
      ...ear(32, 19, 0),
      { d: 'M23 43q9 4.500 18 0v8q-9 4.500-18 0Z', fill: '#ee3b52', stroke: '#7a0f1f', width: 2.4 },
    ],
    ore: [
      { d: 'M23 38V15l8-9 8 9-1 22Z', fill: '#bd6cf7', stroke: gem, width: 2.8 },
      { d: 'M31 6l8 9-1 22-7-2Z', fill: '#8d3fd6', stroke: gem, width: 2 },
      { d: 'M26.500 17 30.500 12', fill: 'none', stroke: '#f4e1ff', width: 2.6 },
      { d: 'M39 42l5-20 9-4 4 9-8 19Z', fill: '#da9cff', stroke: gem, width: 2.8 },
      { d: 'M15 37 8 23l7-6 9 14Z', fill: '#e6baff', stroke: gem, width: 2.8 },
      { d: 'M5 53l5-18 12-8 13 5 6 15-4 10-26 1Z', fill: '#9098c4', stroke: rock, width: 3 },
      { d: 'M10 35l12-8 5 15-13 4Z', fill: '#c9d0ee' },
      { d: 'M27 42l14 5-4 10-12-1Z', fill: '#666e9c' },
      { d: 'M33 57l5-14 12-4 10 9-1 9Z', fill: '#a8b0d6', stroke: rock, width: 3 },
      { d: 'M38 43l12-4-2 11Z', fill: '#dde2f7' },
    ],
  };
})();
