// The painted art: board tiles, pieces, cards, dice and interface icons.
// Each picture is bundled as a data URL, so the game needs no downloads.
import type { CardKind, Resource, Terrain } from '../engine/types.ts';
import bandit from './assets/bandit.webp';
import card_back from './assets/card-back.webp';
import card_brick from './assets/card-brick.webp';
import card_builder from './assets/card-builder.webp';
import card_devback from './assets/card-devback.webp';
import card_harvest from './assets/card-harvest.webp';
import card_knight from './assets/card-knight.webp';
import card_market from './assets/card-market.webp';
import card_monument from './assets/card-monument.webp';
import card_ore from './assets/card-ore.webp';
import card_sheep from './assets/card-sheep.webp';
import card_wheat from './assets/card-wheat.webp';
import card_wood from './assets/card-wood.webp';
import die_red_1 from './assets/die-red-1.webp';
import die_red_2 from './assets/die-red-2.webp';
import die_red_3 from './assets/die-red-3.webp';
import die_red_4 from './assets/die-red-4.webp';
import die_red_5 from './assets/die-red-5.webp';
import die_red_6 from './assets/die-red-6.webp';
import die_white_1 from './assets/die-white-1.webp';
import die_white_2 from './assets/die-white-2.webp';
import die_white_3 from './assets/die-white-3.webp';
import die_white_4 from './assets/die-white-4.webp';
import die_white_5 from './assets/die-white-5.webp';
import die_white_6 from './assets/die-white-6.webp';
import fort_blue from './assets/fort-blue.webp';
import fort_orange from './assets/fort-orange.webp';
import fort_purple from './assets/fort-purple.webp';
import fort_red from './assets/fort-red.webp';
import icon_brick from './assets/icon-brick.webp';
import icon_ore from './assets/icon-ore.webp';
import icon_sheep from './assets/icon-sheep.webp';
import icon_wheat from './assets/icon-wheat.webp';
import icon_wood from './assets/icon-wood.webp';
import road_blue from './assets/road-blue.webp';
import road_orange from './assets/road-orange.webp';
import road_purple from './assets/road-purple.webp';
import road_red from './assets/road-red.webp';
import ship_any from './assets/ship-any.webp';
import ship_wood from './assets/ship-wood.webp';
import ship_brick from './assets/ship-brick.webp';
import ship_sheep from './assets/ship-sheep.webp';
import ship_wheat from './assets/ship-wheat.webp';
import ship_ore from './assets/ship-ore.webp';
import tile_clay from './assets/tile-clay.webp';
import tile_desert from './assets/tile-desert.webp';
import tile_fields from './assets/tile-fields.webp';
import tile_forest from './assets/tile-forest.webp';
import tile_mountain from './assets/tile-mountain.webp';
import tile_pasture from './assets/tile-pasture.webp';
import ui_bank from './assets/ui-bank.webp';
import ui_book from './assets/ui-book.webp';
import ui_chat from './assets/ui-chat.webp';
import ui_close from './assets/ui-close.webp';
import ui_crown from './assets/ui-crown.webp';
import ui_dice from './assets/ui-dice.webp';
import ui_door from './assets/ui-door.webp';
import ui_friends from './assets/ui-friends.webp';
import ui_gear from './assets/ui-gear.webp';
import ui_hammer from './assets/ui-hammer.webp';
import ui_hourglass from './assets/ui-hourglass.webp';
import ui_podium from './assets/ui-podium.webp';
import ui_rematch from './assets/ui-rematch.webp';
import ui_scroll from './assets/ui-scroll.webp';
import ui_shield from './assets/ui-shield.webp';
import ui_sound from './assets/ui-sound.webp';
import ui_star from './assets/ui-star.webp';
import ui_trade from './assets/ui-trade.webp';
import ui_trophy from './assets/ui-trophy.webp';
import ui_user from './assets/ui-user.webp';
import village_blue from './assets/village-blue.webp';
import village_orange from './assets/village-orange.webp';
import village_purple from './assets/village-purple.webp';
import village_red from './assets/village-red.webp';

export const TILE_IMG: Record<Terrain, string> = { forest: tile_forest, clay: tile_clay, pasture: tile_pasture, fields: tile_fields, mountain: tile_mountain, desert: tile_desert };

/** Pieces for each player colour, in the order of PLAYER_COLORS. */
export const PIECE_IMG = [
  { village: village_red, fort: fort_red, road: road_red },
  { village: village_blue, fort: fort_blue, road: road_blue },
  { village: village_orange, fort: fort_orange, road: road_orange },
  { village: village_purple, fort: fort_purple, road: road_purple },
] as const;

export const RESOURCE_ICON: Record<Resource, string> = { wood: icon_wood, brick: icon_brick, sheep: icon_sheep, wheat: icon_wheat, ore: icon_ore };
export const RESOURCE_CARD: Record<Resource, string> = { wood: card_wood, brick: card_brick, sheep: card_sheep, wheat: card_wheat, ore: card_ore };
export const ACTION_CARD: Record<CardKind, string> = { knight: card_knight, builder: card_builder, harvest: card_harvest, market: card_market, monument: card_monument };
export const CARD_BACK = { resource: card_back, action: card_devback };

export const DIE_IMG = { white: [die_white_1, die_white_2, die_white_3, die_white_4, die_white_5, die_white_6], red: [die_red_1, die_red_2, die_red_3, die_red_4, die_red_5, die_red_6] };

export const BANDIT_IMG = bandit;
/** Harbour ships, each with its trade on the sail. */
export const SHIP_IMG: Record<Resource | 'any', string> = { any: ship_any, wood: ship_wood, brick: ship_brick, sheep: ship_sheep, wheat: ship_wheat, ore: ship_ore };

export const UI_ICON = {
  bank: ui_bank,
  book: ui_book,
  chat: ui_chat,
  close: ui_close,
  crown: ui_crown,
  dice: ui_dice,
  door: ui_door,
  friends: ui_friends,
  gear: ui_gear,
  hammer: ui_hammer,
  hourglass: ui_hourglass,
  podium: ui_podium,
  rematch: ui_rematch,
  scroll: ui_scroll,
  shield: ui_shield,
  sound: ui_sound,
  star: ui_star,
  trade: ui_trade,
  trophy: ui_trophy,
  user: ui_user,
};
