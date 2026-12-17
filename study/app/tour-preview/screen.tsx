"use client";

import { useCallback, useRef, useState } from "react";
import { DesktopPlay } from "@/components/desktop-play";
import { GuidedTour } from "@/components/guided-tour";
import type { HintPresentationState } from "@/components/hint-reveal-card";
import { MobilePlay } from "@/components/mobile-play";
import type { ServeData, Standing } from "@/lib/study";
import { useIsMobile } from "@/lib/use-is-mobile";
import {
  VERDICT_COOLDOWN_MS,
  verdictCooldownState,
} from "@/lib/verdict-cooldown";
import type { WatchedPlaybackDelta } from "@/lib/watched-playback-clock";

const STANDING: Standing = {
  displayName: "@MOTH7",
  xp: 0,
  level: 1,
  judgedCount: 0,
  totalClips: 60,
  rank: 147,
  nextPlayer: null,
  gapXp: null,
  rewardName: "Sharp Eye",
  clipsToReward: 10,
  rewardPct: 0,
};

const SERVE: ServeData = {
  serveId: null,
  assignmentId: "tour-preview",
  position: 1,
  aided: true,
  videoUrl: "http://127.0.0.1:8787/0134_pika.mp4",
  durationMs: 6000,
  sceneLabel: "Tour preview",
  familyId: "tour-family",
  videoId: "tour-video",
  aois: [
    { label: "Rear window", x: 50, y: 48, w: 24, h: 28, t0_ms: 1000, t1_ms: 2200 },
    { label: "Street light", x: 25, y: 25, w: 18, h: 22, t0_ms: 2400, t1_ms: 3600 },
    { label: "Road surface", x: 55, y: 76, w: 30, h: 20, t0_ms: 3800, t1_ms: 5000 },
  ],
  feedbackCount: 12,
  nextVideoUrls: [],
};

export function TourPreviewScreen() {
  const isMobile = useIsMobile();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [active, setActive] = useState(true);
  const [inspectorAoi, setInspectorAoi] = useState<number | null>(null);
  const [watchMs, setWatchMs] = useState(0);

  const finish = () => {
    videoRef.current?.pause();
    setWatchMs(0);
    setActive(false);
    setInspectorAoi(null);
    requestAnimationFrame(() => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = 0;
      void video.play();
    });
  };
  const changeStep = () => {
    videoRef.current?.pause();
    setInspectorAoi(null);
  };
  const onWatchTick = useCallback(({ watchedMs }: WatchedPlaybackDelta) => {
    setWatchMs((current) =>
      Math.min(VERDICT_COOLDOWN_MS, current + watchedMs),
    );
  }, []);
  const hintPresentationState: HintPresentationState = {
    presentation: "hint_reveal",
    open: false,
  };
  const common = {
    serve: SERVE,
    standing: STANDING,
    locked: active,
    verdictCooldown: verdictCooldownState(watchMs),
    videoRef,
    onVote: () => Promise.resolve(true),
    onLoop: () => undefined,
    onToggle: () => undefined,
    onRateChange: () => undefined,
    onSeek: () => undefined,
    onMediaEvent: () => undefined,
    onWatchTick,
    tourActive: active,
    hintPresentationState,
    onToggleHint: () => undefined,
    inspectorAoi,
    onOpenAoi: setInspectorAoi,
    onCloseAoi: () => setInspectorAoi(null),
  };

  return (
    <>
      {isMobile ? (
        <MobilePlay {...common} />
      ) : (
        <DesktopPlay {...common} />
      )}
      {active ? (
        <GuidedTour
          isMobile={isMobile}
          hintPresentation="hint_reveal"
          onStepChange={changeStep}
          onFinish={finish}
        />
      ) : null}
    </>
  );
}
