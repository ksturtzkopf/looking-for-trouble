const EASE_OUT = [0.215, 0.61, 0.355, 1] as const;
const EASE_IN_OUT = [0.645, 0.045, 0.355, 1] as const;

interface InspectorTransition {
  duration: number;
  ease: readonly [number, number, number, number];
}

export const INSPECTOR_ENTER = {
  duration: 0.22,
  ease: EASE_OUT,
} as const;

export const INSPECTOR_EXIT = {
  duration: 0.18,
  ease: EASE_OUT,
} as const;

export const INSPECTOR_MOVE = {
  duration: 0.18,
  ease: EASE_IN_OUT,
} as const;

export const INSPECTOR_SWITCH = {
  duration: 0.16,
  ease: EASE_IN_OUT,
} as const;

export const INSPECTOR_MASK_IN = {
  duration: 0.14,
  ease: EASE_OUT,
} as const;

export const INSPECTOR_MASK_OUT = {
  duration: 0.18,
  ease: EASE_OUT,
} as const;

export const INSPECTOR_MASK_IN_MS = INSPECTOR_MASK_IN.duration * 1000;
export const INSPECTOR_MASK_COMMIT_MS = INSPECTOR_MASK_IN_MS + 40;

export const INSPECTOR_MOVE_CSS =
  `transform ${INSPECTOR_MOVE.duration * 1000}ms cubic-bezier(${INSPECTOR_MOVE.ease.join(", ")})`;

export function reducedTransition(
  reduced: boolean | null,
  transition: InspectorTransition,
) {
  return reduced ? { ...transition, duration: 0 } : transition;
}
