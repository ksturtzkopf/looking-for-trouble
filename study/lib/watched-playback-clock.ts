export interface WatchedPlaybackClockState {
  previousTimestampMs: number | null;
  previousMediaTimeSeconds: number | null;
}

export interface WatchedPlaybackSample {
  timestampMs: number;
  mediaTimeSeconds: number;
  playing: boolean;
  seeking: boolean;
  buffering: boolean;
  transitioning: boolean;
  visible: boolean;
}

export interface WatchedPlaybackDelta {
  watchedMs: number;
  mediaMs: number;
}

export interface WatchedPlaybackTick extends WatchedPlaybackDelta {
  state: WatchedPlaybackClockState;
}

export function initialWatchedPlaybackClockState(): WatchedPlaybackClockState {
  return {
    previousTimestampMs: null,
    previousMediaTimeSeconds: null,
  };
}

export function watchedPlaybackTick(
  state: WatchedPlaybackClockState,
  sample: WatchedPlaybackSample,
): WatchedPlaybackTick {
  const active =
    sample.playing &&
    !sample.seeking &&
    !sample.buffering &&
    !sample.transitioning &&
    sample.visible;
  const nextState = {
    previousTimestampMs: active ? sample.timestampMs : null,
    previousMediaTimeSeconds: sample.mediaTimeSeconds,
  };
  if (
    !active ||
    state.previousTimestampMs === null ||
    state.previousMediaTimeSeconds === null ||
    sample.mediaTimeSeconds <= state.previousMediaTimeSeconds
  ) {
    return { state: nextState, watchedMs: 0, mediaMs: 0 };
  }
  return {
    state: nextState,
    watchedMs: Math.max(0, sample.timestampMs - state.previousTimestampMs),
    mediaMs:
      (sample.mediaTimeSeconds - state.previousMediaTimeSeconds) * 1_000,
  };
}
