/**
 * Perioderna i Statistik och spelarprofilen: Säsong, Slutspel, Försäsong (datum
 * från Inställningar), Månad, Vecka och Totalt. Samma regler överallt.
 */
export type PeriodPreset = "preseason" | "season" | "playoff" | "year" | "month" | "week" | "all";

function getCalendarWeekRange(): { from: string; to: string } {
  const now = new Date();
  const day = now.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + mondayOffset);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: monday.toISOString().split("T")[0]!, to: sunday.toISOString().split("T")[0]! };
}

function getCalendarMonthRange(): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${lastDay}` };
}

function getCalendarYearRange(): { from: string; to: string } {
  const y = new Date().getFullYear();
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

export const PERIOD_OPTIONS: { key: PeriodPreset; label: string }[] = [
  { key: "season", label: "Säsong" },
  { key: "playoff", label: "Slutspel" },
  { key: "preseason", label: "Försäsong" },
  { key: "month", label: "Månad" },
  { key: "week", label: "Vecka" },
  { key: "all", label: "Totalt" },
];

type PeriodConfig = { seasonFrom: string; seasonTo: string; playoffFrom: string; playoffTo: string; preseasonFrom: string; preseasonTo: string };

/** Från–till för en period; tomt = alla matcher. */
export function periodRange(preset: PeriodPreset, config: PeriodConfig | undefined | null): { from?: string; to?: string } {
  if (preset === "all") return {};
  if (preset === "preseason" && config) return { from: config.preseasonFrom, to: config.preseasonTo };
  if (preset === "season" && config) return { from: config.seasonFrom, to: config.seasonTo };
  if (preset === "playoff" && config) return { from: config.playoffFrom, to: config.playoffTo };
  if (preset === "year") return getCalendarYearRange();
  if (preset === "month") return getCalendarMonthRange();
  if (preset === "week") return getCalendarWeekRange();
  return {};
}
