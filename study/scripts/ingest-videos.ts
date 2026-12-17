// Uploads the videos named in a manifest to Vercel Blob and registers them in
// the video catalogue. Safe to re-run. See README.md.
//
//   bun scripts/ingest-videos.ts <manifest.json> [--videos-root <dir>]

import {
  readVideoManifest,
  registerVideos,
  requireEnv,
  runCli,
  serviceClient,
  uploadVideos,
} from "./study-content";

const USAGE = "usage: bun scripts/ingest-videos.ts <manifest.json> [--videos-root <dir>]";

runCli("ingest-videos", async () => {
  const [manifestPath, flag, videosRoot, ...extra] = process.argv.slice(2);
  const validFlag = flag === undefined || (flag === "--videos-root" && videosRoot);
  if (!manifestPath || manifestPath.startsWith("--") || !validFlag || extra.length) {
    throw new Error(USAGE);
  }

  const videos = readVideoManifest(manifestPath, videosRoot);
  const families = new Set(videos.map((video) => video.slug)).size;
  console.log(`manifest ok: ${families} families, ${videos.length} videos`);

  const token = requireEnv("STUDY_CLIPS_READ_WRITE_TOKEN");
  const supabase = serviceClient();
  const urls = await uploadVideos(videos, token);
  await registerVideos(supabase, videos, urls);
  console.log(`ingested ${videos.length} videos into the catalogue`);
});
