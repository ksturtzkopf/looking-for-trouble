import { z } from "zod";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTACT_EMAIL_SCHEMA = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .regex(EMAIL_PATTERN);

export function normalizeContactEmail(value: string): string | null {
  const result = CONTACT_EMAIL_SCHEMA.safeParse(value);
  if (!result.success) return null;
  return result.data;
}
