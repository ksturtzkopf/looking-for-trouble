"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useEffect,
  useState,
} from "react";
import { RaffleGuidelinesLink } from "@/components/raffle-guidelines-link";
import { flushInteractionAudit } from "@/lib/interaction-audit";
import type { ReferralStatus } from "@/lib/referral-core";
import type { LeaderboardRow, Standing } from "@/lib/study";
import {
  clearReferralAttribution as clearReferralAttributionCookie,
  submitRaffleEntry,
} from "./actions";
import { ReferralCard } from "./referral-card";

function RaffleEntryCard({
  onEntered,
  onPendingChange,
}: {
  onEntered: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const submission = useMutation({
    mutationFn: (email: string) => submitRaffleEntry({ email }),
    onMutate: () => onPendingChange(true),
    onSuccess: (result) => {
      if (result.ok) onEntered();
    },
    onSettled: () => onPendingChange(false),
  });
  const entry = submission.data?.ok === true ? submission.data : null;
  const error = submission.isError
    ? "We couldn't save your entry. Please try again."
    : submission.data?.ok === false
      ? submission.data.error
      : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    if (typeof email === "string") submission.mutate(email);
  }

  return (
    <section className="mb-7 overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)]">
      <div className="border-b-[2.5px] border-sf-ink bg-sf-yellow px-3.5 py-3">
        <span className="font-mono text-xs font-extrabold tracking-[.08em] text-sf-ink">
          OPTIONAL £100 PRIZE DRAW
        </span>
      </div>
      {entry ? (
        <div className="p-4" role="status">
          <h3 className="text-xl font-extrabold uppercase text-sf-ink">
            {entry.alreadyEntered
              ? "You're already in the draw."
              : "You're in the draw."}
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            Good luck, we&apos;ll draw the winner on August 12. Your email is only
            used for this.
          </p>
          <p className="mt-2 text-sm font-medium text-sf-ink-soft">
            Read the <RaffleGuidelinesLink />.
          </p>
        </div>
      ) : (
        <form className="p-4" onSubmit={handleSubmit}>
          <h3 className="text-xl font-extrabold uppercase leading-tight text-sf-ink">
            Enter to win a £100 gift card
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            One winner will receive a £100 gift card. The prize draw will take
            place on 12 August 2026. Entry is optional and your study is already
            complete. Read the <RaffleGuidelinesLink />.
          </p>
          <label
            className="mt-4 block font-mono text-[11px] font-extrabold uppercase tracking-[.08em] text-sf-ink"
            htmlFor="raffle-email"
          >
            Email address
          </label>
          <input
            autoComplete="email"
            className="mt-1.5 h-[50px] w-full border-[2.5px] border-sf-ink bg-sf-paper px-3 text-base font-medium text-sf-ink outline-none focus:shadow-[3px_3px_0_var(--sf-ink)] disabled:opacity-60"
            disabled={submission.isPending}
            id="raffle-email"
            maxLength={320}
            name="email"
            placeholder="you@example.com"
            required
            type="email"
          />
          <p className="mt-2 text-[11.5px] font-medium leading-relaxed text-sf-ink-muted">
            Your email is stored separately from your survey responses. It is
            used only to administer the draw and contact the winner, then
            deleted immediately after prize verification.
          </p>
          {error ? (
            <p className="mt-3 text-sm font-bold text-sf-fake" role="alert">
              {error}
            </p>
          ) : null}
          <button
            className="mt-4 flex h-[52px] w-full items-center justify-center border-[2.5px] border-sf-ink bg-sf-yellow px-5 text-sm font-extrabold uppercase tracking-[.02em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)] disabled:opacity-60"
            disabled={submission.isPending}
            type="submit"
          >
            {submission.isPending ? "Saving entry…" : "Enter prize draw"}
          </button>
        </form>
      )}
    </section>
  );
}

export function RevealScreen({
  clearReferralAttribution,
  standing,
  leaders,
  referralStatus,
}: {
  clearReferralAttribution: boolean;
  standing: Standing;
  leaders: LeaderboardRow[];
  referralStatus: ReferralStatus;
}) {
  const router = useRouter();
  const [entered, setEntered] = useState(false);
  const [entryPending, setEntryPending] = useState(false);
  const [referralPending, setReferralPending] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    void flushInteractionAudit();
  }, []);

  useEffect(() => {
    if (clearReferralAttribution) void clearReferralAttributionCookie();
  }, [clearReferralAttribution]);

  function handleEntered() {
    setEntered(true);
  }

  function showLeaderboard() {
    if (entryPending || referralPending) return;
    setLeaving(true);
    router.push("/leaderboard");
  }

  return (
    <main className="min-h-dvh w-full bg-sf-paper animate-sf-up">
      <div className="mx-auto w-full max-w-[560px] px-5 py-14">
        <div className="mb-8 text-center">
          <div className="mb-4 inline-block border-2 border-sf-ink bg-sf-yellow px-[9px] py-[3px] font-mono text-xs font-extrabold tracking-[.1em] text-sf-ink">
            STUDY COMPLETE
          </div>
          <h2 className="text-[32px] font-extrabold uppercase leading-[1.05] tracking-[-.02em] text-sf-ink">
            Thank you,
            <br />
            {standing.displayName}
          </h2>
          <p className="mt-4 text-[15px] font-medium leading-relaxed text-sf-ink-soft">
            You completed the study. Every one of your calls helps us
            understand how people tell real footage from AI-generated video.
          </p>
          <p className="mt-2 text-[15px] font-medium text-sf-ink-soft">
            Curious about the results? Reach out:{" "}
            <Link
              href="mailto:kcs41@cam.ac.uk"
              className="font-mono text-sf-ink underline"
            >
              kcs41@cam.ac.uk
            </Link>
          </p>
        </div>

        <RaffleEntryCard
          onEntered={handleEntered}
          onPendingChange={setEntryPending}
        />

        <ReferralCard
          initialStatus={referralStatus}
          onPendingChange={setReferralPending}
        />

        <div className="mb-7 overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)]">
          <div className="flex items-center justify-between border-b-[2.5px] border-sf-ink bg-sf-yellow px-3.5 py-3">
            <span className="font-mono text-xs font-extrabold tracking-[.08em] text-sf-ink">
              FINAL LEADERBOARD
            </span>
            <span className="font-mono text-[11px] font-semibold uppercase text-sf-ink">
              you finished #{standing.rank}
            </span>
          </div>
          <div className="flex flex-col">
            {leaders.map((row) => {
              const you = row.display_name === standing.displayName;
              return (
                <div
                  key={row.rank}
                  className={`flex items-center gap-2.5 border-b-2 border-sf-ink/[.12] px-3.5 py-2.5 last:border-b-0 ${
                    you ? "bg-sf-yellow/25" : ""
                  }`}
                >
                  <span className="w-[22px] font-mono text-xs font-extrabold text-sf-ink">
                    {row.rank}
                  </span>
                  <span
                    aria-hidden
                    className="size-[18px] flex-none border-2 border-sf-ink"
                    style={{
                      background: you
                        ? "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))"
                        : "linear-gradient(135deg, var(--sf-yellow), var(--sf-real))",
                    }}
                  />
                  <span
                    className={`min-w-0 flex-1 truncate font-mono text-[12.5px] text-sf-ink ${
                      you ? "font-extrabold" : "font-bold"
                    }`}
                  >
                    {row.display_name}{" "}
                    {you && (
                      <span className="border-2 border-sf-ink bg-sf-yellow px-1 font-mono text-[9px] font-extrabold">
                        YOU
                      </span>
                    )}
                  </span>
                  <span
                    className={`font-mono text-xs text-sf-ink-soft ${
                      you ? "font-extrabold text-sf-ink" : "font-bold"
                    }`}
                  >
                    {row.xp.toLocaleString()}
                  </span>
                </div>
              );
            })}
            {leaders.length === 0 && (
              <div className="px-3.5 py-3 text-center text-sm text-sf-ink-soft">
                The board is still filling up.
              </div>
            )}
          </div>
        </div>

        <button
          className="flex h-[52px] w-full items-center justify-center border-[2.5px] border-sf-ink bg-sf-yellow text-base font-extrabold uppercase tracking-[.02em] text-sf-ink shadow-[5px_5px_0_var(--sf-ink)] disabled:opacity-60"
          disabled={leaving || entryPending || referralPending}
          onClick={showLeaderboard}
          type="button"
        >
          {leaving
            ? "Opening leaderboard…"
            : entered
              ? "See full leaderboard"
              : "No thanks — see leaderboard"}
        </button>
      </div>
    </main>
  );
}
