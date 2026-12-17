import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FirstClipVerdict } from "@/lib/first-clip-feedback";
import { servedAoi } from "@/lib/served-aoi";
import {
  BLOCK_CLIPS,
  rewardForLevel,
  type Aoi,
  type AoiSource,
  type LeaderboardRow,
  type PlayerRow,
  type ServeData,
  type Standing,
} from "@/lib/study";

export async function getPlayerRow(
  service: SupabaseClient,
  userId: string,
): Promise<PlayerRow | null> {
  const { data, error } = await service
    .from("users")
    .select(
      "id, display_name, xp, level, started_at, aoi_source, study_cohort, study_allocation_method, protocol_key, feedback_count, hint_presentation, hint_allocation_method",
    )
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`Failed to load player: ${error.message}`);
  return data as PlayerRow | null;
}

export async function getJudgedCount(
  service: SupabaseClient,
  userId: string,
): Promise<number> {
  const { count, error } = await service
    .from("judgments")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) throw new Error(`Failed to count judgments: ${error.message}`);
  return count ?? 0;
}

export async function getStanding(
  service: SupabaseClient,
  player: PlayerRow,
): Promise<Standing> {
  const [judgedCount, assignmentResult, aboveResult, nextResult] =
    await Promise.all([
      getJudgedCount(service, player.id),
      service
        .from("assignments")
        .select("id", { count: "exact", head: true })
        .eq("user_id", player.id),
      service
        .from("users")
        .select("id", { count: "exact", head: true })
        .not("started_at", "is", null)
        .neq("id", player.id)
        .gt("xp", player.xp),
      service
        .from("users")
        .select("display_name, xp")
        .not("started_at", "is", null)
        .neq("id", player.id)
        .gt("xp", player.xp)
        .order("xp", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);
  if (assignmentResult.error) {
    throw new Error(`Failed to count assignments: ${assignmentResult.error.message}`);
  }
  if (aboveResult.error) {
    throw new Error(`Failed to count higher-ranked players: ${aboveResult.error.message}`);
  }
  if (nextResult.error) {
    throw new Error(`Failed to load next player: ${nextResult.error.message}`);
  }
  const assignmentCount = assignmentResult.count;
  const rank = (aboveResult.count ?? 0) + 1;
  const next = nextResult.data;

  const intoBlock = judgedCount % BLOCK_CLIPS;
  return {
    displayName: player.display_name,
    xp: player.xp,
    level: player.level,
    judgedCount,
    totalClips: assignmentCount ?? 0,
    rank,
    nextPlayer: next?.display_name ?? null,
    gapXp: next ? next.xp - player.xp : null,
    rewardName: rewardForLevel(player.level),
    clipsToReward: BLOCK_CLIPS - intoBlock,
    rewardPct: (intoBlock / BLOCK_CLIPS) * 100,
  };
}

export async function getFirstUnjudgedPosition(
  service: SupabaseClient,
  userId: string,
): Promise<number | null> {
  const { data, error } = await service
    .from("assignments")
    .select("position")
    .eq("user_id", userId)
    .neq("status", "judged")
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to load first unjudged assignment: ${error.message}`);
  return data?.position ?? null;
}

export interface PendingFirstClipFeedback {
  assignmentId: string;
  position: number;
  chosenVerdict: FirstClipVerdict;
  answerVerdict: FirstClipVerdict;
}

export async function getPendingFirstClipFeedback(
  service: SupabaseClient,
  userId: string,
  feedbackCount: number,
): Promise<PendingFirstClipFeedback | null> {
  const { data: assignments, error: assignmentsError } = await service
    .from("assignments")
    .select("id, position, video_id")
    .eq("user_id", userId)
    .eq("status", "judged")
    .gte("position", 1)
    .lte("position", feedbackCount)
    .order("position", { ascending: true });
  if (assignmentsError) throw new Error(assignmentsError.message);
  if (assignments.length === 0) return null;

  const assignmentIds = assignments.map((assignment) => assignment.id);
  const { data: reveals, error: revealsError } = await service
    .from("first_clip_feedback_reveals")
    .select("assignment_id, continued_at")
    .in("assignment_id", assignmentIds);
  if (revealsError) throw new Error(revealsError.message);

  const continuedAssignmentIds = new Set(
    reveals
      .filter((reveal) => reveal.continued_at !== null)
      .map((reveal) => reveal.assignment_id),
  );
  const pending = assignments.find((assignment) => {
    return !continuedAssignmentIds.has(assignment.id);
  });
  if (!pending) return null;

  const [
    { data: judgment, error: judgmentError },
    { data: video, error: videoError },
  ] = await Promise.all([
    service
      .from("judgments")
      .select("verdict")
      .eq("assignment_id", pending.id)
      .single(),
    service
      .from("videos")
      .select("is_fake")
      .eq("id", pending.video_id)
      .single(),
  ]);
  if (judgmentError) throw new Error(judgmentError.message);
  if (videoError) throw new Error(videoError.message);

  const { error: revealError } = await service
    .from("first_clip_feedback_reveals")
    .upsert(
      { assignment_id: pending.id },
      { onConflict: "assignment_id", ignoreDuplicates: true },
    );
  if (revealError) throw new Error(revealError.message);

  return {
    assignmentId: pending.id,
    position: pending.position,
    chosenVerdict: judgment.verdict as FirstClipVerdict,
    answerVerdict: video.is_fake ? "fake" : "real",
  };
}

export async function waitForJudgedCount(
  service: SupabaseClient,
  userId: string,
  count: number,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const judged = await getJudgedCount(service, userId);
    if (judged >= count || Date.now() >= deadline) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

interface AssignmentRow {
  id: string;
  position: number;
  aided: boolean;
  aoi_source: AoiSource | null;
  status: string;
  family_id: string;
  videos: {
    id: string;
    storage_path: string;
    duration_ms: number | null;
    video_aois: Array<{ source_key: string; aois: Aoi[] }>;
  };
  video_families: { scene_label: string };
}

export async function getServeData(
  service: SupabaseClient,
  userId: string,
  position: number,
  aoiArm: AoiSource,
  feedbackCount: number,
): Promise<ServeData | null> {
  const [{ data, error }, nextVideoUrls] = await Promise.all([
    service
      .from("assignments")
      .select(
        "id, position, aided, aoi_source, status, family_id, videos(id, storage_path, duration_ms, video_aois(source_key, aois)), video_families(scene_label)",
      )
      .eq("user_id", userId)
      .eq("position", position)
      .maybeSingle(),
    getUpcomingVideoUrls(service, userId, [position + 1, position + 2]),
  ]);
  if (error) throw new Error(`Failed to load assignment serve data: ${error.message}`);
  if (!data) return null;
  const row = data as unknown as AssignmentRow;
  const assignmentAoiSource = row.aoi_source ?? aoiArm;
  const sourceAois =
    row.videos.video_aois.find(
      (entry) => entry.source_key === assignmentAoiSource,
    )?.aois ?? [];

  return {
    serveId: null,
    assignmentId: row.id,
    position: row.position,
    aided: row.aided,
    videoUrl: row.videos.storage_path,
    durationMs: row.videos.duration_ms,
    sceneLabel: row.video_families.scene_label,
    familyId: row.family_id,
    videoId: row.videos.id,
    aois: row.aided
      ? sourceAois.slice(0, 3).map(servedAoi)
      : [],
    feedbackCount,
    nextVideoUrls,
  };
}

export async function getMixedServeData(
  userClient: SupabaseClient,
  position: number,
): Promise<ServeData | null> {
  const { data, error } = await userClient.rpc(
    "materialize_assignment_serve_v1",
    { p_position: position },
  );
  if (error) throw new Error(error.message);
  return data as ServeData | null;
}

export async function getUpcomingVideoUrls(
  service: SupabaseClient,
  userId: string,
  positions: number[],
): Promise<string[]> {
  const { data, error } = await service
    .from("assignments")
    .select("position, videos(storage_path)")
    .eq("user_id", userId)
    .in("position", positions)
    .order("position", { ascending: true });
  if (error) throw new Error(`Failed to load upcoming videos: ${error.message}`);
  return ((data ?? []) as unknown as Array<{ videos: { storage_path: string } }>)
    .map((row) => row.videos.storage_path)
    .filter(Boolean);
}

export async function markServed(
  service: SupabaseClient,
  assignmentId: string,
): Promise<void> {
  const { error } = await service
    .from("assignments")
    .update({ status: "served", served_at: new Date().toISOString() })
    .eq("id", assignmentId)
    .eq("status", "pending");
  if (error) throw new Error(`Failed to mark assignment served: ${error.message}`);
}

export async function getLeaderboardTop(
  service: SupabaseClient,
  limit: number,
): Promise<LeaderboardRow[]> {
  const { data, error } = await service
    .from("leaderboard")
    .select("rank, display_name, xp, level")
    .order("rank", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`Failed to load leaderboard: ${error.message}`);
  return (data ?? []) as LeaderboardRow[];
}

export async function getLeaderboardNeighbourhood(
  service: SupabaseClient,
  rank: number,
  radius: number,
): Promise<LeaderboardRow[]> {
  const { data, error } = await service
    .from("leaderboard")
    .select("rank, display_name, xp, level")
    .gte("rank", Math.max(1, rank - radius))
    .lte("rank", rank + radius)
    .order("rank", { ascending: true });
  if (error) throw new Error(`Failed to load leaderboard neighbourhood: ${error.message}`);
  return (data ?? []) as LeaderboardRow[];
}
