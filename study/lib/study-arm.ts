import type { AoiSource } from "./study";

/**
 * Any key of a published study protocol: the frozen focused_3mode_60_v1..v4
 * or one published by scripts/add-model.ts. Only mixed-protocol participants
 * have a protocol key; legacy participants have null.
 */
export type MixedProtocolKey = string;

const PROTOCOL_KEY_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

export function isMixedProtocolKey(value: unknown): value is MixedProtocolKey {
  return typeof value === "string" && PROTOCOL_KEY_PATTERN.test(value);
}

export function isActiveStudyParticipant(participant: {
  aoi_source: AoiSource | null;
  protocol_key: string | null;
}): boolean {
  if (isMixedProtocolKey(participant.protocol_key)) return true;
  return (
    participant.protocol_key === null &&
    (participant.aoi_source === "annotations_v2" ||
      participant.aoi_source === "model_v1")
  );
}
