"use client";

import { ArrowLeft, ArrowRight, RotateCcw } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { TourHintPreview } from "@/components/tour-evidence-preview";
import {
  guidedTourCanAdvance,
  guidedTourSteps,
  type GuidedTourStep,
  type GuidedTourTarget,
} from "@/lib/guided-tour";
import type { HintPresentation } from "@/lib/study";
import {
  isTimedHintPresentation,
  timedHintRevealState,
} from "@/lib/timed-hint-reveal";

interface TargetRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

const DESKTOP_CARD_WIDTH = 360;
const VIEWPORT_GUTTER = 20;
const TARGET_PAD = 7;

function targetRect(target: GuidedTourTarget): TargetRect | null {
  const element = document.querySelector<HTMLElement>(
    `[data-tour-target="${target}"]`,
  );
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    top: Math.max(VIEWPORT_GUTTER, rect.top - TARGET_PAD),
    right: Math.min(window.innerWidth - VIEWPORT_GUTTER, rect.right + TARGET_PAD),
    bottom: Math.min(window.innerHeight - VIEWPORT_GUTTER, rect.bottom + TARGET_PAD),
    left: Math.max(VIEWPORT_GUTTER, rect.left - TARGET_PAD),
    width: Math.min(
      window.innerWidth - VIEWPORT_GUTTER * 2,
      rect.width + TARGET_PAD * 2,
    ),
    height: Math.min(
      window.innerHeight - VIEWPORT_GUTTER * 2,
      rect.height + TARGET_PAD * 2,
    ),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function desktopCardStyle(
  target: GuidedTourTarget | null,
  rect: TargetRect | null,
): CSSProperties {
  if (!target || !rect) {
    return {
      left: `calc(50% - ${DESKTOP_CARD_WIDTH / 2}px)`,
      top: "50%",
      translate: "0 -50%",
      width: `min(${DESKTOP_CARD_WIDTH}px, calc(100vw - 40px))`,
    };
  }

  const maxLeft = window.innerWidth - DESKTOP_CARD_WIDTH - VIEWPORT_GUTTER;
  const centered = clamp(
    rect.left + rect.width / 2 - DESKTOP_CARD_WIDTH / 2,
    VIEWPORT_GUTTER,
    maxLeft,
  );

  if (target === "evidence") {
    return {
      left: Math.max(VIEWPORT_GUTTER, rect.left - DESKTOP_CARD_WIDTH - 24),
      top: clamp(rect.top + 18, VIEWPORT_GUTTER, window.innerHeight - 300),
      width: DESKTOP_CARD_WIDTH,
    };
  }
  if (target === "verdicts") {
    return {
      left: centered,
      bottom: Math.max(VIEWPORT_GUTTER, window.innerHeight - rect.top + 20),
      width: DESKTOP_CARD_WIDTH,
    };
  }

  const rightSpace = window.innerWidth - rect.right;
  if (rightSpace >= DESKTOP_CARD_WIDTH + 36) {
    return {
      left: rect.right + 24,
      top: clamp(rect.top + 30, VIEWPORT_GUTTER, window.innerHeight - 300),
      width: DESKTOP_CARD_WIDTH,
    };
  }
  return {
    left: VIEWPORT_GUTTER,
    top: clamp(rect.top + rect.height / 2 - 130, VIEWPORT_GUTTER, window.innerHeight - 300),
    width: DESKTOP_CARD_WIDTH,
  };
}

function mobileCardStyle(
  target: GuidedTourTarget | null,
  rect: TargetRect | null,
): CSSProperties {
  const horizontal: CSSProperties = {
    left: 16,
    width: "calc(100vw - 32px)",
  };
  if (!target || !rect) {
    return {
      ...horizontal,
      top: "50%",
      translate: "0 -50%",
    };
  }
  if (target === "verdicts" || rect.top > window.innerHeight * 0.58) {
    return { ...horizontal, top: 70 };
  }
  return {
    ...horizontal,
    bottom: "max(22px, env(safe-area-inset-bottom))",
  };
}

function cardStyle(
  isMobile: boolean,
  target: GuidedTourTarget | null,
  rect: TargetRect | null,
): CSSProperties {
  return isMobile
    ? mobileCardStyle(target, rect)
    : desktopCardStyle(target, rect);
}

export function GuidedTour({
  isMobile,
  hintPresentation,
  initialStep = 0,
  onStepChange,
  onFinish,
}: {
  isMobile: boolean;
  hintPresentation: HintPresentation;
  initialStep?: number;
  onStepChange?: (step: GuidedTourStep) => void;
  onFinish: (reason: "completed" | "skipped") => void;
}) {
  const steps = useMemo(
    () => guidedTourSteps(isMobile, hintPresentation),
    [hintPresentation, isMobile],
  );
  const safeInitialStep = clamp(initialStep, 0, steps.length - 1);
  const [stepId, setStepId] = useState(steps[safeInitialStep].id);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [hintDemoOpen, setHintDemoOpen] = useState(false);
  const [hintDemoRevealed, setHintDemoRevealed] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const resolvedStepId = stepId === "swipe" && !isMobile ? "verdict" : stepId;
  const index = Math.max(0, steps.findIndex((candidate) => candidate.id === resolvedStepId));
  const step = steps[index];
  const isReady = step.id === "ready";
  const canAdvance = guidedTourCanAdvance(step, hintDemoRevealed);
  const timedHintPreview = isTimedHintPresentation(hintPresentation)
    ? timedHintRevealState(0, hintPresentation)
    : null;

  useLayoutEffect(() => {
    const update = () => setRect(step.target ? targetRect(step.target) : null);
    update();
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    if (step.target) {
      const element = document.querySelector<HTMLElement>(
        `[data-tour-target="${step.target}"]`,
      );
      if (element) observer.observe(element);
    }
    overlayRef.current?.focus();
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [step.target]);

  const moveTo = (nextIndex: number) => {
    const bounded = clamp(nextIndex, 0, steps.length - 1);
    setStepId(steps[bounded].id);
    onStepChange?.(steps[bounded]);
  };

  const restart = () => {
    setHintDemoOpen(false);
    setHintDemoRevealed(false);
    moveTo(0);
  };

  const toggleHintDemo = () => {
    if (!hintDemoOpen) setHintDemoRevealed(true);
    setHintDemoOpen((current) => !current);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      onFinish("skipped");
      return;
    }
    if (event.key !== "Tab") return;
    const buttons = overlayRef.current?.querySelectorAll<HTMLElement>(
      "button:not([disabled])",
    );
    if (!buttons || buttons.length === 0) return;
    event.preventDefault();
    const current = Array.from(buttons).indexOf(
      document.activeElement as HTMLElement,
    );
    const direction = event.shiftKey ? -1 : 1;
    const next =
      current < 0
        ? event.shiftKey
          ? buttons.length - 1
          : 0
        : (current + direction + buttons.length) % buttons.length;
    buttons[next].focus();
  };

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="guided-tour-title"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[100] overflow-hidden outline-none"
      data-tour-step={step.id}
      data-tour-index={index}
    >
      <div className="absolute inset-0 z-0" aria-hidden />
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed z-10 rounded-[12px] border-[3px] border-sf-yellow outline-2 outline-sf-ink transition-[left,top,width,height] duration-300 ease-sf"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            boxShadow:
              "0 0 0 9999px color-mix(in srgb, var(--sf-paper) 88%, transparent), 6px 6px 0 var(--sf-ink)",
          }}
        />
      ) : (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 bg-sf-paper/90"
        />
      )}

      <section
        className={`fixed z-20 max-h-[calc(100dvh-32px)] overflow-y-auto border-[2.5px] border-sf-ink bg-sf-cream p-5 text-sf-ink shadow-[6px_6px_0_var(--sf-ink)] animate-sf-pop sf-scroll-hide ${
          isMobile ? "rounded-[10px]" : "rounded-[8px]"
        }`}
        style={cardStyle(isMobile, step.target, rect)}
      >
        <span className="mb-3 inline-block border-2 border-sf-ink bg-sf-yellow px-2 py-1 font-mono text-[11px] font-extrabold tracking-[.08em]">
          TOUR {index + 1} / {steps.length}
        </span>
        <h2
          id="guided-tour-title"
          className="text-[22px] font-extrabold uppercase leading-[1.05] tracking-[-.02em]"
        >
          {step.title}
        </h2>
        {step.body ? (
          <p className="mt-3 text-[14px] font-medium leading-[1.55] text-sf-ink-soft">
            {step.body}
          </p>
        ) : null}
        {step.interaction === "reveal_hint" ? (
          <div className="mt-4">
            <TourHintPreview
              open={hintDemoOpen}
              onToggle={toggleHintDemo}
            />
            <p
              aria-live="polite"
              className="mt-3 font-mono text-[11px] font-extrabold uppercase tracking-[.05em] text-sf-ink-soft"
            >
              {hintDemoRevealed
                ? "Nice. You can reveal or hide hints whenever you choose."
                : "Open Reveal Hint to continue."}
            </p>
          </div>
        ) : null}
        {step.interaction === "timed_hint" && timedHintPreview ? (
          <div className="mt-4">
            <TourHintPreview
              open={false}
              onToggle={() => undefined}
              countdown={timedHintPreview}
            />
            <p className="mt-3 font-mono text-[11px] font-extrabold uppercase tracking-[.05em] text-sf-ink-soft">
              The clock starts only while the video moves forward.
            </p>
          </div>
        ) : null}

        {isReady ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={restart}
              className="flex h-11 items-center justify-center gap-2 border-2 border-sf-ink bg-sf-cream px-4 font-mono text-[11px] font-extrabold uppercase tracking-[.05em] shadow-[3px_3px_0_var(--sf-ink)]"
            >
              <RotateCcw aria-hidden className="size-4" strokeWidth={2.5} />
              Replay tour
            </button>
            <button
              type="button"
              onClick={() => onFinish("completed")}
              className="flex h-11 items-center justify-center gap-2 border-2 border-sf-ink bg-sf-yellow px-4 font-mono text-[11px] font-extrabold uppercase tracking-[.05em] shadow-[3px_3px_0_var(--sf-ink)]"
            >
              Start case 1
              <ArrowRight aria-hidden className="size-4" strokeWidth={2.5} />
            </button>
          </div>
        ) : (
          <div className="mt-5 flex items-center border-t-2 border-dashed border-sf-ink/25 pt-4">
            <button
              type="button"
              onClick={() => onFinish("skipped")}
              className="font-mono text-[11px] font-extrabold uppercase tracking-[.04em] underline decoration-2 underline-offset-4"
            >
              Skip tour
            </button>
            <div className="ml-auto flex gap-2">
              {index > 0 ? (
                <button
                  type="button"
                  aria-label="Previous tour step"
                  onClick={() => moveTo(index - 1)}
                  className="flex size-10 items-center justify-center border-2 border-sf-ink bg-sf-cream shadow-[2px_2px_0_var(--sf-ink)]"
                >
                  <ArrowLeft aria-hidden className="size-4" strokeWidth={2.5} />
                </button>
              ) : null}
              <button
                type="button"
                disabled={!canAdvance}
                onClick={() => moveTo(index + 1)}
                className="flex h-10 items-center justify-center gap-2 border-2 border-sf-ink bg-sf-yellow px-4 font-mono text-[11px] font-extrabold uppercase tracking-[.05em] shadow-[2px_2px_0_var(--sf-ink)] disabled:cursor-not-allowed disabled:bg-sf-paper disabled:text-sf-ink-faint disabled:shadow-none"
              >
                {canAdvance ? (
                  <>
                    Next
                    <ArrowRight aria-hidden className="size-4" strokeWidth={2.5} />
                  </>
                ) : (
                  "Open hint first"
                )}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
