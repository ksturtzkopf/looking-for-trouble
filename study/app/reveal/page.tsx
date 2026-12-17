import { redirect } from "next/navigation";
import {
  getFirstUnjudgedPosition,
  getLeaderboardTop,
  getPlayerRow,
  getStanding,
  waitForJudgedCount,
} from "@/lib/game";
import type { LeaderboardRow } from "@/lib/study";
import {
  finalizeCompletedReferral,
  getReferralStatus,
} from "@/lib/referrals";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";
import { RevealScreen } from "./screen";

export const dynamic = "force-dynamic";

export default async function RevealPage() {

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) redirect("/");

  const service = createServiceClient();
  const player = await getPlayerRow(service, user.id);
  if (!player) redirect("/");

  const { count: total } = await service
    .from("assignments")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (total && total > 0) await waitForJudgedCount(service, user.id, total);

  const standing = await getStanding(service, player);
  const position = await getFirstUnjudgedPosition(service, user.id);
  if (
    standing.totalClips === 0 ||
    standing.judgedCount < standing.totalClips ||
    position !== null
  ) {
    redirect(position === null ? "/" : `/play/${position}`);
  }

  const latestJudgment = await service
    .from("judgments")
    .select("created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const clearReferralAttribution = await finalizeCompletedReferral({
    userId: user.id,
    completedAt: latestJudgment.error
      ? null
      : (latestJudgment.data?.created_at ?? null),
  });
  const [leaders, referralStatus] = await Promise.all([
    getLeaderboardTop(service, 10),
    getReferralStatus(user.id),
  ]);
  return (
    <RevealScreen
      clearReferralAttribution={clearReferralAttribution}
      standing={standing}
      leaders={leaders as LeaderboardRow[]}
      referralStatus={referralStatus}
    />
  );
}
