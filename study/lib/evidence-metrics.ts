export interface EvidenceMetricsSnapshot {
  aoi_open_counts: number[];
  aoi_dwell_ms: number[];
  aoi_loop_counts: number[];
  last_opened_aoi_index: number | null;
}

export interface EvidenceMetrics {
  activeIndex(): number | null;
  open(index: number): void;
  close(index: number): number;
  loop(index: number): void;
  snapshot(): EvidenceMetricsSnapshot;
  reset(): void;
}

function emptyCounts(count: number): number[] {
  return Array.from({ length: count }, () => 0);
}

export function createEvidenceMetrics(
  count: number,
  now: () => number = Date.now,
): EvidenceMetrics {
  let openCounts = emptyCounts(count);
  let dwellMs = emptyCounts(count);
  let loopCounts = emptyCounts(count);
  let activeIndex: number | null = null;
  let openedAt: number | null = null;
  let lastOpenedIndex: number | null = null;

  const requireIndex = (index: number) => {
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error(`Evidence index ${index} is outside the served exhibit list.`);
    }
  };

  return {
    activeIndex() {
      return activeIndex;
    },
    open(index) {
      requireIndex(index);
      if (activeIndex !== null) {
        throw new Error("Close the active exhibit before opening another.");
      }
      activeIndex = index;
      openedAt = now();
      lastOpenedIndex = index;
      openCounts[index] += 1;
    },
    close(index) {
      requireIndex(index);
      if (activeIndex !== index || openedAt === null) {
        throw new Error(`Exhibit ${index} is not active.`);
      }
      const elapsed = Math.max(0, Math.round(now() - openedAt));
      dwellMs[index] += elapsed;
      activeIndex = null;
      openedAt = null;
      return elapsed;
    },
    loop(index) {
      requireIndex(index);
      if (activeIndex !== index) {
        throw new Error(`Exhibit ${index} is not active.`);
      }
      loopCounts[index] += 1;
    },
    snapshot() {
      return {
        aoi_open_counts: [...openCounts],
        aoi_dwell_ms: [...dwellMs],
        aoi_loop_counts: [...loopCounts],
        last_opened_aoi_index: lastOpenedIndex,
      };
    },
    reset() {
      openCounts = emptyCounts(count);
      dwellMs = emptyCounts(count);
      loopCounts = emptyCounts(count);
      activeIndex = null;
      openedAt = null;
      lastOpenedIndex = null;
    },
  };
}
