export const VERDICT_COOLDOWN_MS = 1000;

export interface WatchedPlaybackGateState {
  durationMs: number;
  ready: boolean;
  remainingMs: number;
  progress: number;
  remainingSeconds: number;
}

export type VerdictCooldownState = WatchedPlaybackGateState;

export function watchedPlaybackGateState(
  watchedPlaybackMs: number,
  durationMs: number,
): WatchedPlaybackGateState {
  const remainingMs = Math.max(
    0,
    durationMs - watchedPlaybackMs,
  );
  return {
    durationMs,
    ready: remainingMs === 0,
    remainingMs,
    progress: Math.min(1, watchedPlaybackMs / durationMs),
    remainingSeconds: Math.ceil(remainingMs / 100) / 10,
  };
}

export function verdictCooldownState(
  watchedPlaybackMs: number,
): VerdictCooldownState {
  return watchedPlaybackGateState(watchedPlaybackMs, VERDICT_COOLDOWN_MS);
}
