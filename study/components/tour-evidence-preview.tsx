import { HintRevealCard } from "./hint-reveal-card";
import type { TimedHintRevealState } from "@/lib/timed-hint-reveal";

const MOCK_EXHIBITS = [
  { letter: "A", left: "18%", top: "24%", width: "34%", height: "40%" },
  { letter: "B", left: "48%", top: "38%", width: "30%", height: "32%" },
  { letter: "C", left: "27%", top: "52%", width: "42%", height: "25%" },
] as const;

function MockExhibit({
  exhibit,
  mobile,
}: {
  exhibit: (typeof MOCK_EXHIBITS)[number];
  mobile: boolean;
}) {
  return (
    <div
      className={`relative flex-none overflow-hidden rounded-[7px] border-2 border-sf-ink bg-sf-video shadow-[3px_3px_0_var(--sf-ink)] ${
        mobile ? "h-full min-w-[76px]" : "w-full"
      }`}
      style={{
        aspectRatio: "4 / 3",
        background:
          "linear-gradient(145deg, var(--sf-video), var(--sf-ink-soft))",
      }}
    >
      <span
        className="absolute inset-x-[8%] bottom-[14%] h-[16%] border-y-2 border-sf-cream/50"
        aria-hidden
      />
      <span
        className="absolute border-2 border-sf-yellow shadow-[0_0_0_1px_var(--sf-ink)]"
        style={{
          left: exhibit.left,
          top: exhibit.top,
          width: exhibit.width,
          height: exhibit.height,
        }}
        aria-hidden
      />
      <span className="absolute left-[6px] top-[5px] border-[1.5px] border-sf-ink bg-sf-yellow px-[5px] font-mono text-[10px] font-extrabold text-sf-ink">
        {exhibit.letter}
      </span>
    </div>
  );
}

export function TourEvidencePreview({
  variant,
}: {
  variant: "desktop" | "mobile";
}) {
  const mobile = variant === "mobile";

  if (mobile) {
    return (
      <div
        data-tour-target="evidence"
        data-tour-evidence-preview
        aria-hidden
        className="flex flex-col gap-2.5 p-3.5 pt-2.5"
      >
        <span className="self-start border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
          DEMO EVIDENCE · TAP = 0.5×
        </span>
        <div className="flex h-[88px] gap-2 overflow-hidden">
          {MOCK_EXHIBITS.map((exhibit) => (
            <MockExhibit key={exhibit.letter} exhibit={exhibit} mobile />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      data-tour-target="evidence"
      data-tour-evidence-preview
      aria-hidden
      className="flex flex-col gap-[11px]"
    >
      <div
        className="relative aspect-[4/3] overflow-hidden rounded-[8px] border-[2.5px] border-sf-ink bg-sf-video shadow-[4px_4px_0_var(--sf-ink)]"
        style={{
          background:
            "linear-gradient(145deg, var(--sf-video), var(--sf-ink-soft))",
        }}
      >
        <span className="absolute left-2.5 top-2.5 border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
          DEMO · FULL FRAME
        </span>
        <span className="absolute inset-x-[12%] bottom-[18%] h-[18%] border-y-2 border-sf-cream/50" />
      </div>
      <span className="self-start border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
        EVIDENCE · CLICK = 0.5×
      </span>
      <div className="grid grid-cols-2 gap-2.5">
        {MOCK_EXHIBITS.slice(0, 2).map((exhibit) => (
          <MockExhibit key={exhibit.letter} exhibit={exhibit} mobile={false} />
        ))}
      </div>
      <span className="text-xs font-medium leading-[1.45] text-sf-ink-faint">
        Cases with flagged regions show clickable exhibits here.
      </span>
    </div>
  );
}

export function TourHintPreview({
  open,
  onToggle,
  countdown = null,
}: {
  open: boolean;
  onToggle: () => void;
  countdown?: TimedHintRevealState | null;
}) {
  return (
    <div data-tour-hint-preview>
      <HintRevealCard
        open={open}
        onToggle={onToggle}
        variant="tour"
        countdown={countdown}
      >
        <div className="flex flex-col gap-2.5">
          <span className="self-start border-2 border-sf-ink bg-sf-yellow px-[7px] py-0.5 font-mono text-[11px] font-extrabold tracking-[.08em] text-sf-ink">
            DEMO HINT
          </span>
          <div className="grid grid-cols-3 gap-2">
            {MOCK_EXHIBITS.map((exhibit) => (
              <MockExhibit
                key={exhibit.letter}
                exhibit={exhibit}
                mobile={false}
              />
            ))}
          </div>
          <span className="text-xs font-medium leading-[1.45] text-sf-ink-faint">
            A hint can show up to three flagged regions from the video.
          </span>
        </div>
      </HintRevealCard>
    </div>
  );
}
