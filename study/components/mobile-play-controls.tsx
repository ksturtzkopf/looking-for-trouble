"use client";

import { motion, type MotionValue } from "motion/react";
import { BLOCK_CLIPS } from "@/lib/study";
import type { VerdictCooldownState } from "@/lib/verdict-cooldown";

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function BlockProgress({
  position,
  totalClips,
  className = "",
}: {
  position: number;
  totalClips: number;
  className?: string;
}) {
  const blocks = Math.max(1, Math.ceil(totalClips / BLOCK_CLIPS));
  const judged = position - 1;
  return (
    <div className={`flex gap-[5px] ${className}`}>
      {Array.from({ length: blocks }, (_, index) => (
        <div
          key={index}
          className="h-[10px] flex-1 overflow-hidden border-2 border-sf-ink bg-sf-cream"
        >
          <div
            className="h-full bg-sf-yellow"
            style={{
              width: `${clamp01((judged - index * BLOCK_CLIPS) / BLOCK_CLIPS) * 100}%`,
            }}
          />
        </div>
      ))}
    </div>
  );
}

export function VerdictButton({
  verdict,
  onPress,
  disabled,
  cooldown,
  scale,
  dim,
}: {
  verdict: "real" | "fake";
  onPress: () => void;
  disabled: boolean;
  cooldown: VerdictCooldownState;
  scale: MotionValue<number>;
  dim: MotionValue<number>;
}) {
  const isReal = verdict === "real";
  return (
    <motion.div
      className="flex flex-col items-center gap-1.5"
      style={{ opacity: dim }}
    >
      <motion.button
        type="button"
        aria-label={
          cooldown.ready
            ? isReal
              ? "Real"
              : "AI-generated"
            : `Watch ${cooldown.remainingSeconds.toFixed(1)} more seconds`
        }
        disabled={disabled}
        onClick={onPress}
        className={`relative flex size-16 items-center justify-center overflow-hidden rounded-[12px] border-[2.5px] border-sf-ink text-2xl text-sf-cream shadow-[4px_4px_0_var(--sf-ink)] disabled:opacity-60 ${
          isReal ? "bg-sf-real" : "bg-sf-fake"
        }`}
        style={{ scale }}
      >
        <span
          className={
            cooldown.ready
              ? undefined
              : "relative z-10 font-mono text-xs font-extrabold"
          }
        >
          {cooldown.ready
            ? isReal
              ? "✕"
              : "✓"
            : `${cooldown.remainingSeconds.toFixed(1)}s`}
        </span>
        {!cooldown.ready ? (
          <span
            aria-hidden
            className="absolute bottom-0 left-0 h-1.5 bg-sf-yellow"
            style={{ width: `${cooldown.progress * 100}%` }}
          />
        ) : null}
      </motion.button>
      <span className="font-mono text-[10px] font-extrabold tracking-[.08em] text-sf-ink">
        {cooldown.ready ? (isReal ? "REAL" : "FAKE") : "WATCH"}
      </span>
    </motion.div>
  );
}
