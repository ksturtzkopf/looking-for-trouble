"use client";

import { useEffect, useRef, useState } from "react";
import { evidenceWindow } from "@/components/loupe-controls";
import type { Aoi } from "@/lib/study";

export function useEvidenceVideoPreview(aoi: Aoi) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [sourceAspect, setSourceAspect] = useState(16 / 9);
  const sourceAspectRef = useRef(sourceAspect);
  const interval = evidenceWindow(aoi);
  const start = interval?.start ?? 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncMetadata = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const nextAspect = video.videoWidth / video.videoHeight;
      if (Math.abs(nextAspect - sourceAspectRef.current) > 0.001) {
        sourceAspectRef.current = nextAspect;
        setSourceAspect(nextAspect);
      }
    };

    const freezeAtStart = () => {
      video.pause();
      video.currentTime = start;
    };

    const initialize = () => {
      syncMetadata();
      freezeAtStart();
    };

    if (video.readyState >= 1) initialize();
    video.addEventListener("loadedmetadata", initialize);
    video.addEventListener("play", freezeAtStart);
    return () => {
      video.removeEventListener("loadedmetadata", initialize);
      video.removeEventListener("play", freezeAtStart);
    };
  }, [start]);

  return { videoRef, sourceAspect, interval };
}
