"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useEvidenceVideoPreview } from "@/components/aoi-thumbnails";
import {
  HintPresentationBoundary,
  type HintPresentationState,
} from "@/components/hint-reveal-card";
import { binWindow, evidenceWindow } from "@/components/loupe-controls";
import { BlockProgress } from "@/components/mobile-play-controls";
import { PlaybackDock } from "@/components/playback-dock";
import {
  AoiCornerMarker,
  SyncedVideoOverview,
} from "@/components/synced-video-overview";
import { TourEvidencePreview } from "@/components/tour-evidence-preview";
import {
  VideoPlayer,
  type VideoMediaEvent,
} from "@/components/video-player";
import {
  aoiRect,
  aoiMarkerInFrame,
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
import { canUsePlaybackShortcut } from "@/lib/playback-keyboard";
import type {
  Aoi,
  AoiCloseReason,
  DecisionInput,
  PlaybackMode,
  ServeData,
  Standing,
  VideoLoopMode,
} from "@/lib/study";

const VIDEO_ASPECT = 4 / 3;

function DesktopEvidenceButton({
  index,
  compact,
  videoSrc,
  aoi,
  ariaLabel,
  onClick,
  active = false,
  focusOnMount = false,
}: {
  index: number;
  compact: boolean;
  videoSrc: string;
  aoi: Aoi;
  ariaLabel: string;
  onClick: () => void;
  active?: boolean;
  focusOnMount?: boolean;
}) {
  const { videoRef, sourceAspect, interval } = useEvidenceVideoPreview(aoi);
  const frameMarker = aoiMarkerInFrame(aoi);

  return (
    <button
      ref={(button) => {
        if (button && focusOnMount) button.focus();
      }}
      type="button"
      data-evidence-index={index}
      data-active={active ? "true" : "false"}
      data-dimmed={active ? "false" : "true"}
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
      className={`relative w-full overflow-hidden rounded-[8px] border-2 bg-sf-video will-change-transform ${
        active
          ? "border-sf-yellow shadow-[0_0_0_2px_var(--sf-ink),4px_4px_0_var(--sf-ink)]"
          : "border-sf-ink shadow-[3px_3px_0_var(--sf-ink)]"
      }`}
      style={{ aspectRatio: sourceAspect, opacity: active ? 1 : 0.58 }}
    >
      <video
        ref={videoRef}
        src={videoSrc}
        muted
        playsInline
        preload="auto"
        data-evidence-preview
        data-preview-mode="static"
        data-evidence-start={interval?.start}
        data-evidence-end={interval?.end}
        className="absolute inset-0 size-full object-cover"
        aria-hidden
      />
      <span
        aria-hidden
        data-slot="evidence-marker"
        className={`pointer-events-none absolute border-sf-yellow shadow-[0_0_0_1px_var(--sf-ink)] ${compact ? "border-2" : "border-[2.5px]"}`}
        style={{
          left: `${frameMarker.left}%`,
          top: `${frameMarker.top}%`,
          width: `${frameMarker.width}%`,
          height: `${frameMarker.height}%`,
        }}
      />
      <span className="absolute left-2 top-[7px] z-10 border-[1.5px] border-sf-ink bg-sf-yellow px-[6px] font-mono text-[11px] font-extrabold text-sf-ink">
        {exhibitLetter(index)}
      </span>
    </button>
  );
}

export function DesktopPlay({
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
  ) => void;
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
  const aided = serve.aided && serve.aois.length > 0;
  const hintPresentation = hintPresentationState.presentation;
  const reduceMotion = useReducedMotion();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [returnFocusAoi, setReturnFocusAoi] = useState<number | null>(inspectorAoi);

  const activeAoi = inspectorAoi !== null ? serve.aois[inspectorAoi] : undefined;
  const activeRect = activeAoi ? aoiRect(activeAoi) : null;
  const win = activeAoi
    ? (activeRect
        ? aoiWindow(activeRect, VIDEO_ASPECT, VIDEO_ASPECT)
        : pointWindow(activeAoi))
    : null;
  const marker = activeRect && win ? rectInWindow(activeRect, win) : null;
  const inspecting = inspectorAoi !== null && win !== null;
  const [inspectRate, setInspectRate] = useState(0.5);
  const timeWindow = binWindow(inspecting && activeAoi ? activeAoi : null);
  const anomalyWindow = evidenceWindow(inspecting && activeAoi ? activeAoi : null);
  const verdictDisabled = locked || !verdictCooldown.ready;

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseAoi("manual");
        return;
      }
      if (!canUsePlaybackShortcut(event)) return;
      if (verdictDisabled) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onVote("real", "keyboard", inspectorAoi);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onVote("fake", "keyboard", inspectorAoi);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectorAoi, verdictDisabled, onVote, onCloseAoi]);

  return (
    <div
      className="flex h-dvh w-full flex-col bg-sf-paper animate-sf-up"
      data-position={serve.position}
    >
      <div className="flex items-center gap-[18px] px-[26px] pt-4">
        <BlockProgress
          position={serve.position}
          totalClips={standing.totalClips}
          className="min-w-0 flex-1"
        />
        <div className="flex items-center gap-2 border-2 border-sf-ink bg-sf-cream py-[5px] pl-1.5 pr-3 shadow-[3px_3px_0_var(--sf-ink)]">
          <span
            aria-hidden
            className="size-[18px] border-2 border-sf-ink"
            style={{
              background: "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))",
            }}
          />
          <b className="font-mono text-xs font-bold text-sf-ink">
            {standing.displayName}
          </b>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-5 px-[26px] pb-[22px] pt-[18px]">
        <div className="flex min-w-0 flex-1 flex-col gap-3.5">
          <div className="flex min-h-0 flex-none items-start justify-center [container-type:inline-size]">
            <div
              data-slot="inspector-main-view"
              data-tour-target="video"
              className="relative max-w-full overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink shadow-[7px_7px_0_var(--sf-ink)]"
              style={{
                aspectRatio: "4 / 3",
                height: "min(75cqw, calc(100dvh - 310px))",
              }}
            >
              <VideoPlayer
                autoPlay={!locked}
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
                  layoutId="desktop-crop-marker"
                  instant
                />
              ) : null}
              <AnimatePresence initial={false}>
                {inspecting && inspectorAoi !== null ? (
                  <>
                    <motion.span
                      key="desktop-inspector-label"
                      initial={reduceMotion ? false : { opacity: 0, scale: 0.985, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.985, y: 4 }}
                      transition={reducedTransition(reduceMotion, INSPECTOR_ENTER)}
                      className="absolute left-3.5 top-[13px] z-20 border-2 border-sf-ink bg-sf-yellow px-[9px] py-[3px] font-mono text-xs font-extrabold tracking-[.06em] text-sf-ink will-change-transform"
                    >
                      EXHIBIT {exhibitLetter(inspectorAoi)} · {inspectRate}×
                    </motion.span>
                  </>
                ) : null}
              </AnimatePresence>
            </div>
          </div>

          <PlaybackDock
            videoRef={videoRef}
            keyboardShortcutEnabled={!locked}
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

          <div data-tour-target="verdicts" className="flex gap-3.5">
            <button
              type="button"
              aria-label={
                verdictCooldown.ready
                  ? "Real"
                  : `Watch ${verdictCooldown.remainingSeconds.toFixed(1)} more seconds`
              }
              disabled={verdictDisabled}
              onClick={() => onVote("real", "button", inspectorAoi)}
              className="relative flex h-[62px] flex-1 items-center justify-center gap-3 overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-real text-sf-cream shadow-[4px_4px_0_var(--sf-ink)] disabled:opacity-60"
            >
              {verdictCooldown.ready ? (
                <>
                  <span className="text-xl">✕</span>
                  <span className="text-base font-extrabold tracking-[.02em]">
                    REAL
                  </span>
                  <span className="border-[1.5px] border-sf-cream/60 bg-sf-cream/25 px-[7px] py-0.5 font-mono text-[10px] font-bold">
                    ←
                  </span>
                </>
              ) : (
                <span className="relative z-10 font-mono text-sm font-extrabold tracking-[.08em]">
                  WATCH {verdictCooldown.remainingSeconds.toFixed(1)}s
                </span>
              )}
              {!verdictCooldown.ready ? (
                <span
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 h-2 bg-sf-yellow"
                  style={{ width: `${verdictCooldown.progress * 100}%` }}
                />
              ) : null}
            </button>
            <button
              type="button"
              aria-label={
                verdictCooldown.ready
                  ? "AI-generated"
                  : `Watch ${verdictCooldown.remainingSeconds.toFixed(1)} more seconds`
              }
              disabled={verdictDisabled}
              onClick={() => onVote("fake", "button", inspectorAoi)}
              className="relative flex h-[62px] flex-1 items-center justify-center gap-3 overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-fake text-sf-cream shadow-[4px_4px_0_var(--sf-ink)] disabled:opacity-60"
            >
              {verdictCooldown.ready ? (
                <>
                  <span className="text-xl">✓</span>
                  <span className="text-base font-extrabold tracking-[.02em]">
                    FAKE
                  </span>
                  <span className="border-[1.5px] border-sf-cream/60 bg-sf-cream/25 px-[7px] py-0.5 font-mono text-[10px] font-bold">
                    →
                  </span>
                </>
              ) : (
                <span className="relative z-10 font-mono text-sm font-extrabold tracking-[.08em]">
                  WATCH {verdictCooldown.remainingSeconds.toFixed(1)}s
                </span>
              )}
              {!verdictCooldown.ready ? (
                <span
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 h-2 bg-sf-yellow"
                  style={{ width: `${verdictCooldown.progress * 100}%` }}
                />
              ) : null}
            </button>
          </div>
        </div>

        {tourActive ? (
          <div className="w-[clamp(240px,25vw,320px)] flex-none self-start">
            <TourEvidencePreview variant="desktop" />
          </div>
        ) : aided ? (
          <div
            data-tour-target={
              hintPresentation === "hint_reveal" ? "evidence" : undefined
            }
            className="w-[clamp(240px,25vw,320px)] flex-none self-start"
          >
            <HintPresentationBoundary
              state={hintPresentationState}
              onToggle={onToggleHint}
              variant="desktop"
            >
            <motion.div
              data-slot="desktop-evidence-rail"
              data-tour-target={
                hintPresentation === "always_visible" ? "evidence" : undefined
              }
              initial={
                reduceMotion || hintPresentation !== "always_visible"
                  ? false
                  : { opacity: 0, scale: 0.985, x: 8 }
              }
              animate={{ opacity: 1, scale: 1, x: 0 }}
              transition={reducedTransition(reduceMotion, INSPECTOR_ENTER)}
              className="flex flex-col gap-[11px] will-change-transform"
            >
              <div className="relative overflow-hidden rounded-[8px] border-[2.5px] border-sf-ink bg-sf-video shadow-[4px_4px_0_var(--sf-ink)]">
                <span className="absolute left-2.5 top-2.5 z-10 border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
                  FULL FRAME · SYNCED
                </span>
                <SyncedVideoOverview
                  videoRef={videoRef}
                  rect={activeRect}
                  exhibitIndex={inspectorAoi}
                  instant
                />
              </div>
              <span className="self-start border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
                {inspecting && inspectorAoi !== null
                  ? `EVIDENCE · ${exhibitLetter(inspectorAoi)} SELECTED`
                  : "EVIDENCE · CLICK = 0.5×"}
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                {serve.aois.map((aoi, index) => {
                  const active = inspectorAoi === index;
                  return (
                    <DesktopEvidenceButton
                      key={aoi.label + index}
                      index={index}
                      compact
                      videoSrc={serve.videoUrl}
                      aoi={aoi}
                      active={active}
                      ariaLabel={
                        active
                          ? `Close exhibit ${exhibitLetter(index)}`
                          : inspecting
                            ? `Switch to exhibit ${exhibitLetter(index)}: ${aoi.label}`
                            : `Inspect exhibit ${exhibitLetter(index)}: ${aoi.label}`
                      }
                      onClick={() => {
                        if (active) {
                          onCloseAoi("manual");
                        } else {
                          openAoi(index);
                        }
                      }}
                      focusOnMount={!inspecting && returnFocusAoi === index}
                    />
                  );
                })}
              </div>
              <span className="text-xs font-medium leading-[1.45] text-sf-ink-faint">
                {inspecting
                  ? "Select another exhibit, or press Esc to return to the full clip."
                  : "Click an exhibit to zoom in at half speed."}
              </span>
            </motion.div>
            </HintPresentationBoundary>
          </div>
        ) : null}
      </div>
    </div>
  );
}
