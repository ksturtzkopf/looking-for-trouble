export const CONDITIONS = ["real", "pika", "kling"] as const;
export const RUN_LENGTH = 60;

export type StudyCondition = (typeof CONDITIONS)[number];
export type StudySetting = 1 | 2;
