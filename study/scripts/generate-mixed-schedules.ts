import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loadFocusedSetting } from "../lib/focused-settings";
import {
  generateMixedScheduleBank,
  MIXED_PROTOCOL_VERSION,
  MIXED_PROTOCOL_VERSIONS,
  type MixedProtocolVersion,
  mixedProtocolProfile,
  mixedScheduleSha256,
  serializeMixedScheduleBank,
} from "../lib/mixed-schedule";

function resolveVersion(argument: string | undefined): MixedProtocolVersion {
  if (argument === undefined) return MIXED_PROTOCOL_VERSION;
  if (!MIXED_PROTOCOL_VERSIONS.includes(argument as MixedProtocolVersion)) {
    throw new Error(
      `unknown protocol version ${argument}; expected one of ${MIXED_PROTOCOL_VERSIONS.join(", ")}`,
    );
  }
  return argument as MixedProtocolVersion;
}

const version = resolveVersion(process.argv[2]);
const profile = mixedProtocolProfile(version);
const modelMode = profile.modelMode;

const setting1Path = join(
  process.cwd(),
  "config",
  "video_order_randomisations",
  "focused_setting_1.csv",
);
const setting2Path = join(
  process.cwd(),
  "config",
  "video_order_randomisations",
  "focused_setting_2.csv",
);
const bank = generateMixedScheduleBank(
  {
    1: loadFocusedSetting(1),
    2: loadFocusedSetting(2),
  },
  version,
);

let modeCountsPerCondition: Record<string, number>;
let balancedPrefix: string;
let clipRotationAcrossSchedules: string;
let generatorConfiguration: Record<string, unknown>;
if (profile.modelOnly) {
  modeCountsPerCondition = {
    unaided: 6,
    [modelMode]: 14,
  };
  balancedPrefix =
    "positions 1-9 contain one unaided and two model trials per condition";
  clipRotationAcrossSchedules = "6/14";
  generatorConfiguration = {
    mode_counts_per_condition: modeCountsPerCondition,
    first_nine: balancedPrefix,
    remainder:
      "single constrained shuffle; no condition run over two and no mode run over three",
    clip_rotation_across_schedules: clipRotationAcrossSchedules,
    mean_serial_position_max_range: 2.5,
  };
} else {
  modeCountsPerCondition = {
    unaided: 6,
    annotations_v2: 7,
    [modelMode]: 7,
  };
  balancedPrefix = "one condition-by-presentation-mode cell each";
  clipRotationAcrossSchedules = "6/7/7";
  generatorConfiguration = {
    mode_counts_per_condition: modeCountsPerCondition,
    first_nine: balancedPrefix,
    remainder: "single constrained shuffle; no condition or mode run over two",
    clip_rotation_across_schedules: clipRotationAcrossSchedules,
    mean_serial_position_max_range: 2.5,
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const outputRoot = join(process.cwd(), "config", "schedule_banks");
const manifest = {
  protocol_version: bank.protocolVersion,
  seed: bank.seed,
  schedule_count_per_setting: 20,
  run_length: 60,
  feedback_count: 9,
  generator_configuration: generatorConfiguration,
  focused_setting_sha256: {
    1: sha256(readFileSync(setting1Path, "utf8")),
    2: sha256(readFileSync(setting2Path, "utf8")),
  },
  schedule_bank_sha256: mixedScheduleSha256(bank),
};

writeFileSync(
  join(outputRoot, `${version}.csv`),
  serializeMixedScheduleBank(bank),
);
writeFileSync(
  join(outputRoot, `${version}.manifest.json`),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
