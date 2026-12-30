"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { MatchPlayer, PlayerSnapshot } from "./match-player";

export const PlayerContext = createContext<MatchPlayer | null>(null);

export function usePlayer(): MatchPlayer {
  const player = useContext(PlayerContext);
  if (!player) throw new Error("This component needs a PlayerContext above it.");
  return player;
}

/**
 * Reads one value from the player. Return a primitive, and round times, so the component renders only when
 * the value it shows changes.
 */
export function usePlayerValue<T extends string | number | boolean | null>(
  select: (snapshot: PlayerSnapshot) => T,
): T {
  const player = usePlayer();
  const read = () => select(player.getSnapshot());
  return useSyncExternalStore(player.subscribe, read, read);
}
