"use client";

import { enqueueInteractionAudit } from "@/lib/interaction-audit";

export type StudyEventName =
  | "video_served"
  | "video_completed"
  | "video_replayed"
  | "video_loaded_metadata"
  | "video_play_started"
  | "video_paused"
  | "video_buffering_started"
  | "video_buffering_ended"
  | "video_error"
  | "page_focus_changed"
  | "playback_toggled"
  | "playback_rate_changed"
  | "playback_seeked"
  | "aoi_opened"
  | "aoi_closed"
  | "hint_revealed"
  | "tour_step_viewed"
  | "tour_completed"
  | "tour_skipped"
  | "verdict_submitted"
  | "verdict_save_succeeded"
  | "verdict_save_failed"
  | "first_clip_feedback_shown"
  | "overtake_shown"
  | "level_up";

export interface StudyEventContext {
  participant_id: string;
  serve_id: string | null;
  assignment_id: string;
  judgment_id: string;
  video_id: string;
  position: number;
  aided: boolean;
}

export interface StudyEventSnapshot {
  video_time_ms?: number | null;
  active_aoi_index?: number | null;
  playback_mode?: "full_clip" | "exhibit" | null;
  playback_rate?: number | null;
}

export interface StudyEventTracker {
  capture(
    eventName: StudyEventName,
    properties?: Record<string, unknown>,
    snapshot?: StudyEventSnapshot,
  ): void;
}

export function createStudyEventTracker(
  context: StudyEventContext,
): StudyEventTracker {
  const pageInstanceId = crypto.randomUUID();
  const startedAt = performance.now();
  let sequence = 0;

  return {
    capture(eventName, properties = {}, snapshot = {}) {
      sequence += 1;
      const occurredAt = new Date().toISOString();
      const clientElapsedMs = Math.max(
        0,
        Math.round(performance.now() - startedAt),
      );
      enqueueInteractionAudit({
        event_id: crypto.randomUUID(),
        serve_id: context.serve_id,
        assignment_id: context.assignment_id,
        judgment_id: context.judgment_id,
        event_name: eventName,
        page_instance_id: pageInstanceId,
        client_sequence: sequence,
        occurred_at: occurredAt,
        client_elapsed_ms: clientElapsedMs,
        video_time_ms: snapshot.video_time_ms ?? null,
        active_aoi_index: snapshot.active_aoi_index ?? null,
        playback_mode: snapshot.playback_mode ?? null,
        playback_rate: snapshot.playback_rate ?? null,
        properties,
      }, context.participant_id);
    },
  };
}
