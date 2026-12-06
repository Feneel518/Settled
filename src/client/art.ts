// Card faces: painted cards in the board's style, shared by the hand, dialogs and menus.
import type { CardKind, Resource } from '../engine/types.ts';
import { ACTION_CARD, CARD_BACK, RESOURCE_CARD } from './sprites.ts';

export const RESOURCE_ART: Record<Resource, string> = RESOURCE_CARD;

export const CARD_ART: Record<CardKind, string> = ACTION_CARD;

/** Face-down cards, for counting what players and the bank hold. */
export const BACK_ART = CARD_BACK;
