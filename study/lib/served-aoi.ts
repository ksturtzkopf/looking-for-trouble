import type { Aoi } from "./study";

export function servedAoi(aoi: Aoi): Aoi {
  const served: Aoi = { label: aoi.label, x: aoi.x, y: aoi.y };
  if (typeof aoi.id === "string") served.id = aoi.id;
  if (typeof aoi.w === "number" && typeof aoi.h === "number") {
    served.w = aoi.w;
    served.h = aoi.h;
  }
  if (typeof aoi.t0_ms === "number" && typeof aoi.t1_ms === "number") {
    served.t0_ms = aoi.t0_ms;
    served.t1_ms = aoi.t1_ms;
  }
  return served;
}
