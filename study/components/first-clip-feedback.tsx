"use client";

import { ArrowRight, Check, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  FIRST_CLIP_HANDOFF,
  firstClipFeedbackContent,
  type FirstClipVerdict,
} from "@/lib/first-clip-feedback";

export type FirstClipFeedbackStage = "result" | "handoff";

export function FirstClipFeedback({
  position,
  feedbackCount,
  chosenVerdict,
  answerVerdict,
  stage,
  continuing,
  onContinue,
}: {
  position: number;
  feedbackCount: number;
  chosenVerdict: FirstClipVerdict;
  answerVerdict: FirstClipVerdict;
  stage: FirstClipFeedbackStage;
  continuing: boolean;
  onContinue: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const content = firstClipFeedbackContent(
    position,
    chosenVerdict,
    answerVerdict,
    feedbackCount,
  );

  useEffect(() => {
    buttonRef.current?.focus();
  }, [stage]);

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    buttonRef.current?.focus();
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-clip-feedback-title"
      onKeyDown={keepFocusInside}
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[110] grid place-items-center overflow-y-auto bg-sf-ink/50 px-4 py-6 backdrop-blur-[1.5px]"
    >
      {stage === "result" ? (
        <motion.article
          key="result"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.98, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
          className="w-full max-w-[440px] overflow-hidden rounded-[12px] border-[3px] border-sf-ink bg-sf-cream shadow-[9px_9px_0_var(--sf-ink)]"
        >
          <header className="flex items-center justify-between gap-4 border-b-[3px] border-sf-ink bg-sf-yellow px-[13px] py-2.5">
            <span className="font-mono text-[11px] font-extrabold uppercase tracking-[.085em] text-sf-ink">
              Clip {position} of {feedbackCount}
            </span>
            <span className="flex gap-[5px]" aria-hidden>
              {Array.from(
                { length: feedbackCount },
                (_, index) => (
                  <span
                    key={index}
                    className={`size-2.5 border-2 border-sf-ink ${
                      index < position ? "bg-sf-ink" : "bg-sf-cream"
                    }`}
                  />
                ),
              )}
            </span>
          </header>

          <div className="px-[23px] py-[22px]">
            <div className="flex items-center gap-[13px]">
              <span
                aria-hidden
                className={`grid size-[52px] flex-none place-items-center rounded-[10px] border-[3px] border-sf-ink shadow-[4px_4px_0_var(--sf-ink)] ${
                  content.correct
                    ? "bg-sf-real text-sf-cream"
                    : "bg-sf-yellow text-sf-ink"
                }`}
              >
                {content.correct ? (
                  <Check size={30} strokeWidth={4} />
                ) : (
                  <X size={28} strokeWidth={4} />
                )}
              </span>
              <h2
                id="first-clip-feedback-title"
                className="text-[28px] font-extrabold leading-none tracking-[-.025em] text-sf-ink"
              >
                {content.heading}
              </h2>
            </div>

            <p
              className={`mb-[13px] mt-[19px] inline-block border-2 border-sf-ink px-[9px] py-1.5 font-mono text-[11px] font-extrabold uppercase tracking-[.085em] text-sf-cream shadow-[3px_3px_0_var(--sf-ink)] ${
                content.correct ? "bg-sf-real" : "bg-sf-fake"
              }`}
            >
              {content.truthLabel}
            </p>
            <p className="mb-5 text-[15px] font-semibold leading-[1.48] text-sf-ink-soft">
              {content.body}
            </p>
            <button
              ref={buttonRef}
              type="button"
              aria-busy={continuing}
              disabled={continuing}
              onClick={onContinue}
              className="flex w-full items-center justify-between rounded-[9px] border-[3px] border-sf-ink bg-sf-yellow px-[15px] py-[13px] font-mono text-xs font-extrabold uppercase tracking-[.085em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)] transition-transform active:translate-x-1 active:translate-y-1 active:shadow-none disabled:cursor-wait disabled:opacity-70"
            >
              {continuing ? "Saving..." : content.actionLabel}
              <ArrowRight aria-hidden className="size-[18px]" strokeWidth={3} />
            </button>
          </div>
        </motion.article>
      ) : (
        <motion.article
          key="handoff"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.98, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
          className="grid w-full max-w-[760px] overflow-hidden rounded-[11px] border-[3px] border-sf-ink bg-sf-cream shadow-[9px_9px_0_var(--sf-ink)] sm:grid-cols-[190px_1fr]"
        >
          <div className="flex items-center justify-between gap-4 border-b-[3px] border-sf-ink bg-sf-yellow px-[22px] py-[18px] sm:flex-col sm:items-start sm:border-b-0 sm:border-r-[3px]">
            <span className="border-2 border-sf-ink bg-sf-cream px-2 py-[5px] font-mono text-[11px] font-extrabold uppercase tracking-[.085em] text-sf-ink shadow-[3px_3px_0_var(--sf-ink)]">
              After clip {feedbackCount}
            </span>
            <span className="font-mono text-[32px] font-extrabold leading-none text-sf-ink">
              {feedbackCount} / {feedbackCount}
            </span>
          </div>
          <div className="px-6 py-[22px]">
            <h2
              id="first-clip-feedback-title"
              className="mb-2 text-[26px] font-extrabold leading-[1.05] tracking-[-.025em] text-sf-ink"
            >
              {FIRST_CLIP_HANDOFF.heading}
            </h2>
            <p className="mb-5 text-[15px] font-semibold leading-[1.48] text-sf-ink-soft">
              {FIRST_CLIP_HANDOFF.body}
            </p>
            <button
              ref={buttonRef}
              type="button"
              aria-busy={continuing}
              disabled={continuing}
              onClick={onContinue}
              className="flex w-full items-center justify-between rounded-[9px] border-[3px] border-sf-ink bg-sf-yellow px-[15px] py-[13px] font-mono text-xs font-extrabold uppercase tracking-[.085em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)] transition-transform active:translate-x-1 active:translate-y-1 active:shadow-none disabled:cursor-wait disabled:opacity-70 sm:max-w-[310px]"
            >
              {continuing ? "Saving..." : FIRST_CLIP_HANDOFF.actionLabel}
              <ArrowRight aria-hidden className="size-[18px]" strokeWidth={3} />
            </button>
          </div>
        </motion.article>
      )}
    </motion.div>
  );
}
