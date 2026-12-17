"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  exhibitLetter,
  rectInFrame,
  type AoiMarker,
  type AoiRect,
} from "@/lib/aoi-window";
import { INSPECTOR_ENTER, INSPECTOR_MOVE, reducedTransition } from "@/lib/inspector-motion";

interface OptionalVideoFrameCallbacks {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

function useSyncedVideoCanvas(videoRef: RefObject<HTMLVideoElement | null>) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sourceAspect, setSourceAspect] = useState(4 / 3);
  const sourceAspectRef = useRef(sourceAspect);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const context = canvas.getContext("2d");
    if (!context) return;

    const frameCallbacks = video as unknown as OptionalVideoFrameCallbacks;
    const requestVideoFrame = frameCallbacks.requestVideoFrameCallback?.bind(video);
    const cancelVideoFrame = frameCallbacks.cancelVideoFrameCallback?.bind(video);
    let stopped = false;
    let videoFrameHandle: number | null = null;
    let animationFrameHandle: number | null = null;

    const draw = () => {
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      try {
        if (
          canvas.width !== video.videoWidth ||
          canvas.height !== video.videoHeight
        ) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const nextAspect = video.videoWidth / video.videoHeight;
        if (Math.abs(nextAspect - sourceAspectRef.current) > 0.001) {
          sourceAspectRef.current = nextAspect;
          setSourceAspect(nextAspect);
        }
        canvas.dataset.frameReady = "true";
        canvas.dataset.mediaTime = video.currentTime.toFixed(3);
        canvas.dataset.sourceAspect = (
          video.videoWidth / video.videoHeight
        ).toFixed(4);
      } catch {
        return;
      }
    };

    const scheduleAnimationFrame = () => {
      if (
        stopped ||
        video.paused ||
        video.ended ||
        animationFrameHandle !== null
      ) {
        return;
      }
      animationFrameHandle = window.requestAnimationFrame(() => {
        animationFrameHandle = null;
        if (stopped || video.paused || video.ended) return;
        draw();
        scheduleAnimationFrame();
      });
    };

    const stopAnimationFrame = () => {
      if (animationFrameHandle !== null) {
        window.cancelAnimationFrame(animationFrameHandle);
        animationFrameHandle = null;
      }
    };

    const scheduleVideoFrame = () => {
      videoFrameHandle = requestVideoFrame?.(() => {
        if (stopped) return;
        draw();
        scheduleVideoFrame();
      }) ?? null;
    };

    const onPlay = () => {
      draw();
      if (!requestVideoFrame) scheduleAnimationFrame();
    };
    const onPause = () => {
      draw();
      if (!requestVideoFrame) stopAnimationFrame();
    };
    const syncEvents = ["loadeddata", "seeked", "timeupdate"];
    for (const event of syncEvents) video.addEventListener(event, draw);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    draw();
    if (requestVideoFrame) scheduleVideoFrame();
    else if (!video.paused) scheduleAnimationFrame();

    return () => {
      stopped = true;
      for (const event of syncEvents) video.removeEventListener(event, draw);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      if (videoFrameHandle !== null) cancelVideoFrame?.(videoFrameHandle);
      stopAnimationFrame();
    };
  }, [videoRef]);

  return { canvasRef, sourceAspect };
}

export function AoiCornerMarker({
  marker,
  compact = false,
  layoutId,
  instant = false,
}: {
  marker: AoiMarker;
  compact?: boolean;
  layoutId: string;
  instant?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const tickSize = compact ? "size-[18px]" : "size-[22px]";

  return (
    <motion.div
      aria-hidden
      data-slot="aoi-marker"
      layout={!instant}
      layoutId={instant ? undefined : layoutId}
      initial={reduceMotion || instant ? false : { opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reducedTransition(
        Boolean(reduceMotion || instant),
        INSPECTOR_MOVE,
      )}
      className="pointer-events-none absolute will-change-transform"
      style={{
        left: `${marker.left}%`,
        top: `${marker.top}%`,
        width: `${marker.width}%`,
        height: `${marker.height}%`,
      }}
    >
      <span
        className={`absolute left-0 top-0 border-l-[3px] border-t-[3px] border-sf-yellow ${tickSize}`}
      />
      <span
        className={`absolute right-0 top-0 border-r-[3px] border-t-[3px] border-sf-yellow ${tickSize}`}
      />
      <span
        className={`absolute bottom-0 left-0 border-b-[3px] border-l-[3px] border-sf-yellow ${tickSize}`}
      />
      <span
        className={`absolute bottom-0 right-0 border-b-[3px] border-r-[3px] border-sf-yellow ${tickSize}`}
      />
    </motion.div>
  );
}

export function SyncedVideoOverview({
  videoRef,
  rect,
  exhibitIndex,
  compact = false,
  instant = false,
  className = "",
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  rect: AoiRect | null;
  exhibitIndex: number | null;
  compact?: boolean;
  instant?: boolean;
  className?: string;
}) {
  const { canvasRef, sourceAspect } = useSyncedVideoCanvas(videoRef);
  const reduceMotion = useReducedMotion();
  const marker = rect ? rectInFrame(rect) : null;

  return (
    <motion.div
      data-slot="synced-overview"
      initial={
        reduceMotion || instant ? false : { opacity: 0, scale: 0.985, x: 8 }
      }
      animate={{ opacity: 1, scale: 1, x: 0 }}
      transition={reducedTransition(
        Boolean(reduceMotion || instant),
        INSPECTOR_ENTER,
      )}
      className={`relative w-full overflow-hidden rounded-[6px] bg-sf-video will-change-transform ${className}`}
      style={{ aspectRatio: sourceAspect }}
      aria-label={
        exhibitIndex === null
          ? "Full frame synced with video"
          : `Full frame synced with exhibit ${exhibitLetter(exhibitIndex)}`
      }
    >
      <canvas
        ref={canvasRef}
        width={480}
        height={360}
        className="absolute inset-0 size-full"
        aria-hidden
      />
      {marker && exhibitIndex !== null ? (
        <motion.div
          aria-hidden
          data-slot="overview-marker"
          layout={!instant}
          layoutId={
            instant
              ? undefined
              : compact
                ? "mobile-overview-marker"
                : "desktop-overview-marker"
          }
          transition={reducedTransition(
            Boolean(reduceMotion || instant),
            INSPECTOR_MOVE,
          )}
          className="pointer-events-none absolute border-[3px] border-sf-yellow shadow-[0_0_0_1.5px_var(--sf-ink)] will-change-transform"
          style={{
            left: `${marker.left}%`,
            top: `${marker.top}%`,
            width: `${marker.width}%`,
            height: `${marker.height}%`,
          }}
        >
          <span className="absolute -left-[3px] -top-[25px] border-[1.5px] border-sf-ink bg-sf-yellow px-1 font-mono text-[10px] font-extrabold leading-[20px] text-sf-ink">
            {exhibitLetter(exhibitIndex)}
          </span>
        </motion.div>
      ) : null}
    </motion.div>
  );
}
