export interface PageAttentionSnapshot {
  focus_count: number;
  focused_time_ms: number;
}

export interface PageAttentionTracker {
  update(active: boolean): PageAttentionSnapshot | null;
  snapshot(): PageAttentionSnapshot;
  reset(): PageAttentionSnapshot;
}

export function createPageAttentionTracker(
  now: () => number,
  initiallyActive: boolean,
): PageAttentionTracker {
  let active = initiallyActive;
  let focusCount = initiallyActive ? 1 : 0;
  let focusedTimeMs = 0;
  let focusedAt = initiallyActive ? now() : null;

  const snapshot = (): PageAttentionSnapshot => {
    const inProgress =
      active && focusedAt !== null ? Math.max(0, now() - focusedAt) : 0;
    return {
      focus_count: focusCount,
      focused_time_ms: Math.round(focusedTimeMs + inProgress),
    };
  };

  return {
    update(nextActive) {
      if (nextActive === active) return null;
      const changedAt = now();
      if (active && focusedAt !== null) {
        focusedTimeMs += Math.max(0, changedAt - focusedAt);
      }
      active = nextActive;
      focusedAt = nextActive ? changedAt : null;
      if (nextActive) focusCount += 1;
      return snapshot();
    },
    snapshot,
    reset() {
      focusCount = active ? 1 : 0;
      focusedTimeMs = 0;
      focusedAt = active ? now() : null;
      return snapshot();
    },
  };
}
