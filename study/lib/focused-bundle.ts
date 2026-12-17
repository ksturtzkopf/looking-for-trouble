import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { loadFocusedSetting } from "./focused-settings";
import {
  generateMixedScheduleBank,
  type MixedProtocolVersion,
  mixedScheduleSha256,
  type PresentationMode,
} from "./mixed-schedule";
import type { StudyCondition, StudySetting } from "./queue-builder";

export type FocusedProtocolVersion = MixedProtocolVersion;

export const FOCUSED_SOURCE_KEYS = [
  "annotations_v2",
  "model_v1",
  "model_v2",
  "model_v3",
] as const;
export type FocusedSourceKey = (typeof FOCUSED_SOURCE_KEYS)[number];

interface FocusedVersionConfig {
  protocolKey: FocusedProtocolVersion;
  epoch: number;
  protocolManifestSha256: string;
  sourceKeys: readonly FocusedSourceKey[];
}

const FOCUSED_VERSIONS: Record<FocusedProtocolVersion, FocusedVersionConfig> = {
  focused_3mode_60_v1: {
    protocolKey: "focused_3mode_60_v1",
    epoch: 1,
    protocolManifestSha256:
      "b58a02119c488fb0b495bf7b01886399f62a5ff194754838e31a180bffab9be0",
    sourceKeys: ["annotations_v2", "model_v1"],
  },
  focused_3mode_60_v2: {
    protocolKey: "focused_3mode_60_v2",
    epoch: 1,
    protocolManifestSha256:
      "86feae6515866c79ca812a4a5295f0e055e5128ded24890b32ddd3ee266bfdcb",
    sourceKeys: ["annotations_v2", "model_v2"],
  },
  focused_3mode_60_v3: {
    protocolKey: "focused_3mode_60_v3",
    epoch: 1,
    protocolManifestSha256:
      "5366b6788a74df2a51ac2b2f6756166d10a6d0e1a937e45ebd6e0ad675e44ffb",
    sourceKeys: ["model_v2"],
  },
  focused_3mode_60_v4: {
    protocolKey: "focused_3mode_60_v4",
    epoch: 1,
    protocolManifestSha256:
      "674c2203af037d1e7eb3e8b89f757f9c5ddeb16d9a1ed1c3edd573a8abb5da21",
    sourceKeys: ["model_v3"],
  },
};

export const DEFAULT_FOCUSED_VERSION: FocusedProtocolVersion =
  "focused_3mode_60_v1";

export interface FocusedSourceEntry {
  clip_key: string;
  family_slug: string;
  condition: StudyCondition;
  video_path: string;
  video_byte_sha256: string;
  video_byte_size: number;
  raw_region_count: number;
  served_region_count: number;
  selected_region_ids: string[];
  dropped_region_ids: string[];
  source_payload_sha256: string;
  served_payload_sha256: string;
  source_payload: unknown[];
  served_payload: unknown[];
  model_backfill_stratum: string | null;
}

export interface FocusedSourceManifest {
  source_key: FocusedSourceKey;
  dataset_version: string;
  source_document_sha256: string;
  exact_model_run: string | null;
  selection_policy: string;
  backfill_run_id: string | null;
  clip_count: number;
  entries: FocusedSourceEntry[];
  manifest_sha256: string;
}

export interface FocusedProtocolBundle {
  protocol_key: FocusedProtocolVersion;
  epoch: number;
  schedule_seed: number;
  schedule_count: number;
  schedule_bank_sha256: string;
  protocol_manifest_sha256: string;
}

export interface FocusedScheduleEntry {
  setting: StudySetting;
  schedule_id: number;
  position: number;
  family_slug: string;
  condition: StudyCondition;
  presentation_mode: PresentationMode;
}

export interface FocusedBundle {
  bundle_version: 1;
  protocol: FocusedProtocolBundle;
  sources: FocusedSourceManifest[];
  schedules: FocusedScheduleEntry[];
}

interface ProtocolManifestFile {
  protocol_key: string;
  epoch: number;
  seed: number;
  settings: number[];
  schedules_per_setting: number;
  run_length: number;
  schedule_bank_sha256: string;
  source_manifests: Record<
    string,
    { dataset_version: string; manifest_sha256: string }
  >;
}

function versionConfig(version: FocusedProtocolVersion): FocusedVersionConfig {
  const config = FOCUSED_VERSIONS[version];
  if (!config) throw new Error(`Unknown focused protocol version ${version}.`);
  return config;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function sourceManifest(sourceKey: FocusedSourceKey): FocusedSourceManifest {
  const path = join(
    process.cwd(),
    "config",
    "source_manifests",
    `${sourceKey}.manifest.json`,
  );
  return JSON.parse(readFileSync(path, "utf8")) as FocusedSourceManifest;
}

function expectedSchedules(
  version: FocusedProtocolVersion,
): FocusedScheduleEntry[] {
  const bank = generateMixedScheduleBank(
    {
      1: loadFocusedSetting(1),
      2: loadFocusedSetting(2),
    },
    version,
  );
  return bank.entries.map((entry) => ({
    setting: entry.setting,
    schedule_id: entry.scheduleId,
    position: entry.position,
    family_slug: entry.familySlug,
    condition: entry.condition,
    presentation_mode: entry.presentationMode,
  }));
}

function validateSourceManifest(source: FocusedSourceManifest): void {
  const { manifest_sha256: manifestHash, ...body } = source;
  if (sha256(canonical(body)) !== manifestHash) {
    throw new Error(`${source.source_key} manifest hash does not match its body.`);
  }
  if (source.clip_count !== 120 || source.entries.length !== 120) {
    throw new Error(`${source.source_key} must contain exactly 120 focused clips.`);
  }

  const clipKeys = new Set<string>();
  for (const entry of source.entries) {
    if (entry.clip_key !== `${entry.family_slug}/${entry.condition}`) {
      throw new Error(`${source.source_key} has an invalid clip key.`);
    }
    if (clipKeys.has(entry.clip_key)) {
      throw new Error(`${source.source_key} repeats ${entry.clip_key}.`);
    }
    clipKeys.add(entry.clip_key);
    if (!/^[0-9a-f]{64}$/.test(entry.video_byte_sha256)) {
      throw new Error(`${entry.clip_key} has an invalid video hash.`);
    }
    if (entry.video_byte_size <= 0) {
      throw new Error(`${entry.clip_key} has an invalid video size.`);
    }
    if (sha256(canonical(entry.source_payload)) !== entry.source_payload_sha256) {
      throw new Error(`${source.source_key}/${entry.clip_key} source payload drifted.`);
    }
    if (sha256(canonical(entry.served_payload)) !== entry.served_payload_sha256) {
      throw new Error(`${source.source_key}/${entry.clip_key} served payload drifted.`);
    }
    if (
      entry.source_payload.length !== entry.served_region_count ||
      entry.served_payload.length !== entry.served_region_count ||
      entry.selected_region_ids.length !== entry.served_region_count ||
      entry.selected_region_ids.length + entry.dropped_region_ids.length !==
        entry.raw_region_count
    ) {
      throw new Error(`${source.source_key}/${entry.clip_key} region counts drifted.`);
    }
  }
}

export function validateFocusedBundle(bundle: FocusedBundle): void {
  if (bundle.bundle_version !== 1) {
    throw new Error("Focused bundle version is unsupported.");
  }
  const config = versionConfig(
    bundle.protocol.protocol_key as FocusedProtocolVersion,
  );
  if (
    bundle.protocol.protocol_key !== config.protocolKey ||
    bundle.protocol.epoch !== config.epoch ||
    bundle.protocol.protocol_manifest_sha256 !== config.protocolManifestSha256
  ) {
    throw new Error("Focused bundle protocol identity drifted.");
  }
  if (bundle.sources.length !== config.sourceKeys.length) {
    throw new Error("Focused bundle source count drifted.");
  }

  const sourceByKey = new Map(
    bundle.sources.map((source) => [source.source_key, source]),
  );
  for (const sourceKey of config.sourceKeys) {
    const source = sourceByKey.get(sourceKey);
    if (!source) throw new Error(`Focused bundle is missing ${sourceKey}.`);
    validateSourceManifest(source);
  }

  const referenceSource = sourceByKey.get(config.sourceKeys[0])!;
  for (const sourceKey of config.sourceKeys.slice(1)) {
    const source = sourceByKey.get(sourceKey)!;
    const entries = new Map(source.entries.map((entry) => [entry.clip_key, entry]));
    for (const referenceEntry of referenceSource.entries) {
      const entry = entries.get(referenceEntry.clip_key);
      if (!entry) {
        throw new Error(`${sourceKey} is missing ${referenceEntry.clip_key}.`);
      }
      for (const field of [
        "family_slug",
        "condition",
        "video_path",
        "video_byte_sha256",
        "video_byte_size",
      ] as const) {
        if (referenceEntry[field] !== entry[field]) {
          throw new Error(`${referenceEntry.clip_key} asset metadata drifted.`);
        }
      }
    }
  }

  const expected = expectedSchedules(config.protocolKey);
  if (JSON.stringify(bundle.schedules) !== JSON.stringify(expected)) {
    throw new Error("Focused bundle schedule bank drifted.");
  }
}

export function buildFocusedBundle(
  version: FocusedProtocolVersion = DEFAULT_FOCUSED_VERSION,
): FocusedBundle {
  const config = versionConfig(version);
  const protocolPath = join(
    process.cwd(),
    "config",
    "protocols",
    `${config.protocolKey}.manifest.json`,
  );
  const protocolFile = readFileSync(protocolPath);
  const protocol = JSON.parse(protocolFile.toString("utf8")) as ProtocolManifestFile;
  const sources = config.sourceKeys.map(sourceManifest);
  const bank = generateMixedScheduleBank(
    {
      1: loadFocusedSetting(1),
      2: loadFocusedSetting(2),
    },
    version,
  );

  if (
    protocol.protocol_key !== config.protocolKey ||
    protocol.epoch !== config.epoch ||
    protocol.seed !== bank.seed ||
    protocol.schedules_per_setting !== 20 ||
    protocol.run_length !== 60 ||
    protocol.settings.join(",") !== "1,2" ||
    protocol.schedule_bank_sha256 !== mixedScheduleSha256(bank) ||
    sha256(protocolFile) !== config.protocolManifestSha256
  ) {
    throw new Error("Focused protocol manifest drifted.");
  }
  for (const source of sources) {
    const expected = protocol.source_manifests[source.source_key];
    if (
      source.dataset_version !== expected.dataset_version ||
      source.manifest_sha256 !== expected.manifest_sha256
    ) {
      throw new Error(`${source.source_key} no longer matches the protocol manifest.`);
    }
  }

  const bundle: FocusedBundle = {
    bundle_version: 1,
    protocol: {
      protocol_key: config.protocolKey,
      epoch: config.epoch,
      schedule_seed: protocol.seed,
      schedule_count: protocol.schedules_per_setting,
      schedule_bank_sha256: protocol.schedule_bank_sha256,
      protocol_manifest_sha256: config.protocolManifestSha256,
    },
    sources,
    schedules: expectedSchedules(config.protocolKey),
  };
  validateFocusedBundle(bundle);
  return bundle;
}
