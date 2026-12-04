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
}

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const logEnd = (x: number, y: number): Shape[] => [
  { d: circle(x, y, 5), fill: '#8a4a17' },
  { d: circle(x, y, 3.8), fill: '#ffc977' },
  { d: circle(x, y, 2.1), fill: '#e08f3c' },
  { d: circle(x, y, 0.9), fill: '#ffc977' },
];

/** Original icons on a 24 x 24 grid, drawn both as SVG and on canvas. */
export const ICONS: Record<Resource, Shape[]> = {
  wood: [...logEnd(7, 16.5), ...logEnd(17, 16.5), ...logEnd(12, 8)],
  brick: [
    { d: 'M2 13h9.5v7H2Z M12.5 13H22v7h-9.5Z M7.2 5h9.6v7H7.2Z', fill: '#d93a10' },
    { d: 'M2 13h9.5v2.200H2Z M12.5 13H22v2.200h-9.5Z M7.2 5h9.6v2.200H7.2Z', fill: '#ff9a5c' },
  ],
  sheep: [
    { d: 'M7.2 16h2v6h-2Z M13.2 16h2v6h-2Z', fill: '#4a3020' },
    { d: circle(7, 12.5, 4.6) + circle(11.5, 9, 4.8) + circle(11.5, 15, 4.4) + circle(15, 12.5, 4) + circle(7.5, 16, 3), fill: '#ffffff' },
    { d: 'M15.5 7.2C19.5 6.4 22.6 9 22 12.6C21.5 15.6 18 16.2 16 14C14.4 12.2 14.2 8.6 15.5 7.2Z', fill: '#4a3020' },
    { d: circle(18.9, 10.3, 1.1), fill: '#ffffff' },
    { d: circle(15.6, 7, 2.1) + circle(18.3, 6.6, 1.7), fill: '#ffffff' },
  ],
  wheat: [
    { d: 'M11.2 8h1.6v15h-1.6Z', fill: '#c27a00' },
    {
      d: 'M12 1C14.5 3.5 14.5 6 12 8.5C9.5 6 9.5 3.5 12 1Z M11.5 12C7 12 5 9.5 5 6.5C9 6.5 11.5 9 11.5 12Z M12.5 12C17 12 19 9.5 19 6.5C15 6.5 12.5 9 12.5 12Z M11.5 17.5C7 17.5 5 15 5 12C9 12 11.5 14.5 11.5 17.5Z M12.5 17.5C17 17.5 19 15 19 12C15 12 12.5 14.5 12.5 17.5Z',
      fill: '#fff04a',
    },
  ],
  ore: [
    { d: 'M2 20 5 11l5-3 6 2 6 10Z', fill: '#59628f' },
    { d: 'M5 11l5-3 2 7-5 2Z', fill: '#aab4e0' },
    { d: 'M12 15l4-5 6 10h-7Z', fill: '#7d87b8' },
    { d: 'M11 9 14 2l3 6-2 4h-3Z', fill: '#d58bff' },
    { d: 'M14 2v10h-2L11 9Z', fill: '#f0cdff' },
  ],
};
