"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { useEvidenceVideoPreview } from "@/components/aoi-thumbnails";
import { SyncedVideoOverview } from "@/components/synced-video-overview";
import {
  aoiMarkerInFrame,
  exhibitLetter,
  type AoiRect,
} from "@/lib/aoi-window";
import type { Aoi, AoiCloseReason } from "@/lib/study";

function MobileEvidenceButton({
  index,
  videoSrc,
  aoi,
  ariaLabel,
  onClick,
  focusOnMount = false,
  className = "",
}: {
  index: number;
  videoSrc: string;
  aoi: Aoi;
  ariaLabel: string;
  onClick: () => void;
  focusOnMount?: boolean;
  className?: string;
}) {
  const { videoRef, sourceAspect, interval } = useEvidenceVideoPreview(aoi);
  const frameMarker = aoiMarkerInFrame(aoi);

  return (
    <button
      ref={(button) => {
        if (button && focusOnMount) button.focus();
      }}
      data-evidence-index={index}
      data-dimmed="true"
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className={`relative h-full min-w-[76px] flex-none overflow-hidden rounded-[6px] border-2 border-sf-ink bg-sf-video will-change-transform ${className}`}
      style={{ aspectRatio: sourceAspect, opacity: 0.58 }}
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
        className="pointer-events-none absolute border-2 border-sf-yellow shadow-[0_0_0_1px_var(--sf-ink)]"
        style={{
          left: `${frameMarker.left}%`,
          top: `${frameMarker.top}%`,
          width: `${frameMarker.width}%`,
          height: `${frameMarker.height}%`,
        }}
      />
      <span className="absolute left-[6px] top-[5px] z-10 border-[1.5px] border-sf-ink bg-sf-yellow px-[5px] font-mono text-[10px] font-extrabold text-sf-ink">
        {exhibitLetter(index)}
      </span>
    </button>
  );
}

export function MobileEvidenceDock({
  videoRef,
  videoSrc,
  aois,
  activeRect,
  inspecting,
  inspectorAoi,
  onOpenAoi,
  onCloseAoi,
  returnFocusAoi,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  videoSrc: string;
  aois: Aoi[];
  activeRect: AoiRect | null;
  inspecting: boolean;
  inspectorAoi: number | null;
  onOpenAoi: (index: number) => void;
  onCloseAoi: (reason: AoiCloseReason) => void;
  returnFocusAoi: number | null;
}) {
  const selectedStripRef = useRef<HTMLDivElement | null>(null);
  const selectedCardRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!inspecting || inspectorAoi === null) return;

    const strip = selectedStripRef.current;
    const selectedCard = selectedCardRef.current;
    if (!strip || !selectedCard) return;

    const stripRect = strip.getBoundingClientRect();
    const selectedCardRect = selectedCard.getBoundingClientRect();
    const selectedLeft =
      strip.scrollLeft + selectedCardRect.left - stripRect.left;
    const left =
      selectedLeft - (strip.clientWidth - selectedCardRect.width) / 2;
    strip.scrollLeft = Math.max(0, left);
  }, [inspecting, inspectorAoi]);

  return (
    <div
      className="flex flex-col gap-2.5 p-3.5 pt-2.5"
      onPointerDown={(event) => event.stopPropagation()}
    >
      {inspecting && inspectorAoi !== null ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
              FULL FRAME · SYNCED
            </span>
            <span className="font-mono text-[10px] font-extrabold tracking-[.06em] text-sf-ink-soft">
              {exhibitLetter(inspectorAoi)} SELECTED
            </span>
          </div>
          <div
            ref={selectedStripRef}
            data-slot="mobile-evidence-strip"
            className="flex h-[88px] gap-2 overflow-x-auto sf-scroll-hide"
          >
            {aois.map((aoi, index) => {
              if (index === inspectorAoi) {
                return (
                  <div
                    key="selected-evidence-card"
                    ref={selectedCardRef}
                    data-evidence-index={index}
                    data-dimmed="false"
                    data-slot="selected-evidence-card"
                    className="h-full flex-none overflow-hidden rounded-[7px] border-2 border-sf-ink bg-sf-video shadow-[3px_3px_0_var(--sf-ink)]"
                  >
                    <SyncedVideoOverview
                      videoRef={videoRef}
                      rect={activeRect}
                      exhibitIndex={inspectorAoi}
                      compact
                      instant
                      className="h-full w-auto"
                    />
                  </div>
                );
              }

              return (
                <MobileEvidenceButton
                  key={aoi.label + index}
                  index={index}
                  videoSrc={videoSrc}
                  aoi={aoi}
                  ariaLabel={`Switch to exhibit ${exhibitLetter(index)}: ${aoi.label}`}
                  onClick={() => {
                    onCloseAoi("switch");
                    onOpenAoi(index);
                  }}
                />
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <span className="self-start border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
            EVIDENCE · TAP = 0.5×
          </span>
          <div
            data-slot="mobile-evidence-strip"
            className={`flex h-[88px] snap-x gap-2 overflow-x-auto sf-scroll-hide ${
              aois.length > 3 ? "sf-fade-x" : ""
            }`}
          >
            {aois.map((aoi, index) => (
              <MobileEvidenceButton
                key={aoi.label + index}
                index={index}
                videoSrc={videoSrc}
                aoi={aoi}
                ariaLabel={`Inspect exhibit ${exhibitLetter(index)}: ${aoi.label}`}
                onClick={() => onOpenAoi(index)}
                focusOnMount={returnFocusAoi === index}
                className={aois.length > 3 ? "snap-start" : ""}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
