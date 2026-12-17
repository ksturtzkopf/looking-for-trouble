import { redirect } from "next/navigation";
import { after } from "next/server";
import {
  getFirstUnjudgedPosition,
  getPendingFirstClipFeedback,
  getPlayerRow,
  getMixedServeData,
  getServeData,
  getStanding,
  markServed,
} from "@/lib/game";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";
import {
  isActiveStudyParticipant,
  isMixedProtocolKey,
} from "@/lib/study-arm";
import { PlayScreen } from "./screen";

export default async function PlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ position: string }>;
  searchParams: Promise<{ tour?: string }>;
}) {

  const { position: rawPosition } = await params;
  const position = Number.parseInt(rawPosition, 10);
  if (!Number.isInteger(position) || position < 1) redirect("/");

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) redirect("/");

  const service = createServiceClient();
  const player = await getPlayerRow(service, user.id);
  if (!player) redirect("/");
  if (!isActiveStudyParticipant(player)) redirect("/");

  const pendingFeedbackPromise =
    player.study_cohort === "trained"
      ? getPendingFirstClipFeedback(service, user.id, player.feedback_count)
      : Promise.resolve(null);
  let servePromise;
  if (isMixedProtocolKey(player.protocol_key)) {
    servePromise = getMixedServeData(userClient, position);
  } else {
    if (player.aoi_source === null) redirect("/");
    servePromise = getServeData(
      service,
      user.id,
      position,
      player.aoi_source,
      player.feedback_count,
    );
  }
  const [pendingFeedback, standing, firstUnjudged, serve] = await Promise.all([
    pendingFeedbackPromise,
    getStanding(service, player),
    getFirstUnjudgedPosition(service, user.id),
    servePromise,
  ]);
  if (pendingFeedback && pendingFeedback.position !== position) {
    redirect(`/play/${pendingFeedback.position}`);
  }

  if (position > standing.totalClips) redirect("/reveal");
  if (!pendingFeedback) {
    if (firstUnjudged === null) redirect("/reveal");
    if (position !== firstUnjudged) redirect(`/play/${firstUnjudged}`);
  }
  if (!serve) redirect(firstUnjudged === null ? "/" : `/play/${firstUnjudged}`);

  if (serve.serveId === null) {
    after(() => markServed(service, serve.assignmentId));
  }

  const query = await searchParams;
  return (
    <PlayScreen
      key={serve.assignmentId}
      participantId={user.id}
      serve={serve}
      standing={standing}
      hintPresentation={player.hint_presentation}
      initialTour={!pendingFeedback && position === 1 && query.tour === "1"}
      initialFeedback={
        pendingFeedback
          ? {
              chosenVerdict: pendingFeedback.chosenVerdict,
              answerVerdict: pendingFeedback.answerVerdict,
            }
          : null
      }
    />
  );
}
