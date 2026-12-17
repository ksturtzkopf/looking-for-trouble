import Link from "next/link";
import { DocumentSections, LinkifyEmails } from "@/components/document-sections";
import { RaffleGuidelinesLink } from "@/components/raffle-guidelines-link";
import {
  PIS_META,
  PIS_SECTIONS,
  REFERRAL_PIS_SECTIONS,
  STUDY_TITLE,
} from "@/lib/study-text";

export const metadata = {
  title: "Participant Information · Spot the Fake",
};

export const dynamic = "force-dynamic";

export default async function AboutPage() {
  const sections = [...PIS_SECTIONS, ...REFERRAL_PIS_SECTIONS];
  return (
    <main className="min-h-dvh w-full bg-sf-paper">
      <div className="mx-auto w-full max-w-[640px] px-6 py-14">
        <h1 className="mb-2 text-3xl font-extrabold uppercase leading-[1.05] tracking-[-.02em] text-sf-ink">
          Participant Information Sheet
        </h1>
        <p className="mb-6 text-[15px] font-medium text-sf-ink-soft">
          {STUDY_TITLE}
        </p>

        <div className="mb-8 space-y-0.5 text-sm text-sf-ink-soft">
          {PIS_META.map((line) => (
            <p key={line}>
              <LinkifyEmails text={line} />
            </p>
          ))}
        </div>

        <div className="mb-10 text-[15px]">
          <DocumentSections sections={sections} />
        </div>

        <div className="border-t-2 border-sf-ink/[.12] pt-6 text-sm text-sf-ink-soft">
          <p>
            Spot the Fake is the online, crowd-sourced part of this study. There
            is no guaranteed payment. After completing all cases, you may
            optionally enter a prize draw for one £100 Amazon gift card by
            providing an email address. Entry is not required to take part. Your
            email is stored separately from your survey responses and used only
            to administer the draw. Read the{" "}
            <RaffleGuidelinesLink /> and see the{" "}
            <Link href="/privacy" className="text-sf-ink underline">
              privacy page
            </Link>{" "}
            for exactly what this app records.
          </p>
          <p className="mt-4">
            Completed participants may optionally compete to be the
            campaign&apos;s highest referrer. The participant with the most
            valid completed referrals receives one £50 Amazon voucher. Read
            the{" "}
            <Link
              href="/referral-conditions"
              className="text-sf-ink underline"
            >
              referral terms
            </Link>
            .
          </p>
          <p className="mt-4">
            <Link
              href="/"
              className="font-mono font-bold text-sf-ink underline"
            >
              Back to the study
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
