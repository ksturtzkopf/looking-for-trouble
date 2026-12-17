const EASE_IN_OUT = [0.645, 0.045, 0.355, 1] as const;

export const VIDEO_LOOP_FADE_TOTAL_MS = 150;
export const VIDEO_LOOP_FADE_LEG_MS = VIDEO_LOOP_FADE_TOTAL_MS / 2;

export const VIDEO_LOOP_FADE = {
  duration: VIDEO_LOOP_FADE_LEG_MS / 1000,
  ease: EASE_IN_OUT,
} as const;
