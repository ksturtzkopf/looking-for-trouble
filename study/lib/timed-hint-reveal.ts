import type { HintPresentation } from "./study";
import {
  watchedPlaybackGateState,
  type WatchedPlaybackGateState,
} from "./verdict-cooldown";

const TIMED_HINT_REVEAL_DURATION_MS = {
  timed_reveal_6s: 6_000,
  timed_reveal_10s: 10_000,
} as const satisfies Partial<Record<HintPresentation, number>>;
export type TimedHintPresentation =
  keyof typeof TIMED_HINT_REVEAL_DURATION_MS;

export type TimedHintRevealState = WatchedPlaybackGateState;

export function isTimedHintPresentation(
  presentation: HintPresentation,
): presentation is TimedHintPresentation {
  return presentation in TIMED_HINT_REVEAL_DURATION_MS;
}

export function timedHintRevealDurationMs(
  presentation: TimedHintPresentation,
): number;
export function timedHintRevealDurationMs(
  presentation: HintPresentation,
): number | null;
export function timedHintRevealDurationMs(
  presentation: HintPresentation,
): number | null {
  if (!isTimedHintPresentation(presentation)) return null;
  return TIMED_HINT_REVEAL_DURATION_MS[presentation];
}

export function timedHintRevealState(
  watchedPlaybackMs: number,
  presentation: TimedHintPresentation,
): TimedHintRevealState {
  return watchedPlaybackGateState(
    watchedPlaybackMs,
    TIMED_HINT_REVEAL_DURATION_MS[presentation],
  );
}
