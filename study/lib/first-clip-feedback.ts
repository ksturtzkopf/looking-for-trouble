export const FIRST_CLIP_FEEDBACK_COUNT = 12;

export type FirstClipVerdict = "real" | "fake";

export interface FirstClipFeedbackContent {
  correct: boolean;
  heading: string;
  truthLabel: string;
  body: string;
  actionLabel: string;
}

export const FIRST_CLIP_HANDOFF = {
  heading: "You’ve got this. You’re on your own now.",
  body: "From the next clip onward, we won’t reveal the answer. Trust your eye, take your time, and use replay whenever you need it.",
  actionLabel: "Continue to next clip",
};

export function firstClipFeedbackContent(
  position: number,
  chosenVerdict: FirstClipVerdict,
  answerVerdict: FirstClipVerdict,
  feedbackCount: number,
): FirstClipFeedbackContent {
  const correct = chosenVerdict === answerVerdict;
  const truthLabel =
    answerVerdict === "real"
      ? "This clip was real"
      : "This clip was AI-generated";

  return {
    correct,
    heading: correct ? "Nice call." : "Not this time.",
    truthLabel,
    body: correct
      ? "You read this one correctly. Keep using replay whenever a moment makes you unsure."
      : "No worries. Convincing clips can be tricky. On the next one, take a second look before you decide.",
    actionLabel:
      position === feedbackCount ? "Continue" : "Next clip",
  };
}

export function hasScheduledFeedback(
  position: number,
  feedbackCount: number,
): boolean {
  return position >= 1 && position <= feedbackCount;
}
