/**
 * Födelsedagar för 🎂 i Lineup och Live. Sajten (medlemsregistret) skickar spelar-id → "MM-DD"
 * för kopplade spelare som inte valt bort det – aldrig personnummer eller år. Sparas i app_config.
 * Appen svarar bara på vilka som fyller år ett visst datum nära i tiden (inte hela listan).
 */
import { getConfigValue, setConfigValue } from "./scoreDb";
import { addDays, stockholmParts } from "../shared/activities";

const KEY = "player_birthdays";
const MD = /^\d{2}-\d{2}$/;

export async function saveBirthdays(map: Record<string, string>) {
  const clean = Object.fromEntries(Object.entries(map).filter(([id, md]) => id.length <= 64 && MD.test(md)));
  await setConfigValue(KEY, JSON.stringify(clean));
}

async function readBirthdays(): Promise<Record<string, string>> {
  try {
    const raw = await getConfigValue(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Spelare som fyller år på dagen "ÅÅÅÅ-MM-DD". Bara datum högst 31 dagar från i dag. */
export async function birthdayIdsOn(date: string, now = new Date()): Promise<string[]> {
  const today = stockholmParts(now).date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < addDays(today, -31) || date > addDays(today, 31)) return [];
  const md = date.slice(5);
  // 29 februari firas 28 februari de år som inte är skottår
  const leapFallback = md === "02-28" && !isLeap(Number(date.slice(0, 4)));
  return Object.entries(await readBirthdays())
    .filter(([, b]) => b === md || (leapFallback && b === "02-29"))
    .map(([id]) => id);
}

function isLeap(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}
