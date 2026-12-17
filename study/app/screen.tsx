"use client";


import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RaffleGuidelinesLink } from "@/components/raffle-guidelines-link";
import { VideoPrefetch } from "@/components/video-prefetch";
import { guidedTourRoute } from "@/lib/guided-tour";
import { prefetchFull } from "@/lib/prefetch";
import { clearInteractionAudit } from "@/lib/interaction-audit";
import { outbox } from "@/lib/outbox";
import type { LeaderboardRow } from "@/lib/study";
import { readUtmParams } from "@/lib/utm";
import { startRun } from "./actions";

const STEPS = [
  "Review the evidence",
  "Zoom exhibits at your chosen speed",
  "See how you compare",
];

function RafflePrizeCard() {
  return (
    <section
      aria-labelledby="raffle-prize-heading"
      className="mb-7 max-w-[420px] overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)] lg:-rotate-[0.6deg]"
    >
      <div className="border-b-[2.5px] border-sf-ink bg-sf-yellow px-3.5 py-2.5">
        <span className="font-mono text-[11px] font-extrabold uppercase tracking-[.08em] text-sf-ink">
          Optional prize draw
        </span>
      </div>
      <div className="p-3.5">
        <h2
          id="raffle-prize-heading"
          className="text-[15px] font-extrabold uppercase leading-snug text-sf-ink"
        >
          Win a{" "}
          <span className="inline-block bg-sf-yellow px-1 shadow-[2px_2px_0_var(--sf-ink)]">
            £100
          </span>{" "}
          gift card
        </h2>
        <p className="mt-2 text-[13px] font-medium leading-relaxed text-sf-ink-soft">
          Complete all cases, then choose whether to enter the optional prize
          draw. One winner will receive a £100 gift card.
        </p>
        <p className="mt-2 text-[12px] font-medium text-sf-ink-soft">
          Read the <RaffleGuidelinesLink />.
        </p>
      </div>
    </section>
  );
}

function deviceClass(): string {
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android/i.test(ua)) return "mobile";
  return "desktop";
}

export function OnboardingScreen({
  handle,
  leaders,
  referred,
  resumeRoute,
  resetClientState,
  warmVideoUrls,
}: {
  handle: string;
  leaders: LeaderboardRow[];
  referred: boolean;
  resumeRoute: string | null;
  resetClientState: boolean;
  warmVideoUrls: string[];
}) {
  const router = useRouter();
  const [navigating, setNavigating] = useState(false);
  const didResetClientState = useRef(false);
  const resetStaleClientState = useCallback(() => {
    if (didResetClientState.current) return;
    didResetClientState.current = true;
    outbox.clear();
    clearInteractionAudit();
  }, []);

  useEffect(() => {
    if (resumeRoute) prefetchFull(router, resumeRoute);
  }, [router, resumeRoute]);

  useEffect(() => {
    if (resetClientState) resetStaleClientState();
  }, [resetClientState, resetStaleClientState]);

  const start = useMutation({
    mutationFn: () =>
      startRun({
        proposedHandle: handle,
        deviceClass: deviceClass(),
        utm: readUtmParams(window.location.search),
      }),
    onSuccess: (result) => {
      if (result.resetClientState) resetStaleClientState();
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setNavigating(true);
      router.push(guidedTourRoute(result.redirect, result.isNewUser));
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const launching = start.isPending || navigating;

  return (
    <main className="flex min-h-dvh w-full flex-col bg-sf-paper animate-sf-up">
      <div className="flex items-center justify-end px-5 pt-[calc(env(safe-area-inset-top)_+_20px)] lg:px-10">
        <div className="flex items-center gap-2 border-2 border-sf-ink bg-sf-cream py-[5px] pl-1.5 pr-3 shadow-[3px_3px_0_var(--sf-ink)]">
          <span
            aria-hidden
            className="size-[18px] border-2 border-sf-ink"
            style={{
              background: "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))",
            }}
          />
          <span className="text-xs font-medium text-sf-ink-soft">Detective</span>
          <b className="font-mono text-xs font-bold text-sf-ink">{handle}</b>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1080px] flex-1 flex-col gap-10 px-5 py-10 lg:flex-row lg:items-center lg:gap-12 lg:px-10">
        <div className="w-full min-w-0 lg:flex-[1.1]">
          <h1 className="mb-4 text-[40px] font-extrabold uppercase leading-[1.02] tracking-[-.03em] text-sf-ink lg:text-[58px] lg:leading-none">
            Can you tell
            <br />
            what&apos;s{" "}
            <span className="inline-block bg-sf-yellow px-2 shadow-[4px_4px_0_var(--sf-ink)]">
              real?
            </span>
          </h1>
          <p className="mb-7 max-w-[420px] text-[15px] font-medium leading-relaxed text-sf-ink-soft lg:text-base">
            Every case holds one clip: real footage or an AI fabrication.
            Review it, inspect the exhibits, file your verdict.
          </p>
          {referred ? (
            <div className="mb-7 max-w-[420px] border-[2.5px] border-sf-ink bg-sf-yellow/30 p-3.5 text-[13px] font-semibold leading-relaxed text-sf-ink shadow-[4px_4px_0_var(--sf-ink)]">
              A friend invited you. Their referral counts only if you complete
              every case. You can get your own link after finishing.
            </div>
          ) : null}
          <RafflePrizeCard />
          <button
            type="button"
            disabled={launching}
            onClick={() => start.mutate()}
            className="flex h-[58px] w-full items-center justify-center border-[2.5px] border-sf-ink bg-sf-yellow px-9 text-base font-extrabold uppercase tracking-[.02em] text-sf-ink shadow-[5px_5px_0_var(--sf-ink)] disabled:opacity-60 sm:w-auto"
          >
            {navigating
              ? "Loading your first clip…"
              : start.isPending
                ? "Preparing your run…"
                : resumeRoute
                  ? "Continue judging"
                  : "Open your first case"}
          </button>
          <p className="mt-4 max-w-[420px] text-[11.5px] font-medium leading-relaxed text-sf-ink-muted">
            By continuing, I confirm I have read and agree to the{" "}
            <Link
              href="/about"
              className="text-sf-ink underline"
            >
              participant information sheet
            </Link>
            .
          </p>
        </div>

        <div className="flex w-full min-w-0 flex-col gap-3.5 lg:flex-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {STEPS.map((title, i) => (
              <div
                key={title}
                className="flex flex-row items-center gap-2.5 border-[2.5px] border-sf-ink bg-sf-cream p-3.5 shadow-[4px_4px_0_var(--sf-ink)] sm:flex-col sm:items-start sm:gap-[7px]"
              >
                <span className="flex size-[26px] flex-none items-center justify-center bg-sf-ink font-mono text-[13px] font-extrabold text-sf-yellow">
                  {i + 1}
                </span>
                <span className="text-[13px] font-bold text-sf-ink">{title}</span>
              </div>
            ))}
          </div>

          <div className="overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)] lg:-rotate-[1.2deg]">
            <div className="border-b-[2.5px] border-sf-ink bg-sf-yellow px-3.5 py-3">
              <span className="font-mono text-xs font-extrabold tracking-[.08em] text-sf-ink">
                TOP DETECTIVES
              </span>
            </div>
            <div className="flex flex-col">
              {leaders.map((row) => (
                <div
                  key={row.rank}
                  className="flex items-center gap-2.5 border-b-2 border-sf-ink/[.12] px-3.5 py-2.5"
                >
                  <span className="w-[22px] font-mono text-xs font-extrabold text-sf-ink">
                    {row.rank}
                  </span>
                  <span
                    aria-hidden
                    className="size-[18px] border-2 border-sf-ink"
                    style={{
                      background:
                        "linear-gradient(135deg, var(--sf-yellow), var(--sf-real))",
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-bold text-sf-ink">
                    {row.display_name}
                  </span>
                  <span className="font-mono text-xs font-bold text-sf-ink-soft">
                    {row.xp.toLocaleString()}
                  </span>
                </div>
              ))}
              {leaders.length === 0 && (
                <div className="px-3.5 py-3 text-center text-sm text-sf-ink-soft">
                  No detectives yet. You could be first.
                </div>
              )}
              <div className="py-1 text-center font-mono text-[13px] font-extrabold text-sf-ink-muted">
                ···
              </div>
              <div className="flex items-center gap-2.5 border-t-[2.5px] border-sf-ink bg-sf-yellow/25 px-3.5 py-2.5">
                <span
                  aria-hidden
                  className="size-[18px] border-2 border-sf-ink"
                  style={{
                    background:
                      "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))",
                  }}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-extrabold text-sf-ink">
                  {handle}{" "}
                  <span className="border-2 border-sf-ink bg-sf-yellow px-1 font-mono text-[9px] font-extrabold">
                    YOU
                  </span>
                </span>
                <span className="text-[11px] font-semibold text-sf-ink-soft">
                  {resumeRoute ? "welcome back" : "start here"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <VideoPrefetch urls={warmVideoUrls} />
    </main>
  );
}
