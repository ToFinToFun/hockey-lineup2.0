/**
 * Min profil: den inloggade medlemmens egen spelarprofil (statistik och form).
 * Medlemmen ser varken listan över spelare eller kan redigera – bara sig själv.
 */
import { Link } from "wouter";
import { ArrowLeft, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PlayerProfileView } from "./PlayerProfile";

export default function MyProfile() {
  const mine = trpc.cards.mine.useQuery(undefined, { retry: false });
  const p = mine.data?.player;
  return (
    <div className="min-h-[100dvh] bg-[#0a0a0a] text-white">
      <header className="sticky top-0 z-20 bg-[#0a0a0a]/95 backdrop-blur border-b border-white/5 px-4 py-3 flex items-center gap-3">
        <Link href="/" className="text-white/60 hover:text-white"><ArrowLeft size={20} /></Link>
        <h1 className="text-lg font-bold flex-1" style={{ fontFamily: "'Oswald', sans-serif" }}><Link href="/">Min profil</Link></h1>
      </header>
      <main className="max-w-3xl mx-auto p-4">
        {mine.isLoading ? (
          <Loader2 className="animate-spin text-white/40" />
        ) : p ? (
          <PlayerProfileView player={{ id: p.id, name: p.name, number: p.number ?? "", position: p.position ?? "", teamColor: p.teamColor }} all={[]} />
        ) : (
          <p className="text-sm text-white/60">Du är inte kopplad till en spelare än. Kontakta styrelsen.</p>
        )}
      </main>
    </div>
  );
}
