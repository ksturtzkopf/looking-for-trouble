"use client";

import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { binWindow, evidenceWindow } from "@/components/loupe-controls";
import {
  HintPresentationBoundary,
  type HintPresentationState,
} from "@/components/hint-reveal-card";
import {
  BlockProgress,
  VerdictButton,
} from "@/components/mobile-play-controls";
import { MobileEvidenceDock } from "@/components/mobile-evidence-dock";
import { PlaybackDock } from "@/components/playback-dock";
import { AoiCornerMarker } from "@/components/synced-video-overview";
import { TourEvidencePreview } from "@/components/tour-evidence-preview";
import {
  VideoPlayer,
  type VideoMediaEvent,
} from "@/components/video-player";
import {
  aoiRect,
  aoiWindow,
  exhibitLetter,
  pointWindow,
  rectInWindow,
  windowVideoStyle,
} from "@/lib/aoi-window";
import {
  INSPECTOR_ENTER,
  reducedTransition,
} from "@/lib/inspector-motion";
import type { VerdictCooldownState } from "@/lib/verdict-cooldown";
import type { WatchedPlaybackDelta } from "@/lib/watched-playback-clock";
import type {
  AoiCloseReason,
  DecisionInput,
  PlaybackMode,
  ServeData,
  Standing,
  VideoLoopMode,
} from "@/lib/study";

const COMMIT_FRACTION = 0.34;
const FLICK_VELOCITY_PX_S = 550;
const FLICK_MIN_PX = 48;
export const MOBILE_EXIT_MS = 260;
const RAMP_PX = 122;

const CARD_ASPECT = 16 / 12;
const DEMO_SEEN_KEY = "sf_swipe_demo_v1";

function demoSeen(): boolean {
  try {
    return localStorage.getItem(DEMO_SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

function markDemoSeen(): void {
  try {
    localStorage.setItem(DEMO_SEEN_KEY, "1");
  } catch {
    return;
  }
}

export function MobilePlay({
  serve,
  standing,
  locked,
  verdictCooldown,
  videoRef,
  onVote,
  onLoop,
  onToggle,
  onRateChange,
  onSeek,
  onMediaEvent,
  onWatchTick,
  tourActive,
  hintPresentationState,
  onToggleHint,
  inspectorAoi,
  onOpenAoi,
  onCloseAoi,
}: {
  serve: ServeData;
  standing: Standing;
  locked: boolean;
  verdictCooldown: VerdictCooldownState;
  videoRef: RefObject<HTMLVideoElement | null>;
  onVote: (
    verdict: "real" | "fake",
    input: DecisionInput,
    activeAoiIndex: number | null,
  ) => Promise<boolean>;
  onLoop: (mode: VideoLoopMode, loopN: number) => void;
  onToggle: (toState: "playing" | "paused") => void;
  onRateChange: (
    rate: number,
    mode: PlaybackMode,
    aoiIndex: number | null,
  ) => void;
  onSeek: (fromMs: number, toMs: number) => void;
  onMediaEvent: (event: VideoMediaEvent) => void;
  onWatchTick: (tick: WatchedPlaybackDelta) => void;
  tourActive: boolean;
  hintPresentationState: HintPresentationState;
  onToggleHint: () => void;
  inspectorAoi: number | null;
  onOpenAoi: (index: number) => void;
  onCloseAoi: (reason: AoiCloseReason) => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dragged = useRef(false);
  const [exit, setExit] = useState<"real" | "fake" | null>(null);
  const reduceMotion = useReducedMotion();
  const [demo, setDemo] = useState(
    () =>
      serve.position === 1 &&
      typeof window !== "undefined" &&
      !demoSeen() &&
      !reduceMotion,
  );
  const verdictDisabled =
    locked || exit !== null || demo || !verdictCooldown.ready;

  const x = useMotionValue(0);
  const rotate = useTransform(x, [-180, 180], [-20, 20]);
  const greenWash = useTransform(x, [-RAMP_PX, 0], [1, 0]);
  const redWash = useTransform(x, [0, RAMP_PX], [0, 1]);
  const realStamp = useTransform(x, [-RAMP_PX, -12], [1, 0]);
  const aiStamp = useTransform(x, [12, RAMP_PX], [0, 1]);
  const realScale = useTransform(x, [-RAMP_PX, 0], [1.14, 1]);
  const aiScale = useTransform(x, [0, RAMP_PX], [1, 1.14]);
  const realDim = useTransform(x, [0, 24, RAMP_PX], [1, 1, 0.35]);
  const aiDim = useTransform(x, [-RAMP_PX, -24, 0], [0.35, 1, 1]);

  const aided = serve.aided && serve.aois.length > 0;

  const activeAoi = inspectorAoi !== null ? serve.aois[inspectorAoi] : undefined;
  const activeRect = activeAoi ? aoiRect(activeAoi) : null;
  const win = activeAoi
    ? (activeRect
        ? aoiWindow(activeRect, CARD_ASPECT, CARD_ASPECT)
        : pointWindow(activeAoi))
    : null;
  const marker = activeRect && win ? rectInWindow(activeRect, win) : null;
  const inspecting = inspectorAoi !== null && win !== null;
  const [inspectRate, setInspectRate] = useState(0.5);
  const [returnFocusAoi, setReturnFocusAoi] = useState<number | null>(inspectorAoi);
  const timeWindow = binWindow(inspecting && activeAoi ? activeAoi : null);
  const anomalyWindow = evidenceWindow(inspecting && activeAoi ? activeAoi : null);

  useEffect(() => {
    if (inspectorAoi !== null) {
      closeButtonRef.current?.focus();
    }
  }, [inspectorAoi]);

  const openAoi = (index: number) => {
    setReturnFocusAoi(index);
    onOpenAoi(index);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = inspecting ? inspectRate : 1;
  }, [inspecting, inspectRate, videoRef]);
  const changeRate = (rate: number) => {
    setInspectRate(rate);
    onRateChange(
      rate,
      inspecting ? "exhibit" : "full_clip",
      inspectorAoi,
    );
  };

  const commitVerdict = async (
    verdict: "real" | "fake",
    input: DecisionInput,
  ) => {
    if (verdictDisabled) return;
    const activeAoiIndex = inspectorAoi;
    if (activeAoiIndex !== null) onCloseAoi("decision");
    setExit(verdict);
    const saved = onVote(verdict, input, activeAoiIndex);
    const width = cardRef.current?.offsetWidth ?? 360;
    const exitAnimation = animate(
      x,
      (verdict === "fake" ? 1 : -1) * (width + 160),
      {
        duration: MOBILE_EXIT_MS / 1000,
        ease: "easeIn",
      },
    );
    if (await saved) return;
    exitAnimation.stop();
    x.set(0);
    setExit(null);
  };

  useEffect(() => {
    if (!demo) return;
    let cancelled = false;
    const hold = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    const run = async () => {
      videoRef.current?.pause();
      await hold(350);
      await animate(x, -88, { duration: 0.55, ease: "easeInOut" });
      await hold(500);
      await animate(x, 88, { duration: 0.7, ease: "easeInOut" });
      await hold(500);
      await animate(x, 0, { duration: 0.35, ease: "easeOut" });
      if (cancelled) return;
      markDemoSeen();
      setDemo(false);
      void videoRef.current?.play();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [demo, videoRef, x]);

  const onCardClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (dragged.current) {
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div
      className="relative flex min-h-dvh w-full flex-col overflow-x-hidden bg-sf-paper animate-sf-up"
      data-position={serve.position}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(260deg, var(--sf-paper) 14%, color-mix(in srgb, var(--sf-real) 38%, transparent) 100%)",
          opacity: greenWash,
        }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(100deg, var(--sf-paper) 14%, color-mix(in srgb, var(--sf-fake) 38%, transparent) 100%)",
          opacity: redWash,
        }}
      />

      <div className="relative pt-[calc(env(safe-area-inset-top)_+_16px)]">
        <BlockProgress
          position={serve.position}
          totalClips={standing.totalClips}
          className="px-[18px] pb-3.5"
        />
      </div>

      <div className="relative flex flex-1 flex-col justify-center px-4">
        <div className="relative">
          <div
            aria-hidden
            className="absolute inset-0 rounded-[10px] border-[2.5px] border-dashed border-sf-ink/40 bg-sf-cream/60"
          />
          <motion.div
            ref={cardRef}
            data-tour-target="case-card"
            drag={verdictDisabled || inspecting ? false : "x"}
            dragMomentum={false}
            onPointerDown={() => {
              dragged.current = false;
            }}
            onDragStart={() => {
              dragged.current = true;
            }}
            onDragEnd={(_event, info) => {
              if (verdictDisabled || inspecting) return;
              const width = cardRef.current?.offsetWidth ?? 360;
              const commit =
                Math.abs(info.offset.x) > width * COMMIT_FRACTION ||
                (Math.abs(info.velocity.x) > FLICK_VELOCITY_PX_S &&
                  Math.abs(info.offset.x) > FLICK_MIN_PX);
              if (commit) {
                commitVerdict(
                  info.offset.x > 0 ? "fake" : "real",
                  "swipe",
                );
              } else {
                void animate(x, 0, { type: "spring", stiffness: 420, damping: 32 });
              }
            }}
            onClickCapture={onCardClickCapture}
            className="relative flex select-none flex-col overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)]"
            style={{
              x,
              rotate,
              transformOrigin: "50% 120%",
              pointerEvents: demo ? "none" : undefined,
            }}
          >
            <div
              data-slot="inspector-main-view"
              data-tour-target="video"
              className="relative border-b-[2.5px] border-sf-ink"
            >
              <VideoPlayer
                autoPlay={!demo && !locked}
                src={serve.videoUrl}
                videoRef={videoRef}
                onLoop={onLoop}
                onWatchTick={onWatchTick}
                onMediaEvent={onMediaEvent}
                windowStyle={win ? windowVideoStyle(win) : null}
                timeWindow={timeWindow}
                instantWindowTransitions
              />
              {marker ? (
                <AoiCornerMarker
                  marker={marker}
                  compact
                  layoutId="mobile-crop-marker"
                  instant
                />
              ) : null}
              <AnimatePresence initial={false}>
                {inspecting && inspectorAoi !== null ? (
                  <>
                    <motion.span
                      key="mobile-inspector-label"
                      initial={reduceMotion ? false : { opacity: 0, scale: 0.985, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.985, y: 4 }}
                      transition={reducedTransition(reduceMotion, INSPECTOR_ENTER)}
                      className="absolute left-3 top-[11px] z-20 border-2 border-sf-ink bg-sf-yellow px-2 py-0.5 font-mono text-[11px] font-extrabold tracking-[.06em] text-sf-ink will-change-transform"
                    >
                      EXHIBIT {exhibitLetter(inspectorAoi)} · {inspectRate}×
                    </motion.span>
                  </>
                ) : null}
              </AnimatePresence>
              <motion.span
                aria-hidden
                className="pointer-events-none absolute bottom-3 left-3.5 border-[3px] border-sf-ink bg-sf-fake px-3.5 py-[5px] font-mono text-xl font-extrabold tracking-[.1em] text-sf-cream shadow-[4px_4px_0_var(--sf-ink)]"
                style={{ opacity: aiStamp, rotate: -9 }}
              >
                FAKE
              </motion.span>
              <motion.span
                aria-hidden
                className="pointer-events-none absolute bottom-3 right-3.5 border-[3px] border-sf-ink bg-sf-real px-3.5 py-[5px] font-mono text-xl font-extrabold tracking-[.1em] text-sf-cream shadow-[4px_4px_0_var(--sf-ink)]"
                style={{ opacity: realStamp, rotate: 9 }}
              >
                REAL
              </motion.span>
            </div>
            <div
              className="px-3.5 pt-2.5"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <PlaybackDock
                compact
                embedded
                videoRef={videoRef}
                keyboardShortcutEnabled={!locked && !demo && exit === null}
                onToggle={onToggle}
                onRateChange={changeRate}
                onSeek={onSeek}
                timeWindow={timeWindow}
                evidenceWindow={anomalyWindow}
                exhibitLabel={
                  inspecting && inspectorAoi !== null
                    ? `EXHIBIT ${exhibitLetter(inspectorAoi)}`
                    : undefined
                }
                onCloseExhibit={
                  inspecting ? () => onCloseAoi("manual") : undefined
                }
                closeButtonRef={closeButtonRef}
              />
            </div>
            {tourActive ? (
              <TourEvidencePreview variant="mobile" />
            ) : aided ? (
              <div data-tour-target="evidence">
                <HintPresentationBoundary
                  state={hintPresentationState}
                  onToggle={onToggleHint}
                  variant="mobile"
                >
                  <MobileEvidenceDock
                    videoRef={videoRef}
                    videoSrc={serve.videoUrl}
                    aois={serve.aois}
                    activeRect={activeRect}
                    inspecting={inspecting}
                    inspectorAoi={inspectorAoi}
                    onOpenAoi={openAoi}
                    onCloseAoi={onCloseAoi}
                    returnFocusAoi={returnFocusAoi}
                  />
                </HintPresentationBoundary>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 px-3.5 py-4">
                <span
                  aria-hidden
                  className="size-4 flex-none border-[2.5px] border-sf-ink bg-sf-yellow"
                />
                <span className="text-[13px] font-semibold leading-normal text-sf-ink-soft">
                  No exhibits flagged on this case. Study the full clip and
                  trust your eye.
                </span>
              </div>
            )}
          </motion.div>
        </div>
      </div>

      <div
        data-tour-target="verdicts"
        className="relative flex items-start justify-center gap-12 pb-[max(30px,env(safe-area-inset-bottom))] pt-3.5"
      >
        <VerdictButton
          verdict="real"
          onPress={() => commitVerdict("real", "button")}
          disabled={verdictDisabled}
          cooldown={verdictCooldown}
          scale={realScale}
          dim={realDim}
        />
        <VerdictButton
          verdict="fake"
          onPress={() => commitVerdict("fake", "button")}
          disabled={verdictDisabled}
          cooldown={verdictCooldown}
          scale={aiScale}
          dim={aiDim}
        />
      </div>
    </div>
  );
}
