export const PARTICIPATION_XP = 12;
export const CORRECT_BONUS_XP = 14;
export const COMPLETION_XP = 100;
export const BLOCK_CLIPS = 10;

export type VideoLoopMode = "full_clip" | "evidence_bin";
export type PlaybackMode = "full_clip" | "exhibit";
export type DecisionInput = "button" | "keyboard" | "swipe";
export type AoiCloseReason = "manual" | "switch" | "decision";

export const AOI_SOURCES = [
  "annotations_v2",
  "annotations_v1",
  "model_v1",
  "model_v3_gaze_fusion",
] as const;
export type AoiSource = (typeof AOI_SOURCES)[number];
export const DEFAULT_AOI_SOURCE: AoiSource = "annotations_v2";

export const STUDY_COHORTS = ["untrained", "trained"] as const;
export type StudyCohort = (typeof STUDY_COHORTS)[number];
export const DEFAULT_STUDY_COHORT: StudyCohort = "untrained";

export const STUDY_ALLOCATION_METHODS = [
  "pre_flag",
  "configured",
  "fallback",
] as const;
export type StudyAllocationMethod =
  (typeof STUDY_ALLOCATION_METHODS)[number];

export const HINT_PRESENTATIONS = [
  "always_visible",
  "hint_reveal",
  "timed_reveal_6s",
  "timed_reveal_10s",
] as const;
export type HintPresentation = (typeof HINT_PRESENTATIONS)[number];
export const DEFAULT_HINT_PRESENTATION: HintPresentation = "always_visible";

export function isHintPresentation(value: unknown): value is HintPresentation {
  return HINT_PRESENTATIONS.some((presentation) => presentation === value);
}

export const REWARD_NAMES = [
  "Sharp Eye",
  "Skeptic",
  "Detail Hawk",
  "Forgery Buster",
  "Truth Seeker",
  "Eagle Eye",
] as const;

export function rewardForLevel(level: number): string {
  return REWARD_NAMES[Math.min(level - 1, REWARD_NAMES.length - 1)];
}

export interface Aoi {
  id?: string;
  label: string;

  x: number;
  y: number;

  w?: number;
  h?: number;

  t0_ms?: number;
  t1_ms?: number;
}

export interface Standing {
  displayName: string;
  xp: number;
  level: number;
  judgedCount: number;
  totalClips: number;
  rank: number;
  nextPlayer: string | null;
  gapXp: number | null;
  rewardName: string;
  clipsToReward: number;
  rewardPct: number;
}

export interface ServeData {
  serveId: string | null;
  assignmentId: string;
  position: number;
  aided: boolean;
  videoUrl: string;
  durationMs: number | null;
  sceneLabel: string;
  familyId: string;
  videoId: string;
  aois: Aoi[];
  feedbackCount: number;
  nextVideoUrls: string[];
}
export interface LeaderboardRow {
  rank: number;
  display_name: string;
  xp: number;
  level: number;
}

export interface PlayerRow {
  id: string;
  display_name: string;
  xp: number;
  level: number;
  started_at: string | null;
  aoi_source: AoiSource | null;
  study_cohort: StudyCohort;
  study_allocation_method: StudyAllocationMethod;
  protocol_key: string | null;
  feedback_count: number;
  hint_presentation: HintPresentation;
  hint_allocation_method: StudyAllocationMethod;
}
