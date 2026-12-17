// Shared logic for the two content scripts:
//   ingest-videos.ts  video manifest -> Vercel Blob + video catalogue
//   add-model.ts      model predictions -> published study protocol
// Everything that touches the network takes its client as an argument, so the
// parsing and bundle building below can be tested offline.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { head, put, BlobNotFoundError } from "@vercel/blob";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { loadFocusedSetting } from "../lib/focused-settings";
import { generateScheduleBank } from "../lib/mixed-schedule";
import { aoiError, sanitizeAois, type ManifestAoi } from "./aoi-schema";

export const MAX_REGIONS_PER_CLIP = 3;
const KEY_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

function invalid(message: string): never {
  throw new Error(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

// ---------------------------------------------------------------- videos

/** One video file ready to be uploaded and registered. */
export interface CatalogueVideo {
  slug: string;
  sceneLabel: string;
  variant: string;
  isFake: boolean;
  localPath: string;
  sha256: string;
  size: number;
}

/**
 * Reads a video manifest (see README.md) and hashes every
 * referenced file. File paths are relative to `videosRoot`, which defaults to
 * the manifest's directory.
 */
export function readVideoManifest(
  manifestPath: string,
  videosRoot = dirname(resolve(manifestPath)),
): CatalogueVideo[] {
  const families: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(families) || families.length === 0) {
    invalid("manifest must be a non-empty JSON array of families");
  }

  const slugs = new Set<string>();
  const videos: CatalogueVideo[] = [];
  for (const family of families) {
    if (!isObject(family) || !nonEmptyString(family.slug) || !nonEmptyString(family.scene_label)) {
      invalid(`every family needs a slug and a scene_label: ${JSON.stringify(family)}`);
    }
    const slug = family.slug;
    if (slug.includes("/")) invalid(`${slug}: slug must not contain "/"`);
    if (slugs.has(slug)) invalid(`${slug}: duplicate slug`);
    slugs.add(slug);
    if (!isObject(family.variants) || Object.keys(family.variants).length === 0) {
      invalid(`${slug}: variants must be a non-empty object`);
    }

    for (const [variant, entry] of Object.entries(family.variants)) {
      const clip = `${slug}/${variant}`;
      if (!KEY_PATTERN.test(variant)) invalid(`${clip}: variant must match ${KEY_PATTERN}`);
      if (!isObject(entry) || !nonEmptyString(entry.file)) invalid(`${clip}: missing file`);
      if (entry.is_fake !== undefined && typeof entry.is_fake !== "boolean") {
        invalid(`${clip}: is_fake must be true or false`);
      }
      const localPath = resolve(videosRoot, entry.file);
      let bytes: Buffer;
      try {
        bytes = readFileSync(localPath);
      } catch {
        invalid(`${clip}: file not found: ${localPath}`);
      }
      if (bytes.length === 0) invalid(`${clip}: file is empty: ${localPath}`);
      videos.push({
        slug,
        sceneLabel: family.scene_label,
        variant,
        isFake: entry.is_fake ?? variant !== "real",
        localPath,
        sha256: sha256(bytes),
        size: bytes.length,
      });
    }
  }
  return videos;
}

/**
 * Blob pathnames are content hashes: participants cannot read the variant from
 * the URL, re-uploading identical bytes is a no-op, and replacing a file never
 * changes what an already published protocol serves.
 */
export function blobPathname(video: Pick<CatalogueVideo, "sha256">): string {
  return `clips/${video.sha256}.mp4`;
}

/** Uploads each video unless a blob with the same content already exists. Returns pathname -> URL. */
export async function uploadVideos(
  videos: readonly CatalogueVideo[],
  token: string,
  log: (message: string) => void = console.log,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  for (const video of videos) {
    const pathname = blobPathname(video);
    if (urls.has(pathname)) continue;
    try {
      const existing = await head(pathname, { token });
      if (existing.size === video.size) {
        urls.set(pathname, existing.url);
        log(`exists   ${video.slug}/${video.variant}`);
        continue;
      }
    } catch (error) {
      if (!(error instanceof BlobNotFoundError)) throw error;
    }
    const blob = await put(pathname, readFileSync(video.localPath), {
      access: "public",
      contentType: "video/mp4",
      addRandomSuffix: false,
      allowOverwrite: true,
      token,
    });
    urls.set(pathname, blob.url);
    log(`uploaded ${video.slug}/${video.variant}`);
  }
  return urls;
}

/** Upserts families and videos. Re-running with the same manifest is a no-op. */
export async function registerVideos(
  supabase: SupabaseClient,
  videos: readonly CatalogueVideo[],
  urls: ReadonlyMap<string, string>,
): Promise<void> {
  const familyIds = new Map<string, string>();
  for (const video of videos) {
    if (familyIds.has(video.slug)) continue;
    const { data, error } = await supabase
      .from("video_families")
      .upsert({ slug: video.slug, scene_label: video.sceneLabel }, { onConflict: "slug" })
      .select("id")
      .single();
    if (error) throw new Error(`${video.slug}: ${error.message}`);
    familyIds.set(video.slug, data.id as string);
  }

  const rows = videos.map((video) => {
    const url = urls.get(blobPathname(video));
    if (!url) throw new Error(`${video.slug}/${video.variant}: no uploaded URL`);
    return {
      family_id: familyIds.get(video.slug),
      variant: video.variant,
      is_fake: video.isFake,
      storage_path: url,
      byte_sha256: video.sha256,
      byte_size: video.size,
      // `active` and inline `aois` belong to the retired per-participant
      // serving path; regions now come from published sources.
      active: false,
    };
  });
  const { error } = await supabase
    .from("videos")
    .upsert(rows, { onConflict: "family_id,variant" });
  if (error) throw new Error(`videos: ${error.message}`);
}

// ----------------------------------------------------------- predictions

/** A model's suggested regions for every clip, plus where they came from. */
export interface SourceDocument {
  source_key: string;
  provenance: {
    model_run_id: string;
    dataset_version: string;
    selection_policy: string;
  };
  /** "<family slug>/<variant>" -> ranked regions, best first. */
  aois: Record<string, ManifestAoi[]>;
}

/**
 * Parses and validates a predictions file (see README.md).
 * `dataset_version` defaults to the source key plus a hash of the regions and
 * `selection_policy` to a description of the default ranking.
 */
export function parseSourceDocument(raw: unknown): SourceDocument {
  if (!isObject(raw)) invalid("predictions file must be a JSON object");
  const sourceKey = raw.source_key;
  if (typeof sourceKey !== "string" || !KEY_PATTERN.test(sourceKey) || sourceKey === "unaided") {
    invalid(`source_key must match ${KEY_PATTERN} and not be "unaided"`);
  }
  const provenance = isObject(raw.provenance) ? raw.provenance : {};
  if (!nonEmptyString(provenance.model_run_id)) {
    invalid("provenance.model_run_id is required: name the checkpoint or run that produced these regions");
  }
  if (!isObject(raw.aois) || Object.keys(raw.aois).length === 0) {
    invalid('aois must be a non-empty object of "<slug>/<variant>": [regions]');
  }

  const aois: Record<string, ManifestAoi[]> = {};
  for (const clip of Object.keys(raw.aois).toSorted()) {
    const regions = raw.aois[clip];
    const slash = clip.lastIndexOf("/");
    if (slash <= 0 || slash === clip.length - 1) {
      invalid(`${clip}: key must be "<family slug>/<variant>"`);
    }
    if (!Array.isArray(regions) || regions.length === 0) {
      invalid(`${clip}: expected a non-empty list of regions`);
    }
    if (regions.length > MAX_REGIONS_PER_CLIP) {
      invalid(`${clip}: ${regions.length} regions; keep the ${MAX_REGIONS_PER_CLIP} best-ranked`);
    }
    regions.forEach((region, index) => {
      // The label is assigned below, so validate the region as it will be stored.
      const problem = aoiError({ ...(region as ManifestAoi), label: `Exhibit ${index + 1}` });
      if (problem) invalid(`${clip} region ${index + 1}: ${problem}`);
    });
    // Participants see regions as "Exhibit 1..3" in this order.
    aois[clip] = sanitizeAois(regions as ManifestAoi[]).map((region, index) => ({
      ...region,
      label: `Exhibit ${index + 1}`,
    }));
  }

  return {
    source_key: sourceKey,
    provenance: {
      model_run_id: provenance.model_run_id,
      dataset_version: nonEmptyString(provenance.dataset_version)
        ? provenance.dataset_version
        : `${sourceKey}-${sha256(JSON.stringify(aois)).slice(0, 12)}`,
      selection_policy: nonEmptyString(provenance.selection_policy)
        ? provenance.selection_policy
        : `model ranking; at most ${MAX_REGIONS_PER_CLIP} regions per clip`,
    },
    aois,
  };
}

export function readSourceDocument(path: string): SourceDocument {
  return parseSourceDocument(JSON.parse(readFileSync(path, "utf8")));
}

// ------------------------------------------------------------- protocols

export interface ScheduleRow {
  setting: number;
  schedule_id: number;
  position: number;
  family_slug: string;
  condition: string;
  presentation_mode: string;
}

/** Input of the `publish_study_protocol_v1` RPC (migration 0002). */
export interface ProtocolBundle {
  protocol_key: string;
  schedule_seed: number;
  source: SourceDocument["provenance"] & {
    source_key: string;
    aois: Record<string, ManifestAoi[]>;
  };
  schedules: ScheduleRow[];
}

/** One protocol per source: participants see this model's regions or none. */
export function protocolKeyFor(sourceKey: string): string {
  return `${sourceKey}_only`;
}

/**
 * Builds a model-only protocol over the clip orders in
 * config/video_order_randomisations: per participant 18 unaided and 42
 * aided clips. Every clip that a schedule shows aided must have predictions.
 */
export function buildProtocolBundle(source: SourceDocument): ProtocolBundle {
  const protocolKey = protocolKeyFor(source.source_key);
  const bank = generateScheduleBank(
    { 1: loadFocusedSetting(1), 2: loadFocusedSetting(2) },
    protocolKey,
    { modelMode: source.source_key, modelOnly: true },
  );
  const schedules = bank.entries.map((entry) => ({
    setting: entry.setting,
    schedule_id: entry.scheduleId,
    position: entry.position,
    family_slug: entry.familySlug,
    condition: entry.condition,
    presentation_mode: entry.presentationMode,
  }));

  const aidedClips = new Set(
    schedules
      .filter((row) => row.presentation_mode !== "unaided")
      .map((row) => `${row.family_slug}/${row.condition}`),
  );
  const missing = [...aidedClips].filter((clip) => !source.aois[clip]).toSorted();
  if (missing.length > 0) {
    invalid(
      `${missing.length} study clips have no predictions, e.g. ${missing.slice(0, 5).join(", ")}`,
    );
  }
  // Only clips the study shows are published; extra predictions are ignored.
  const aois = Object.fromEntries(
    Object.entries(source.aois).filter(([clip]) => aidedClips.has(clip)),
  );

  return {
    protocol_key: protocolKey,
    schedule_seed: bank.seed,
    source: { source_key: source.source_key, ...source.provenance, aois },
    schedules,
  };
}

export async function publishProtocol(
  supabase: SupabaseClient,
  bundle: ProtocolBundle,
): Promise<unknown> {
  const { data, error } = await supabase.rpc("publish_study_protocol_v1", {
    p_bundle: bundle,
  });
  if (error) {
    throw new Error([error.message, error.details, error.hint].filter(Boolean).join(": "));
  }
  return data;
}

// ------------------------------------------------------------------- env

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) invalid(`${name} must be set (see study/.env.local.example)`);
  return value;
}

export function serviceClient(): SupabaseClient {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

/** Runs a CLI entry point and prints failures as one line, without a stack trace. */
export function runCli(name: string, main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${name}: ${message}`);
    process.exit(1);
  });
}
