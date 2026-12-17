export interface ManifestAoi {
  id?: string;
  label: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  t0_ms?: number;
  t1_ms?: number;
}

const MANIFEST_PERCENT_ROUNDING_TOLERANCE = 0.02;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function aoiError(
  aoi: ManifestAoi,
  requireId = false,
): string | null {
  if (!aoi || typeof aoi !== "object" || Array.isArray(aoi)) return "AOI must be an object";
  if (
    (requireId || aoi.id !== undefined) &&
    (typeof aoi.id !== "string" || !UUID_PATTERN.test(aoi.id))
  ) {
    return "id must be a UUID";
  }
  if (
    typeof aoi.label !== "string" ||
    aoi.label.trim().length === 0 ||
    typeof aoi.x !== "number" ||
    typeof aoi.y !== "number" ||
    !Number.isFinite(aoi.x) ||
    !Number.isFinite(aoi.y) ||
    aoi.x < 0 ||
    aoi.x > 100 ||
    aoi.y < 0 ||
    aoi.y > 100
  ) {
    return "label/x/y malformed";
  }
  const hasW = aoi.w !== undefined;
  if (hasW !== (aoi.h !== undefined)) return "w and h must come together";
  if (hasW) {
    if (
      typeof aoi.w !== "number" ||
      typeof aoi.h !== "number" ||
      !Number.isFinite(aoi.w) ||
      !Number.isFinite(aoi.h) ||
      aoi.w <= 0 ||
      aoi.w > 100 ||
      aoi.h <= 0 ||
      aoi.h > 100
    ) {
      return "w/h must be percentages in (0, 100]";
    }
    if (
      aoi.x - aoi.w / 2 < -MANIFEST_PERCENT_ROUNDING_TOLERANCE ||
      aoi.x + aoi.w / 2 > 100 + MANIFEST_PERCENT_ROUNDING_TOLERANCE ||
      aoi.y - aoi.h / 2 < -MANIFEST_PERCENT_ROUNDING_TOLERANCE ||
      aoi.y + aoi.h / 2 > 100 + MANIFEST_PERCENT_ROUNDING_TOLERANCE
    ) return "AOI rectangle must fit within the video frame";
  }
  const start = aoi.t0_ms;
  const end = aoi.t1_ms;
  const hasStart = aoi.t0_ms !== undefined;
  if (hasStart !== (aoi.t1_ms !== undefined)) return "time bounds must come together";
  if (hasStart && (
    typeof start !== "number" || typeof end !== "number" ||
    !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
    start < 0 || end < start
  )) {
    return "time bounds must satisfy 0 <= t0_ms <= t1_ms in integer milliseconds";
  }
  return null;
}


export function sanitizeAois(aois: ManifestAoi[]): ManifestAoi[] {
  return aois.map((aoi) => {
    const clean: ManifestAoi = { label: aoi.label, x: aoi.x, y: aoi.y };
    if (aoi.id !== undefined) clean.id = aoi.id;
    if (aoi.w !== undefined && aoi.h !== undefined) {
      clean.w = aoi.w;
      clean.h = aoi.h;
    }
    if (typeof aoi.t0_ms === "number") clean.t0_ms = aoi.t0_ms;
    if (typeof aoi.t1_ms === "number") clean.t1_ms = aoi.t1_ms;
    return clean;
  });
}
