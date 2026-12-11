/** 🎂 vid namnet när träningen/matchen är på spelarens födelsedag (data från medlemsregistret). */
import { createContext, useContext, useMemo } from "react";
import { trpc } from "@/lib/trpc";

export function useBirthdayIds(date: string | null | undefined): Set<string> {
  const q = trpc.birthdays.on.useQuery({ date: date ?? "" }, { enabled: !!date && /^\d{4}-\d{2}-\d{2}$/.test(date), staleTime: 30 * 60_000, retry: false });
  return useMemo(() => new Set(q.data ?? []), [q.data]);
}

export const BirthdayContext = createContext<Set<string>>(new Set());
export const useHasBirthday = (playerId: string) => useContext(BirthdayContext).has(playerId);

export function Cake({ className = "" }: { className?: string }) {
  return (
    <span className={`shrink-0 ${className}`} role="img" aria-label="Fyller år i dag" title="Fyller år i dag">
      🎂
    </span>
  );
}
