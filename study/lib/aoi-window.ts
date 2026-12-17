import type { Aoi } from "@/lib/study";


export const POINT_INSPECT_ZOOM = 2.4;

const CONTEXT_RATIO = 0.4;
const PAD_MIN_W = 6.67;
const PAD_MIN_H = 8.89;

export interface AoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AoiWindow {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

export interface AoiMarker {
  left: number;
  top: number;
  width: number;
  height: number;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function exhibitLetter(index: number): string {
  return String.fromCharCode(65 + index);
}


export function pointWindow(aoi: Aoi): AoiWindow {
  const w = 100 / POINT_INSPECT_ZOOM;
  return {
    x0: Math.min(100 - w, Math.max(0, aoi.x - w / 2)),
    y0: Math.min(100 - w, Math.max(0, aoi.y - w / 2)),
    w,
    h: w,
  };
}

export function aoiRect(aoi: Aoi): AoiRect | null {
  if (typeof aoi.w !== "number" || typeof aoi.h !== "number") return null;
  if (aoi.w <= 0 || aoi.h <= 0) return null;
  return { x: aoi.x, y: aoi.y, w: aoi.w, h: aoi.h };
}

export function aoiWindow(
  rect: AoiRect,
  outAspect: number,
  videoAspect: number,
): AoiWindow {
  const ratio = videoAspect / outAspect;
  const padW = Math.max(CONTEXT_RATIO * rect.w, PAD_MIN_W);
  const padH = Math.max(CONTEXT_RATIO * rect.h, PAD_MIN_H);
  let w = Math.min(100, rect.w + 2 * padW);
  let h = Math.min(100, rect.h + 2 * padH);
  if (h < w * ratio) {
    h = w * ratio;
  } else {
    w = h / ratio;
  }
  if (w > 100) {
    w = 100;
    h = w * ratio;
  }
  if (h > 100) {
    h = 100;
    w = h / ratio;
  }
  w = Math.min(w, 100);
  const x0 = clamp(rect.x - w / 2, 0, Math.max(0, 100 - w));
  const y0 = clamp(rect.y - h / 2, 0, Math.max(0, 100 - h));
  return { x0, y0, w, h };
}


export function rectInWindow(
  rect: AoiRect,
  window: AoiWindow,
): AoiMarker {
  return {
    left: clamp(((rect.x - rect.w / 2 - window.x0) / window.w) * 100, 0, 100),
    top: clamp(((rect.y - rect.h / 2 - window.y0) / window.h) * 100, 0, 100),
    width: clamp((rect.w / window.w) * 100, 0, 100),
    height: clamp((rect.h / window.h) * 100, 0, 100),
  };
}

export function rectInFrame(rect: AoiRect): AoiMarker {
  const left = clamp(rect.x - rect.w / 2, 0, 100);
  const top = clamp(rect.y - rect.h / 2, 0, 100);
  const right = clamp(rect.x + rect.w / 2, 0, 100);
  const bottom = clamp(rect.y + rect.h / 2, 0, 100);
  return { left, top, width: right - left, height: bottom - top };
}

export function aoiMarkerInFrame(aoi: Aoi): AoiMarker {
  const rect = aoiRect(aoi);
  if (rect) return rectInFrame(rect);
  const size = 8;
  return {
    left: clamp(aoi.x - size / 2, 0, 100 - size),
    top: clamp(aoi.y - size / 2, 0, 100 - size),
    width: size,
    height: size,
  };
}

export function windowVideoStyle(window: AoiWindow): {
  transform: string;
  transformOrigin: string;
} {
  const x = -(window.x0 / window.w) * 100;
  const y = -(window.y0 / window.h) * 100;
  return {
    transform: `translate3d(${x}%, ${y}%, 0) scale(${100 / window.w}, ${100 / window.h})`,
    transformOrigin: "top left",
  };
}
