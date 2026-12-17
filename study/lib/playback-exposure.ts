import type { HintPresentation } from "./study";
import {
  isTimedHintPresentation,
  timedHintRevealState,
  type TimedHintPresentation,
  type TimedHintRevealState,
} from "./timed-hint-reveal";
import {
  verdictCooldownState,
  type VerdictCooldownState,
} from "./verdict-cooldown";

interface PlaybackExposureBase {
  watchedPlaybackMs: number;
  verdictCooldown: VerdictCooldownState;
}

type UntimedHintPresentation = Exclude<
  HintPresentation,
  TimedHintPresentation
>;

interface UntimedPlaybackExposureState extends PlaybackExposureBase {
  hintPresentation: UntimedHintPresentation;
  timedHintReveal: null;
}

interface TimedPlaybackExposureState extends PlaybackExposureBase {
  hintPresentation: TimedHintPresentation;
  timedHintReveal: TimedHintRevealState;
}

export type PlaybackExposureState =
  | UntimedPlaybackExposureState
  | TimedPlaybackExposureState;

export interface PlaybackExposureAdvance {
  state: PlaybackExposureState;
  autoRevealTimedHint: boolean;
}

export function playbackExposureState(
  hintPresentation: HintPresentation,
  watchedPlaybackMs: number,
): PlaybackExposureState {
  const verdictCooldown = verdictCooldownState(watchedPlaybackMs);
  if (isTimedHintPresentation(hintPresentation)) {
    return {
      hintPresentation,
      watchedPlaybackMs,
      verdictCooldown,
      timedHintReveal: timedHintRevealState(
        watchedPlaybackMs,
        hintPresentation,
      ),
    };
  }
  return {
    hintPresentation,
    watchedPlaybackMs,
    verdictCooldown,
    timedHintReveal: null,
  };
}

export function initialPlaybackExposureState(
  hintPresentation: HintPresentation,
): PlaybackExposureState {
  return playbackExposureState(hintPresentation, 0);
}

export function advancePlaybackExposure(
  state: PlaybackExposureState,
  watchedDeltaMs: number,
  context: {
    aided: boolean;
    submitted: boolean;
  },
): PlaybackExposureAdvance {
  const watchedPlaybackMs = state.watchedPlaybackMs + watchedDeltaMs;
  if (state.timedHintReveal === null) {
    return {
      state: {
        hintPresentation: state.hintPresentation,
        watchedPlaybackMs,
        verdictCooldown: verdictCooldownState(watchedPlaybackMs),
        timedHintReveal: null,
      },
      autoRevealTimedHint: false,
    };
  }
  const timedHintReveal = timedHintRevealState(
    watchedPlaybackMs,
    state.hintPresentation,
  );
  return {
    state: {
      hintPresentation: state.hintPresentation,
      watchedPlaybackMs,
      verdictCooldown: verdictCooldownState(watchedPlaybackMs),
      timedHintReveal,
    },
    autoRevealTimedHint:
      context.aided &&
      !context.submitted &&
      !state.timedHintReveal.ready &&
      timedHintReveal.ready,
  };
}
