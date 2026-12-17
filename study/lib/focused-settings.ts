import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CONDITIONS,
  RUN_LENGTH,
  type StudyCondition,
  type StudySetting,
} from "./queue-builder";

const EXPECTED_HEADER =
  "order,video_id,condition,source_type,file_path";

export type FocusedSettingEntry = {
  position: number;
  familySlug: string;
  condition: StudyCondition;
};

export function parseFocusedSettingCsv(csv: string): FocusedSettingEntry[] {
  const lines = csv.trim().split(/\r?\n/);

  if (lines[0] !== EXPECTED_HEADER) {
    throw new Error("Focused setting CSV has an unexpected header.");
  }

  const entries = lines.slice(1).map((line) => {
    const [order, familySlug, condition] = line.split(",");
    const position = Number(order);

    if (!CONDITIONS.includes(condition as StudyCondition)) {
      throw new Error(`Focused setting has an unknown condition: ${condition}`);
    }

    return {
      position,
      familySlug,
      condition: condition as StudyCondition,
    };
  });

  validateFocusedSetting(entries);
  return entries;
}

export function loadFocusedSetting(
  setting: StudySetting,
): FocusedSettingEntry[] {
  const path = join(
    process.cwd(),
    "config",
    "video_order_randomisations",
    `focused_setting_${setting}.csv`,
  );
  return parseFocusedSettingCsv(readFileSync(path, "utf8"));
}

function validateFocusedSetting(entries: FocusedSettingEntry[]): void {
  if (entries.length !== RUN_LENGTH) {
    throw new Error(
      `Focused setting must contain ${RUN_LENGTH} entries, found ${entries.length}.`,
    );
  }

  const families = new Set<string>();
  const conditionCounts = new Map<StudyCondition, number>();

  for (const condition of CONDITIONS) {
    conditionCounts.set(condition, 0);
  }

  entries.forEach((entry, index) => {
    const expectedPosition = index + 1;

    if (entry.position !== expectedPosition) {
      throw new Error(
        `Focused setting position ${entry.position} should be ${expectedPosition}.`,
      );
    }
    if (families.has(entry.familySlug)) {
      throw new Error(`Focused setting repeats family ${entry.familySlug}.`);
    }

    families.add(entry.familySlug);
    conditionCounts.set(
      entry.condition,
      conditionCounts.get(entry.condition)! + 1,
    );
  });

  for (const condition of CONDITIONS) {
    if (conditionCounts.get(condition) !== 20) {
      throw new Error(`Focused setting must contain 20 ${condition} clips.`);
    }
  }

  for (let blockStart = 0; blockStart < RUN_LENGTH; blockStart += 6) {
    const block = entries.slice(blockStart, blockStart + 6);

    for (const condition of CONDITIONS) {
      const count = block.filter(
        (entry) => entry.condition === condition,
      ).length;

      if (count !== 2) {
        throw new Error(
          `Focused setting block ${blockStart / 6 + 1} must contain two ${condition} clips.`,
        );
      }
    }
  }
}
