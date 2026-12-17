"use client";

import { useSyncExternalStore } from "react";

const MOBILE_QUERY = "(max-width: 767px)";

let mobileQuery: MediaQueryList | null = null;

function getMobileQuery(): MediaQueryList {
  mobileQuery ??= window.matchMedia(MOBILE_QUERY);
  return mobileQuery;
}

function subscribe(onChange: () => void): () => void {
  const query = getMobileQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getMobileQuery().matches,
    () => false,
  );
}
