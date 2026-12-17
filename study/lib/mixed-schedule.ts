import { createHash } from "node:crypto";

import type { FocusedSettingEntry } from "./focused-settings";
import {
  maximumModeRun,
  mixedProtocolProfile,
  MIXED_PROTOCOL_VERSION,
  MIXED_SCHEDULE_COUNT,
  MIXED_SCHEDULE_SEED,
  type MixedProtocolProfile,
  type MixedProtocolVersion,
  type PresentationMode,
} from "./mixed-protocol";
import {
  createsLongRun,
  validateMixedScheduleBank,
} from "./mixed-schedule-validation";
import {
  CONDITIONS,
  type StudyCondition,
  type StudySetting,
} from "./queue-builder";

export {
  MIXED_FEEDBACK_COUNT,
  MIXED_PROTOCOL_VERSION,
  MIXED_PROTOCOL_VERSIONS,
  MIXED_SCHEDULE_COUNT,
  MIXED_SCHEDULE_SEED,
  mixedProtocolProfile,
  type MixedProtocolProfile,
  type MixedProtocolVersion,
  type PresentationMode,
} from "./mixed-protocol";
export { validateMixedScheduleBank } from "./mixed-schedule-validation";

export interface MixedScheduleEntry {
  setting: StudySetting;
  scheduleId: number;
  position: number;
  familySlug: string;
  condition: StudyCondition;
  presentationMode: PresentationMode;
}

export interface MixedScheduleBank {
  protocolVersion: string;
  profile: MixedProtocolProfile;
  seed: typeof MIXED_SCHEDULE_SEED;
  entries: MixedScheduleEntry[];
}

function modeProfile(
  profile: MixedProtocolProfile,
): readonly PresentationMode[] {
  const model = profile.modelMode;
  if (profile.modelOnly) {
    return [
      "unaided",
      model,
      model,
      "unaided",
      model,
      model,
      "unaided",
      model,
      model,
      "unaided",
      model,
      model,
      "unaided",
      model,
      model,
      "unaided",
      model,
      model,
      model,
      model,
    ];
  }
  return [
    "unaided",
    "annotations_v2",
    model,
    "annotations_v2",
    model,
    "unaided",
    model,
    "annotations_v2",
    "unaided",
    "annotations_v2",
    model,
    "unaided",
    "annotations_v2",
    model,
    "annotations_v2",
    "unaided",
    model,
    "annotations_v2",
    "unaided",
    model,
  ];
}

const CONDITION_OFFSETS: Record<StudyCondition, number> = {
  real: 0,
  pika: 7,
  kling: 13,
};

const CSV_HEADER =
  "setting,schedule_id,position,family_slug,condition,presentation_mode";

interface FeedbackSlot {
  condition: StudyCondition;
  presentationMode: PresentationMode;
  profileAnchor: number;
}

function feedbackSlots(
  profile: MixedProtocolProfile,
): readonly FeedbackSlot[] {
  const model = profile.modelMode;
  if (profile.modelOnly) {
    return [
      { condition: "pika", presentationMode: model, profileAnchor: 1 },
      { condition: "real", presentationMode: model, profileAnchor: 1 },
      { condition: "kling", presentationMode: "unaided", profileAnchor: 0 },
      { condition: "real", presentationMode: model, profileAnchor: 2 },
      { condition: "kling", presentationMode: model, profileAnchor: 1 },
      { condition: "pika", presentationMode: "unaided", profileAnchor: 0 },
      { condition: "kling", presentationMode: model, profileAnchor: 2 },
      { condition: "pika", presentationMode: model, profileAnchor: 2 },
      { condition: "real", presentationMode: "unaided", profileAnchor: 0 },
    ];
  }
  return [
    { condition: "real", presentationMode: "unaided", profileAnchor: 0 },
    { condition: "pika", presentationMode: "annotations_v2", profileAnchor: 1 },
    { condition: "kling", presentationMode: model, profileAnchor: 2 },
    { condition: "real", presentationMode: "annotations_v2", profileAnchor: 1 },
    { condition: "pika", presentationMode: model, profileAnchor: 2 },
    { condition: "kling", presentationMode: "unaided", profileAnchor: 0 },
    { condition: "real", presentationMode: model, profileAnchor: 2 },
    { condition: "pika", presentationMode: "unaided", profileAnchor: 0 },
    { condition: "kling", presentationMode: "annotations_v2", profileAnchor: 1 },
  ];
}

function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function constrainedShuffle(
  values: readonly MixedScheduleEntry[],
  prefix: readonly MixedScheduleEntry[],
  random: () => number,
  modeRunLimit: number,
): MixedScheduleEntry[] {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const remaining = [...values];
    const result = [...prefix];

    while (remaining.length > 0) {
      const validIndices = remaining.flatMap((entry, index) => {
        return createsLongRun(result, entry, modeRunLimit) ? [] : [index];
      });
      if (validIndices.length === 0) break;

      const chosenListIndex = Math.floor(random() * validIndices.length);
      const chosenIndex = validIndices[chosenListIndex];
      const [chosen] = remaining.splice(chosenIndex, 1);
      result.push(chosen);
    }

    if (remaining.length === 0) return result.slice(prefix.length);
  }

  throw new Error("Could not produce a constrained mixed-protocol order.");
}

function feedbackOrder(
  entries: readonly MixedScheduleEntry[],
  scheduleId: number,
): MixedScheduleEntry[] {
  const rotation = scheduleId < 18 ? scheduleId % 9 : scheduleId - 18;
  return entries.map((_, index) => {
    return entries[(index + rotation) % entries.length];
  });
}

function entriesByCondition(
  settingEntries: readonly FocusedSettingEntry[],
): Record<StudyCondition, FocusedSettingEntry[]> {
  return {
    real: settingEntries
      .filter((entry) => entry.condition === "real")
      .toSorted((left, right) => left.familySlug.localeCompare(right.familySlug)),
    pika: settingEntries
      .filter((entry) => entry.condition === "pika")
      .toSorted((left, right) => left.familySlug.localeCompare(right.familySlug)),
    kling: settingEntries
      .filter((entry) => entry.condition === "kling")
      .toSorted((left, right) => left.familySlug.localeCompare(right.familySlug)),
  };
}

function scheduleEntries(
  setting: StudySetting,
  scheduleId: number,
  sourceEntries: readonly FocusedSettingEntry[],
  random: () => number,
  protocol: MixedProtocolProfile,
): MixedScheduleEntry[] {
  const profile = modeProfile(protocol);
  const byCondition = entriesByCondition(sourceEntries);
  const assigned = new Map<string, MixedScheduleEntry>();

  for (const condition of CONDITIONS) {
    const entries = byCondition[condition];
    entries.forEach((entry, localIndex) => {
      const profileIndex =
        (localIndex + scheduleId + CONDITION_OFFSETS[condition]) %
        profile.length;
      assigned.set(entry.familySlug, {
        setting,
        scheduleId,
        position: 0,
        familySlug: entry.familySlug,
        condition,
        presentationMode: profile[profileIndex],
      });
    });
  }

  const feedbackEntries = feedbackSlots(protocol).map((slot) => {
    const localIndex =
      (slot.profileAnchor -
        scheduleId -
        CONDITION_OFFSETS[slot.condition] +
        profile.length * 2) %
      profile.length;
    const source = byCondition[slot.condition][localIndex];
    return assigned.get(source.familySlug)!;
  });

  const orderedFeedback = feedbackOrder(feedbackEntries, scheduleId);
  const feedbackFamilies = new Set(
    orderedFeedback.map((entry) => entry.familySlug),
  );
  const remainder = [...assigned.values()].filter((entry) => {
    return !feedbackFamilies.has(entry.familySlug);
  });
  const remainderOrder = constrainedShuffle(
    remainder,
    orderedFeedback,
    random,
    maximumModeRun(protocol),
  );

  return [...orderedFeedback, ...remainderOrder].map((entry, index) => ({
    ...entry,
    position: index + 1,
  }));
}

export function generateMixedScheduleBank(
  settings: Readonly<Record<StudySetting, readonly FocusedSettingEntry[]>>,
  version: MixedProtocolVersion = MIXED_PROTOCOL_VERSION,
): MixedScheduleBank {
  return generateScheduleBank(settings, version, mixedProtocolProfile(version));
}

/** Builds the 2 x 20 x 60 schedule bank for any protocol key and design profile. */
export function generateScheduleBank(
  settings: Readonly<Record<StudySetting, readonly FocusedSettingEntry[]>>,
  protocolKey: string,
  profile: MixedProtocolProfile,
): MixedScheduleBank {
  const random = mulberry32(MIXED_SCHEDULE_SEED);
  const entries: MixedScheduleEntry[] = [];

  for (const setting of [1, 2] as const) {
    for (let scheduleId = 0; scheduleId < MIXED_SCHEDULE_COUNT; scheduleId += 1) {
      const schedule = scheduleEntries(
        setting,
        scheduleId,
        settings[setting],
        random,
        profile,
      );
      entries.push(...schedule);
    }
  }

  const bank: MixedScheduleBank = {
    protocolVersion: protocolKey,
    profile,
    seed: MIXED_SCHEDULE_SEED,
    entries,
  };
  validateMixedScheduleBank(bank);
  return bank;
}

export function serializeMixedScheduleBank(bank: MixedScheduleBank): string {
  const rows = bank.entries.map((entry) => {
    return [
      entry.setting,
      entry.scheduleId,
      entry.position,
      entry.familySlug,
      entry.condition,
      entry.presentationMode,
    ].join(",");
  });
  return `${CSV_HEADER}\n${rows.join("\n")}\n`;
}

export function mixedScheduleSha256(bank: MixedScheduleBank): string {
  return createHash("sha256")
    .update(serializeMixedScheduleBank(bank), "utf8")
    .digest("hex");
}
