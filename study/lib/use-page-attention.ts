"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import {
  createPageAttentionTracker,
  type PageAttentionSnapshot,
  type PageAttentionTracker,
} from "@/lib/page-attention";

export interface PageAttentionChange extends PageAttentionSnapshot {
  active: boolean;
}

export function usePageAttention(
  scopeKey: string,
  onChange: (change: PageAttentionChange) => void,
) {
  const trackerRef = useRef<PageAttentionTracker | null>(null);
  const reportChange = useEffectEvent(onChange);

  useEffect(() => {
    const isFocused = () =>
      document.visibilityState === "visible" && document.hasFocus();
    const initiallyFocused = isFocused();
    const tracker = createPageAttentionTracker(
      () => performance.now(),
      initiallyFocused,
    );
    trackerRef.current = tracker;

    const captureState = (active: boolean) => {
      const snapshot = tracker.update(active);
      if (snapshot) reportChange({ active, ...snapshot });
    };
    const syncFocus = () => captureState(isFocused());
    const onPageHide = () => captureState(false);
    reportChange({ active: initiallyFocused, ...tracker.snapshot() });

    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", syncFocus);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", syncFocus);
    return () => {
      window.removeEventListener("focus", syncFocus);
      window.removeEventListener("blur", syncFocus);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", syncFocus);
      if (trackerRef.current === tracker) trackerRef.current = null;
    };
  }, [scopeKey]);

  return trackerRef;
}
