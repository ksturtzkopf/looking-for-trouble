import type { Aoi } from "../lib/study";
import { aoiError, sanitizeAois, type ManifestAoi } from "./aoi-schema";
import { canonical, sha256 } from "./source-manifest-hash";

export const PATCH_DECODER_SOURCE_KEY = "model_v3";
export const PATCH_DECODER_RUN = "external/patch-decoder/2026-07-31";
export const PATCH_DECODER_DATASET_PREFIX =
  "model_v3-patch-decoder-2026-07-31-";
export const PATCH_DECODER_MANIFEST_POLICY =
  "patch decoder area-price lambda=0.65; precomputed top-three exhibits per focused clip";

const BUNDLE_DATE = "2026-07-31";
const AREA_PRICE = "0.65";
const PERCENT_ROUNDING_TOLERANCE = 0.01;
const CLIP_KEY = /^(real|pika|kling)__([0-9]{4})$/;

interface PatchDecoderSource {
  aois: Record<string, Aoi[]>;
}

interface PatchDecoderClip {
  key: string;
}

export interface PatchDecoderSelection {
  rawCount: number;
  selectedIds: string[];
  droppedIds: string[];
  backfillStratum: null;
}

interface PatchDecoderManifest {
  clip_count: number;
  entries: Array<{
    clip_key: string;
    raw_region_count: number;
    served_region_count: number;
    selected_region_ids: string[];
    dropped_region_ids: string[];
  }>;
}

function fail(message: string): never {
  throw new Error(`prepare-patch-decoder-source: ${message}`);
}

function validateAoi(clip: string, aoi: ManifestAoi, index: number): void {
  const problem = aoiError(aoi);
  if (problem) fail(`${clip}/${index}: ${problem}`);
  if (
    aoi.w === undefined ||
    aoi.h === undefined ||
    aoi.t0_ms === undefined ||
    aoi.t1_ms === undefined
  ) {
    fail(`${clip}/${index}: rectangle and temporal bounds are required`);
  }
  if (
    typeof aoi.t0_ms !== "number" ||
    !Number.isFinite(aoi.t0_ms) ||
    typeof aoi.t1_ms !== "number" ||
    !Number.isFinite(aoi.t1_ms)
  ) {
    fail(`${clip}/${index}: temporal bounds must be finite numbers`);
  }
  if (
    aoi.x - aoi.w / 2 < -PERCENT_ROUNDING_TOLERANCE ||
    aoi.x + aoi.w / 2 > 100 + PERCENT_ROUNDING_TOLERANCE ||
    aoi.y - aoi.h / 2 < -PERCENT_ROUNDING_TOLERANCE ||
    aoi.y + aoi.h / 2 > 100 + PERCENT_ROUNDING_TOLERANCE
  ) {
    fail(`${clip}/${index}: rectangle exceeds the video frame`);
  }
  if (aoi.t0_ms < 0 || aoi.t1_ms > 5000 || aoi.t1_ms <= aoi.t0_ms) {
    fail(`${clip}/${index}: temporal bounds must lie within the five-second clip`);
  }
  if (aoi.label !== `Exhibit ${index + 1}`) {
    fail(`${clip}/${index}: exhibit labels must preserve rank order`);
  }
}

export function preparePatchDecoderDocument(sourceBytes: Buffer) {
  const payloads = JSON.parse(sourceBytes.toString("utf8")) as Record<
    string,
    ManifestAoi[]
  >;
  const aois: Record<string, ManifestAoi[]> = {};

  for (const [clip, clipAois] of Object.entries(payloads)) {
    const match = CLIP_KEY.exec(clip);
    if (!match) fail(`${clip}: expected <condition>__<four-digit-scene>`);
    if (!Array.isArray(clipAois) || clipAois.length !== 3) {
      fail(`${clip}: expected exactly three exhibits`);
    }
    clipAois.forEach((aoi, index) => validateAoi(clip, aoi, index));
    const [, condition, scene] = match;
    aois[`${scene}/${condition}`] = sanitizeAois(clipAois);
  }

  if (Object.keys(aois).length !== 120) {
    fail(`expected 120 focused clips, found ${Object.keys(aois).length}`);
  }

  const payloadSha256 = sha256(sourceBytes);
  return {
    source_key: PATCH_DECODER_SOURCE_KEY,
    provenance: {
      source: "model",
      model: "patch_decoder",
      exact_model_run: PATCH_DECODER_RUN,
      dataset_version: `${PATCH_DECODER_DATASET_PREFIX}${payloadSha256.slice(0, 12)}`,
      selection_policy: `area-price lambda=${AREA_PRICE}; cap at three exhibits per clip`,
      prediction_sha256: payloadSha256,
      selection_seed: "not supplied in external bundle",
      bundle_date: BUNDLE_DATE,
    },
    aois: Object.fromEntries(
      Object.entries(aois).toSorted(([left], [right]) => left.localeCompare(right)),
    ),
  };
}

export function patchDecoderSelections(
  source: PatchDecoderSource,
  clips: readonly PatchDecoderClip[],
): Map<string, PatchDecoderSelection> {
  return new Map(
    clips.map((clip) => {
      const aois = source.aois[clip.key] ?? [];
      const selectedIds = aois.map((aoi, index) => {
        return sha256(`${clip.key}|${index}|${canonical(aoi)}`);
      });
      return [
        clip.key,
        {
          rawCount: selectedIds.length,
          selectedIds,
          droppedIds: [],
          backfillStratum: null,
        },
      ];
    }),
  );
}

export function assertPatchDecoderManifest(manifest: PatchDecoderManifest): void {
  if (manifest.clip_count !== 120 || manifest.entries.length !== 120) {
    throw new Error("model_v3 manifest must contain exactly 120 focused clips");
  }
  for (const entry of manifest.entries) {
    if (
      entry.raw_region_count !== 3 ||
      entry.served_region_count !== 3 ||
      entry.selected_region_ids.length !== 3 ||
      entry.dropped_region_ids.length !== 0
    ) {
      throw new Error(`${entry.clip_key} must preserve exactly three exhibits`);
    }
  }
}
