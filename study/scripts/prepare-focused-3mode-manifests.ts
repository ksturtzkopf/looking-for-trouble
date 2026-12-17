import {
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Aoi } from "../lib/study";
import {
  assertPatchDecoderManifest,
  PATCH_DECODER_DATASET_PREFIX,
  PATCH_DECODER_MANIFEST_POLICY,
  PATCH_DECODER_RUN,
  PATCH_DECODER_SOURCE_KEY,
  patchDecoderSelections,
} from "./patch-decoder-contract";
import { canonical, sha256 } from "./source-manifest-hash";

const STUDY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(STUDY_ROOT, "..");
const DATA_ROOT = join(REPO_ROOT, "data");
const OUTPUT_ROOT = join(STUDY_ROOT, "config", "source_manifests");
const ANNOTATIONS_VERSION = "annotations-20260717-a6ceed442737";
const ANNOTATIONS_POLICY = "rank by duration then area; serve at most three";
const MODEL_VERSION =
  "model_v1-2026-07-18_20-17-54_stage2-nested-dev-growth-58bba0d12b50";
const MODEL_RUN =
  "two_stage_stage2_nested_dev_harmonic_growth/2026-07-18_20-17-54_stage2-nested-dev-growth";
const MODEL_POLICY =
  "q=0.99 review areas; rank by max score then selected cells; serve at most three";
const REVIEW_AREAS = join(
  DATA_ROOT,
  "processed/patch_retriever/outputs",
  MODEL_RUN,
  "review_areas_q99/review_areas.csv",
);

const MODEL_V2_RUN = "frame_detector/faster-rcnn-f1-fitted-v2-with-real";
const MODEL_V2_POLICY =
  "F1-fitted-budget greedy allocation episodes; rank by max score then selected cells; serve at most three";
const MODEL_V2_REVIEW_AREAS = join(
  DATA_ROOT,
  "processed/frame_detector/outputs/e2e/faster-rcnn-f1-fitted-v2-with-real",
  "review_areas.csv",
);

type ModelSourceKey = "model_v1" | "model_v2" | "model_v3";

interface SourceDocument {
  source_key: "annotations_v2" | ModelSourceKey;
  provenance: Record<string, string>;
  aois: Record<string, Aoi[]>;
}

interface FocusedClip {
  key: string;
  familySlug: string;
  condition: "real" | "pika" | "kling";
  filePath: string;
}

interface RegionSelection {
  rawCount: number;
  selectedIds: string[];
  droppedIds: string[];
  backfillStratum: string | null;
}

function csvRows(input: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '"') {
      if (quoted && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...records] = rows;
  return records.map((values) => {
    return Object.fromEntries(header.map((name, index) => [name, values[index]]));
  });
}

function readCsv(path: string): Record<string, string>[] {
  return csvRows(readFileSync(path, "utf8"));
}

function catalogueStem(path: string): string {
  const current = path.startsWith("deprecated/") ? path.slice(11) : path;
  return current.slice(0, current.length - extname(current).length);
}

function sourceKeyIndex(): Map<string, string> {
  const columns = new Map([
    ["real", "real"],
    ["veo3", "veo-3.1"],
    ["firefly", "firefly"],
    ["kling", "kling"],
    ["pika", "pika"],
    ["runway", "runway"],
    ["sora2", "sora2"],
  ]);
  const index = new Map<string, string>();
  for (const row of readCsv(join(DATA_ROOT, "processed/video_mapping.csv"))) {
    for (const [column, variant] of columns) {
      if (!row[column]) continue;
      index.set(catalogueStem(row[column]), `${row.scene_id}/${variant}`);
    }
  }
  return index;
}

function focusedClips(): FocusedClip[] {
  const clips = new Map<string, FocusedClip>();
  for (const setting of [1, 2]) {
    const rows = readCsv(
      join(
        STUDY_ROOT,
        "config/video_order_randomisations",
        `focused_setting_${setting}.csv`,
      ),
    );
    for (const row of rows) {
      const condition = row.condition as FocusedClip["condition"];
      const key = `${row.video_id}/${condition}`;
      clips.set(key, {
        key,
        familySlug: row.video_id,
        condition,
        filePath: row.file_path,
      });
    }
  }
  return [...clips.values()].toSorted((left, right) => left.key.localeCompare(right.key));
}

function annotationSelections(
  source: SourceDocument,
): Map<string, RegionSelection> {
  const keyIndex = sourceKeyIndex();
  const frameIds = new Set(
    readCsv(join(DATA_ROOT, "annotations-export/annotation_frames.csv")).map(
      (row) => `${row.video_id}\0${row.anomaly_id}`,
    ),
  );
  const eligible = new Map<string, Set<string>>();
  for (const row of readCsv(join(DATA_ROOT, "annotations-export/anomalies.csv"))) {
    if (!frameIds.has(`${row.video_id}\0${row.anomaly_id}`)) continue;
    const key = keyIndex.get(row.video_id);
    if (!key) continue;
    const ids = eligible.get(key) ?? new Set<string>();
    ids.add(row.anomaly_id);
    eligible.set(key, ids);
  }

  return new Map(
    Object.entries(source.aois).map(([key, aois]) => {
      const selectedIds = aois.map((aoi) => {
        if (!aoi.id) throw new Error(`${key}: annotation AOI has no immutable ID`);
        return aoi.id;
      });
      const allIds = [...(eligible.get(key) ?? new Set(selectedIds))].toSorted();
      return [
        key,
        {
          rawCount: allIds.length,
          selectedIds,
          droppedIds: allIds.filter((id) => !selectedIds.includes(id)),
          backfillStratum: null,
        },
      ];
    }),
  );
}

function modelRegionId(row: Record<string, string>): string {
  return sha256(
    [
      row.video_id,
      row.bin_index,
      row.x0_px,
      row.y0_px,
      row.x1_px,
      row.y1_px,
    ].join("|"),
  );
}

function modelRegionIdV2(row: Record<string, string>): string {
  return sha256(
    [
      row.video_id,
      row.bin_start_s,
      row.bin_end_s,
      row.x0_px,
      row.y0_px,
      row.x1_px,
      row.y1_px,
    ].join("|"),
  );
}

function rankReviewAreas(
  rows: readonly Record<string, string>[],
): Record<string, string>[] {
  return [...rows].toSorted((left, right) => {
    const score =
      Number(right.max_prediction_score) - Number(left.max_prediction_score);
    if (score !== 0) return score;
    return Number(right.selected_cell_count) - Number(left.selected_cell_count);
  });
}

function reviewAreasByKey(
  path: string,
): Map<string, Record<string, string>[]> {
  const byKey = new Map<string, Record<string, string>[]>();
  for (const row of readCsv(path)) {
    const separator = row.video_id.indexOf("__");
    if (separator < 0) continue;
    const condition = row.video_id.slice(0, separator);
    const scene = row.video_id.slice(separator + 2);
    if (!["real", "pika", "kling"].includes(condition)) continue;
    const key = `${scene}/${condition}`;
    const regions = byKey.get(key) ?? [];
    regions.push(row);
    byKey.set(key, regions);
  }
  return byKey;
}

function modelSelections(
  source: SourceDocument,
): Map<string, RegionSelection> {
  const byKey = reviewAreasByKey(REVIEW_AREAS);
  const backfillKeys = new Set(
    source.provenance.backfill_keys.split("|").filter(Boolean),
  );
  const selections = new Map<string, RegionSelection>();
  for (const [key, aois] of Object.entries(source.aois)) {
    const rows = byKey.get(key) ?? [];
    if (rows.length > 0) {
      const ids = rankReviewAreas(rows).map(modelRegionId);
      selections.set(key, {
        rawCount: ids.length,
        selectedIds: ids.slice(0, 3),
        droppedIds: ids.slice(3),
        backfillStratum: null,
      });
      continue;
    }
    if (!backfillKeys.has(key)) continue;
    const ids = aois.map((aoi, index) => sha256(`${key}|${index}|${canonical(aoi)}`));
    selections.set(key, {
      rawCount: ids.length,
      selectedIds: ids,
      droppedIds: [],
      backfillStratum: key === "0198/real" ? "stored_stage2_real" : "deployment_gap_fit",
    });
  }
  return selections;
}

function modelSelectionsV2(
  clips: readonly FocusedClip[],
): Map<string, RegionSelection> {
  const byKey = reviewAreasByKey(MODEL_V2_REVIEW_AREAS);
  const selections = new Map<string, RegionSelection>();
  for (const clip of clips) {
    const ids = rankReviewAreas(byKey.get(clip.key) ?? []).map(modelRegionIdV2);
    selections.set(clip.key, {
      rawCount: ids.length,
      selectedIds: ids.slice(0, 3),
      droppedIds: ids.slice(3),
      backfillStratum: null,
    });
  }
  return selections;
}

function servedPayload(aois: Aoi[]): Aoi[] {
  return aois.map((aoi, index) => ({
    label: `Exhibit ${index + 1}`,
    x: aoi.x,
    y: aoi.y,
    w: aoi.w,
    h: aoi.h,
    t0_ms: aoi.t0_ms,
    t1_ms: aoi.t1_ms,
  }));
}

function manifestFor(
  source: SourceDocument,
  selections: Map<string, RegionSelection>,
  clips: readonly FocusedClip[],
  datasetVersion: string,
  exactModelRun: string | null,
  selectionPolicy: string,
) {
  const entries = clips.map((clip) => {
    const selection = selections.get(clip.key);
    if (!selection) {
      throw new Error(`${source.source_key}: missing ${clip.key}`);
    }
    const sourcePayload = source.aois[clip.key] ?? [];
    const videoPath = join(DATA_ROOT, "videos", clip.filePath);
    const video = readFileSync(videoPath);
    const served = servedPayload(sourcePayload);
    return {
      clip_key: clip.key,
      family_slug: clip.familySlug,
      condition: clip.condition,
      video_path: clip.filePath,
      video_byte_sha256: sha256(video),
      video_byte_size: statSync(videoPath).size,
      raw_region_count: selection.rawCount,
      served_region_count: served.length,
      selected_region_ids: selection.selectedIds,
      dropped_region_ids: selection.droppedIds,
      source_payload_sha256: sha256(canonical(sourcePayload)),
      served_payload_sha256: sha256(canonical(served)),
      source_payload: sourcePayload,
      served_payload: served,
      model_backfill_stratum: selection.backfillStratum,
    };
  });
  const body = {
    source_key: source.source_key,
    dataset_version: datasetVersion,
    source_document_sha256: sha256(canonical(source)),
    exact_model_run: exactModelRun,
    selection_policy: selectionPolicy,
    backfill_run_id: source.provenance.backfill_run_id ?? null,
    clip_count: entries.length,
    entries,
  };
  return {
    ...body,
    manifest_sha256: sha256(canonical(body)),
  };
}

function readSource(path: string): SourceDocument {
  return JSON.parse(readFileSync(path, "utf8")) as SourceDocument;
}

function writeManifest(manifest: {
  source_key: string;
  clip_count: number;
  manifest_sha256: string;
}): void {
  const path = join(OUTPUT_ROOT, `${manifest.source_key}.manifest.json`);
  writeFileSync(path, `${JSON.stringify(manifest)}\n`);
  console.log(
    `${basename(path)}: ${manifest.clip_count} clips, ${manifest.manifest_sha256}`,
  );
}

function buildV1Manifests(clips: readonly FocusedClip[]): void {
  const annotations = readSource(join(STUDY_ROOT, "annotations-aois.json"));
  const model = readSource(join(STUDY_ROOT, "model-v1-aois.json"));
  if (annotations.provenance.dataset_version !== ANNOTATIONS_VERSION) {
    throw new Error("annotations source version drifted");
  }
  if (model.provenance.dataset_version !== MODEL_VERSION) {
    throw new Error("Model v1 source version drifted");
  }
  writeManifest(
    manifestFor(
      annotations,
      annotationSelections(annotations),
      clips,
      ANNOTATIONS_VERSION,
      null,
      ANNOTATIONS_POLICY,
    ),
  );
  writeManifest(
    manifestFor(
      model,
      modelSelections(model),
      clips,
      MODEL_VERSION,
      MODEL_RUN,
      MODEL_POLICY,
    ),
  );
}

function buildModelV2Manifest(clips: readonly FocusedClip[]): void {
  const model = readSource(join(STUDY_ROOT, "model-v2-aois.json"));
  if (model.source_key !== "model_v2") {
    throw new Error("model_v2 source document has the wrong source key");
  }
  const datasetVersion = model.provenance.dataset_version;
  if (!datasetVersion.startsWith("model_v2-")) {
    throw new Error("model_v2 source document has an unexpected dataset version");
  }
  const manifest = manifestFor(
    model,
    modelSelectionsV2(clips),
    clips,
    datasetVersion,
    MODEL_V2_RUN,
    MODEL_V2_POLICY,
  );
  for (const entry of manifest.entries) {
    if (entry.model_backfill_stratum !== null) {
      throw new Error(`${entry.clip_key} carries an unexpected backfill stratum`);
    }
    if (
      entry.selected_region_ids.length !== entry.served_region_count ||
      entry.served_payload.length !== entry.served_region_count ||
      entry.selected_region_ids.length + entry.dropped_region_ids.length !==
        entry.raw_region_count
    ) {
      throw new Error(`${entry.clip_key} region counts are inconsistent`);
    }
  }
  if (manifest.clip_count !== 120 || manifest.entries.length !== 120) {
    throw new Error("model_v2 manifest must contain exactly 120 focused clips");
  }
  writeManifest(manifest);
}

function buildModelV3Manifest(clips: readonly FocusedClip[]): void {
  const model = readSource(join(STUDY_ROOT, "model-v3-aois.json"));
  if (model.source_key !== PATCH_DECODER_SOURCE_KEY) {
    throw new Error("model_v3 source document has the wrong source key");
  }
  const datasetVersion = model.provenance.dataset_version;
  if (!datasetVersion.startsWith(PATCH_DECODER_DATASET_PREFIX)) {
    throw new Error("model_v3 source document has an unexpected dataset version");
  }
  if (model.provenance.exact_model_run !== PATCH_DECODER_RUN) {
    throw new Error("model_v3 source document has an unexpected model run");
  }
  const manifest = manifestFor(
    model,
    patchDecoderSelections(model, clips),
    clips,
    datasetVersion,
    PATCH_DECODER_RUN,
    PATCH_DECODER_MANIFEST_POLICY,
  );
  assertPatchDecoderManifest(manifest);
  writeManifest(manifest);
}

const modelArgIndex = process.argv.indexOf("--model");
const modelVariant = modelArgIndex >= 0 ? process.argv[modelArgIndex + 1] : null;

const clips = focusedClips();
mkdirSync(OUTPUT_ROOT, { recursive: true });

if (modelVariant === null) {
  buildV1Manifests(clips);
} else if (modelVariant === "model_v2") {
  buildModelV2Manifest(clips);
} else if (modelVariant === "model_v3") {
  buildModelV3Manifest(clips);
} else {
  throw new Error(`unknown --model ${modelVariant}; expected model_v2 or model_v3`);
}
