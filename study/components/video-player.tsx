"use client";

import { motion, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { PlaybackTimeWindow } from "@/components/playback-dock";
import {
  INSPECTOR_MASK_IN,
  INSPECTOR_MASK_COMMIT_MS,
  INSPECTOR_MASK_OUT,
  INSPECTOR_MOVE_CSS,
  reducedTransition,
} from "@/lib/inspector-motion";
import {
  VIDEO_LOOP_FADE,
  VIDEO_LOOP_FADE_LEG_MS,
} from "@/lib/playback-motion";
import type { VideoLoopMode } from "@/lib/study";
import {
  initialWatchedPlaybackClockState,
  watchedPlaybackTick,
  type WatchedPlaybackDelta,
} from "@/lib/watched-playback-clock";

interface WindowStyle {
  transform: string;
  transformOrigin: string;
}

export type VideoMediaEvent =
  | { type: "loaded_metadata"; duration_ms: number }
  | { type: "play_started" }
  | { type: "paused" }
  | { type: "buffering_started"; reason: "waiting" | "stalled" }
  | { type: "buffering_ended" }
  | { type: "error"; code: number | null; message: string | null };

export function VideoPlayer({
  src,
  videoRef,
  onLoop,
  onWatchTick,
  onMediaEvent,
  autoPlay = true,
  windowStyle = null,
  timeWindow = null,
  instantWindowTransitions = false,
}: {
  src: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  onLoop: (mode: VideoLoopMode, loopN: number) => void;
  onWatchTick: (tick: WatchedPlaybackDelta) => void;
  onMediaEvent?: (event: VideoMediaEvent) => void;
  autoPlay?: boolean;
  windowStyle?: WindowStyle | null;
  timeWindow?: PlaybackTimeWindow | null;
  instantWindowTransitions?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [displayWindowStyle, setDisplayWindowStyle] =
    useState<WindowStyle | null>(
      timeWindow && !instantWindowTransitions ? null : windowStyle,
    );
  const [masked, setMasked] = useState(
    timeWindow !== null && !instantWindowTransitions,
  );
  const [maskKind, setMaskKind] = useState<"inspector" | "loop">("inspector");
  const displayKey = useRef(
    timeWindow
      ? "full:full"
      : `${windowStyle?.transform ?? "full"}:full`,
  );
  const maskTimer = useRef<number | null>(null);
  const revealTimer = useRef<number | null>(null);
  const seekFallbackTimer = useRef<number | null>(null);
  const clearPendingSeek = useRef<(() => void) | null>(null);
  const transitionSequence = useRef(0);
  const transitioning = useRef(false);
  const watchedPlaybackClock = useRef(initialWatchedPlaybackClockState());
  const fullClipLoops = useRef(0);
  const evidenceLoops = useRef(0);
  const buffering = useRef(false);

  const clearTransitionTimers = useCallback(() => {
    clearPendingSeek.current?.();
    clearPendingSeek.current = null;
    if (maskTimer.current !== null) window.clearTimeout(maskTimer.current);
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    if (seekFallbackTimer.current !== null) {
      window.clearTimeout(seekFallbackTimer.current);
    }
    maskTimer.current = null;
    revealTimer.current = null;
    seekFallbackTimer.current = null;
  }, []);

  const transitionBehindMask = useCallback(
    (update: () => void, waitForSeek: boolean) => {
      const video = videoRef.current;
      if (!video) return;
      clearTransitionTimers();
      if (instantWindowTransitions) {
        transitionSequence.current += 1;
        transitioning.current = false;
        setMasked(false);
        update();
        return;
      }
      const sequence = transitionSequence.current + 1;
      transitionSequence.current = sequence;
      transitioning.current = true;
      setMaskKind("inspector");

      const reveal = () => {
        if (transitionSequence.current !== sequence) return;
        revealTimer.current = window.setTimeout(() => {
          if (transitionSequence.current !== sequence) return;
          setMasked(false);
          transitioning.current = false;
        }, reduceMotion ? 0 : 32);
      };

      setMasked(true);
      maskTimer.current = window.setTimeout(
        () => {
          if (transitionSequence.current !== sequence) return;
          if (waitForSeek) {
            let revealed = false;
            const clearSeek = () => {
              video.removeEventListener("seeked", onSeeked);
              if (seekFallbackTimer.current !== null) {
                window.clearTimeout(seekFallbackTimer.current);
                seekFallbackTimer.current = null;
              }
              if (clearPendingSeek.current === clearSeek) {
                clearPendingSeek.current = null;
              }
            };
            const onSeeked = () => {
              if (revealed) return;
              revealed = true;
              clearSeek();
              reveal();
            };
            clearPendingSeek.current = clearSeek;
            video.addEventListener("seeked", onSeeked, { once: true });
            seekFallbackTimer.current = window.setTimeout(() => {
              onSeeked();
            }, 240);
          }
          update();
          if (!waitForSeek) reveal();
        },
        reduceMotion ? 0 : INSPECTOR_MASK_COMMIT_MS,
      );
    },
    [
      clearTransitionTimers,
      instantWindowTransitions,
      reduceMotion,
      videoRef,
    ],
  );

  const transitionLoop = useCallback(
    (restartAt: number, resumeAfterSeek: boolean) => {
      const video = videoRef.current;
      if (!video) return;
      clearTransitionTimers();
      const sequence = transitionSequence.current + 1;
      transitionSequence.current = sequence;
      transitioning.current = true;
      setMaskKind("loop");

      const finishReveal = () => {
        if (transitionSequence.current !== sequence) return;
        setMasked(false);
        revealTimer.current = window.setTimeout(() => {
          if (transitionSequence.current !== sequence) return;
          transitioning.current = false;
        }, reduceMotion ? 0 : VIDEO_LOOP_FADE_LEG_MS);
      };

      const restart = () => {
        if (transitionSequence.current !== sequence) return;
        let revealed = false;
        const clearSeek = () => {
          video.removeEventListener("seeked", onSeeked);
          if (seekFallbackTimer.current !== null) {
            window.clearTimeout(seekFallbackTimer.current);
            seekFallbackTimer.current = null;
          }
          if (clearPendingSeek.current === clearSeek) {
            clearPendingSeek.current = null;
          }
        };
        const onSeeked = () => {
          if (revealed) return;
          revealed = true;
          clearSeek();
          finishReveal();
        };
        clearPendingSeek.current = clearSeek;
        video.addEventListener("seeked", onSeeked, { once: true });
        seekFallbackTimer.current = window.setTimeout(onSeeked, 240);
        video.currentTime = restartAt;
        if (resumeAfterSeek) void video.play();
      };

      setMasked(true);
      maskTimer.current = window.setTimeout(
        restart,
        reduceMotion ? 0 : VIDEO_LOOP_FADE_LEG_MS,
      );
    },
    [clearTransitionTimers, reduceMotion, videoRef],
  );

  useEffect(() => clearTransitionTimers, [clearTransitionTimers]);

  const nextTransform = windowStyle?.transform ?? null;
  const nextTransformOrigin = windowStyle?.transformOrigin ?? null;
  const timeWindowStart = timeWindow?.start ?? null;
  const timeWindowEnd = timeWindow?.end ?? null;

  useEffect(() => {
    const nextKey = `${nextTransform ?? "full"}:${
      timeWindowStart !== null && timeWindowEnd !== null
        ? `${timeWindowStart}:${timeWindowEnd}`
        : "full"
    }`;
    if (nextKey === displayKey.current) return;

    transitionBehindMask(
      () => {
        setDisplayWindowStyle(
          nextTransform && nextTransformOrigin
            ? {
                transform: nextTransform,
                transformOrigin: nextTransformOrigin,
              }
            : null,
        );
        displayKey.current = nextKey;
        if (timeWindowStart !== null) {
          const video = videoRef.current;
          if (video) video.currentTime = timeWindowStart;
        }
      },
      timeWindowStart !== null,
    );
  }, [
    nextTransform,
    nextTransformOrigin,
    timeWindowEnd,
    timeWindowStart,
    transitionBehindMask,
    videoRef,
  ]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || timeWindowStart === null || timeWindowEnd === null) return;
    const loop = () => {
      if (transitioning.current) return;
      if (
        video.currentTime >= timeWindowEnd ||
        video.currentTime < timeWindowStart - 0.05
      ) {
        const resumeAfterSeek = !video.paused || video.ended;
        evidenceLoops.current += 1;
        onLoop("evidence_bin", evidenceLoops.current);
        transitionLoop(timeWindowStart, resumeAfterSeek);
      }
    };
    video.addEventListener("timeupdate", loop);
    return () => video.removeEventListener("timeupdate", loop);
  }, [onLoop, timeWindowEnd, timeWindowStart, transitionLoop, videoRef]);

  useEffect(() => {
    fullClipLoops.current = 0;
    evidenceLoops.current = 0;
    buffering.current = false;
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    watchedPlaybackClock.current = initialWatchedPlaybackClockState();
    let frame = 0;
    const resetClock = () => {
      watchedPlaybackClock.current = initialWatchedPlaybackClockState();
    };
    const measure = (timestampMs: number) => {
      const tick = watchedPlaybackTick(watchedPlaybackClock.current, {
        timestampMs,
        mediaTimeSeconds: video.currentTime,
        playing: !video.paused && !video.ended,
        seeking: video.seeking,
        buffering: buffering.current,
        transitioning: transitioning.current,
        visible: document.visibilityState === "visible",
      });
      watchedPlaybackClock.current = tick.state;
      if (tick.watchedMs > 0) {
        onWatchTick({ watchedMs: tick.watchedMs, mediaMs: tick.mediaMs });
      }
      frame = window.requestAnimationFrame(measure);
    };
    document.addEventListener("visibilitychange", resetClock);
    frame = window.requestAnimationFrame(measure);
    return () => {
      document.removeEventListener("visibilitychange", resetClock);
      window.cancelAnimationFrame(frame);
    };
  }, [src, videoRef, onWatchTick]);

  const onEnded = () => {
    const video = videoRef.current;
    if (!video || transitioning.current) return;
    const mode: VideoLoopMode = windowStyle ? "evidence_bin" : "full_clip";
    const loopCounter = mode === "evidence_bin" ? evidenceLoops : fullClipLoops;
    loopCounter.current += 1;
    onLoop(mode, loopCounter.current);
    transitionLoop(timeWindow?.start ?? 0, true);
  };

  return (
    <div className="relative flex aspect-[16/12] w-full items-center justify-center overflow-hidden bg-sf-video">
      <video
        ref={videoRef}
        src={src}
        className="absolute inset-0 size-full max-w-none object-contain will-change-transform"
        style={{
          ...(displayWindowStyle ?? {
            transform: "translate3d(0, 0, 0) scale(1)",
            transformOrigin: "top left",
          }),
          transition:
            reduceMotion || instantWindowTransitions
              ? "none"
              : INSPECTOR_MOVE_CSS,
        }}
        onEnded={onEnded}
        onLoadedMetadata={(event) => {
          onMediaEvent?.({
            type: "loaded_metadata",
            duration_ms: Math.round(event.currentTarget.duration * 1000),
          });
        }}
        onPlay={() => onMediaEvent?.({ type: "play_started" })}
        onPause={() => {
          onMediaEvent?.({ type: "paused" });
        }}
        onSeeking={() => {
          watchedPlaybackClock.current = initialWatchedPlaybackClockState();
        }}
        onWaiting={() => {
          if (buffering.current) return;
          buffering.current = true;
          onMediaEvent?.({ type: "buffering_started", reason: "waiting" });
        }}
        onStalled={() => {
          if (buffering.current) return;
          buffering.current = true;
          onMediaEvent?.({ type: "buffering_started", reason: "stalled" });
        }}
        onPlaying={() => {
          if (!buffering.current) return;
          buffering.current = false;
          onMediaEvent?.({ type: "buffering_ended" });
        }}
        onError={(event) => {
          const error = event.currentTarget.error;
          onMediaEvent?.({
            type: "error",
            code: error?.code ?? null,
            message: error?.message ?? null,
          });
        }}
        autoPlay={autoPlay}
        muted
        playsInline
        preload="auto"
      />
      <motion.div
        aria-hidden
        data-slot="video-transition-mask"
        initial={false}
        animate={{ opacity: masked ? 1 : 0 }}
        transition={reducedTransition(
          Boolean(
            reduceMotion ||
              (maskKind === "inspector" && instantWindowTransitions),
          ),
          maskKind === "loop"
            ? VIDEO_LOOP_FADE
            : masked
              ? INSPECTOR_MASK_IN
              : INSPECTOR_MASK_OUT,
        )}
        className="pointer-events-none absolute inset-0 z-10 bg-sf-video"
      />
    </div>
  );
}
