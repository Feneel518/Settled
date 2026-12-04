// What the game screen needs from a board, whether it is drawn flat or in 3D.
import type { GameEvent, GameView } from '../engine/types.ts';

export type BoardStyle = 'flat' | '3d';

export type TargetKind = 'vertex' | 'edge' | 'hex' | 'upgrade';

export interface Target {
  kind: TargetKind;
  id: number;
}

/** Screen space taken by panels, in CSS pixels from each side. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface BoardView {
  /** Whether the island can be spun round. */
  readonly turns: boolean;
  sync(view: GameView, animate: boolean): void;
  effects(events: GameEvent[], view: GameView): void;
  setTargets(targets: Target[], color: number, onPick: ((target: Target, byTouch: boolean) => void) | null): void;
  select(target: Target | null): void;
  /** Marks the best opening corners, strongest first. */
  setHints(vertices: number[]): void;
  /** Where a tile or corner is on screen, in CSS pixels. */
  screenPoint(kind: 'hex' | 'vertex', id: number): { x: number; y: number } | null;
  setInsets(insets: Insets): void;
  turnBy(radians: number): void;
  resetView(): void;
}
