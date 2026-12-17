import { createHmac, timingSafeEqual } from "node:crypto";

export const REFERRAL_CAMPAIGN_SLUG = "summer-2026";
export const REFERRAL_COOKIE_NAME = "sf_referral_v1";
export const REFERRAL_CODE_PATTERN = /^[a-z]+-[a-z]+-[a-z]+$/;
const REFERRAL_ATTRIBUTION_PATTERN =
  /^v1\.([a-z]+-[a-z]+-[a-z]+)\.([A-Za-z0-9_-]{43})$/;

const ADJECTIVES = [
  "amber", "bold", "brisk", "calm", "cobalt", "coral", "dawn", "dusky",
  "ember", "gentle", "golden", "keen", "kind", "lucid", "lunar", "mellow",
  "misty", "navy", "nimble", "pine", "polar", "quiet", "river", "rose",
  "rustic", "sage", "silver", "slate", "solar", "swift", "vivid", "warm",
  "wavy", "wild", "wise", "wry", "bright", "clear", "crisp", "glowing",
  "happy", "jolly", "lively", "pearl", "rapid", "sunny", "tidy", "velvet",
] as const;

const ANIMALS = [
  "badger", "beaver", "crane", "deer", "dove", "finch", "fox", "gecko",
  "hare", "heron", "ibis", "jay", "kestrel", "koi", "lark", "lynx",
  "mole", "moth", "newt", "otter", "owl", "panda", "pika", "quail",
  "raven", "seal", "shrew", "stoat", "swan", "tern", "vole", "whale",
  "wolf", "wren", "yak", "zebra", "alpaca", "bison", "coral", "dolphin",
  "falcon", "gull", "koala", "lemur", "moose", "robin", "tiger", "turtle",
] as const;

const OBJECTS = [
  "anchor", "apple", "arch", "arrow", "badge", "basket", "bell", "bench",
  "book", "bottle", "bridge", "brush", "button", "candle", "canoe", "card",
  "castle", "chair", "chime", "cloud", "comet", "compass", "crown", "cup",
  "drum", "feather", "flag", "flute", "forest", "garden", "gate", "globe",
  "harbour", "harp", "island", "jacket", "key", "kite", "lantern", "leaf",
  "maple", "meadow", "mirror", "moon", "notebook", "ocean", "orchard", "paper",
  "path", "pebble", "pencil", "planet", "pond", "ribbon", "river", "sail",
  "shell", "signal", "star", "stone", "sunrise", "tower", "trail", "window",
] as const;

export type ReferralStatus =
  | { kind: "unavailable" }
  | { kind: "eligible"; closesAt: string }
  | {
      kind: "active";
      code: string;
      url: string;
      completedCount: number;
      rank: number | null;
      neededToLead: number;
      neededToOvertake: number | null;
      closesAt: string;
    }
  | { kind: "settling"; completedCount: number; closesAt: string }
  | {
      kind: "closed";
      completedCount: number;
      finalRank: number | null;
      closesAt: string;
    };

export interface ReferralStatusRow {
  closes_at: string;
  settlement_ends_at: string;
  code: string | null;
  completed_count: number | string;
  referral_rank: number | string | null;
  needed_to_lead: number | string;
  needed_to_overtake: number | string | null;
}

function referralKey(secret: string): Buffer {
  const encodedSecret = secret.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(encodedSecret)) {
    throw new Error("STUDY_REFERRAL_HMAC_SECRET must be base64url");
  }
  const key = Buffer.from(encodedSecret, "base64url");
  if (key.length < 32) {
    throw new Error("STUDY_REFERRAL_HMAC_SECRET must contain at least 32 bytes");
  }
  return key;
}

function digest(
  secret: string,
  domain: string,
  campaignSlug: string,
  value: string,
): Buffer {
  return createHmac("sha256", referralKey(secret))
    .update(`${domain}\0${campaignSlug}\0${value}`)
    .digest();
}

/** Referrals are always on, so a missing or malformed secret is a configuration error. */
export function referralSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const secret = env.STUDY_REFERRAL_HMAC_SECRET;
  if (!secret) {
    throw new Error("STUDY_REFERRAL_HMAC_SECRET must be set (see .env.local.example)");
  }
  referralKey(secret);
  return secret;
}

export function participantPseudonym(
  secret: string,
  campaignSlug: string,
  userId: string,
): string {
  return digest(secret, "participant", campaignSlug, userId).toString("hex");
}

export function generateReferralCode(
  secret: string,
  campaignSlug: string,
  pseudonym: string,
  attempt: number,
): string {
  const output = digest(
    secret,
    "code",
    campaignSlug,
    `${pseudonym}\0${attempt}`,
  );
  const adjective = ADJECTIVES[output.readUInt32BE(0) % ADJECTIVES.length];
  const animal = ANIMALS[output.readUInt32BE(4) % ANIMALS.length];
  const object = OBJECTS[output.readUInt32BE(8) % OBJECTS.length];
  return `${adjective}-${animal}-${object}`;
}

export function createReferralAttributionToken(
  secret: string,
  campaignSlug: string,
  userId: string,
  code: string,
): string {
  if (!validReferralCode(code)) {
    throw new Error("Cannot sign an invalid referral code");
  }
  const signature = digest(
    secret,
    "attribution",
    campaignSlug,
    `${userId}\0${code}`,
  ).toString("base64url");
  return `v1.${code}.${signature}`;
}

export function referralCodeFromAttributionToken(
  secret: string,
  campaignSlug: string,
  userId: string,
  token: string,
): string | null {
  const match = REFERRAL_ATTRIBUTION_PATTERN.exec(token);
  if (!match) return null;

  const [, code, encodedSignature] = match;
  const signature = Buffer.from(encodedSignature, "base64url");
  const expected = digest(
    secret,
    "attribution",
    campaignSlug,
    `${userId}\0${code}`,
  );
  if (signature.length !== expected.length) return null;
  return timingSafeEqual(signature, expected) ? code : null;
}

export function validReferralCode(code: string): boolean {
  return REFERRAL_CODE_PATTERN.test(code);
}

export function terminalReferralOutcome(outcome: string): boolean {
  return new Set([
    "credited",
    "already_credited",
    "self_referral",
    "invalid_code",
    "invalid_pseudonym",
    "campaign_unavailable",
    "settlement_closed",
    "late_completion",
  ]).has(outcome);
}

export function mapReferralStatus(
  row: ReferralStatusRow,
  siteUrl: string,
  now = new Date(),
): ReferralStatus {
  const completedCount = Number(row.completed_count);
  const rank =
    row.referral_rank === null ? null : Number(row.referral_rank);
  const closesAt = row.closes_at;
  const closes = new Date(closesAt);
  const settles = new Date(row.settlement_ends_at);

  if (now < closes) {
    if (!row.code) return { kind: "eligible", closesAt };
    return {
      kind: "active",
      code: row.code,
      url: `${siteUrl}/r/${row.code}`,
      completedCount,
      rank,
      neededToLead: Number(row.needed_to_lead),
      neededToOvertake:
        row.needed_to_overtake === null
          ? null
          : Number(row.needed_to_overtake),
      closesAt,
    };
  }
  if (now < settles) {
    return { kind: "settling", completedCount, closesAt };
  }
  return {
    kind: "closed",
    completedCount,
    finalRank: rank,
    closesAt,
  };
}
