import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { aoiError, sanitizeAois, type ManifestAoi } from "./aoi-schema";

interface SourceDocument {
  source_key: string;
  provenance: Record<string, string>;
  aois: Record<string, ManifestAoi[]>;
}

function fail(message: string): never {
  console.error(`load-aoi-source: ${message}`);
  process.exit(1);
}

const path = process.argv[2];
if (!path) fail("usage: bun scripts/load-aoi-source.ts <source.json> [--source-key <key>]");
const keyFlag = process.argv.indexOf("--source-key");

const doc = JSON.parse(readFileSync(path, "utf8")) as SourceDocument;
const sourceKey = keyFlag >= 0 ? process.argv[keyFlag + 1] : doc.source_key;
if (!sourceKey) fail("no source_key in the document and none passed via --source-key");
if (typeof doc.aois !== "object" || doc.aois === null) fail("document has no aois object");
if (!doc.provenance?.dataset_version) fail("document has no provenance.dataset_version");

for (const [clip, aois] of Object.entries(doc.aois)) {
  if (!Array.isArray(aois) || aois.length === 0) fail(`${clip}: expected a non-empty AOI list`);
  if (!clip.includes("/")) fail(`${clip}: key must be "<scene_slug>/<variant>"`);
  for (const aoi of aois) {
    const problem = aoiError(aoi, sourceKey === "annotations_v2");
    if (problem) fail(`${clip}: ${problem}: ${JSON.stringify(aoi)}`);
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) fail("missing Supabase env (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)");
const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: familyRows, error: familyError } = await supabase
  .from("video_families")
  .select("id, slug");
if (familyError) fail(familyError.message);
const familyIdBySlug = new Map(familyRows.map((row) => [row.slug as string, row.id as string]));

const { data: videoRows, error: videoError } = await supabase
  .from("videos")
  .select("id, family_id, variant");
if (videoError) fail(videoError.message);
const videoIdByKey = new Map(
  videoRows.map((row) => [`${row.family_id as string}:${row.variant as string}`, row.id as string]),
);

const rows: Array<{ video_id: string; aois: ManifestAoi[] }> = [];
for (const [clip, aois] of Object.entries(doc.aois)) {
  const slashAt = clip.lastIndexOf("/");
  const slug = clip.slice(0, slashAt);
  const variant = clip.slice(slashAt + 1);
  const familyId = familyIdBySlug.get(slug);
  if (!familyId) fail(`${clip}: no video_family with slug "${slug}"`);
  const videoId = videoIdByKey.get(`${familyId}:${variant}`);
  if (!videoId) fail(`${clip}: no ${variant} video for family "${slug}"`);
  rows.push({ video_id: videoId, aois: sanitizeAois(aois) });
}

const provenance = doc.provenance;
const updatedAt = new Date().toISOString();
const payload = rows.map((row) => {
  return {
    video_id: row.video_id,
    source_key: sourceKey,
    aois: row.aois,
    provenance,
    updated_at: updatedAt,
  };
});
const { error } = await supabase
  .from("video_aois")
  .upsert(payload, { onConflict: "video_id,source_key" });
if (error) fail(error.message);

const version = provenance.dataset_version;
console.log(
  `load-aoi-source complete: ${payload.length} video_aois rows for source ` +
    `"${sourceKey}" (${version})`,
);
