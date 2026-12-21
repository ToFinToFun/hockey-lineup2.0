import { useEffect, useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import type { Player } from "@/lib/players";
import { trpc } from "@/lib/trpc";
import { isTeamAWhite } from "@shared/teams";

/** Vad procenten betyder i ord. 63 % är en liten fördel, inte "63 % bättre". */
export function predictionText(a: number, teamAName: string, teamBName: string): string {
  const top = Math.max(a, 100 - a);
  if (top < 55) return "Jämnt";
  const level = top < 65 ? "Liten fördel" : top < 75 ? "Fördel" : "Stor fördel";
  return `${level} ${a > 50 ? teamAName : teamBName}`;
}

/** Experimentell vinstchans per lag (styrelsen). Räknas på servern: server/matchModel.ts. */
export function MatchPredictionBar({ lineup, teamAName, teamBName, dark }: {
  lineup: Record<string, Player>;
  teamAName: string;
  teamBName: string;
  dark: boolean;
}) {
  const input = useMemo(() => ({
    teamAName,
    slots: Object.fromEntries(Object.entries(lineup).filter(([, p]) => p?.id).map(([slot, p]) => [slot, p.id])),
  }), [lineup, teamAName]);
  // Vänta tills man flyttat klart innan servern räknar
  const [settled, setSettled] = useState(input);
  useEffect(() => {
    const t = setTimeout(() => setSettled(input), 400);
    return () => clearTimeout(t);
  }, [input]);
  const { data: p } = trpc.pir.predictMatch.useQuery(settled, { placeholderData: keepPreviousData, staleTime: 60_000 });
  if (!p) return null;
  const white = Math.round(p.whiteWin * 100);
  const a = isTeamAWhite(teamAName) ? white : 100 - white;
  const b = 100 - a;
  const conf = Math.round(p.coverage * 100);
  return (
    <div className={`mx-auto w-full max-w-3xl px-3 py-2 ${dark ? "text-white/70" : "text-gray-700"}`}>
      <div className="flex items-baseline justify-between mb-1">
        <span className={`text-[10px] ${dark ? "text-white/45" : "text-gray-500"}`}>{a}%</span>
        <span className="text-xs font-semibold">{predictionText(a, teamAName, teamBName)}</span>
        <span className={`text-[10px] ${dark ? "text-white/45" : "text-gray-500"}`}>{b}%</span>
      </div>
      <div className={`h-1.5 rounded-full overflow-hidden flex ${dark ? "bg-white/10" : "bg-gray-200"}`}>
        <div className="bg-white/80" style={{ width: `${a}%` }} />
        <div className="bg-emerald-500" style={{ width: `${b}%` }} />
      </div>
      <p className={`text-[9px] mt-1 text-center ${dark ? "text-white/30" : "text-gray-400"}`}>
        {conf}% av spelarna har tillräckligt med matchdata{conf < 50 ? " – osäker prognos" : ""}
      </p>
    </div>
  );
}
