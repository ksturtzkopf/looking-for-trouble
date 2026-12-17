"use client";


import { useEffect, useState } from "react";
import { useIsMobile } from "@/lib/use-is-mobile";

export interface OvertakeDetail {
  passedPlayer: string;
  newRank: number;
  yourXp: number;
  yourName: string;
  nextPlayer: string | null;
  nextGapXp: number | null;
}

export const OVERTAKE_EVENT = "sf-overtake";

export function dispatchOvertake(detail: OvertakeDetail) {
  window.dispatchEvent(new CustomEvent<OvertakeDetail>(OVERTAKE_EVENT, { detail }));
}

const ENTER_MS = 300;
const SWAP_AT_MS = 900;
const LEAVE_AT_MS = 2900;
const GONE_AT_MS = 3250;

function Row({
  rank,
  name,
  xp,
  you,
  highlighted,
  swapped,
  slotOffset,
}: {
  rank: number;
  name: string;
  xp: number | null;
  you: boolean;
  highlighted: boolean;
  swapped: boolean;
  slotOffset: number;
}) {
  return (
    <div
      className="absolute left-0 w-full transition-transform duration-500 ease-sf"
      style={{
        top: 0,
        transform: `translateY(${slotOffset}px) scale(${
          swapped ? (highlighted ? 1.03 : 0.98) : 1
        })`,
        zIndex: you ? 10 : 1,
      }}
    >
      <div
        className={`flex h-10 items-center gap-2 px-[11px] ${
          highlighted
            ? "border-[2.5px] border-sf-ink bg-sf-yellow shadow-[3px_3px_0_var(--sf-ink)]"
            : "border-2 border-sf-ink bg-sf-cream"
        }`}
      >
        <span
          className={`w-[26px] font-mono text-xs font-extrabold ${
            highlighted ? "text-sf-ink" : "text-sf-ink-soft"
          }`}
        >
          #{rank}
        </span>
        <span
          aria-hidden
          className="size-[18px] flex-none border-2 border-sf-ink"
          style={{
            background: you
              ? "linear-gradient(135deg, var(--sf-yellow), var(--sf-fake))"
              : "linear-gradient(135deg, var(--sf-lilac), var(--sf-aqua))",
          }}
        />
        <span
          className={`min-w-0 flex-1 truncate font-mono text-xs ${
            highlighted ? "font-extrabold text-sf-ink" : "font-bold text-sf-ink-soft"
          }`}
        >
          {name}{" "}
          {you && (
            <span className="border-2 border-sf-ink bg-sf-cream px-[3px] font-mono text-[8px] font-extrabold text-sf-ink">
              YOU
            </span>
          )}
        </span>
        {xp !== null && (
          <span
            className={`font-mono text-xs ${
              highlighted ? "font-extrabold text-sf-ink" : "font-bold text-sf-ink-soft"
            }`}
          >
            {xp.toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}

export function OvertakeToast() {
  const isMobile = useIsMobile();
  const [overtake, setOvertake] = useState<OvertakeDetail | null>(null);
  const [entered, setEntered] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const onOvertake = (event: Event) => {
      const { detail } = event as CustomEvent<OvertakeDetail>;
      timers.forEach(clearTimeout);
      setOvertake(detail);
      setEntered(false);
      setSwapped(false);
      setLeaving(false);
      timers = [
        setTimeout(() => setEntered(true), 30),
        setTimeout(() => setSwapped(true), SWAP_AT_MS),
        setTimeout(() => setLeaving(true), LEAVE_AT_MS),
        setTimeout(() => setOvertake(null), GONE_AT_MS),
      ];
    };
    window.addEventListener(OVERTAKE_EVENT, onOvertake);
    return () => {
      window.removeEventListener(OVERTAKE_EVENT, onOvertake);
      timers.forEach(clearTimeout);
    };
  }, []);

  if (!overtake) return null;

  const visible = entered && !leaving;
  const offscreen = isMobile
    ? "translateY(calc(-100% - 120px))"
    : "translateX(calc(100% + 48px))";
  const yourSlot = swapped ? 0 : 48;
  const rivalSlot = swapped ? 48 : 0;

  return (
    <>
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-0 z-40 bg-sf-ink transition-opacity duration-300 ${
          visible ? "opacity-15" : "opacity-0"
        }`}
      />
      <div
        className={`fixed z-50 rounded-[10px] border-[2.5px] border-sf-ink bg-sf-cream p-[15px] pt-3.5 shadow-[6px_6px_0_var(--sf-ink)] ${
          isMobile
            ? "left-4 right-4 top-[calc(env(safe-area-inset-top)_+_60px)]"
            : "right-6 top-[66px] w-[330px]"
        }`}
        style={{
          transform: visible ? "none" : offscreen,
          transition: `transform ${ENTER_MS}ms var(--sf-ease)`,
        }}
      >
        <div className="mb-1 flex items-center justify-between">
          <div className="flex items-center gap-[9px]">
            <span
              className={`flex size-[26px] items-center justify-center border-2 border-sf-ink font-mono text-[13px] font-extrabold ${
                swapped ? "bg-sf-real text-sf-cream" : "bg-sf-yellow text-sf-ink"
              }`}
            >
              ▲
            </span>
            <span className="text-sm font-extrabold uppercase tracking-[.02em] text-sf-ink">
              {swapped ? `Rank #${overtake.newRank}` : "Moving up!"}
            </span>
          </div>
          {swapped && (
            <span className="-rotate-[4deg] border-2 border-sf-ink bg-sf-yellow px-2 py-0.5 font-mono text-[11px] font-extrabold text-sf-ink shadow-[2px_2px_0_var(--sf-ink)]">
              PASSED!
            </span>
          )}
        </div>
        <div className="mb-[13px] text-xs font-medium leading-snug text-sf-ink-soft">
          {swapped ? (
            overtake.nextPlayer && overtake.nextGapXp !== null ? (
              <>
                Next up:{" "}
                <b className="font-mono text-sf-ink">{overtake.nextPlayer}</b>,{" "}
                {overtake.nextGapXp.toLocaleString()} XP ahead.
              </>
            ) : (
              <>You&apos;re at the top of the board.</>
            )
          ) : (
            <>
              That verdict puts you past{" "}
              <b className="font-mono text-sf-ink">{overtake.passedPlayer}</b>.
            </>
          )}
        </div>
        <div className="relative h-[88px]">
          <Row
            rank={swapped ? overtake.newRank + 1 : overtake.newRank}
            name={overtake.passedPlayer}
            xp={null}
            you={false}
            highlighted={false}
            swapped={swapped}
            slotOffset={rivalSlot}
          />
          <Row
            rank={swapped ? overtake.newRank : overtake.newRank + 1}
            name={overtake.yourName}
            xp={overtake.yourXp}
            you
            highlighted
            swapped={swapped}
            slotOffset={yourSlot}
          />
        </div>
      </div>
    </>
  );
}
