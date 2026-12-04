// Card paintings, made for this game with ElevenLabs image generation.
// The build embeds them, so the single-file version needs no network.
import type { CardKind, Resource } from '../engine/types.ts';
import brick from './art/brick.webp';
import builder from './art/builder.webp';
import harvest from './art/harvest.webp';
import knight from './art/knight.webp';
import market from './art/market.webp';
import monument from './art/monument.webp';
import ore from './art/ore.webp';
import sheep from './art/sheep.webp';
import wheat from './art/wheat.webp';
import wood from './art/wood.webp';

export const RESOURCE_ART: Record<Resource, string> = { wood, brick, sheep, wheat, ore };

export const CARD_ART: Record<CardKind, string> = { knight, builder, harvest, market, monument };
