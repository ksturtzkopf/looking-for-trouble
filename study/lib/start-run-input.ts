import { z } from "zod";

const attributionValue = z.string().trim().max(2048).nullable();

export const startRunInput = z.object({
  proposedHandle: z.string().max(64),
  deviceClass: z.string().max(32),
  utm: z.object({
    source: attributionValue,
    medium: attributionValue,
    campaign: attributionValue,
    content: attributionValue,
    term: attributionValue,
  }),
});
