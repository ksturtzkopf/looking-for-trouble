"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DesktopPlay } from "@/components/desktop-play";
import {
  FirstClipFeedback,
  type FirstClipFeedbackStage,
} from "@/components/first-clip-feedback";
import { GuidedTour } from "@/components/guided-tour";
import { buildHintPresentationState } from "@/components/hint-reveal-card";
import { MOBILE_EXIT_MS, MobilePlay } from "@/components/mobile-play";
import { dispatchOvertake } from "@/components/overtake-toast";
import type { VideoMediaEvent } from "@/components/video-player";
import { VideoPrefetch } from "@/components/video-prefetch";
import { createEvidenceMetrics } from "@/lib/evidence-metrics";
import {
  createStudyEventTracker,
  type StudyEventName,
  type StudyEventSnapshot,
  type StudyEventTracker,
} from "@/lib/events";
import type { GuidedTourStep } from "@/lib/guided-tour";
import {
  flushInteractionAudit,
  flushInteractionAuditKeepalive,
} from "@/lib/interaction-audit";
import {
  hasScheduledFeedback,
  type FirstClipVerdict,
} from "@/lib/first-clip-feedback";
import { useIsMobile } from "@/lib/use-is-mobile";
import {
  usePageAttention,
  type PageAttentionChange,
} from "@/lib/use-page-attention";
import {
  type AoiCloseReason,
  type DecisionInput,
  type HintPresentation,
  type PlaybackMode,
  type ServeData,
  type Standing,
  type VideoLoopMode,
} from "@/lib/study";
import {
  advancePlaybackExposure,
  initialPlaybackExposureState,
} from "@/lib/playback-exposure";
import { isTimedHintPresentation } from "@/lib/timed-hint-reveal";
import type { WatchedPlaybackDelta } from "@/lib/watched-playback-clock";
import { persistBeforeNavigation } from "@/lib/verdict-navigation";
import {
  flushOutboxKeepalive,
  judgmentRequest,
  outbox,
  type OutboxEntry,
} from "@/lib/outbox";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { bumpXpFloor, xpFloor } from "@/lib/xp-floor";

interface SubmitResponse {
  xp_total: number;
  level: number;
  judged_count: number;
  total_clips: number;
  rank: number;
  passed_player: string | null;
  next_player: string | null;
  gap_xp: number | null;
  next_route: string;
}

function clientNextRoute(position: number, totalClips: number): string {
  if (position >= totalClips) return "/reveal";
  return `/play/${position + 1}`;
}

function latencySince(isoTimestamp: string): number {
  return Date.now() - new Date(isoTimestamp).getTime();
}

function entryDecisionSnapshot(entry: OutboxEntry): StudyEventSnapshot {
  return {
    video_time_ms: entry.decision_video_time_ms,
    active_aoi_index: entry.active_aoi_index,
    playback_mode: entry.decision_playback_mode,
    playback_rate: entry.decision_playback_rate,
  };
}

async function submitEntry(entry: OutboxEntry): Promise<SubmitResponse> {
  const { rpc, body } = judgmentRequest(entry);
  const { data, error } = await getSupabaseBrowserClient().rpc(rpc, body);
  if (error) throw new Error(error.message);
  return data as SubmitResponse;
}

async function fetchFirstClipFeedback(
  assignmentId: string,
): Promise<FirstClipVerdict> {
  const { data, error } = await getSupabaseBrowserClient().rpc(
    "get_first_clip_feedback",
    { p_assignment_id: assignmentId },
  );
  if (error) throw new Error(error.message);
  return data as FirstClipVerdict;
}

async function acknowledgeFirstClipFeedback(
  assignmentId: string,
): Promise<void> {
  const { error } = await getSupabaseBrowserClient().rpc(
    "acknowledge_first_clip_feedback",
    { p_assignment_id: assignmentId },
  );
  if (error) throw new Error(error.message);
}

interface InitialFirstClipFeedback {
  chosenVerdict: FirstClipVerdict;
  answerVerdict: FirstClipVerdict;
}

export function PlayScreen({
  participantId,
  serve,
  standing,
  hintPresentation,
  initialTour = false,
  initialFeedback = null,
}: {
  participantId: string;
  serve: ServeData;
  standing: Standing;
  hintPresentation: HintPresentation;
  initialTour?: boolean;
  initialFeedback?: InitialFirstClipFeedback | null;
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const clipStart = useRef<number | null>(null);
  const watchMs = useRef(0);
  const playbackExposure = useRef(
    initialPlaybackExposureState(hintPresentation),
  );
  const fullClipLoops = useRef(0);
  const evidenceLoops = useRef(0);
  const hintRevealCount = useRef(0);
  const evidenceMetrics = useRef(createEvidenceMetrics(serve.aois.length));
  const eventTracker = useRef<{
    assignmentId: string;
    tracker: StudyEventTracker;
  } | null>(null);
  const submitted = useRef(false);
  const feedbackShownAssignment = useRef<string | null>(null);
  const feedbackLoadInFlight = useRef(false);
  const [inspectorAoi, setInspectorAoi] = useState<number | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [locked, setLocked] = useState(initialFeedback !== null);
  const [firstClipFeedback, setFirstClipFeedback] = useState<{
    chosenVerdict: FirstClipVerdict;
    answerVerdict: FirstClipVerdict;
    stage: FirstClipFeedbackStage;
  } | null>(() => {
    if (!initialFeedback) return null;
    return { ...initialFeedback, stage: "result" };
  });
  const [feedbackContinuing, setFeedbackContinuing] = useState(false);
  const [trackedPlaybackExposure, setTrackedPlaybackExposure] = useState(() => ({
    assignmentId: serve.assignmentId,
    state: initialPlaybackExposureState(hintPresentation),
  }));
  const [tourActive, setTourActive] = useState(initialTour);
  const exposure =
    trackedPlaybackExposure.assignmentId === serve.assignmentId
      ? trackedPlaybackExposure.state
      : initialPlaybackExposureState(hintPresentation);
  const track = useCallback(
    (
      eventName: StudyEventName,
      properties?: Record<string, unknown>,
      snapshot?: StudyEventSnapshot,
    ) => {
      if (
        !eventTracker.current ||
        eventTracker.current.assignmentId !== serve.assignmentId
      ) {
        eventTracker.current = {
          assignmentId: serve.assignmentId,
          tracker: createStudyEventTracker({
            participant_id: participantId,
            serve_id: serve.serveId,
            assignment_id: serve.assignmentId,
            judgment_id: serve.assignmentId,
            video_id: serve.videoId,
            position: serve.position,
            aided: serve.aided,
          }),
        };
      }
      eventTracker.current.tracker.capture(eventName, properties, snapshot);
    },
    [
      participantId,
      serve.aided,
      serve.assignmentId,
      serve.position,
      serve.serveId,
      serve.videoId,
    ],
  );
  const playbackSnapshot = useCallback(
    (activeAoiIndex: number | null = inspectorAoi): StudyEventSnapshot => {
      const video = videoRef.current;
      return {
        video_time_ms: Math.max(0, Math.round((video?.currentTime ?? 0) * 1000)),
        active_aoi_index: activeAoiIndex,
        playback_mode: activeAoiIndex === null ? "full_clip" : "exhibit",
        playback_rate: video?.playbackRate ?? 1,
      };
    },
    [inspectorAoi],
  );
  const onAttentionChange = useCallback(
    ({ active, focus_count, focused_time_ms }: PageAttentionChange) => {
      track(
        "page_focus_changed",
        {
          to_state: active ? "focused" : "unfocused",
          focus_count,
          focused_time_ms,
        },
        playbackSnapshot(),
      );
    },
    [playbackSnapshot, track],
  );
  const attention = usePageAttention(serve.assignmentId, onAttentionChange);

  const displayStanding: Standing = {
    ...standing,
    xp: Math.max(standing.xp, xpFloor()),
  };

  useEffect(() => {
    if (!serve.serveId) return;
    void getSupabaseBrowserClient().rpc("confirm_serve_exposure_v1", {
      p_serve_id: serve.serveId,
    });
  }, [serve.serveId]);

  useEffect(() => {
    if (
      firstClipFeedback?.stage !== "result" ||
      feedbackShownAssignment.current === serve.assignmentId
    ) {
      return;
    }
    feedbackShownAssignment.current = serve.assignmentId;
    track("first_clip_feedback_shown", {}, playbackSnapshot());
  }, [firstClipFeedback?.stage, playbackSnapshot, serve.assignmentId, track]);

  const mutation = useMutation({
    mutationFn: submitEntry,
    retry: 3,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    onSuccess: (data, entry) => {
      outbox.remove(entry.judgment_id, participantId);
      bumpXpFloor(data.xp_total);
      track(
        "verdict_save_succeeded",
        {
          latency_ms: latencySince(entry.client_submitted_at),
          retries: mutation.failureCount,
        },
        entryDecisionSnapshot(entry),
      );
      if (data.passed_player) {
        track(
          "overtake_shown",
          { new_rank: data.rank },
          entryDecisionSnapshot(entry),
        );
        dispatchOvertake({
          passedPlayer: data.passed_player,
          newRank: data.rank,
          yourXp: data.xp_total,
          yourName: standing.displayName,
          nextPlayer: data.next_player,
          nextGapXp: data.gap_xp,
        });
      }
      if (data.judged_count % 10 === 0) {
        track(
          "level_up",
          { level: data.level, reward_name: standing.rewardName },
          entryDecisionSnapshot(entry),
        );
      }
    },
    onError: (error: Error, entry) => {
      track(
        "verdict_save_failed",
        {
          error: error.message,
          retry_count: mutation.failureCount,
          outbox_depth: outbox.depth(participantId),
        },
        entryDecisionSnapshot(entry),
      );
      toast.error(`Saving your verdict failed. Please try again. (${error.message})`);
    },
  });

  useEffect(() => {
    clipStart.current = Date.now();
    watchMs.current = 0;
    playbackExposure.current = initialPlaybackExposureState(hintPresentation);
    fullClipLoops.current = 0;
    evidenceLoops.current = 0;
    hintRevealCount.current = 0;
    evidenceMetrics.current = createEvidenceMetrics(serve.aois.length);
    submitted.current = false;
    track("video_served", {
      family_id: serve.familyId,
      exhibit_count: serve.aois.length,
      tour_active: initialTour,
    });
    if (initialTour) {
      track("tour_step_viewed", {
        step_id: "watch",
        step_index: 0,
      });
    }
    for (const entry of outbox.entries(participantId)) {
      if (entry.assignment_id !== serve.assignmentId) {
        submitEntry(entry)
          .then(() => outbox.remove(entry.judgment_id, participantId))
          .catch(() => undefined);
      }
    }
  }, [
    serve.videoId,
    serve.familyId,
    serve.position,
    serve.aided,
    serve.assignmentId,
    serve.aois.length,
    participantId,
    hintPresentation,
    initialTour,
    track,
  ]);

  useEffect(() => {
    const flush = () => {
      void getSupabaseBrowserClient()
        .auth.getSession()
        .then(({ data }) => {
          if (!data.session) return;
          if (outbox.depth(data.session.user.id) > 0) {
            flushOutboxKeepalive(data.session.access_token, data.session.user.id);
          }
          flushInteractionAuditKeepalive(data.session.access_token, data.session.user.id);
        });
    };
    const retry = () => {
      void flushInteractionAudit();
    };
    retry();
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", flush);
    };
  }, []);

  const revealHint = useCallback(
    (trigger: "manual" | "automatic", watchedPlaybackMs: number) => {
      hintRevealCount.current += 1;
      setHintOpen(true);
      track(
        "hint_revealed",
        {
          reveal_n: hintRevealCount.current,
          exhibit_count: serve.aois.length,
          hint_presentation: hintPresentation,
          trigger,
          watched_playback_ms: Math.round(watchedPlaybackMs),
        },
        playbackSnapshot(),
      );
    },
    [hintPresentation, playbackSnapshot, serve.aois.length, track],
  );

  const onWatchTick = useCallback(
    ({ watchedMs, mediaMs }: WatchedPlaybackDelta) => {
      watchMs.current += mediaMs;
      const aided = serve.aided && serve.aois.length > 0;
      const previousExposure = playbackExposure.current;
      const advanced = advancePlaybackExposure(previousExposure, watchedMs, {
        aided,
        submitted: submitted.current,
      });
      playbackExposure.current = advanced.state;
      const verdictCountdownChanged =
        previousExposure.verdictCooldown.remainingSeconds !==
        advanced.state.verdictCooldown.remainingSeconds;
      const timedHintCountdownChanged =
        aided &&
        previousExposure.timedHintReveal?.remainingSeconds !==
          advanced.state.timedHintReveal?.remainingSeconds;
      if (verdictCountdownChanged || timedHintCountdownChanged) {
        setTrackedPlaybackExposure({
          assignmentId: serve.assignmentId,
          state: advanced.state,
        });
      }
      if (advanced.autoRevealTimedHint) {
        revealHint("automatic", advanced.state.watchedPlaybackMs);
      }
    },
    [
      revealHint,
      serve.aided,
      serve.aois.length,
      serve.assignmentId,
    ],
  );
  const onLoop = useCallback(
    (mode: VideoLoopMode, loopN: number) => {
      const activeAoiIndex = evidenceMetrics.current.activeIndex();
      let aoiLoopN: number | null = null;
      if (mode === "full_clip") {
        fullClipLoops.current = loopN;
      } else if (!tourActive && activeAoiIndex !== null) {
        evidenceMetrics.current.loop(activeAoiIndex);
        aoiLoopN =
          evidenceMetrics.current.snapshot().aoi_loop_counts[activeAoiIndex];
        evidenceLoops.current = loopN;
      }
      if (mode === "full_clip" && loopN === 1) {
        track(
          "video_completed",
          {
            watch_time_ms: Math.round(watchMs.current),
            tour_active: tourActive,
          },
          playbackSnapshot(activeAoiIndex),
        );
      }
      track(
        "video_replayed",
        {
          mode,
          replay_n: loopN,
          aoi_index: mode === "evidence_bin" ? inspectorAoi : null,
          aoi_loop_n: aoiLoopN,
          tour_active: tourActive,
        },
        playbackSnapshot(inspectorAoi),
      );
    },
    [inspectorAoi, playbackSnapshot, tourActive, track],
  );
  const onToggle = useCallback(
    (toState: "playing" | "paused") => {
      track(
        "playback_toggled",
        { to_state: toState },
        playbackSnapshot(),
      );
    },
    [playbackSnapshot, track],
  );

  const onRateChange = useCallback(
    (rate: number, mode: PlaybackMode, aoiIndex: number | null) => {
      track(
        "playback_rate_changed",
        { rate, mode, aoi_index: aoiIndex },
        playbackSnapshot(aoiIndex),
      );
    },
    [playbackSnapshot, track],
  );
  const onSeek = useCallback(
    (fromMs: number, toMs: number) => {
      track(
        "playback_seeked",
        {
          from_ms: fromMs,
          to_ms: toMs,
          delta_ms: toMs - fromMs,
          source: "scrubber",
        },
        playbackSnapshot(),
      );
    },
    [playbackSnapshot, track],
  );
  const onMediaEvent = useCallback(
    (event: VideoMediaEvent) => {
      const properties = { ...event, tour_active: tourActive };
      if (event.type === "loaded_metadata") {
        track("video_loaded_metadata", properties, playbackSnapshot());
      } else if (event.type === "play_started") {
        track("video_play_started", properties, playbackSnapshot());
      } else if (event.type === "paused") {
        track("video_paused", properties, playbackSnapshot());
      } else if (event.type === "buffering_started") {
        track("video_buffering_started", properties, playbackSnapshot());
      } else if (event.type === "buffering_ended") {
        track("video_buffering_ended", properties, playbackSnapshot());
      } else {
        track("video_error", properties, playbackSnapshot());
      }
    },
    [playbackSnapshot, tourActive, track],
  );

  const closeAoi = useCallback(
    (reason: AoiCloseReason) => {
      const activeAoiIndex = evidenceMetrics.current.activeIndex();
      if (activeAoiIndex === null) {
        setInspectorAoi(null);
        return;
      }
      const aoi = serve.aois[activeAoiIndex];
      const dwellMs = evidenceMetrics.current.close(activeAoiIndex);
      const metrics = evidenceMetrics.current.snapshot();
      track(
        "aoi_closed",
        {
          aoi_index: activeAoiIndex,
          aoi_label: aoi.label,
          aoi_t0_ms: aoi.t0_ms ?? null,
          aoi_t1_ms: aoi.t1_ms ?? null,
          dwell_ms: dwellMs,
          cumulative_dwell_ms: metrics.aoi_dwell_ms[activeAoiIndex],
          reason,
        },
        playbackSnapshot(activeAoiIndex),
      );
      setInspectorAoi(null);
    },
    [playbackSnapshot, serve.aois, track],
  );
  const openAoi = useCallback(
    (index: number) => {
      if (evidenceMetrics.current.activeIndex() !== null) {
        closeAoi("switch");
      }
      const aoi = serve.aois[index];
      evidenceMetrics.current.open(index);
      const metrics = evidenceMetrics.current.snapshot();
      setInspectorAoi(index);
      track(
        "aoi_opened",
        {
          aoi_index: index,
          aoi_label: aoi.label,
          aoi_t0_ms: aoi.t0_ms ?? null,
          aoi_t1_ms: aoi.t1_ms ?? null,
          aoi_open_n: metrics.aoi_open_counts[index],
        },
        playbackSnapshot(index),
      );
    },
    [closeAoi, playbackSnapshot, serve.aois, track],
  );
  const toggleHint = useCallback(() => {
    if (hintOpen) {
      if (evidenceMetrics.current.activeIndex() !== null) {
        closeAoi("manual");
      }
      setHintOpen(false);
      return;
    }
    if (
      isTimedHintPresentation(hintPresentation) &&
      playbackExposure.current.timedHintReveal?.ready !== true
    ) {
      return;
    }
    revealHint("manual", playbackExposure.current.watchedPlaybackMs);
  }, [
    closeAoi,
    hintOpen,
    hintPresentation,
    revealHint,
  ]);

  const onTourStepChange = useCallback(
    (step: GuidedTourStep) => {
      setInspectorAoi(null);
      videoRef.current?.pause();
      track(
        "tour_step_viewed",
        {
          step_id: step.id,
          target: step.target,
        },
        playbackSnapshot(null),
      );
    },
    [playbackSnapshot, track],
  );

  const finishTour = (reason: "completed" | "skipped") => {
    track(
      reason === "completed" ? "tour_completed" : "tour_skipped",
      {},
      playbackSnapshot(inspectorAoi),
    );
    videoRef.current?.pause();
    watchMs.current = 0;
    playbackExposure.current = initialPlaybackExposureState(hintPresentation);
    setTrackedPlaybackExposure({
      assignmentId: serve.assignmentId,
      state: initialPlaybackExposureState(hintPresentation),
    });
    fullClipLoops.current = 0;
    evidenceLoops.current = 0;
    evidenceMetrics.current.reset();
    attention.current?.reset();
    clipStart.current = Date.now();
    setInspectorAoi(null);
    setHintOpen(false);
    setTourActive(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("tour");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    requestAnimationFrame(() => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = 0;
      void video.play();
    });
  };

  async function revealSavedVerdict(
    chosenVerdict: FirstClipVerdict,
  ): Promise<void> {
    if (feedbackLoadInFlight.current) return;
    feedbackLoadInFlight.current = true;
    const toastId = `first-clip-feedback-${serve.assignmentId}`;
    try {
      const answerVerdict = await fetchFirstClipFeedback(serve.assignmentId);
      toast.dismiss(toastId);
      videoRef.current?.pause();
      setFirstClipFeedback({
        chosenVerdict,
        answerVerdict,
        stage: "result",
      });
    } catch (error) {
      toast.error(
        `Your verdict is saved, but feedback could not be loaded. (${(error as Error).message})`,
        {
          id: toastId,
          duration: Number.POSITIVE_INFINITY,
          action: {
            label: "Retry feedback",
            onClick: () => void revealSavedVerdict(chosenVerdict),
          },
        },
      );
    } finally {
      feedbackLoadInFlight.current = false;
    }
  }

  async function saveVerdictAndReveal(
    entry: OutboxEntry,
    navigationDelayMs: number,
  ): Promise<boolean> {
    const toastId = `first-clip-save-${entry.assignment_id}`;
    try {
      await Promise.all([
        mutation.mutateAsync(entry),
        new Promise<void>((resolve) => {
          setTimeout(resolve, navigationDelayMs);
        }),
      ]);
      toast.dismiss(toastId);
      await revealSavedVerdict(entry.verdict);
      return true;
    } catch (error) {
      toast.error(
        `Your verdict is waiting to be saved. (${(error as Error).message})`,
        {
          id: toastId,
          duration: Number.POSITIVE_INFINITY,
          action: {
            label: "Retry save",
            onClick: () => void saveVerdictAndReveal(entry, 0),
          },
        },
      );
      return false;
    }
  }

  const vote = async (
    verdict: "real" | "fake",
    input: DecisionInput,
    activeAoiAtDecision: number | null,
    navigationDelayMs = 0,
  ): Promise<boolean> => {
    if (submitted.current || !playbackExposure.current.verdictCooldown.ready) {
      return false;
    }
    submitted.current = true;
    setLocked(true);

    const metricActiveAoi = evidenceMetrics.current.activeIndex();
    const decisionAoiIndex = activeAoiAtDecision ?? metricActiveAoi;
    const decisionSnapshot = playbackSnapshot(decisionAoiIndex);
    if (metricActiveAoi !== null) closeAoi("decision");
    const evidenceSnapshot = evidenceMetrics.current.snapshot();
    const aoiOpens = evidenceSnapshot.aoi_open_counts.reduce(
      (total, count) => total + count,
      0,
    );
    const evidenceLoopTotal = evidenceSnapshot.aoi_loop_counts.reduce(
      (total, count) => total + count,
      0,
    );
    evidenceLoops.current = evidenceLoopTotal;
    const attentionSnapshot = attention.current?.snapshot() ?? {
      focus_count: 0,
      focused_time_ms: 0,
    };
    const entry: OutboxEntry = {
      judgment_id: serve.assignmentId,
      serve_id: serve.serveId,
      assignment_id: serve.assignmentId,
      verdict,
      response_time_ms: Date.now() - (clipStart.current ?? Date.now()),
      watch_time_ms: Math.round(watchMs.current) || null,
      replays: fullClipLoops.current,
      evidence_loops: evidenceLoopTotal,
      ...attentionSnapshot,
      aoi_opens: aoiOpens,
      client_submitted_at: new Date().toISOString(),
      viewport_w: window.innerWidth,
      viewport_h: window.innerHeight,
      is_mobile: isMobile,
      aois_shown: serve.aided ? serve.aois : [],
      active_aoi_index: decisionAoiIndex,
      ...evidenceSnapshot,
      decision_video_time_ms: decisionSnapshot.video_time_ms ?? 0,
      decision_playback_rate: decisionSnapshot.playback_rate ?? 1,
      decision_playback_mode:
        decisionSnapshot.playback_mode ?? "full_clip",
      decision_input: input,
      hint_open_at_decision: hintOpen,
    };
    outbox.push(entry, participantId);
    track(
      "verdict_submitted",
      {
        verdict,
        response_time_ms: entry.response_time_ms,
        watch_time_ms: entry.watch_time_ms,
        replays: entry.replays,
        evidence_loops: entry.evidence_loops,
        focus_count: entry.focus_count,
        focused_time_ms: entry.focused_time_ms,
        aoi_opens: entry.aoi_opens,
        aoi_open_counts: entry.aoi_open_counts,
        aoi_dwell_ms: entry.aoi_dwell_ms,
        aoi_loop_counts: entry.aoi_loop_counts,
        last_opened_aoi_index: entry.last_opened_aoi_index,
        viewport_w: entry.viewport_w,
        viewport_h: entry.viewport_h,
        is_mobile: entry.is_mobile,
        decision_input: entry.decision_input,
        hint_presentation: hintPresentation,
        hint_open_at_decision: entry.hint_open_at_decision,
      },
      decisionSnapshot,
    );

    if (hasScheduledFeedback(serve.position, serve.feedbackCount)) {
      const saved = await saveVerdictAndReveal(entry, navigationDelayMs);
      if (saved) return true;
      submitted.current = false;
      setLocked(false);
      return false;
    }

    const saved = await persistBeforeNavigation(
      () => mutation.mutateAsync(entry),
      () => router.push(clientNextRoute(serve.position, standing.totalClips)),
      navigationDelayMs,
    );
    if (saved) return true;
    submitted.current = false;
    setLocked(false);
    return false;
  };

  const continueFromFirstClipFeedback = async () => {
    if (!firstClipFeedback || feedbackContinuing) return;
    if (
      serve.position === serve.feedbackCount &&
      firstClipFeedback.stage === "result"
    ) {
      setFirstClipFeedback({ ...firstClipFeedback, stage: "handoff" });
      return;
    }
    setFeedbackContinuing(true);
    try {
      await acknowledgeFirstClipFeedback(serve.assignmentId);
    } catch (error) {
      toast.error(
        `Your feedback progress could not be saved. Please try again. (${(error as Error).message})`,
      );
      setFeedbackContinuing(false);
      return;
    }
    router.push(clientNextRoute(serve.position, standing.totalClips));
  };

  const hintPresentationState = buildHintPresentationState(
    exposure,
    hintOpen,
  );
  const playerProps = {
    serve,
    standing: displayStanding,
    locked: locked || tourActive,
    verdictCooldown: exposure.verdictCooldown,
    videoRef,
    onLoop,
    onToggle,
    onRateChange,
    onSeek,
    onMediaEvent,
    onWatchTick,
    tourActive,
    hintPresentationState,
    onToggleHint: toggleHint,
    inspectorAoi,
    onOpenAoi: openAoi,
    onCloseAoi: closeAoi,
  };

  return (
    <>
      <div
        inert={firstClipFeedback !== null}
        aria-hidden={firstClipFeedback !== null}
      >
        {isMobile ? (
          <MobilePlay
            {...playerProps}
            onVote={(verdict, input, activeAoiIndex) =>
              vote(verdict, input, activeAoiIndex, MOBILE_EXIT_MS)
            }
          />
        ) : (
          <DesktopPlay
            {...playerProps}
            onVote={(verdict, input, activeAoiIndex) =>
              void vote(verdict, input, activeAoiIndex)
            }
          />
        )}
      </div>
      <VideoPrefetch urls={serve.nextVideoUrls} />
      {tourActive ? (
        <GuidedTour
          isMobile={isMobile}
          hintPresentation={hintPresentation}
          onStepChange={onTourStepChange}
          onFinish={finishTour}
        />
      ) : null}
      {firstClipFeedback ? (
        <FirstClipFeedback
          position={serve.position}
          feedbackCount={serve.feedbackCount}
          chosenVerdict={firstClipFeedback.chosenVerdict}
          answerVerdict={firstClipFeedback.answerVerdict}
          stage={firstClipFeedback.stage}
          continuing={feedbackContinuing}
          onContinue={() => void continueFromFirstClipFeedback()}
        />
      ) : null}
    </>
  );
}
