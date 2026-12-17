import {
  feedbackModeCount,
  maximumModeRun,
  MIXED_FEEDBACK_COUNT,
  MIXED_SCHEDULE_COUNT,
  modeCount,
  presentationModes,
  type PresentationMode,
} from "./mixed-protocol";
import type { MixedScheduleBank, MixedScheduleEntry } from "./mixed-schedule";
import { CONDITIONS, type StudyCondition } from "./queue-builder";

function assertCount(
  entries: readonly unknown[],
  expected: number,
  message: string,
): void {
  if (entries.length !== expected) {
    throw new Error(`${message}: expected ${expected}, found ${entries.length}.`);
  }
}

export function createsLongRun(
  ordered: readonly MixedScheduleEntry[],
  candidate: MixedScheduleEntry,
  modeRunLimit: number,
): boolean {
  const conditionRun =
    ordered.length >= 2 &&
    ordered
      .slice(-2)
      .every((entry) => entry.condition === candidate.condition);
  const modeRun =
    ordered.length >= modeRunLimit &&
    ordered
      .slice(-modeRunLimit)
      .every((entry) => entry.presentationMode === candidate.presentationMode);
  return conditionRun || modeRun;
}

export function validateMixedScheduleBank(bank: MixedScheduleBank): void {
  const modes = presentationModes(bank.profile);
  assertCount(
    bank.entries,
    2 * MIXED_SCHEDULE_COUNT * 60,
    "Mixed schedule bank size",
  );

  for (const setting of [1, 2] as const) {
    const settingEntries = bank.entries.filter((entry) => {
      return entry.setting === setting;
    });
    for (let scheduleId = 0; scheduleId < MIXED_SCHEDULE_COUNT; scheduleId += 1) {
      const schedule = settingEntries.filter((entry) => {
        return entry.scheduleId === scheduleId;
      });
      assertCount(schedule, 60, `Setting ${setting} schedule ${scheduleId}`);
      assertCount(
        [...new Set(schedule.map((entry) => entry.familySlug))],
        60,
        `Setting ${setting} schedule ${scheduleId} families`,
      );
      for (const condition of CONDITIONS) {
        const conditionEntries = schedule.filter((entry) => {
          return entry.condition === condition;
        });
        assertCount(conditionEntries, 20, `${condition} clips`);
        for (const presentationMode of modes) {
          const expected = modeCount(bank.profile, presentationMode);
          assertCount(
            conditionEntries.filter((entry) => {
              return entry.presentationMode === presentationMode;
            }),
            expected,
            `${condition}/${presentationMode} clips`,
          );
        }
      }

      const feedback = schedule.filter((entry) => {
        return entry.position <= MIXED_FEEDBACK_COUNT;
      });
      for (const condition of CONDITIONS) {
        for (const presentationMode of modes) {
          assertCount(
            feedback.filter((entry) => {
              return (
                entry.condition === condition &&
                entry.presentationMode === presentationMode
              );
            }),
            feedbackModeCount(bank.profile, presentationMode),
            `Feedback ${condition}/${presentationMode} cell`,
          );
        }
      }

      const modeRunLimit = maximumModeRun(bank.profile);
      for (let index = 2; index < schedule.length; index += 1) {
        if (
          createsLongRun(
            schedule.slice(0, index),
            schedule[index],
            modeRunLimit,
          )
        ) {
          throw new Error(
            `Setting ${setting} schedule ${scheduleId} exceeds its run limit.`,
          );
        }
      }
    }

    const families = [...new Set(settingEntries.map((entry) => entry.familySlug))];
    assertCount(families, 60, `Setting ${setting} bank families`);
    for (const familySlug of families) {
      const familyEntries = settingEntries.filter((entry) => {
        return entry.familySlug === familySlug;
      });
      for (const presentationMode of modes) {
        const expected = modeCount(bank.profile, presentationMode);
        assertCount(
          familyEntries.filter((entry) => {
            return entry.presentationMode === presentationMode;
          }),
          expected,
          `Setting ${setting} family ${familySlug}/${presentationMode}`,
        );
        assertCount(
          familyEntries.filter((entry) => {
            return (
              entry.position <= MIXED_FEEDBACK_COUNT &&
              entry.presentationMode === presentationMode
            );
          }),
          feedbackModeCount(bank.profile, presentationMode),
          `Setting ${setting} feedback family ${familySlug}/${presentationMode}`,
        );
      }
    }

    for (let position = 1; position <= MIXED_FEEDBACK_COUNT; position += 1) {
      const positionEntries = settingEntries.filter((entry) => {
        return entry.position === position;
      });
      const conditionCounts = new Map<StudyCondition, number>();
      const modeCounts = new Map<PresentationMode, number>();
      for (const entry of positionEntries) {
        conditionCounts.set(
          entry.condition,
          (conditionCounts.get(entry.condition) ?? 0) + 1,
        );
        modeCounts.set(
          entry.presentationMode,
          (modeCounts.get(entry.presentationMode) ?? 0) + 1,
        );
      }
      for (const condition of CONDITIONS) {
        const expected = MIXED_SCHEDULE_COUNT / CONDITIONS.length;
        if (Math.abs((conditionCounts.get(condition) ?? 0) - expected) > 1) {
          throw new Error(
            `Setting ${setting} position ${position} has imbalanced condition: ${JSON.stringify(Object.fromEntries(conditionCounts))}.`,
          );
        }
      }
      for (const presentationMode of modes) {
        const expected =
          (MIXED_SCHEDULE_COUNT *
            feedbackModeCount(bank.profile, presentationMode) *
            CONDITIONS.length) /
          MIXED_FEEDBACK_COUNT;
        if (
          Math.abs((modeCounts.get(presentationMode) ?? 0) - expected) > 1
        ) {
          throw new Error(
            `Setting ${setting} position ${position} has imbalanced presentationMode: ${JSON.stringify(Object.fromEntries(modeCounts))}.`,
          );
        }
      }
    }

    for (const field of ["condition", "presentationMode"] as const) {
      const positions = new Map<string, number[]>();
      for (const entry of settingEntries) {
        const key = entry[field];
        const values = positions.get(key) ?? [];
        values.push(entry.position);
        positions.set(key, values);
      }
      const means = [...positions.values()].map((values) => {
        return values.reduce((sum, value) => sum + value, 0) / values.length;
      });
      if (Math.max(...means) - Math.min(...means) > 2.5) {
        throw new Error(
          `Setting ${setting} has imbalanced mean serial position for ${field}: ${JSON.stringify(means)}.`,
        );
      }
    }
  }
}
