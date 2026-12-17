"use client";

import { z } from "zod";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { createParticipantQueue } from "@/lib/participant-queue";

const LEGACY_KEY = "sf_interaction_outbox_v1";

const interactionAuditEntrySchema = z.object({
  event_id: z.guid(),
  serve_id: z.guid().nullable(),
  assignment_id: z.guid(),
  judgment_id: z.guid(),
  event_name: z.enum([
    "video_served",
    "video_completed",
    "video_replayed",
    "video_loaded_metadata",
    "video_play_started",
    "video_paused",
    "video_buffering_started",
    "video_buffering_ended",
    "video_error",
    "page_focus_changed",
    "playback_toggled",
    "playback_rate_changed",
    "playback_seeked",
    "aoi_opened",
    "aoi_closed",
    "hint_revealed",
    "tour_step_viewed",
    "tour_completed",
    "tour_skipped",
    "verdict_submitted",
    "verdict_save_succeeded",
    "verdict_save_failed",
    "first_clip_feedback_shown",
    "overtake_shown",
    "level_up",
  ]),
  page_instance_id: z.guid(),
  client_sequence: z.number().int().positive(),
  occurred_at: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  client_elapsed_ms: z.number().int().nonnegative(),
  video_time_ms: z.number().int().nonnegative().nullable(),
  active_aoi_index: z.number().int().min(0).max(2).nullable(),
  playback_mode: z.enum(["full_clip", "exhibit"]).nullable(),
  playback_rate: z.number().positive().max(4).nullable(),
  properties: z.record(z.string(), z.unknown()),
});

export type InteractionAuditEntry = z.infer<typeof interactionAuditEntrySchema>;

const queue = createParticipantQueue<InteractionAuditEntry>(
  "sf_interaction_outbox_v2",
  () => localStorage,
  (value): value is InteractionAuditEntry => interactionAuditEntrySchema.safeParse(value).success,
);
const flushes = new Map<string, Promise<void>>();

function interactionRequest(entry: InteractionAuditEntry) {
  const telemetry = {
    p_event_id: entry.event_id,
    p_judgment_id: entry.judgment_id,
    p_event_name: entry.event_name,
    p_page_instance_id: entry.page_instance_id,
    p_client_sequence: entry.client_sequence,
    p_occurred_at: entry.occurred_at,
    p_client_elapsed_ms: entry.client_elapsed_ms,
    p_video_time_ms: entry.video_time_ms,
    p_active_aoi_index: entry.active_aoi_index,
    p_playback_mode: entry.playback_mode,
    p_playback_rate: entry.playback_rate,
    p_properties: entry.properties,
  };
  if (entry.serve_id) {
    return {
      rpc: "append_study_interaction_v2",
      body: { ...telemetry, p_serve_id: entry.serve_id },
    };
  }
  return {
    rpc: "append_study_interaction",
    body: { ...telemetry, p_assignment_id: entry.assignment_id },
  };
}

async function drain(participantId: string): Promise<void> {
  const attempted = new Set<string>();
  const client = getSupabaseBrowserClient();
  for (;;) {
    const entry = queue.entries(participantId).find((entry) => !attempted.has(entry.event_id));
    if (!entry) return;
    attempted.add(entry.event_id);
    const { rpc, body } = interactionRequest(entry);
    try {
      const { data } = await client.auth.getSession();
      if (data.session?.user.id !== participantId) return;
      const { error } = await client.rpc(rpc, body);
      if (!error) queue.remove(participantId, entry.event_id);
    } catch {
    }
  }
}

export function enqueueInteractionAudit(entry: InteractionAuditEntry, participantId: string): void {
  queue.push(participantId, entry);
  void flushInteractionAudit();
}

export async function flushInteractionAudit(): Promise<void> {
  let participantId: string | undefined;
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    participantId = data.session?.user.id;
  } catch {
    return;
  }
  if (!participantId) return;
  const pending = flushes.get(participantId);
  if (pending) return pending;
  const flush = drain(participantId).finally(() => {
    flushes.delete(participantId);
  });
  flushes.set(participantId, flush);
  return flush;
}

export function clearInteractionAudit(): void {
  queue.quarantineLegacy(LEGACY_KEY);
}

export function flushInteractionAuditKeepalive(accessToken: string, participantId: string): void {
  const url = supabaseUrl();
  const publicKey = supabaseAnonKey();
  for (const entry of queue.entries(participantId)) {
    const { rpc, body } = interactionRequest(entry);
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
