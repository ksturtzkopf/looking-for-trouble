import { normalizeContactEmail } from "./contact-email";

export interface RaffleEntryInput {
  userId: string | null;
  email: string;
  totalAssignments: number;
  judgedAssignments: number;
}

export type RaffleEntryResult =
  | { ok: true; alreadyEntered: boolean }
  | { ok: false; error: string };

export type ValidatedRaffleEntry =
  | { email: string }
  | { error: string };

type InsertEntry = (
  email: string,
) => Promise<"inserted" | "duplicate" | "failed">;

export function validateRaffleEntry(
  input: RaffleEntryInput,
): ValidatedRaffleEntry {
  if (!input.userId) {
    return { error: "Your study session is no longer active." };
  }
  if (
    input.totalAssignments === 0 ||
    input.judgedAssignments !== input.totalAssignments
  ) {
    return { error: "Complete all cases before entering the prize draw." };
  }
  const email = normalizeContactEmail(input.email);
  if (!email) {
    return { error: "Enter a valid email address." };
  }
  return { email };
}

export async function enterRaffle(
  input: RaffleEntryInput,
  insertEntry: InsertEntry,
): Promise<RaffleEntryResult> {
  const validated = validateRaffleEntry(input);
  if ("error" in validated) {
    return { ok: false, error: validated.error };
  }

  const outcome = await insertEntry(validated.email);
  if (outcome === "inserted") {
    return { ok: true, alreadyEntered: false };
  }
  if (outcome === "duplicate") {
    return { ok: true, alreadyEntered: true };
  }
  return { ok: false, error: "We couldn't save your entry. Please try again." };
}
