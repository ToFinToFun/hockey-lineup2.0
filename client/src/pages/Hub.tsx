/**
 * Hub – Landing page for app.stalstadens.se
 * Hockey-themed dark design with team logos and app cards
 * Links to Score Tracker (/score) and Lineup (/lineup)
 */

import { useEffect, useState } from "react";
import { renderSavedCard } from "@/lib/savedCardImage";
import { teamName, teamSingular, teamGenitive, defaultTeamNames } from "@shared/teams";
import { teamLogo, club, clubHeading } from "@shared/club";
import { Link } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { AccessPanel } from "@/components/auth/AccessPanel";
import { AppVersion } from "@/components/AppVersion";
import { BarChart3, Users, ChevronRight, Trophy, ClipboardList, Timer, TrendingUp, Sparkles, History, Settings as SettingsIcon, Image as ImageIcon, Radio, CalendarDays, UserRound, ListChecks, ExternalLink } from "lucide-react";

// Keep the hub artwork on the same origin as the application. The old external
// CDN links can expire or reject requests in production, while Vite serves
// everything in client/public from the site root.
const BG_URL = "/images/background.jpg";

/**
 * Medlemmens hockeykort som ikon för Mina sidor. Bara medlemmen ser den, så det
 * egna kortet visas precis som det sparades (eget namn, egen färg). Utan eget
 * kort: klubbens bild (standardkortet); utan bild: den vanliga ikonen.
 */
function MemberCardIcon({ playerId }: { playerId: string | null }) {
  const [failed, setFailed] = useState(false);
  const mine = trpc.cards.mine.useQuery(undefined, { enabled: !!playerId, staleTime: 60_000, retry: false });
  const card = mine.data?.card ?? null;
  const [own, setOwn] = useState<string | null>(null);
  useEffect(() => {
    if (!card) { setOwn(null); return; }
    let cancelled = false;
    renderSavedCard(card, { scale: 0.2 }).then((c) => { if (!cancelled) setOwn(c.toDataURL("image/png")); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [card?.playerId, card ? new Date(card.updatedAt).getTime() : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  if (own) return <img src={own} alt="" className="flex-shrink-0 h-14 sm:h-16 w-auto rounded-[4px] shadow-md" />;
  if (!playerId || failed || mine.isLoading || card) {
    return (
      <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-emerald-400/10 border border-emerald-400/20 flex items-center justify-center">
        <UserRound size={24} className="text-emerald-300" />
      </div>
    );
  }
  return (
    <img
      src={`/api/players/${encodeURIComponent(playerId)}/photo`}
      alt=""
      onError={() => setFailed(true)}
      className="flex-shrink-0 h-14 sm:h-16 w-auto rounded-[4px] shadow-md"
    />
  );
}

export default function Hub() {
  const { isAdmin, canEditLineup, hasModule } = useAuth();
  const liveQ = trpc.live.isLive.useQuery(undefined, { refetchInterval: 30_000, retry: false });
  // Mustaschkampen: för alla under november (+5 dagar), styrelsen hela året
  const campaignQ = trpc.campaign.visible.useQuery(undefined, { staleTime: 5 * 60_000, retry: false });
  const campaign = campaignQ.data?.visible ? campaignQ.data : null;
  const pollsQ = trpc.polls.summary.useQuery(undefined, { staleTime: 60_000, retry: false });
  const openPolls = pollsQ.data ?? [];
  const liveNow = !!liveQ.data?.live;
  const pending = trpc.score.match.pendingCount.useQuery(undefined, { enabled: hasModule("matches") });
  const pendingCount = pending.data?.count ?? 0;
  const member = trpc.member.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const { role, modules } = useAuth();
  // Live och Score Tracker kan kräva inloggning (Inställningar → Åtkomst)
  const pub = trpc.auth.publicAccess.useQuery(undefined, { staleTime: 60_000, retry: false });
  const open = (k: "live" | "score") => !pub.data || pub.data[k];
  const canLive = open("live") || !!member.data || !!role;
  const canScore = open("score") || !!member.data || isAdmin || canEditLineup || modules.includes("score");
  return (
    <div className="min-h-[100dvh] bg-[#0a0a0a] text-white relative overflow-hidden">
      {/* Background image with overlay */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-[0.07]"
        style={{ backgroundImage: `url(${BG_URL})` }}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[#0a0a0a]/80 via-transparent to-[#0a0a0a]" />

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center min-h-[100dvh] px-4 py-8 sm:py-12">
        {/* Header with logos */}
        <div className="flex items-center gap-4 sm:gap-6 mb-2">
          <img
            src={teamLogo("white")}
            alt={teamName("white")}
            className="w-14 h-14 sm:w-20 sm:h-20 object-contain drop-shadow-lg"
          />
          <div className="text-center">
            <h1
              className="text-2xl sm:text-4xl font-bold tracking-tight"
              style={{ fontFamily: "'Oswald', sans-serif" }}
            >
              {club().hubTitle.toUpperCase()}
            </h1>
            <p
              className="text-xs sm:text-sm tracking-[0.3em] text-white/50 uppercase"
              style={{ fontFamily: "'Oswald', sans-serif" }}
            >
              {club().hubSubtitle}
            </p>
          </div>
          <img
            src={teamLogo("green")}
            alt={teamName("green")}
            className="w-14 h-14 sm:w-20 sm:h-20 object-contain drop-shadow-lg"
          />
        </div>

        {/* Divider */}
        <div className="w-24 h-[2px] bg-gradient-to-r from-transparent via-[#0a7ea4] to-transparent my-6 sm:my-8" />

        {/* App cards */}
        <div className="w-full max-w-md space-y-4">
          {/* Medlemmen: mina aktiviteter, eller logga in */}
          {member.data ? (
            <Link href="/mina">
              <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-emerald-500/40 hover:border-emerald-400/70 transition-all duration-300 cursor-pointer">
                <div className="p-5 sm:p-6 flex items-center gap-4">
                  {/* Ikonen är medlemmens hockeykort (standardkortet om inget eget finns) */}
                  <MemberCardIcon playerId={member.data.playerId} />
                  <div className="flex-1 min-w-0">
                    <h2 className="text-lg sm:text-xl font-bold tracking-tight">Mina sidor</h2>
                    <p className="text-white/40 text-xs sm:text-sm mt-0.5">Aktiviteter, meddelanden och chatt</p>
                  </div>
                  <ChevronRight size={20} className="text-white/20 group-hover:text-emerald-300 transition-colors flex-shrink-0" />
                </div>
              </div>
            </Link>
          ) : member.isFetched ? (
            <Link href="/logga-in">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] hover:border-emerald-400/50 px-5 py-3 flex items-center gap-3 cursor-pointer">
                <UserRound size={18} className="text-emerald-300" />
                <span className="flex-1 text-sm">Logga in</span>
                <ChevronRight size={18} className="text-white/30" />
              </div>
            </Link>
          ) : null}
          {/* Live – högst upp (för alla, eller bara inloggade) */}
          {canLive && (
          <Link href="/live">
            <div className={`group relative overflow-hidden rounded-2xl border transition-all duration-300 cursor-pointer ${liveNow ? "bg-gradient-to-br from-[#2a0f14] to-[#140a0c] border-red-500/50 hover:border-red-400" : "bg-gradient-to-br from-[#1a1a1a] to-[#111] border-[#2a2a2a] hover:border-red-500/60"}`}>
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-red-500/10 border border-red-500/25 flex items-center justify-center">
                  <Radio size={24} className="text-red-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
                    Live
                    {liveNow && <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider bg-red-600 text-white rounded-full px-2 py-0.5"><span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />PÅGÅR</span>}
                  </h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">{liveNow ? "Följ matchen – mål, poäng och Läktaren" : "Nästa match, uppställningar och live under matchen"}</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-red-400 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Score Tracker Card */}
          {canScore && (
          <Link href="/score">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-[#0a7ea4]/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-[#0a7ea4] to-[#0a7ea4]/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[#0a7ea4]/10 border border-[#0a7ea4]/20 flex items-center justify-center">
                  <Trophy size={24} className="text-[#0a7ea4]" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Score Tracker</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    Poängräkning och matchregistrering
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Trophy size={10} /> Poäng
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Users size={10} /> Uppställning
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-[#0a7ea4] transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {/* Lineup Card */}
          {canEditLineup && (
          <Link href="/lineup">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-emerald-500/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-emerald-500 to-emerald-500/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                  <ClipboardList size={24} className="text-emerald-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Lineup</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    Laguppställning och spelarhantering
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Users size={10} /> Drag &amp; drop
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <ClipboardList size={10} /> Laget.se
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-emerald-500 transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {/* Match History Card */}
          {hasModule("matches") && (
          <Link href="/history">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-orange-500/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-orange-500 to-orange-500/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center">
                  <History size={24} className="text-orange-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
                    Matchhistorik
                    {pendingCount > 0 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                        {pendingCount} att granska
                      </span>
                    )}
                  </h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    Alla matcher, resultat och matchrapporter
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <History size={10} /> Historik
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Trophy size={10} /> Rapporter
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-orange-500 transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {/* Matchrapport för senaste matchen (delad länk utan Matchhistorik) */}
          {hasModule("report") && !hasModule("matches") && (
          <Link href="/rapport">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-amber-400/60 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-amber-400/10 border border-amber-400/20 flex items-center justify-center">
                  <ImageIcon size={24} className="text-amber-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Matchrapport</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">Rapport och Instagram-bilder för senaste matchen</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-amber-300 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Stats Card */}
          {hasModule("stats") && (
          <Link href="/stats">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-amber-500/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-amber-500 to-amber-500/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center">
                  <TrendingUp size={24} className="text-amber-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Statistik</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    Poängligan, utmärkelser och spelarstatistik
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Trophy size={10} /> Utmärkelser
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <BarChart3 size={10} /> Poängligan
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-amber-500 transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {(hasModule("players") || !!member.data?.playerId) && (
          <Link href="/players">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-sky-500/60 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center">
                  <Users size={24} className="text-sky-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">{hasModule("players") ? "Spelare" : "Min profil"}</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">{hasModule("players") ? "Spelarregister: namn, nummer, position, lag och medlemskap" : "Din statistik och form"}</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-sky-400 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Aktiviteter */}
          {hasModule("activities") && (
          <Link href="/aktiviteter">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-emerald-400/60 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-emerald-400/10 border border-emerald-400/20 flex items-center justify-center">
                  <CalendarDays size={24} className="text-emerald-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Aktiviteter</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">Träningar, matcher och möten – kallelse och anmälan</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-emerald-300 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Hockey Cards */}
          {(hasModule("cards") || !!member.data?.playerId) && (
          <Link href="/cards">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-purple-500/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-purple-500 to-purple-500/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center">
                  <Sparkles size={24} className="text-purple-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Hockeykort</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    {hasModule("cards") ? "Foto + statistik som samlarkort i klubbens stilar" : "Skapa ditt eget kort med foto och statistik"}
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Sparkles size={10} /> Holografisk
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <BarChart3 size={10} /> Statistik
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-purple-500 transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {/* Media */}
          {hasModule("media") && (
          <Link href="/media">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-fuchsia-400/60 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-fuchsia-400/10 border border-fuchsia-400/20 flex items-center justify-center">
                  <ImageIcon size={24} className="text-fuchsia-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Media</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">Instagram-bilder: lagets uppställning, nyheter och teman</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-fuchsia-300 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* IceTime Card */}
          {isAdmin && (
          <Link href="/icetime">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-sky-400/60 transition-all duration-300 cursor-pointer">
              {/* Accent line */}
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-sky-400 to-sky-400/30 opacity-0 group-hover:opacity-100 transition-opacity" />

              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-sky-400/10 border border-sky-400/20 flex items-center justify-center">
                  <Timer size={24} className="text-sky-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">IceTime</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">
                    Speltidskalkylator och positionsfördelning
                  </p>
                  <div className="flex items-center gap-3 mt-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <Timer size={10} /> Kalkylator
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-white/30 bg-white/5 px-2 py-0.5 rounded-full">
                      <BarChart3 size={10} /> Översikt
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={20}
                  className="text-white/20 group-hover:text-sky-400 transition-colors flex-shrink-0"
                />
              </div>
            </div>
          </Link>
          )}

          {/* Mustaschkampen – medlemmarna laddar upp egna bilder (november) */}
          {campaign && (
          <Link href="/mustaschkampen">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] transition-all duration-300 cursor-pointer" style={{ borderColor: campaign.open ? `${campaign.accent}66` : undefined }}>
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 flex items-center justify-center">
                  {campaign.logo ? <img src={campaign.logo} alt="" className="max-w-full max-h-full" /> : <Sparkles size={24} style={{ color: campaign.accent ?? undefined }} />}
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">{campaign.name}</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">{campaign.open ? "Ladda upp en bild på din mustasch" : "Stängd för andra – öppen i november"}</p>
                </div>
                <ChevronRight size={20} className="text-white/20 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Omröstningar – syns när något är öppet (admin ser alltid rutan för att kunna skapa) */}
          {(openPolls.length > 0 || isAdmin) && (
          <Link href="/omrostningar">
            <div className={`group relative overflow-hidden rounded-2xl border transition-all duration-300 cursor-pointer ${openPolls.length ? "bg-gradient-to-br from-[#2a2208] to-[#121008] border-amber-400/45 hover:border-amber-300" : "bg-gradient-to-br from-[#1a1a1a] to-[#111] border-[#2a2a2a] hover:border-amber-400/50"}`}>
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
                  <ListChecks size={24} className="text-amber-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
                    Omröstningar
                    {openPolls.length > 0 && <span className="text-[11px] font-bold bg-amber-400 text-black rounded-full px-2 py-0.5">{openPolls.length}</span>}
                  </h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5 truncate">{openPolls.length ? openPolls.map((p) => p.title).join(" · ") : "Inget öppet just nu – skapa en ny"}</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-amber-300 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Inställningar */}
          {isAdmin && (
          <Link href="/installningar">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-slate-400/60 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-slate-400/10 border border-slate-400/20 flex items-center justify-center">
                  <SettingsIcon size={24} className="text-slate-300" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Inställningar</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5">PIR, sponsorer, perioder, laget.se och om appen</p>
                </div>
                <ChevronRight size={20} className="text-white/20 group-hover:text-slate-300 transition-colors flex-shrink-0" />
              </div>
            </div>
          </Link>
          )}

          {/* Föreningens webbplats – sist, för alla */}
          {club().siteUrl && (
          <a href={club().siteUrl} target="_blank" rel="noopener" className="block">
            <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1a1a1a] to-[#111] border border-[#2a2a2a] hover:border-white/30 transition-all duration-300 cursor-pointer">
              <div className="p-5 sm:p-6 flex items-center gap-4">
                {/* Liten webbläsare med sajtens utseende: mörkblå sida med klubbens logga */}
                <div className="flex-shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border border-white/20 bg-[#0b1324] flex flex-col">
                  <div className="h-2.5 sm:h-3 bg-[#1a2333] flex items-center gap-[3px] px-1.5 flex-shrink-0">
                    <span className="w-1 h-1 rounded-full bg-white/40" />
                    <span className="w-1 h-1 rounded-full bg-white/40" />
                    <span className="w-1 h-1 rounded-full bg-[#2e8b3e]" />
                  </div>
                  <div className="flex-1 flex items-center justify-center p-1">
                    <img src={club().logo} alt="" className="max-w-full max-h-full object-contain" />
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">Webbplatsen</h2>
                  <p className="text-white/40 text-xs sm:text-sm mt-0.5 truncate">{club().siteUrl.replace(/^https?:\/\//, "")}</p>
                </div>
                <ExternalLink size={18} className="text-white/20 group-hover:text-white/70 transition-colors flex-shrink-0" />
              </div>
            </div>
          </a>
          )}

        </div>

        <AccessPanel />

        {/* Footer */}
        <div className="mt-auto pt-8 text-center">
          <p className="text-white/15 text-[10px] tracking-wider uppercase">
            Stålstadens Sportförening &middot; A-lag Herrar
          </p>
          <AppVersion className="mt-1" />
        </div>
      </div>
    </div>
  );
}
