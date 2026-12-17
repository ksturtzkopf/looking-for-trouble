export const MIXED_PROTOCOL_VERSIONS = [
  "focused_3mode_60_v1",
  "focused_3mode_60_v2",
  "focused_3mode_60_v3",
  "focused_3mode_60_v4",
] as const;
export type MixedProtocolVersion = (typeof MIXED_PROTOCOL_VERSIONS)[number];
export const MIXED_PROTOCOL_VERSION: MixedProtocolVersion = "focused_3mode_60_v1";
export const MIXED_SCHEDULE_SEED = 20260719;
export const MIXED_SCHEDULE_COUNT = 20;
export const MIXED_FEEDBACK_COUNT = 9;

/** "unaided" or the key of a suggestion source, e.g. "annotations_v2" or "model_v3". */
export type PresentationMode = string;
export const UNAIDED = "unaided";
export const ANNOTATIONS_MODE = "annotations_v2";

/**
 * The schedule design of a protocol. A model-only protocol shows each
 * participant 18 unaided and 42 model-aided clips; otherwise the aided clips
 * are split evenly between the human annotations and the model.
 */
export interface MixedProtocolProfile {
  modelMode: PresentationMode;
  modelOnly: boolean;
}

const MIXED_PROTOCOL_PROFILES: Record<
  MixedProtocolVersion,
  MixedProtocolProfile
> = {
  focused_3mode_60_v1: { modelMode: "model_v1", modelOnly: false },
  focused_3mode_60_v2: { modelMode: "model_v2", modelOnly: false },
  focused_3mode_60_v3: { modelMode: "model_v2", modelOnly: true },
  focused_3mode_60_v4: { modelMode: "model_v3", modelOnly: true },
};

export function mixedProtocolProfile(
  version: MixedProtocolVersion,
): MixedProtocolProfile {
  return MIXED_PROTOCOL_PROFILES[version];
}

export function presentationModes(
  profile: MixedProtocolProfile,
): readonly PresentationMode[] {
  if (profile.modelOnly) {
    return [UNAIDED, profile.modelMode];
  }
  return [UNAIDED, ANNOTATIONS_MODE, profile.modelMode];
}

export function modeCount(
  profile: MixedProtocolProfile,
  presentationMode: PresentationMode,
): number {
  if (presentationMode === UNAIDED) return 6;
  return profile.modelOnly ? 14 : 7;
}

export function feedbackModeCount(
  profile: MixedProtocolProfile,
  presentationMode: PresentationMode,
): number {
  return profile.modelOnly && presentationMode === profile.modelMode ? 2 : 1;
}

export function maximumModeRun(profile: MixedProtocolProfile): number {
  return profile.modelOnly ? 3 : 2;
}
