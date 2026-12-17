import Link from "next/link";
import {
  getLeaderboardNeighbourhood,
  getLeaderboardTop,
  getPlayerRow,
  getStanding,
} from "@/lib/game";
import type { LeaderboardRow } from "@/lib/study";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";

function Row({ row, you }: { row: LeaderboardRow; you: string | null }) {
  const isYou = row.display_name === you;
  return (
    <div
      className={`flex items-center gap-2.5 border-b-2 border-sf-ink/[.12] px-3.5 py-2.5 last:border-b-0 ${
        isYou ? "bg-sf-yellow/25" : ""
      }`}
    >
      <span className="w-[26px] font-mono text-xs font-extrabold text-sf-ink">
        {row.rank}
      </span>
      <span
        aria-hidden
        className="size-[18px] flex-none border-2 border-sf-ink"
        style={{
          background: isYou
            ? "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))"
            : "linear-gradient(135deg, var(--sf-yellow), var(--sf-real))",
        }}
      />
      <span
        className={`min-w-0 flex-1 truncate font-mono text-[12.5px] text-sf-ink ${
          isYou ? "font-extrabold" : "font-bold"
        }`}
      >
        {row.display_name}{" "}
        {isYou && (
          <span className="border-2 border-sf-ink bg-sf-yellow px-1 font-mono text-[9px] font-extrabold">
            YOU
          </span>
        )}
      </span>
      <span
        className={`font-mono text-xs ${
          isYou ? "font-extrabold text-sf-ink" : "font-bold text-sf-ink-soft"
        }`}
      >
        {row.xp.toLocaleString()}
      </span>
    </div>
  );
}

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {

  const service = createServiceClient();
  const top = await getLeaderboardTop(service, 3);

  let you: string | null = null;
  let neighbourhood: LeaderboardRow[] = [];
  let banner: string | null = null;

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (user) {
    const player = await getPlayerRow(service, user.id);
    if (player) {
      you = player.display_name;
      const standing = await getStanding(service, player);
      neighbourhood = (
        await getLeaderboardNeighbourhood(service, standing.rank, 2)
      ).filter((row) => !top.some((t) => t.rank === row.rank));
      if (standing.nextPlayer && standing.gapXp !== null) {
        const clips = Math.max(1, Math.ceil(standing.gapXp / 12));
        banner = `Judge ${clips} more to pass ${standing.nextPlayer} (#${standing.rank - 1})`;
      }
    }
  }

  return (
    <main className="min-h-dvh w-full bg-sf-paper animate-sf-up">
      <div className="mx-auto w-full max-w-[440px] px-5 py-12">
        <div className="overflow-hidden rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream shadow-[6px_6px_0_var(--sf-ink)]">
          <div className="flex items-center justify-between border-b-[2.5px] border-sf-ink bg-sf-yellow px-3.5 py-3">
            <span className="font-mono text-xs font-extrabold tracking-[.08em] text-sf-ink">
              LEADERBOARD
            </span>
            <span className="font-mono text-[11px] font-semibold uppercase text-sf-ink">
              all time
            </span>
          </div>
          <div className="flex flex-col">
            {top.map((row) => (
              <Row key={row.rank} row={row} you={you} />
            ))}
            {top.length === 0 && (
              <div className="px-3.5 py-3 text-center text-sm text-sf-ink-soft">
                No detectives yet.
              </div>
            )}
            {neighbourhood.length > 0 && (
              <>
                <div className="py-1 text-center font-mono text-[13px] font-extrabold text-sf-ink-muted">
                  ···
                </div>
                {neighbourhood.map((row) => (
                  <Row key={row.rank} row={row} you={you} />
                ))}
              </>
            )}
          </div>
          {banner && (
            <div className="border-t-[2.5px] border-sf-ink bg-sf-yellow/25 px-3.5 py-2.5 text-[13px] font-semibold text-sf-ink">
              ▲ {banner}
            </div>
          )}
        </div>
        <div className="mt-6 text-center">
          <Link
            href="/"
            className="font-mono text-sm font-bold text-sf-ink underline"
          >
            Back to the study
          </Link>
        </div>
      </div>
    </main>
  );
}
