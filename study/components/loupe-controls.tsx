import type { Aoi } from "@/lib/study";

const BIN_PAD_S = 0.5;

export function evidenceWindow(
  aoi: Aoi | null,
): { start: number; end: number } | null {
  if (!aoi || typeof aoi.t0_ms !== "number" || typeof aoi.t1_ms !== "number") {
    return null;
  }
  return {
    start: Math.max(0, aoi.t0_ms / 1000),
    end: Math.max(0, aoi.t1_ms / 1000),
  };
}

export function binWindow(aoi: Aoi | null): { start: number; end: number } | null {
  if (!aoi || typeof aoi.t0_ms !== "number" || typeof aoi.t1_ms !== "number") {
    return null;
  }
  return {
    start: Math.max(0, aoi.t0_ms / 1000 - BIN_PAD_S),
    end: aoi.t1_ms / 1000 + BIN_PAD_S,
  };
}
