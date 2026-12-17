import type { HintPresentation } from "@/lib/study";
import {
  isTimedHintPresentation,
  timedHintRevealDurationMs,
} from "@/lib/timed-hint-reveal";

export type GuidedTourTarget =
  | "video"
  | "scrubber"
  | "evidence"
  | "case-card"
  | "verdicts";

export interface GuidedTourStep {
  id: string;
  title: string;
  body: string;
  target: GuidedTourTarget | null;
  interaction?: "reveal_hint" | "timed_hint";
}

const READY_STEP: GuidedTourStep = {
  id: "ready",
  title: "Ready, detective?",
  body: "",
  target: null,
};

export function guidedTourSteps(
  isMobile: boolean,
  hintPresentation: HintPresentation = "always_visible",
): GuidedTourStep[] {
  let evidenceStep: GuidedTourStep = {
    id: "evidence",
    title: "Inspect the evidence",
    body: "Some cases include flagged regions. Open an exhibit to zoom in, then choose the playback speed that helps you inspect it.",
    target: "evidence",
  };
  if (hintPresentation === "hint_reveal") {
    evidenceStep = {
      id: "evidence",
      title: "Reveal a hint",
      body: "Some cases offer a hint card. Open this demo now so you know how to reveal the flagged regions.",
      target: null,
      interaction: "reveal_hint",
    };
  } else if (isTimedHintPresentation(hintPresentation)) {
    const revealSeconds = timedHintRevealDurationMs(hintPresentation) / 1_000;
    evidenceStep = {
      id: "evidence",
      title: "Hints arrive automatically",
      body: `Some cases show a ${revealSeconds}-second clock. You can decide sooner if you are confident, or wait for the flagged regions to appear automatically.`,
      target: null,
      interaction: "timed_hint",
    };
  }
  const common: GuidedTourStep[] = [
    {
      id: "watch",
      title: "Watch the full clip",
      body: "Each case contains one short video. Pause or replay before you decide.",
      target: "video",
    },
    {
      id: "scrubber",
      title: "Revisit any moment",
      body: "Use this playback card to pause, scrub through the silent clip, or choose 0.25×, 0.5×, 1×, or 1.5× speed.",
      target: "scrubber",
    },
    evidenceStep,
  ];

  if (isMobile) {
    return [
      ...common,
      {
        id: "swipe",
        title: "Swipe to decide",
        body: "Swipe right for FAKE or left for REAL. The card locks in your verdict when you let go.",
        target: "case-card",
      },
      {
        id: "verdict",
        title: "Or use the buttons",
        body: "Prefer tapping? The REAL and FAKE buttons file the same verdict as a swipe.",
        target: "verdicts",
      },
      READY_STEP,
    ];
  }

  return [
    ...common,
    {
      id: "verdict",
      title: "File your verdict",
      body: "Choose REAL or FAKE. You can also use the left and right arrow keys.",
      target: "verdicts",
    },
    READY_STEP,
  ];
}

export function guidedTourCanAdvance(
  step: GuidedTourStep,
  hintDemoRevealed: boolean,
): boolean {
  if (step.interaction === "reveal_hint") return hintDemoRevealed;
  return true;
}

export function guidedTourRoute(route: string, isNewUser: boolean): string {
  if (!isNewUser || route !== "/play/1") return route;
  return `${route}?tour=1`;
}
