import { redirect } from "next/navigation";
import {
  getFirstUnjudgedPosition,
  getLeaderboardTop,
  getPlayerRow,
  getUpcomingVideoUrls,
} from "@/lib/game";
import { generateHandle } from "@/lib/handles";
import { isActiveStudyParticipant } from "@/lib/study-arm";
import type { LeaderboardRow } from "@/lib/study";
import { hasReferralAttribution } from "@/lib/referrals";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";
import { OnboardingScreen } from "./screen";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const service = createServiceClient();
  const [leaders, referred] = await Promise.all([
    getLeaderboardTop(service, 5),
    hasReferralAttribution(),
  ]);

  let resumeRoute: string | null = null;
  let existingHandle: string | null = null;
  let warmVideoUrls: string[] = [];

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  const player = user ? await getPlayerRow(service, user.id) : null;
  const resetClientState = Boolean(
    user && player && !isActiveStudyParticipant(player),
  );
  if (user && player && isActiveStudyParticipant(player)) {
    existingHandle = player.display_name;
    const position = await getFirstUnjudgedPosition(service, user.id);
    if (position === null) redirect("/reveal");
    resumeRoute = `/play/${position}`;
    warmVideoUrls = await getUpcomingVideoUrls(service, user.id, [
      position,
      position + 1,
    ]);
  }

  return (
    <OnboardingScreen
      handle={existingHandle ?? generateHandle()}
      leaders={leaders as LeaderboardRow[]}
      referred={referred}
      resumeRoute={resumeRoute}
      resetClientState={resetClientState}
      warmVideoUrls={warmVideoUrls}
    />
  );
}
