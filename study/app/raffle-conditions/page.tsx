import Link from "next/link";
import { DocumentSections } from "@/components/document-sections";
import type { TextSection } from "@/lib/study-text";

const RAFFLE_CONDITIONS: TextSection[] = [
  {
    heading: "1. Eligibility",
    blocks: [
      {
        kind: "ul",
        items: [
          "Open to UK and EU residents aged 18 or over.",
          "Must complete the academic study survey in full.",
          "Entrants must provide a valid email address.",
          "Only one entry per person is permitted.",
          "Members of the research team, their immediate families and direct associates are excluded from this draw.",
        ],
      },
    ],
  },
  {
    heading: "2. Entry Period",
    blocks: [
      {
        kind: "ul",
        items: [
          "The survey opens on July 18, 2026.",
          "The closing date for entries is August 11, 2026, at 23:59 BST.",
          "Entries received after this time will not be considered.",
        ],
      },
    ],
  },
  {
    heading: "3. The Draw and Prize",
    blocks: [
      {
        kind: "ul",
        items: [
          "The prize consists of one £100 Amazon Voucher.",
          "The prize is non-exchangeable, non-transferable, and no cash alternative is offered.",
          "The winner will be chosen at random on August 12, 2026.",
          "Selection will be made via an automated computer process.",
        ],
      },
    ],
  },
  {
    heading: "4. Winner Notification",
    blocks: [
      {
        kind: "ul",
        items: [
          "The winner will be notified via email within 7 days of the draw.",
          "The winner must reply within 14 days to claim the prize.",
          "If a winner does not respond, a new random draw will take place.",
        ],
      },
    ],
  },
  {
    heading: "5. Data Protection",
    blocks: [
      {
        kind: "ul",
        items: [
          "Contact details are used solely for administering this draw.",
          "All personal data will be processed according to UK GDPR.",
          "Email addresses will be deleted immediately after prize verification.",
        ],
      },
    ],
  },
  {
    heading: "6. Organiser",
    blocks: [
      {
        kind: "ul",
        items: [
          "This draw is organised by Konstantin Sturtzkopf (kcs41@cam.ac.uk) and Dr. Miri Zilka as part of a study on human perception of generative media at the University of Cambridge.",
        ],
      },
    ],
  },
];

export const metadata = {
  title: "Raffle Guidelines · Spot the Fake",
};

export default function RaffleConditionsPage() {
  return (
    <main className="min-h-dvh w-full bg-sf-paper">
      <div className="mx-auto w-full max-w-[640px] px-6 py-14">
        <h1 className="mb-8 text-3xl font-extrabold uppercase leading-[1.05] tracking-[-.02em] text-sf-ink">
          Raffle Guidelines
        </h1>

        <div className="mb-10 text-[15px]">
          <DocumentSections sections={RAFFLE_CONDITIONS} />
        </div>

        <p className="border-t-2 border-sf-ink/[.12] pt-6 text-sm">
          <Link
            href="/"
            className="font-mono font-bold text-sf-ink underline"
          >
            Back to the study
          </Link>
        </p>
      </div>
    </main>
  );
}
