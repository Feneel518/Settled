// Card faces, drawn here as flat vector art so they stay crisp at every size and
// need no downloads.
import type { CardKind, Resource } from '../engine/types.ts';
import { circle, ICON_BOX, ICONS, type Shape } from './theme.ts';

const EDGE = '#2b2358';
const GOLD = '#ffd13b';

const paint = (s: Shape) =>
  `<path d="${s.d}" fill="${s.fill}"${s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.width ?? 2.5}" stroke-linejoin="round" stroke-linecap="round"` : ''}/>`;

const picture = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Soft beams behind the picture. */
const BEAMS = Array.from({ length: 12 }, (_, i) => {
  const at = (deg: number) => `${(30 + 70 * Math.cos((deg * Math.PI) / 180)).toFixed(1)} ${(37 + 70 * Math.sin((deg * Math.PI) / 180)).toFixed(1)}`;
  return `M30 37L${at(i * 30 - 6.5)}L${at(i * 30 + 6.5)}Z`;
}).join('');

function sheet(light: string, dark: string, inner: string): string {
  return picture(
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 60 80">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>` +
      `<rect width="60" height="80" fill="url(#g)"/>${inner}` +
      `<rect x="3.2" y="3.2" width="53.6" height="73.6" rx="6" fill="none" stroke="#fff" stroke-opacity=".62" stroke-width="1.5"/></svg>`,
  );
}

function face(light: string, dark: string, emblem: Shape[]): string {
  const k = 0.78;
  return sheet(
    light,
    dark,
    `<path d="${BEAMS}" fill="#fff" fill-opacity=".11"/>` +
      `<circle cx="30" cy="37" r="23.5" fill="#fff" fill-opacity=".34"/>` +
      `<ellipse cx="30" cy="59" rx="19" ry="3.6" fill="#000" fill-opacity=".17"/>` +
      `<g transform="translate(${30 - (ICON_BOX / 2) * k} ${37 - 33.5 * k}) scale(${k})">${emblem.map(paint).join('')}</g>`,
  );
}

export const RESOURCE_ART: Record<Resource, string> = {
  wood: face('#8ee87f', '#118f3d', ICONS.wood),
  brick: face('#ffc29a', '#dc4a17', ICONS.brick),
  sheep: face('#dcfa82', '#58ac12', ICONS.sheep),
  wheat: face('#ffee9e', '#ef9a00', ICONS.wheat),
  ore: face('#cfd4ff', '#4d52d4', ICONS.ore),
};

const star = (cx: number, cy: number, r: number) =>
  'M' + Array.from({ length: 10 }, (_, i) => {
    const a = (i * 36 - 90) * (Math.PI / 180);
    const reach = i % 2 ? r * 0.45 : r;
    return `${(cx + reach * Math.cos(a)).toFixed(1)} ${(cy + reach * Math.sin(a)).toFixed(1)}`;
  }).join('L') + 'Z';

const EMBLEMS: Record<CardKind, Shape[]> = {
  knight: [
    { d: 'M32 17C27 7 37 0 54 6c-8 1-11 4-9 10c-4-3-8-3-13 1Z', fill: '#ff3f60', stroke: '#7a0f22', width: 2.8 },
    { d: 'M13 36c0-15 8-22 19-22s19 7 19 22v18q-9 7-19 7t-19-7Z', fill: '#e4ebfa', stroke: EDGE, width: 3 },
    { d: 'M32 14c11 0 19 7 19 22v18q-4 3-9 5V36c0-11-3-19-10-22Z', fill: '#b3bfdd' },
    { d: 'M18 34h28v8H36v14h-8V42H18Z', fill: EDGE },
    { d: circle(19, 50, 1.8) + circle(45, 50, 1.8), fill: EDGE },
    { d: 'M19 27q4-7 10-8', fill: 'none', stroke: '#ffffff', width: 3 },
  ],
  builder: [
    { d: 'M8 54 38 24', fill: 'none', stroke: '#7a2b00', width: 15 },
    { d: 'M8 54 38 24', fill: 'none', stroke: '#ff8a1f', width: 9 },
    { d: 'M28 60 58 36', fill: 'none', stroke: '#0a2f80', width: 15 },
    { d: 'M28 60 58 36', fill: 'none', stroke: '#2f8bff', width: 9 },
    { d: 'M27 22 53 52', fill: 'none', stroke: '#5c3306', width: 10 },
    { d: 'M27 22 53 52', fill: 'none', stroke: '#e0a04c', width: 5 },
    { d: 'M11 20 27 5l12 9-5 5-5-3-9 9 3 5-4 3Z', fill: '#e4ebfa', stroke: EDGE, width: 3 },
  ],
  harvest: [
    { d: circle(20, 29, 10), fill: '#ff4a4a', stroke: '#7a1010', width: 2.8 },
    { d: circle(44, 29, 10), fill: '#ff9d1f', stroke: '#7a4200', width: 2.8 },
    { d: circle(32, 21, 11), fill: '#8ede2e', stroke: '#2f5f00', width: 2.8 },
    { d: 'M32 11q1-6 7-7q0 7-7 7Z', fill: '#2fbb45', stroke: '#0c5a1c', width: 2 },
    { d: 'M16 25q1-4 5-5M28 16q1-4 6-4', fill: 'none', stroke: '#ffffff', width: 2.4 },
    { d: 'M11 37h42l-6 22H17Z', fill: '#d58b34', stroke: '#572e00', width: 3 },
    { d: 'M15 45h34M17 52h30M24 38l2 20M40 38l-2 20M32 38v20', fill: 'none', stroke: '#8c5210', width: 2.2 },
    { d: 'M7 32h50v8H7Z', fill: '#f0ae55', stroke: '#572e00', width: 3 },
  ],
  market: [
    { d: 'M12 28h5v30h-5ZM47 28h5v30h-5Z', fill: '#c98a44', stroke: '#4f2b05', width: 2.4 },
    { d: 'M10 8h44l5 17H5Z', fill: '#ffffff', stroke: '#7a0f22', width: 3 },
    { d: 'M10 8h9l-3 17H5ZM28 8h8l1 17H27ZM45 8h9l5 17H48Z', fill: '#ff4560' },
    { d: 'M5 25q5.400 11 10.800 0q5.400 11 10.800 0q5.400 11 10.800 0q5.400 11 10.800 0q5.400 11 10.800 0Z', fill: '#ff7186', stroke: '#7a0f22', width: 2.6 },
    { d: 'M8 46h48v13H8Z', fill: '#e8a758', stroke: '#4f2b05', width: 3 },
    { d: circle(23, 43, 6.5) + circle(37, 43, 6.5), fill: GOLD, stroke: '#7d4a00', width: 2.4 },
    { d: circle(30, 38, 7), fill: GOLD, stroke: '#7d4a00', width: 2.4 },
    { d: star(30, 38, 4), fill: '#fff3b0' },
  ],
  monument: [
    { d: 'M8 53h48v7H8Z', fill: '#e6d4a6', stroke: '#5f4a12', width: 2.8 },
    { d: 'M13 47h38v6H13Z', fill: '#fff0c9', stroke: '#5f4a12', width: 2.8 },
    { d: 'M16 30h7v17h-7ZM28.500 30h7v17h-7ZM41 30h7v17h-7Z', fill: '#fff9e8', stroke: '#5f4a12', width: 2.6 },
    { d: 'M9 31 32 17l23 14Z', fill: '#ffe9a8', stroke: '#5f4a12', width: 3 },
    { d: star(32, 10, 9), fill: GOLD, stroke: '#7d4a00', width: 2.4 },
  ],
};

const action = (kind: CardKind) => face('#d9b4ff', '#5a21c4', EMBLEMS[kind]);

export const CARD_ART: Record<CardKind, string> = {
  knight: action('knight'),
  builder: action('builder'),
  harvest: action('harvest'),
  market: action('market'),
  monument: action('monument'),
};

/** Face-down cards, for counting what players and the bank hold. */
export const BACK_ART = {
  resource: sheet('#6ad0ff', '#0f5ed0', `<path d="M30 17 48 27.500v21L30 59 12 48.500v-21Z" fill="${GOLD}" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`),
  action: sheet('#c492ff', '#4d17ad', `<path d="${star(30, 40, 22)}" fill="${GOLD}" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`),
};
