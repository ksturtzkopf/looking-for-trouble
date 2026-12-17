"use server";

import { cookies } from "next/headers";
import { getPlayerRow } from "@/lib/game";
import {
  enterRaffle,
  type RaffleEntryResult,
} from "@/lib/raffle-entry";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";
import {
  activateReferral as activateReferralForUser,
  type ReferralActivationResult,
} from "@/lib/referrals";
import { REFERRAL_COOKIE_NAME } from "@/lib/referral-core";

export async function submitRaffleEntry(input: {
  email: string;
}): Promise<RaffleEntryResult> {
  if (!input || typeof input.email !== "string") {
    return { ok: false, error: "Enter a valid email address." };
  }

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) {
    return { ok: false, error: "Your study session is no longer active." };
  }

  const service = createServiceClient();
  const [player, totalResult, judgedResult] = await Promise.all([
    getPlayerRow(service, user.id),
    service
      .from("assignments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
    service
      .from("assignments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "judged"),
  ]);
  if (!player || totalResult.error || judgedResult.error) {
    return { ok: false, error: "Prize-draw entry is unavailable right now." };
  }

  return enterRaffle(
    {
      userId: user.id,
      email: input.email,
      totalAssignments: totalResult.count ?? 0,
      judgedAssignments: judgedResult.count ?? 0,
    },
    async (email) => {
      const { error } = await service.from("raffle_entries").insert({
        email,
      });
      if (!error) return "inserted";
      if (error.code === "23505") return "duplicate";
      return "failed";
    },
  );
}

export async function activateReferral(input: {
  email: string;
}): Promise<ReferralActivationResult> {
  if (!input || typeof input.email !== "string") {
    return { ok: false, error: "Enter a valid email address." };
  }

  const userClient = await createUserClient();
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) {
    return { ok: false, error: "Your study session is no longer active." };
  }
  const player = await getPlayerRow(createServiceClient(), user.id);
  if (!player) {
    return { ok: false, error: "The referral challenge is unavailable." };
  }
  return activateReferralForUser(user.id, input.email);
}

export async function clearReferralAttribution(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(REFERRAL_COOKIE_NAME);
}
