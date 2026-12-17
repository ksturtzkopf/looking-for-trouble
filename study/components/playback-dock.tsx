"use client";

import { Pause, Play, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { canUsePlaybackShortcut, isSpacebar } from "@/lib/playback-keyboard";

const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5] as const;

export interface PlaybackTimeWindow {
  start: number;
  end: number;
}

function formatClock(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const whole = Math.floor(safeSeconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function PlaybackDock({
  videoRef,
  onToggle,
  onRateChange,
  onSeek,
  timeWindow = null,
  evidenceWindow = null,
  exhibitLabel,
  onCloseExhibit,
  closeButtonRef,
  compact = false,
  embedded = false,
  keyboardShortcutEnabled = true,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  onToggle: (toState: "playing" | "paused") => void;
  onRateChange?: (rate: number) => void;
  onSeek?: (fromMs: number, toMs: number) => void;
  timeWindow?: PlaybackTimeWindow | null;
  evidenceWindow?: PlaybackTimeWindow | null;
  exhibitLabel?: string;
  onCloseExhibit?: () => void;
  closeButtonRef?: RefObject<HTMLButtonElement | null>;
  compact?: boolean;
  embedded?: boolean;
  keyboardShortcutEnabled?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const seekStart = useRef<number | null>(null);
  const rangeStart = timeWindow ? Math.max(0, timeWindow.start) : 0;
  const rangeEnd = timeWindow
    ? Math.max(rangeStart, Math.min(timeWindow.end, duration || timeWindow.end))
    : duration;
  const boundedTime = Math.min(rangeEnd, Math.max(rangeStart, currentTime));
  const timelineEnd = Math.max(duration, rangeEnd);
  const timelinePct = (seconds: number) =>
    timelineEnd > 0
      ? Math.min(100, Math.max(0, (seconds / timelineEnd) * 100))
      : 0;
  const playheadPct = timelinePct(boundedTime);
  const replayStartPct = timelinePct(rangeStart);
  const replayEndPct = timelinePct(rangeEnd);
  const evidenceStartPct = evidenceWindow
    ? timelinePct(evidenceWindow.start)
    : 0;
  const evidenceEndPct = evidenceWindow ? timelinePct(evidenceWindow.end) : 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncTime = () => {
      setCurrentTime(video.currentTime);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onRate = () => setRate(video.playbackRate);

    syncTime();
    setPlaying(!video.paused);
    onRate();
    video.addEventListener("timeupdate", syncTime);
    video.addEventListener("durationchange", syncTime);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ratechange", onRate);
    return () => {
      video.removeEventListener("timeupdate", syncTime);
      video.removeEventListener("durationchange", syncTime);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ratechange", onRate);
    };
  }, [videoRef]);

  const toggle = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
      onToggle("playing");
    } else {
      video.pause();
      onToggle("paused");
    }
  }, [onToggle, videoRef]);

  useEffect(() => {
    const suppressSpacebar = (event: KeyboardEvent) => {
      if (!keyboardShortcutEnabled || !isSpacebar(event) || !canUsePlaybackShortcut(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const toggleWithSpacebar = (event: KeyboardEvent) => {
      if (!keyboardShortcutEnabled || !isSpacebar(event) || !canUsePlaybackShortcut(event)) return;
      suppressSpacebar(event);
      if (!event.repeat) toggle();
    };
    window.addEventListener("keydown", toggleWithSpacebar, { capture: true });
    window.addEventListener("keyup", suppressSpacebar, { capture: true });
    return () => {
      window.removeEventListener("keydown", toggleWithSpacebar, {
        capture: true,
      });
      window.removeEventListener("keyup", suppressSpacebar, { capture: true });
    };
  }, [keyboardShortcutEnabled, toggle]);

  const seek = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    seekStart.current ??= video.currentTime;
    video.currentTime = Math.min(rangeEnd, Math.max(rangeStart, value));
    setCurrentTime(video.currentTime);
  };

  const commitSeek = () => {
    const video = videoRef.current;
    const from = seekStart.current;
    seekStart.current = null;
    if (!video || from === null) return;
    const fromMs = Math.round(from * 1000);
    const toMs = Math.round(video.currentTime * 1000);
    if (fromMs === toMs) return;
    onSeek?.(fromMs, toMs);
  };

  const changeRate = (nextRate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = nextRate;
    setRate(nextRate);
    onRateChange?.(nextRate);
  };

  return (
    <div
      data-playback-dock
      data-tour-target="scrubber"
      data-time-window={timeWindow ? "evidence-bin" : "full-clip"}
      className={
        embedded
          ? ""
          : `border-[2.5px] border-sf-ink bg-sf-cream shadow-[4px_4px_0_var(--sf-ink)] ${
              compact ? "p-2.5" : "p-3"
            }`
      }
    >
      <div
        className={`flex items-center ${compact ? "flex-wrap gap-2" : "gap-3"}`}
      >
        <button
          type="button"
          aria-label={playing ? "Pause video" : "Play video"}
          aria-keyshortcuts="Space"
          onClick={toggle}
          className={`flex flex-none items-center justify-center border-2 border-sf-ink bg-sf-yellow text-sf-ink shadow-[2px_2px_0_var(--sf-ink)] transition-transform active:translate-x-0.5 active:translate-y-0.5 active:shadow-none ${
            compact ? "size-9" : "size-11"
          }`}
        >
          {playing ? (
            <Pause aria-hidden size={compact ? 16 : 19} strokeWidth={3} />
          ) : (
            <Play aria-hidden size={compact ? 16 : 19} strokeWidth={3} />
          )}
        </button>

        <span
          data-slot="playback-time"
          aria-label={`${formatClock(boundedTime)} elapsed, ${formatClock(timelineEnd)} total`}
          className={`flex-none font-mono font-extrabold tracking-[.04em] text-sf-ink ${
            compact ? "w-[76px] text-[10px]" : "w-[92px] text-xs"
          }`}
        >
          {formatClock(boundedTime)} / {formatClock(timelineEnd)}
        </span>

        <div className="relative h-8 min-w-0 flex-1">
          <input
            type="range"
            aria-label={timeWindow ? "Evidence replay position" : "Video position"}
            min={0}
            max={timelineEnd}
            step={0.01}
            value={boundedTime}
            onPointerDown={() => {
              seekStart.current = videoRef.current?.currentTime ?? currentTime;
            }}
            onPointerUp={commitSeek}
            onPointerCancel={commitSeek}
            onKeyDown={() => {
              seekStart.current ??= videoRef.current?.currentTime ?? currentTime;
            }}
            onKeyUp={commitSeek}
            onBlur={commitSeek}
            onChange={(event) => seek(Number(event.currentTarget.value))}
            className="peer absolute inset-0 z-20 size-full cursor-pointer opacity-0"
          />
          <div
            aria-hidden
            data-slot="timeline-track"
            className="pointer-events-none absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 border-[2.5px] border-sf-ink bg-sf-paper shadow-[2px_2px_0_var(--sf-ink)] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sf-fake"
          >
            {timeWindow ? (
              <>
                <span
                  data-slot="replay-window"
                  className="sf-replay-hatch absolute inset-y-0 border-x border-sf-ink/30"
                  style={{
                    left: `${replayStartPct}%`,
                    width: `${Math.max(0, replayEndPct - replayStartPct)}%`,
                  }}
                />
                {evidenceWindow ? (
                  <span
                    data-slot="anomaly-window"
                    className="absolute inset-y-0 border-x border-sf-ink/45 bg-sf-yellow"
                    style={{
                      left: `${evidenceStartPct}%`,
                      width: `${Math.max(0, evidenceEndPct - evidenceStartPct)}%`,
                    }}
                  />
                ) : null}
              </>
            ) : (
              <span
                className="absolute inset-y-0 left-0 bg-sf-yellow"
                style={{ width: `${playheadPct}%` }}
              />
            )}
            <span
              data-slot="timeline-playhead"
              className="absolute top-1/2 flex h-7 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[3px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[3px_3px_0_var(--sf-ink)]"
              style={{ left: `clamp(10px, ${playheadPct}%, calc(100% - 10px))` }}
            >
              <span className="h-2.5 w-[2px] bg-sf-ink/45" />
              <span className="h-2.5 w-[2px] bg-sf-ink/45" />
            </span>
          </div>
        </div>

        <div
          role="group"
          aria-label="Playback speed"
          className={`flex flex-none items-center gap-1 ${
            compact ? "basis-full justify-end" : ""
          }`}
        >
          {PLAYBACK_RATES.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={`Set playback speed to ${option}x`}
              aria-pressed={option === rate}
              onClick={() => changeRate(option)}
              className={`flex h-8 items-center justify-center border-2 font-mono font-extrabold ${
                compact
                  ? "min-w-[39px] px-2 text-[10px]"
                  : "min-w-[44px] px-2.5 text-[11px]"
              } ${
                option === rate
                  ? "border-sf-ink bg-sf-yellow text-sf-ink shadow-[2px_2px_0_var(--sf-ink)]"
                  : "border-sf-ink/35 bg-sf-paper text-sf-ink-soft"
              }`}
            >
              {option}×
            </button>
          ))}
        </div>
      </div>

      {exhibitLabel && onCloseExhibit ? (
        <div className="mt-2.5 flex items-center gap-2 border-t-2 border-dashed border-sf-ink/25 pt-2.5">
          <span className="border-2 border-sf-ink bg-sf-yellow px-2 py-0.5 font-mono text-[10px] font-extrabold tracking-[.08em] text-sf-ink">
            {exhibitLabel}
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Return to full clip"
            onClick={onCloseExhibit}
            className="ml-auto flex h-8 flex-none items-center gap-1.5 border-2 border-sf-ink bg-sf-paper px-2 font-mono text-[9px] font-extrabold tracking-[.06em] text-sf-ink shadow-[2px_2px_0_var(--sf-ink)]"
          >
            <X aria-hidden size={12} strokeWidth={3} />
            FULL CLIP
          </button>
        </div>
      ) : null}
    </div>
  );
}
