"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import type { ReferralStatus } from "@/lib/referral-core";
import { referralShareMessage } from "@/lib/referral-share";
import { activateReferral } from "./actions";

type ReferralActivation = (input: {
  email: string;
}) => Promise<
  | { ok: true; status: ReferralStatus }
  | { ok: false; error: string }
>;

type CopyTarget = "link" | "message";

function formatReferralClosingDay(closesAt: string): string {
  const finalCampaignMoment = new Date(new Date(closesAt).getTime() - 1);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
  }).format(finalCampaignMoment);
}

function ReferralFooter() {
  return (
    <p className="border-t-2 border-sf-ink px-4 py-3 text-[12px] font-medium text-sf-ink-soft">
      No names are shown.{" "}
      <Link
        href="/referral-conditions"
        className="font-mono font-bold text-sf-real underline underline-offset-2"
      >
        Referral terms
      </Link>
    </p>
  );
}

function ReferralHeader({
  closesAt,
  ended,
}: {
  closesAt: string | null;
  ended: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b-[2.5px] border-sf-ink bg-sf-yellow px-4 py-3">
      <span className="font-mono text-xs font-extrabold tracking-[.08em] text-sf-ink">
        REFERRAL CHALLENGE
      </span>
      {closesAt ? (
        <span className="shrink-0 border-2 border-sf-ink bg-sf-cream px-2 py-1 font-mono text-[10px] font-extrabold uppercase text-sf-ink">
          {ended ? "Ended" : "Ends"} {formatReferralClosingDay(closesAt)}
        </span>
      ) : null}
    </div>
  );
}

export function ReferralCard({
  activate = activateReferral,
  initialStatus,
  onPendingChange,
}: {
  activate?: ReferralActivation;
  initialStatus: ReferralStatus;
  onPendingChange: (pending: boolean) => void;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);
  const [copyErrorTarget, setCopyErrorTarget] =
    useState<CopyTarget | null>(null);
  const activation = useMutation({
    mutationFn: (email: string) => activate({ email }),
    onMutate: () => onPendingChange(true),
    onSuccess: (result) => {
      if (result.ok) setStatus(result.status);
    },
    onSettled: () => onPendingChange(false),
  });

  useEffect(() => {
    if (copiedTarget === null) return;
    const timeout = window.setTimeout(() => setCopiedTarget(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [copiedTarget]);

  const closesAt = status.kind === "unavailable" ? null : status.closesAt;
  const ended = status.kind === "settling" || status.kind === "closed";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    if (typeof email === "string") activation.mutate(email);
  }

  async function copyText(target: CopyTarget, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setCopyErrorTarget(null);
    } catch {
      setCopiedTarget(null);
      setCopyErrorTarget(target);
    }
  }

  const activationError = activation.isError
    ? "We couldn't create your referral link. Please try again."
    : activation.data?.ok === false
      ? activation.data.error
      : null;

  return (
    <section className="mb-7 overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)]">
      <ReferralHeader closesAt={closesAt} ended={ended} />
      {status.kind === "unavailable" ? (
        <div className="p-4" role="status">
          <h3 className="text-xl font-extrabold uppercase text-sf-ink">
            Referral status temporarily unavailable
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            Your study completion is safe. Refresh this page shortly to check
            your referral challenge status.
          </p>
        </div>
      ) : null}
      {status.kind === "eligible" ? (
        <form className="p-4" onSubmit={handleSubmit}>
          <h3 className="text-[25px] font-extrabold uppercase leading-[1.05] tracking-[-.02em] text-sf-ink">
            Top referrer wins £50
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            Only friends who complete every case count. Enter an email so we
            can contact you if you win.
          </p>
          <label
            className="mt-4 block font-mono text-[11px] font-extrabold uppercase tracking-[.08em] text-sf-ink"
            htmlFor="referral-email"
          >
            Referral contact email
          </label>
          <input
            autoComplete="email"
            className="mt-1.5 h-[50px] w-full border-[2.5px] border-sf-ink bg-sf-paper px-3 text-base font-medium text-sf-ink outline-none focus:shadow-[3px_3px_0_var(--sf-ink)] disabled:opacity-60"
            disabled={activation.isPending}
            id="referral-email"
            maxLength={320}
            name="email"
            placeholder="you@example.com"
            required
            type="email"
          />
          <p className="mt-2 text-[11.5px] font-medium leading-relaxed text-sf-ink-muted">
            This is separate from the £100 prize draw and your study responses.
            It is used only to administer the referral reward.
          </p>
          {activationError ? (
            <p className="mt-3 text-sm font-bold text-sf-fake" role="alert">
              {activationError}
            </p>
          ) : null}
          <button
            className="mt-4 flex h-[52px] w-full items-center justify-center border-[2.5px] border-sf-ink bg-sf-yellow px-5 text-sm font-extrabold uppercase tracking-[.02em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)] disabled:opacity-60"
            disabled={activation.isPending}
            type="submit"
          >
            {activation.isPending
              ? "Creating your link…"
              : "Create my referral link"}
          </button>
        </form>
      ) : null}

      {status.kind === "active" ? (
        <div className="p-4">
          <h3 className="text-[25px] font-extrabold uppercase leading-[1.05] tracking-[-.02em] text-sf-ink">
            Top referrer wins £50
          </h3>
          <p className="mt-2 font-mono text-sm font-medium leading-relaxed text-sf-ink-soft">
            Only friends who complete every case count.
          </p>

          <label
            className="mt-5 block font-mono text-[11px] font-extrabold uppercase tracking-[.08em] text-sf-ink"
            htmlFor="referral-code"
          >
            Your referral link
          </label>
          <input
            className="mt-1.5 h-[58px] w-full border-[2.5px] border-sf-ink bg-sf-paper px-3 text-center font-mono text-[18px] font-bold text-sf-ink outline-none sm:text-[22px]"
            id="referral-code"
            readOnly
            value={status.code}
          />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button
              className="flex min-h-[56px] items-center justify-center border-[2.5px] border-sf-ink bg-sf-paper px-3 text-center text-xs font-extrabold uppercase leading-tight tracking-[.02em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)]"
              onClick={() => void copyText("link", status.url)}
              type="button"
            >
              {copiedTarget === "link" ? "Link copied" : "Copy link"}
            </button>
            <button
              className="flex min-h-[56px] items-center justify-center border-[2.5px] border-sf-ink bg-sf-yellow px-3 text-center text-xs font-extrabold uppercase leading-tight tracking-[.02em] text-sf-ink shadow-[4px_4px_0_var(--sf-ink)]"
              onClick={() =>
                void copyText("message", referralShareMessage(status.url))
              }
              type="button"
            >
              {copiedTarget === "message"
                ? "Message copied"
                : "Copy message with link"}
            </button>
          </div>
          <p className="sr-only" aria-live="polite">
            {copiedTarget === "link" ? "Referral link copied." : ""}
            {copiedTarget === "message"
              ? "Referral message and link copied."
              : ""}
          </p>
          <div className="mt-4 border-2 border-sf-ink bg-sf-paper px-3 py-3">
            <span className="block font-mono text-[10px] font-extrabold uppercase tracking-[.08em] text-sf-ink-muted">
              Message preview
            </span>
            <p className="mt-1.5 text-[13px] font-medium leading-relaxed text-sf-ink-soft">
              {referralShareMessage(status.url)}
            </p>
          </div>
          {copyErrorTarget ? (
            <div className="mt-3" role="alert">
              <p className="text-sm font-bold text-sf-fake">
                Copying was blocked. Select the full {copyErrorTarget} below.
              </p>
              <p className="mt-1 break-words font-mono text-xs text-sf-ink">
                {copyErrorTarget === "link"
                  ? status.url
                  : referralShareMessage(status.url)}
              </p>
            </div>
          ) : null}

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="border-2 border-sf-ink bg-sf-paper px-3 py-3">
              <span className="block text-[28px] font-extrabold leading-none text-sf-real">
                {status.completedCount}
              </span>
              <span className="mt-1 block font-mono text-[10px] font-extrabold uppercase text-sf-real">
                Completed
              </span>
            </div>
            <div className="border-2 border-sf-ink bg-sf-paper px-3 py-3">
              <span className="block text-[28px] font-extrabold leading-none text-sf-fake">
                {status.rank === null ? "—" : `#${status.rank}`}
              </span>
              <span className="mt-1 block font-mono text-[10px] font-extrabold uppercase text-sf-fake">
                Your rank
              </span>
            </div>
          </div>
          <p className="mt-4 font-mono text-[13px] font-medium leading-relaxed text-sf-ink">
            {status.rank === null
              ? `Your first completed referral enters you in the ranking. ${
                  status.neededToLead
                } completed ${
                  status.neededToLead === 1 ? "referral is" : "referrals are"
                } currently needed to take the lead.`
              : status.rank === 1
                ? status.neededToOvertake === null
                  ? "You're leading. No one else is ranked yet."
                  : `You're leading. The closest participant needs ${
                      status.neededToOvertake
                    } more completed ${
                      status.neededToOvertake === 1
                        ? "referral"
                        : "referrals"
                    } to overtake you.`
                : `${status.neededToLead} more completed ${
                    status.neededToLead === 1 ? "referral" : "referrals"
                  } to take the lead.`}
          </p>
        </div>
      ) : null}

      {status.kind === "settling" ? (
        <div className="p-4" role="status">
          <h3 className="text-xl font-extrabold uppercase text-sf-ink">
            Final results are being checked
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            The challenge is closed. Your completed referral count is{" "}
            <b className="text-sf-ink">{status.completedCount}</b>.
          </p>
        </div>
      ) : null}

      {status.kind === "closed" ? (
        <div className="p-4" role="status">
          <h3 className="text-xl font-extrabold uppercase text-sf-ink">
            Referral challenge closed
          </h3>
          <p className="mt-2 text-sm font-medium leading-relaxed text-sf-ink-soft">
            You recorded{" "}
            <b className="text-sf-ink">{status.completedCount}</b> completed{" "}
            {status.completedCount === 1 ? "referral" : "referrals"}.
            {status.finalRank === null
              ? " You were not ranked."
              : ` Your final rank is #${status.finalRank}.`}
          </p>
          <p className="mt-2 text-sm font-bold text-sf-ink">
            No other participants&apos; details are shown.
          </p>
        </div>
      ) : null}
      <ReferralFooter />
    </section>
  );
}
