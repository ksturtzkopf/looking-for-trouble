import { createClient } from "@supabase/supabase-js";

import {
  buildFocusedBundle,
  DEFAULT_FOCUSED_VERSION,
  type FocusedProtocolVersion,
} from "../lib/focused-bundle";
import { MIXED_PROTOCOL_VERSIONS } from "../lib/mixed-schedule";

function fail(message: string): never {
  throw new Error(`publish-focused-3mode: ${message}`);
}

const PUBLISH_RPC: Record<FocusedProtocolVersion, string> = {
  focused_3mode_60_v1: "publish_focused_3mode_bundle_v1",
  focused_3mode_60_v2: "publish_focused_3mode_bundle_v2",
  focused_3mode_60_v3: "publish_focused_3mode_bundle_v3",
  focused_3mode_60_v4: "publish_focused_3mode_bundle_v4",
};

const args = process.argv.slice(2);
const mode = args.find((value) => value === "--dry-run" || value === "--publish");
if (mode !== "--dry-run" && mode !== "--publish") {
  fail("use --dry-run or --publish");
}

const versionIndex = args.indexOf("--version");
let version: FocusedProtocolVersion = DEFAULT_FOCUSED_VERSION;
if (versionIndex >= 0) {
  const candidate = args[versionIndex + 1];
  if (!MIXED_PROTOCOL_VERSIONS.includes(candidate as FocusedProtocolVersion)) {
    fail(`unknown --version ${candidate}`);
  }
  version = candidate as FocusedProtocolVersion;
}

const bundle = buildFocusedBundle(version);
const summary = {
  protocol: `${bundle.protocol.protocol_key}/epoch-${bundle.protocol.epoch}`,
  assets: bundle.sources[0].entries.length,
  evidenceSets: bundle.sources.reduce(
    (count, source) => count + source.entries.length,
    0,
  ),
  protocolEntries: bundle.schedules.length,
  scheduleBankSha256: bundle.protocol.schedule_bank_sha256,
};

if (mode === "--dry-run") {
  console.log(JSON.stringify({ valid: true, version, ...summary }, null, 2));
} else {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    fail("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc(PUBLISH_RPC[version], {
    p_bundle: bundle,
  });
  if (error) {
    fail(
      [error.code, error.message, error.details, error.hint]
        .filter((value) => value)
        .join(": "),
    );
  }
  console.log(JSON.stringify({ ...summary, version, result: data }, null, 2));
}
