"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Clock3 } from "lucide-react";
import { useId, type ReactNode } from "react";
import {
  type TimedHintPresentation,
  type TimedHintRevealState,
} from "@/lib/timed-hint-reveal";
import type { PlaybackExposureState } from "@/lib/playback-exposure";

const HINT_REVEAL_EASE = [0.215, 0.61, 0.355, 1] as const;
type HintRevealVariant = "desktop" | "mobile" | "tour";

export type HintPresentationState =
  | { presentation: "always_visible" }
  | { presentation: "hint_reveal"; open: boolean }
  | {
      presentation: TimedHintPresentation;
      open: boolean;
      countdown: TimedHintRevealState;
    };

function unreachableExposure(exposure: never): never {
  throw new Error(`unhandled hint presentation: ${exposure}`);
}

export function buildHintPresentationState(
  exposure: PlaybackExposureState,
  open: boolean,
): HintPresentationState {
  switch (exposure.hintPresentation) {
    case "always_visible":
      return { presentation: exposure.hintPresentation };
    case "hint_reveal":
      return { presentation: exposure.hintPresentation, open };
    case "timed_reveal_6s":
    case "timed_reveal_10s":
      return {
        presentation: exposure.hintPresentation,
        open,
        countdown: exposure.timedHintReveal,
      };
    default:
      return unreachableExposure(exposure);
  }
}

export function HintRevealCard({
  open,
  onToggle,
  variant,
  countdown = null,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  variant: HintRevealVariant;
  countdown?: TimedHintRevealState | null;
  children: ReactNode;
}) {
  const bodyId = useId();
  const reduceMotion = useReducedMotion();
  const countdownActive = countdown !== null && !countdown.ready && !open;
  let actionLabel = "REVEAL HINT";
  if (open) {
    actionLabel = "HIDE HINT";
  } else if (countdownActive) {
    actionLabel = `HINT IN ${countdown.remainingSeconds.toFixed(1)}s`;
  }
  let shellClass =
    "overflow-hidden border-sf-ink bg-sf-cream";
  if (variant === "desktop") {
    shellClass +=
      " rounded-[10px] border-[2.5px] shadow-[5px_5px_0_var(--sf-ink)]";
  } else if (variant === "mobile") {
    shellClass +=
      " mx-3.5 my-3 rounded-[8px] border-2 shadow-[3px_3px_0_var(--sf-ink)]";
  } else {
    shellClass +=
      " rounded-[8px] border-2 shadow-[3px_3px_0_var(--sf-ink)]";
  }

  return (
    <section
      data-slot="hint-reveal-card"
      data-state={open ? "open" : "collapsed"}
      className={shellClass}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        disabled={countdownActive}
        className="relative flex w-full items-center gap-2.5 overflow-hidden bg-sf-yellow px-2.5 py-2 text-left text-sf-ink disabled:cursor-wait"
      >
        <span
          aria-hidden
          className="grid size-7 flex-none place-items-center rounded-full border-2 border-sf-ink bg-sf-cream font-mono text-sm font-extrabold"
        >
          ?
        </span>
        <strong className="flex-1 font-mono text-xs font-extrabold tracking-[.08em]">
          {actionLabel}
        </strong>
        <span
          aria-hidden
          className="grid size-7 flex-none place-items-center border-2 border-sf-ink bg-sf-cream font-mono text-base font-extrabold shadow-[2px_2px_0_var(--sf-ink)]"
        >
          {countdownActive ? (
            <Clock3 className="size-4" strokeWidth={2.5} />
          ) : open ? (
            "−"
          ) : (
            "+"
          )}
        </span>
        {countdownActive ? (
          <span
            role="progressbar"
            aria-label="Time until hint appears"
            aria-valuemin={0}
            aria-valuemax={countdown.durationMs}
            aria-valuenow={countdown.durationMs - countdown.remainingMs}
            className="absolute inset-x-0 bottom-0 h-1.5 bg-sf-cream/55"
          >
            <span
              aria-hidden
              className="block h-full bg-sf-ink"
              style={{ width: `${countdown.progress * 100}%` }}
            />
          </span>
        ) : null}
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="hint-body"
            data-animation="expand-down"
            initial={reduceMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduceMotion ? undefined : { height: 0, opacity: 0 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: 0.22, ease: HINT_REVEAL_EASE }
            }
            className="overflow-hidden"
          >
            <div
              id={bodyId}
              className={`border-t-[2.5px] border-sf-ink ${
                variant === "mobile" ? "" : "p-3"
              }`}
            >
              {children}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

export function HintPresentationBoundary({
  state,
  onToggle,
  variant,
  children,
}: {
  state: HintPresentationState;
  onToggle: () => void;
  variant: "desktop" | "mobile";
  children: ReactNode;
}) {
  if (state.presentation === "always_visible") return children;
  let countdown: TimedHintRevealState | null = null;
  if (state.presentation !== "hint_reveal") {
    countdown = state.countdown;
  }
  return (
    <HintRevealCard
      open={state.open}
      onToggle={onToggle}
      variant={variant}
      countdown={countdown}
    >
      {children}
    </HintRevealCard>
  );
}
