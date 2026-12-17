"use client";

import type { Aoi } from "@/lib/study";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";
import { createParticipantQueue } from "@/lib/participant-queue";

const KEY = "sf_outbox_v1";

export interface OutboxEntry {
  judgment_id: string;
  serve_id: string | null;
  assignment_id: string;
  verdict: "real" | "fake";
  response_time_ms: number;
  watch_time_ms: number | null;
  replays: number;
  evidence_loops: number;
  focus_count: number;
  focused_time_ms: number;
  aoi_opens: number;
  client_submitted_at: string;
  viewport_w: number;
  viewport_h: number;
  is_mobile: boolean;
  aois_shown: Aoi[];
  active_aoi_index: number | null;
  last_opened_aoi_index: number | null;
  aoi_open_counts: number[];
  aoi_dwell_ms: number[];
  aoi_loop_counts: number[];
  decision_video_time_ms: number;
  decision_playback_rate: number;
  decision_playback_mode: "full_clip" | "exhibit";
  decision_input: "button" | "keyboard" | "swipe";
  hint_open_at_decision: boolean;
}

type StoredJudgment = OutboxEntry & { event_id: string };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function counts(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => nonnegative(item) && Number.isInteger(item));
}

function isStoredJudgment(value: unknown): value is StoredJudgment {
  if (!record(value)) return false;
  if (!["event_id", "judgment_id", "assignment_id", "client_submitted_at"].every(
    (field) => typeof value[field] === "string" && value[field].length > 0,
  )) return false;
  if (value.event_id !== value.judgment_id || !Number.isFinite(Date.parse(String(value.client_submitted_at)))) return false;
  if (value.serve_id !== null && typeof value.serve_id !== "string") return false;
  if (value.verdict !== "real" && value.verdict !== "fake") return false;
  if (typeof value.is_mobile !== "boolean" || typeof value.hint_open_at_decision !== "boolean") return false;
  if (value.decision_playback_mode !== "full_clip" && value.decision_playback_mode !== "exhibit") return false;
  if (!["button", "keyboard", "swipe"].includes(String(value.decision_input))) return false;
  if (!["response_time_ms", "replays", "evidence_loops", "focus_count", "focused_time_ms",
    "aoi_opens", "viewport_w", "viewport_h", "decision_video_time_ms"].every((field) =>
    nonnegative(value[field]) && Number.isInteger(value[field]),
  )) return false;
  if (value.watch_time_ms !== null && !nonnegative(value.watch_time_ms)) return false;
  if (!nonnegative(value.decision_playback_rate) || value.decision_playback_rate <= 0) return false;
  if (!Array.isArray(value.aois_shown) || !value.aois_shown.every((aoi: unknown) =>
    record(aoi) && typeof aoi.label === "string" && nonnegative(aoi.x) && nonnegative(aoi.y),
  )) return false;
  for (const field of ["aoi_open_counts", "aoi_dwell_ms", "aoi_loop_counts"]) {
    if (!counts(value[field]) || value[field].length !== value.aois_shown.length) return false;
  }
  for (const field of ["active_aoi_index", "last_opened_aoi_index"]) {
    const index = value[field];
    if (index !== null && (!nonnegative(index) || !Number.isInteger(index) || index >= value.aois_shown.length)) return false;
  }
  return true;
}

const queue = createParticipantQueue<StoredJudgment>(
  "sf_outbox_v2", () => localStorage, isStoredJudgment,
);

export const outbox = {
  push(entry: OutboxEntry, participantId: string) {
    queue.remove(participantId, entry.judgment_id);
    queue.push(participantId, { ...entry, event_id: entry.judgment_id });
  },
  remove(judgmentId: string, participantId: string) {
    queue.remove(participantId, judgmentId);
  },

  clear() {
    queue.quarantineLegacy(KEY);
  },
  entries(participantId: string): OutboxEntry[] {
    return queue.entries(participantId);
  },
  depth: (participantId: string) => queue.entries(participantId).length,
  find(assignmentId: string, participantId: string): OutboxEntry | undefined {
    return queue.entries(participantId).find((e) => e.assignment_id === assignmentId);
  },
};

export function judgmentRequest(entry: OutboxEntry) {
  const behavior = {
    p_judgment_id: entry.judgment_id,
    p_verdict: entry.verdict,
    p_response_time_ms: entry.response_time_ms,
    p_watch_time_ms: entry.watch_time_ms,
    p_replays: entry.replays,
    p_evidence_loops: entry.evidence_loops,
    p_focus_count: entry.focus_count,
    p_focused_time_ms: entry.focused_time_ms,
    p_aoi_opens: entry.aoi_opens,
    p_client_submitted_at: entry.client_submitted_at,
    p_viewport_w: entry.viewport_w,
    p_viewport_h: entry.viewport_h,
    p_is_mobile: entry.is_mobile,
    p_active_aoi_index: entry.active_aoi_index,
    p_last_opened_aoi_index: entry.last_opened_aoi_index,
    p_aoi_open_counts: entry.aoi_open_counts,
    p_aoi_dwell_ms: entry.aoi_dwell_ms,
    p_aoi_loop_counts: entry.aoi_loop_counts,
    p_decision_video_time_ms: entry.decision_video_time_ms,
    p_decision_playback_rate: entry.decision_playback_rate,
    p_decision_playback_mode: entry.decision_playback_mode,
    p_decision_input: entry.decision_input,
    p_hint_open_at_decision: entry.hint_open_at_decision ?? null,
  };
  if (entry.serve_id) {
    return {
      rpc: "submit_served_judgment_with_hint_v1",
      body: { ...behavior, p_serve_id: entry.serve_id },
    };
  }
  return {
    rpc: "submit_legacy_judgment_with_hint_v1",
    body: {
      ...behavior,
      p_assignment_id: entry.assignment_id,
      p_aois_shown: entry.aois_shown,
    },
  };
}

export function flushOutboxKeepalive(accessToken: string, participantId: string) {
  const url = supabaseUrl();
  const publicKey = supabaseAnonKey();
  for (const entry of queue.entries(participantId)) {
    const { rpc, body } = judgmentRequest(entry);
    void fetch(`${url}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        apikey: publicKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    });
  }
}
