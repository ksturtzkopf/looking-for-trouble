import { isMixedProtocolKey, type MixedProtocolKey } from "./study-arm";
import { isHintPresentation, type HintPresentation } from "./study";

export interface StudyConfiguration {
  protocolKey: MixedProtocolKey;
  hintPresentation: HintPresentation;
}

/** Allocation is an operator setting; participants cannot supply these values. */
export function readStudyConfiguration(
  env: Record<string, string | undefined> = process.env,
): StudyConfiguration {
  const protocolKey = env.STUDY_PROTOCOL_KEY;
  const hintPresentation = env.STUDY_HINT_PRESENTATION;
  if (!isMixedProtocolKey(protocolKey)) {
    throw new Error("STUDY_PROTOCOL_KEY must be a protocol key such as focused_3mode_60_v4.");
  }
  if (!isHintPresentation(hintPresentation)) {
    throw new Error("STUDY_HINT_PRESENTATION must name a supported hint presentation.");
  }
  return { protocolKey, hintPresentation };
}
