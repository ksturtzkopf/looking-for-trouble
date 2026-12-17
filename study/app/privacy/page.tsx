import Link from "next/link";
import { RaffleGuidelinesLink } from "@/components/raffle-guidelines-link";

export const metadata = {
  title: "Privacy · Spot the Fake",
};

export const dynamic = "force-dynamic";

export default async function PrivacyPage() {
  return (
    <main className="min-h-dvh w-full bg-sf-paper">
      <div className="mx-auto w-full max-w-[560px] px-6 py-14">
        <h1 className="mb-8 text-3xl font-extrabold uppercase tracking-[-.02em] text-sf-ink">
          Privacy
        </h1>

        <div className="space-y-6 text-[15px] leading-relaxed text-sf-ink-soft">
          <section>
            <h2 className="mb-1.5 text-lg font-bold text-sf-ink">
              Study identity
            </h2>
            <p>
              Your study activity is recorded under a generated anonymous handle
              (for example @quiet-fox) tied to a random identifier stored in a
              cookie on your device. We do not ask for your name.
            </p>
          </section>
          <section>
            <h2 className="mb-1.5 text-lg font-bold text-sf-ink">
              Optional referral challenge
            </h2>
            <p>
              After completing every case, you may optionally create a
              three-word referral link and provide a separate contact email.
              Only friends who visit the link before starting and later
              complete every assigned case count.
            </p>
            <p className="mt-3">
              Referral records contain a campaign-specific HMAC pseudonym,
              your code, completed referral credits, and the contact email.
              They contain no raw study user ID, handle, response, assignment,
              judgment, or raffle key. An authorised operator holding the
              separate secret can recompute the pseudonym, so these records
              are pseudonymised rather than fully anonymous.
            </p>
            <p className="mt-3">
              The email is deleted after prize verification. Participant-level
              referral records are deleted after the 30-day dispute window.
              Referral details are not included in research analysis. Read the{" "}
              <Link
                href="/referral-conditions"
                className="text-sf-ink underline"
              >
                referral terms
              </Link>
              .
            </p>
          </section>
          <section>
            <h2 className="mb-1.5 text-lg font-bold text-sf-ink">
              Optional prize draw
            </h2>
            <p>
              After completing all cases, you may choose to enter a prize draw
              for one £100 Amazon gift card. Entry is optional and does not
              affect your participation. To enter, you provide one email
              address, which we use only to administer the draw and contact the
              selected entrant. We do not use it for marketing, include it in
              research analysis, or share it with analytics services.
            </p>
            <p className="mt-3">
              Your email is stored separately from your survey responses and
              can be accessed only by authorised researchers administering the
              draw. We delete the contact details immediately after prize
              verification.
            </p>
            <p className="mt-3">
              Read the <RaffleGuidelinesLink />.
            </p>
          </section>
          <section>
            <h2 className="mb-1.5 text-lg font-bold text-sf-ink">What we store</h2>
            <p>
              For each clip: your verdict, response time, watch time, full-video
              and evidence replay loops, which exhibits you open, how often and how
              long you inspect each one, playback speed and scrubbing, the playback
              and exhibit state when you decide, page focus, viewport size, and
              technical video loading or error events. We also retain the exact
              exhibit regions shown and an event-by-event audit trail so the study
              can be reproduced and checked. For your session, we store a coarse
              device class, anonymous study setting, completion state, and
              experience points.
            </p>
          </section>
          <section>
            <h2 className="mb-1.5 text-lg font-bold text-sf-ink">Cookies</h2>
            <p>
              One httpOnly cookie keeps your anonymous study session so you can
              resume where you left off and lets the server verify that all cases
              were completed before accepting a prize-draw entry. The cookie also
              returns a completed session to the final wrap-up page. Clearing it
              means the app cannot reconnect you to that session.
            </p>
            <p className="mt-3">
              A second httpOnly cookie temporarily remembers the first valid
              referral link used before the study starts. It expires when the
              30-minute settlement period ends and is cleared earlier after
              the completion credit is resolved. It contains the public
              three-word code and an integrity tag bound to your anonymous
              browser session.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
