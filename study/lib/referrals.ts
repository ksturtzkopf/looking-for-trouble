import "server-only";

import {
  isAuthSessionMissingError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getPlayerRow } from "@/lib/game";
import {
  createReferralAttributionToken,
  generateReferralCode,
  mapReferralStatus,
  participantPseudonym,
  referralCodeFromAttributionToken,
  REFERRAL_CAMPAIGN_SLUG,
  REFERRAL_CODE_PATTERN,
  REFERRAL_COOKIE_NAME,
  referralSecret,
  terminalReferralOutcome,
  type ReferralStatus,
  type ReferralStatusRow,
} from "@/lib/referral-core";
import { SITE_URL } from "@/lib/site";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";
import { normalizeContactEmail } from "@/lib/contact-email";

export type ReferralActivationResult =
  | { ok: true; status: ReferralStatus }
  | { ok: false; error: string };

interface ReferralActivationRow extends ReferralStatusRow {
  activation_outcome: string;
}

interface CampaignRow {
  id: string;
  closes_at: string;
  settlement_ends_at: string;
}

interface ReferralUserClient {
  auth: {
    getUser: SupabaseClient["auth"]["getUser"];
    signInAnonymously: SupabaseClient["auth"]["signInAnonymously"];
  };
}

interface ReferralCookieStore {
  get(name: string): { value: string } | undefined;
}

function pseudonym(userId: string): string {
  return participantPseudonym(
    referralSecret(),
    REFERRAL_CAMPAIGN_SLUG,
    userId,
  );
}

async function campaign(
  service: SupabaseClient,
): Promise<CampaignRow | null> {
  const { data, error } = await service
    .from("referral_campaigns")
    .select("id, closes_at, settlement_ends_at")
    .eq("slug", REFERRAL_CAMPAIGN_SLUG)
    .maybeSingle();
  if (error || !data) return null;
  return data as CampaignRow;
}

async function completedSession(
  service: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const [player, totalResult, judgedResult] = await Promise.all([
    getPlayerRow(service, userId),
    service
      .from("assignments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    service
      .from("assignments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "judged"),
  ]);
  if (!player || totalResult.error || judgedResult.error) {
    return false;
  }
  const total = totalResult.count ?? 0;
  return total > 0 && judgedResult.count === total;
}

export async function getReferralStatus(
  userId: string,
): Promise<ReferralStatus> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("referral_status_v1", {
    p_campaign_slug: REFERRAL_CAMPAIGN_SLUG,
    p_participant_pseudonym: pseudonym(userId),
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) return { kind: "unavailable" };
  return mapReferralStatus(row as ReferralStatusRow, SITE_URL);
}

export async function activateReferral(
  userId: string,
  emailInput: string,
): Promise<ReferralActivationResult> {
  const email = normalizeContactEmail(emailInput);
  if (!email) return { ok: false, error: "Enter a valid email address." };

  const service = createServiceClient();
  if (!(await completedSession(service, userId))) {
    return {
      ok: false,
      error: "Complete every case before joining the referral challenge.",
    };
  }

  const participantHash = pseudonym(userId);
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const code = generateReferralCode(
      referralSecret(),
      REFERRAL_CAMPAIGN_SLUG,
      participantHash,
      attempt,
    );
    const { data, error } = await service.rpc(
      "activate_referral_profile_v1",
      {
        p_campaign_slug: REFERRAL_CAMPAIGN_SLUG,
        p_participant_pseudonym: participantHash,
        p_code: code,
        p_contact_email: email,
      },
    );
    if (error) {
      return { ok: false, error: "We couldn't create your referral link." };
    }

    const result = Array.isArray(data) ? data[0] : data;
    if (!result) {
      return { ok: false, error: "We couldn't create your referral link." };
    }
    const row = result as ReferralActivationRow;
    if (
      row.activation_outcome === "activated" ||
      row.activation_outcome === "existing"
    ) {
      return { ok: true, status: mapReferralStatus(row, SITE_URL) };
    }
    if (row.activation_outcome === "code_collision") {
      continue;
    }
    if (row.activation_outcome === "campaign_closed") {
      return { ok: false, error: "The referral challenge is closed." };
    }
    if (row.activation_outcome === "campaign_unavailable") {
      return {
        ok: false,
        error: "The referral challenge is unavailable.",
      };
    }
    return { ok: false, error: "We couldn't create your referral link." };
  }
  return { ok: false, error: "We couldn't create a unique referral link." };
}

async function activeReferralCode(
  code: string,
): Promise<{ settlementEndsAt: string } | null> {
  if (!REFERRAL_CODE_PATTERN.test(code)) {
    return null;
  }
  const service = createServiceClient();
  const activeCampaign = await campaign(service);
  const now = new Date();
  if (
    !activeCampaign ||
    now >= new Date(activeCampaign.closes_at)
  ) {
    return null;
  }

  const { data, error } = await service
    .from("referral_profiles")
    .select("id")
    .eq("campaign_id", activeCampaign.id)
    .eq("code", code)
    .not("contact_email", "is", null)
    .maybeSingle();
  if (error || !data) return null;
  return {
    settlementEndsAt: activeCampaign.settlement_ends_at,
  };
}

async function getOrCreateReferralVisitor(
  userClient: ReferralUserClient,
): Promise<string | null> {
  const {
    data: { user },
    error,
  } = await userClient.auth.getUser();
  if (error && !isAuthSessionMissingError(error)) return null;
  if (user) return user.id;

  const {
    data: { user: anonymousUser },
    error: signInError,
  } = await userClient.auth.signInAnonymously();
  if (signInError || !anonymousUser) return null;
  return anonymousUser.id;
}

async function canAcceptReferralAttribution(
  userId: string,
): Promise<boolean> {
  const { data, error } = await createServiceClient()
    .from("users")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  return !error && !data;
}

function attributedCode(userId: string, token: string): string | null {
  return referralCodeFromAttributionToken(
    referralSecret(),
    REFERRAL_CAMPAIGN_SLUG,
    userId,
    token,
  );
}

export async function captureReferralAttribution(input: {
  code: string;
  cookieStore: ReferralCookieStore;
  userClient: ReferralUserClient;
}): Promise<{ expires: Date; name: string; value: string } | null> {
  const active = await activeReferralCode(input.code);
  if (!active) return null;

  const userId = await getOrCreateReferralVisitor(input.userClient);
  if (!userId || !(await canAcceptReferralAttribution(userId))) return null;

  const existing = input.cookieStore.get(REFERRAL_COOKIE_NAME)?.value;
  if (existing && attributedCode(userId, existing)) return null;

  return {
    expires: new Date(active.settlementEndsAt),
    name: REFERRAL_COOKIE_NAME,
    value: createReferralAttributionToken(
      referralSecret(),
      REFERRAL_CAMPAIGN_SLUG,
      userId,
      input.code,
    ),
  };
}

export async function hasReferralAttribution(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(REFERRAL_COOKIE_NAME)?.value;
  if (!token) return false;
  const {
    data: { user },
    error,
  } = await (await createUserClient()).auth.getUser();
  return Boolean(!error && user && attributedCode(user.id, token));
}

export async function finalizeCompletedReferral(input: {
  userId: string;
  completedAt: string | null;
}): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(REFERRAL_COOKIE_NAME)?.value;
  if (!token) return false;
  const code = attributedCode(input.userId, token);
  if (!code) return true;
  if (!input.completedAt) return false;

  const { data, error } = await createServiceClient().rpc(
    "credit_completed_referral_v1",
    {
      p_campaign_slug: REFERRAL_CAMPAIGN_SLUG,
      p_referrer_code: code,
      p_referred_pseudonym: pseudonym(input.userId),
      p_completed_at: input.completedAt,
    },
  );
  if (error || typeof data !== "string") return false;
  return terminalReferralOutcome(data);
}
