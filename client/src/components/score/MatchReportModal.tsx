/**
 * Matchrapport för Instagram (ersätter den gamla exporten med A4).
 * Två bilder i 4:5 – resultatet och målen – plus en färdig bildtext.
 * Dela öppnar telefonens delningsmeny (Instagram m.fl.), annars laddas bilderna ned.
 */
import { useCampaignBadge } from "@/lib/campaignBadge";
import { isTeamAWhite, teamName } from "@shared/teams";
import { teamLogo, club, clubHeading } from "@shared/club";
import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { starCandidates, autoStars, weightedStars, starLine, starStat, starCounts, type StarCandidate } from "@/lib/starsOfGame";
import { X, Download, Copy, Share2, Loader2, Check, Star, RotateCcw, Plus, Scale } from "lucide-react";
import { toast } from "sonner";
import { useSponsors, logoForName, randomSponsorName } from "@/lib/sponsors";
import { goalsOldestFirst, winningGoalIndex } from "@shared/goalOrder";
import { renderResultImage, renderGoalsImage, type ReportData, type ReportGoal } from "@/lib/matchReportImages";
import { starCardSettings, renderStarPost } from "@/lib/starCards";
import { elapsedMinutes, isScheduledStart } from "@shared/matchTiming";
import type { CardSettings } from "@shared/cardRender";

interface RawGoal {
  team: "white" | "green";
  timestamp?: string;
  scorer?: string;
  assist?: string;
  other?: string;
  sponsor?: string;
}

export interface ReportMatch {
  id: number;
  name: string;
  teamWhiteScore: number;
  teamGreenScore: number;
  goalHistory: RawGoal[]; // nyast först, som Score Tracker sparar
  matchEndTime?: string | null;
  matchStartTime?: string | null;
  createdAt: string;
  lineup?: { teamAName?: string; teamBName?: string; lineup?: Record<string, { id?: string; name?: string; number?: string }> } | null;
  /** Plats från träningen (sparas när matchen avslutas i Score Tracker) */
  location?: string | null;
  /** Match mot ett annat lag (beta) */
  opponentId?: number | null;
  /** Sparade val: stjärnor (nycklar) och sponsor */
  report?: { stars?: string[]; sponsor?: string | null; showStats?: boolean[]; title?: string | null } | null;
}

const BACKGROUND = "/images/background.jpg";

function dateLine(iso: string | null | undefined) {
  const d = iso ? new Date(iso) : new Date();
  const wd = d.toLocaleDateString("sv-SE", { weekday: "long" });
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${d.getDate()}/${d.getMonth() + 1}`;
}

/** Bygger bildernas data ur en sparad match (exporteras för test). */
export function buildReportData(
  match: ReportMatch,
  stars: StarCandidate[],
  sponsor: { name: string; logo: string | null } | null,
  showStats: boolean[] = [true, true, true],
  title?: string,
  showLocation = true,
  /** Motståndaren i matcher mot andra lag */
  opponent?: { name: string; color: string; logoUrl: string | null } | null
): ReportData {
  const wrap = match.lineup ?? {};
  const aWhite = isTeamAWhite(wrap.teamAName);
  const cap = (s: string | undefined, fallback: string) => {
    const t = (s ?? "").trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : fallback;
  };
  const external = !!match.opponentId;
  // Mot motståndare: vårt lag (klubbens namn om det är det) mot lagets namn som det skrivs
  const ourName = (wrap.teamAName ?? "").trim().toUpperCase() === club().name.toUpperCase() ? club().name : cap(wrap.teamAName, club().name);
  const whiteName = external ? ourName : cap(aWhite ? wrap.teamAName : wrap.teamBName, teamName("white"));
  const greenName = external ? (opponent?.name ?? cap(wrap.teamBName, "Motståndare")) : cap(aWhite ? wrap.teamBName : wrap.teamAName, teamName("green"));

  // Tidsordning och matchvinnande mål: shared/goalOrder.ts
  const chrono = goalsOldestFirst<RawGoal>(match.goalHistory);
  const gwgIndex = winningGoalIndex(match.goalHistory, match.teamWhiteScore, match.teamGreenScore);
  // Äldre matcher fick starttiden från första målet – då vet vi inte riktig start (visa klockslag)
  const firstMinute = chrono.length ? elapsedMinutes(chrono[0].timestamp, match.matchStartTime ?? null) : null;
  const startKnown = isScheduledStart(match.matchStartTime) && firstMinute !== 0;
  const goals: ReportGoal[] = chrono.map((g, i) => ({
    gwg: i === gwgIndex,
    team: g.team,
    time: g.timestamp?.match(/\d{2}:\d{2}/)?.[0],
    minute: startKnown ? elapsedMinutes(g.timestamp, match.matchStartTime ?? null) : null,
    scorer: g.other === "Självmål" ? (g.scorer ? `${g.scorer} (självmål)` : "Självmål") : g.scorer,
    assist: g.assist,
    penalty: g.other === "Straff",
  }));

  return {
    title,
    whiteName, greenName,
    whiteScore: match.teamWhiteScore, greenScore: match.teamGreenScore,
    // Datum – och plats när den finns och ska visas, t.ex. "Tisdag 29/9 · Coop Arena C-Hallen"
    dateLine: [dateLine(match.matchStartTime ?? match.matchEndTime ?? match.createdAt), showLocation ? match.location : null].filter(Boolean).join(" · "),
    goals,
    // Bilden: bara namn och (valfritt) statistik – ingen position
    stars: stars.map((c, i) => ({ name: c.number ? `${c.name} #${c.number}` : c.name, stat: showStats[i] === false ? "" : starStat(c), gwg: showStats[i] !== false && c.gwg, count: starCounts(stars)[i] })),
    sponsor,
    logoWhite: external ? club().logo : teamLogo("white"),
    logoGreen: external ? (opponent?.logoUrl ?? null) : teamLogo("green"),
    ...(external && opponent ? { colorGreen: opponent.color } : {}),
    background: BACKGROUND,
  };
}

/** Bildtexten enligt klubbens mall (exporteras för test). */
export function buildCaption(stars: StarCandidate[], sponsorName: string | null, tags: string[], showStats: boolean[] = [true, true, true]): string {
  const marks = starCounts(stars).map((n) => "⭐".repeat(n));
  const parts: string[] = [];
  if (stars.length) parts.push(["Kvällens Stars of the Game", ...stars.map((c, i) => `${marks[i]} ${starLine(c, { position: false, stats: showStats[i] !== false })}`)].join("\n"));
  if (sponsorName) parts.push(`Dagens mål presenterades av ${sponsorName}`);
  if (tags.length) parts.push(tags.join(" "));
  return parts.join("\n\n");
}

/** Den sponsor som presenterade flest mål i matchen. */
function mostFrequentSponsor(goals: RawGoal[]): string | null {
  const count = new Map<string, number>();
  for (const g of goals) if (g.sponsor) count.set(g.sponsor, (count.get(g.sponsor) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function MatchReportModal({ match, onClose }: { match: ReportMatch; onClose: () => void }) {
  const { sponsors } = useSponsors();
  const utils = trpc.useUtils();
  const saveReport = trpc.score.match.setReport.useMutation({ onSuccess: () => utils.score.match.list.invalidate() });
  const tagsQuery = trpc.score.reportTags.get.useQuery(undefined, { staleTime: 60_000 });
  const saveTags = trpc.score.reportTags.set.useMutation({ onSuccess: () => utils.score.reportTags.get.invalidate() });

  // ─── Stars of the Game ───
  const candidates = useMemo(() => starCandidates({
    teamWhiteScore: match.teamWhiteScore, teamGreenScore: match.teamGreenScore,
    goalHistory: match.goalHistory, lineup: match.lineup,
  }), [match]);
  const auto = useMemo(() => autoStars(candidates, match.id), [candidates, match.id]);
  const [starKeys, setStarKeys] = useState<string[]>(() => {
    const saved = match.report?.stars?.filter((k) => candidates.some((c) => c.key === k));
    return saved && saved.length === 3 ? saved : auto;
  });
  // Rubrik på resultatbilden (tom = "Slutresultat"); sparas när fältet lämnas
  const [title, setTitle] = useState(match.report?.title ?? "");
  const [titleDebounced, setTitleDebounced] = useState(title);
  useEffect(() => {
    const t = setTimeout(() => setTitleDebounced(title), 400);
    return () => clearTimeout(t);
  }, [title]);

  const [showStats, setShowStats] = useState<boolean[]>(() => {
    const saved = match.report?.showStats;
    return [0, 1, 2].map((i) => saved?.[i] !== false);
  });
  const stars = useMemo(() => starKeys.map((k) => candidates.find((c) => c.key === k)).filter(Boolean) as StarCandidate[], [starKeys, candidates]);

  // ─── Presenteras av ───
  const activeSponsors = sponsors.filter((sp) => sp.active);
  const [sponsorName, setSponsorName] = useState<string | null>(() =>
    match.report?.sponsor !== undefined ? match.report.sponsor ?? null : mostFrequentSponsor(match.goalHistory) ?? randomSponsorName(sponsors)
  );
  const sponsor = sponsorName ? { name: sponsorName, logo: logoForName(sponsors, sponsorName) } : null;

  // Spara valen på matchen
  const persist = (next: { stars?: string[]; sponsor?: string | null; showStats?: boolean[]; title?: string | null }) => {
    saveReport.mutate({ id: match.id, report: {
      stars: next.stars ?? starKeys,
      sponsor: next.sponsor !== undefined ? next.sponsor : sponsorName,
      showStats: next.showStats ?? showStats,
      title: next.title !== undefined ? next.title : title || null,
    } });
  };
  const toggleStats = (i: number) => {
    const next = showStats.map((v, k) => (k === i ? !v : v));
    setShowStats(next);
    persist({ showStats: next });
  };
  const setStar = (i: number, key: string) => {
    const next = [...starKeys];
    const other = next.indexOf(key);
    if (other >= 0 && other !== i) next[other] = next[i]; // byt plats om spelaren redan hade en stjärna
    next[i] = key;
    setStarKeys(next);
    persist({ stars: next });
  };
  const resetStars = () => {
    setStarKeys(auto);
    persist({ stars: auto });
  };
  // Viktat: den som brukar få höga poäng får det lite svårare – sparas som ett handval
  const [weighting, setWeighting] = useState(false);
  const weightStars = async () => {
    setWeighting(true);
    try {
      const usual = await utils.score.match.usualStarScores.fetch({ id: match.id });
      const next = weightedStars(candidates, match.id, usual);
      setStarKeys(next);
      persist({ stars: next });
    } catch (e) {
      toast.error(`Kunde inte vikta: ${(e as Error).message}`);
    } finally {
      setWeighting(false);
    }
  };
  const chooseSponsor = (name: string | null) => {
    setSponsorName(name);
    persist({ sponsor: name });
  };

  // ─── Hashtags (sparas för alla rapporter) ───
  const tags = tagsQuery.data ?? [];
  const [newTag, setNewTag] = useState("");
  const addTag = () => {
    const t = newTag.trim().replace(/\s+/g, "");
    if (!t) return;
    const tag = t.startsWith("#") ? t : `#${t}`;
    if (!tags.includes(tag)) saveTags.mutate([...tags, tag], { onError: (e) => toast.error(e.message) });
    setNewTag("");
  };
  const removeTag = (tag: string) => saveTags.mutate(tags.filter((t) => t !== tag));

  const [showLocation, setShowLocation] = useState(true);
  // Mustaschkampen: loggan i hörnet för matcher i november (förkryssat, går att ta bort)
  const campaignBadge = useCampaignBadge(match.matchStartTime ?? match.matchEndTime ?? match.createdAt);
  const [showCampaign, setShowCampaign] = useState(true);
  const opponentsQ = trpc.opponents.list.useQuery({ includeArchived: true }, { enabled: !!match.opponentId, staleTime: 5 * 60_000 });
  const opponent = match.opponentId ? opponentsQ.data?.find((o) => o.id === match.opponentId) ?? null : null;
  const data = useMemo(() => ({ ...buildReportData(match, stars, sponsor, showStats, titleDebounced, showLocation, opponent), campaignLogo: campaignBadge && showCampaign ? campaignBadge.logo : null }), [match, stars, sponsor?.name, sponsor?.logo, showStats, titleDebounced, showLocation, opponent, campaignBadge?.logo, showCampaign]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoCaption = useMemo(() => buildCaption(stars, sponsorName, tags, showStats), [stars, sponsorName, tags, showStats]);
  const [caption, setCaption] = useState(autoCaption);
  const [captionEdited, setCaptionEdited] = useState(false);
  useEffect(() => {
    if (!captionEdited) setCaption(autoCaption);
  }, [autoCaption, captionEdited]);

  const [images, setImages] = useState<{ result: Blob; goals: Blob; resultUrl: string; goalsUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [include, setInclude] = useState({ result: true, goals: true });

  // ─── Stars of the Game-kort (guldkort från spelarnas sparade hockeykort) ───
  const savedCards = trpc.cards.list.useQuery(undefined, { staleTime: 60_000 });
  const [starPosts, setStarPosts] = useState<Array<{ key: string; name: string; hasCard: boolean; blob: Blob; url: string } | null>>([null, null, null]);
  const [includeStars, setIncludeStars] = useState<boolean[]>([true, true, true]);
  const [starsLoading, setStarsLoading] = useState(false);
  // Förstorad förhandsvisning av en bild (med val om den ska med)
  const [preview, setPreview] = useState<{ url: string; label: string; toggle: () => void; included: () => boolean } | null>(null);
  const starsKey = stars.map((c) => c.key).join("|");
  useEffect(() => {
    if (!savedCards.data) return;
    let cancelled = false;
    const load = (src: string) => new Promise<HTMLImageElement | null>((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    });
    const whiteWon = match.teamWhiteScore > match.teamGreenScore ? true : match.teamWhiteScore < match.teamGreenScore ? false : null;
    // Stjärnkortet har liten plats – bara datum, inte plats
    const matchLine = `${data.whiteName} ${match.teamWhiteScore}–${match.teamGreenScore} ${data.greenName} · ${dateLine(match.matchStartTime ?? match.matchEndTime ?? match.createdAt)}`;
    setStarsLoading(true);
    (async () => {
      const bg = await load("/images/background.jpg");
      const out = await Promise.all(stars.slice(0, 3).map(async (c, i) => {
        const card = savedCards.data!.find((x) => x.playerId === c.key);
        const v = card ? new Date(card.updatedAt).getTime() : 0;
        const photo = card ? await load(`/api/players/${encodeURIComponent(c.key)}/card-source?v=${v}`) : null;
        const mask = card && photo ? await load(`/api/players/${encodeURIComponent(c.key)}/card-mask?v=${v}`) : null;
        const won = whiteWon === null ? null : (c.team === "white") === whiteWon;
        const settings = starCardSettings(card && photo ? (card.settings as Partial<CardSettings>) : null, c, (4 - starCounts(stars)[i]) as 1 | 2 | 3, matchLine, won, !!match.opponentId);
        const canvas = await renderStarPost(settings, photo, mask, bg);
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
        return blob ? { key: c.key, name: c.name, hasCard: !!(card && photo), blob, url: URL.createObjectURL(blob) } : null;
      }));
      if (cancelled) { out.forEach((p) => p && URL.revokeObjectURL(p.url)); return; }
      setStarPosts((prev) => { prev.forEach((p) => p && URL.revokeObjectURL(p.url)); return [out[0] ?? null, out[1] ?? null, out[2] ?? null]; });
      // Kort med riktigt foto är med som standard; märkeskort (utan sparat kort) får väljas till
      setIncludeStars(out.map((p) => !!p?.hasCard));
    })().catch((e) => console.error("[stjärnkort]", e)).finally(() => { if (!cancelled) setStarsLoading(false); });
    return () => { cancelled = true; };
  }, [savedCards.data, starsKey, data.whiteName, data.greenName, data.dateLine, match.teamWhiteScore, match.teamGreenScore]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const renderId = useRef(0);

  useEffect(() => {
    const id = ++renderId.current;
    const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Bilden kunde inte skapas"))), "image/jpeg", 0.92));
    (async () => {
      try {
        const [r, g] = await Promise.all([renderResultImage(data), renderGoalsImage(data)]);
        const [rb, gb] = await Promise.all([toBlob(r), toBlob(g)]);
        if (id !== renderId.current) return;
        setImages((prev) => {
          if (prev) { URL.revokeObjectURL(prev.resultUrl); URL.revokeObjectURL(prev.goalsUrl); }
          return { result: rb, goals: gb, resultUrl: URL.createObjectURL(rb), goalsUrl: URL.createObjectURL(gb) };
        });
      } catch (e) {
        if (id === renderId.current) setError((e as Error).message);
      }
    })();
  }, [data]);

  const slug = match.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "match";
  const files = (): File[] => {
    if (!images) return [];
    const out: File[] = [];
    if (include.result) out.push(new File([images.result], `${slug}-resultat.jpg`, { type: "image/jpeg" }));
    if (include.goals) out.push(new File([images.goals], `${slug}-malen.jpg`, { type: "image/jpeg" }));
    starPosts.forEach((p, i) => {
      if (p && includeStars[i]) out.push(new File([p.blob], `${slug}-star-${i + 1}-${p.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}.jpg`, { type: "image/jpeg" }));
    });
    return out;
  };
  const canShare = typeof navigator !== "undefined" && !!navigator.canShare && images ? navigator.canShare({ files: files() }) : false;

  const download = (quiet = false) => {
    for (const f of files()) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    if (!quiet) toast.success(files().length === 1 ? "Bilden sparad" : "Bilderna sparade");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Texten kunde inte kopieras");
    }
  };

  const share = async () => {
    setBusy(true);
    try {
      // Instagram/Business Suite tar inte med texten från delningen – kopiera den så den kan klistras in
      await navigator.clipboard.writeText(caption).catch(() => undefined);
      await navigator.share({ files: files(), text: caption });
    } catch (e) {
      if ((e as DOMException)?.name !== "AbortError") toast.error("Kunde inte dela", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };


  const nothing = !include.result && !include.goals && !starPosts.some((p, i) => p && includeStars[i]);
  const select = "w-full rounded-lg bg-white/5 border border-white/10 text-white text-sm px-2.5 py-1.5";
  // Två nollor: ⭐⭐⭐ ⭐⭐⭐ ⭐ (starCounts) – annars ⭐⭐⭐ ⭐⭐ ⭐
  const starMarks = starCounts([0, 1, 2].map((i) => stars[i] ?? { position: "", goalsAgainst: null })).map((n) => "⭐".repeat(n));

  return (
    <div className="fixed inset-0 z-[99999] flex items-stretch sm:items-center justify-center sm:p-4 bg-black/85 backdrop-blur" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="glass-panel-strong panel-solid sm:rounded-2xl shadow-2xl flex flex-col w-full sm:max-w-3xl sm:max-h-[94vh] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <h2 className="text-white font-black text-base uppercase tracking-widest" style={{ fontFamily: "'Oswald', sans-serif" }}>Matchrapport</h2>
          <button onClick={onClose} aria-label="Stäng" className="text-white/50 hover:text-white p-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {/* Förhandsgranskning */}
          <div className="space-y-2">
            {error && <p className="text-red-300 text-sm">Bilderna kunde inte skapas: {error}</p>}
            <div className="grid grid-cols-2 gap-2">
              {([["result", "Resultat", images?.resultUrl], ["goals", "Målen", images?.goalsUrl]] as const).map(([key, label, url]) => (
                <div key={key} className={`relative rounded-xl overflow-hidden border-2 transition-all ${include[key] ? "border-emerald-400" : "border-white/10"}`}>
                  <button onClick={() => url && setPreview({ url, label, toggle: () => setInclude((p) => ({ ...p, [key]: !p[key] })), included: () => include[key] })}
                    className={`block w-full aspect-[4/5] bg-black ${include[key] ? "" : "opacity-45"}`} title="Visa större">
                    {url ? <img src={url} alt={label} className="w-full h-full object-cover" /> : <Loader2 className="w-6 h-6 text-white/40 animate-spin mx-auto" />}
                  </button>
                  <button onClick={() => setInclude((p) => ({ ...p, [key]: !p[key] }))} aria-pressed={include[key]}
                    title={include[key] ? `Ta bort ${label.toLowerCase()} ur inlägget` : `Ta med ${label.toLowerCase()} i inlägget`}
                    className={`absolute top-1.5 left-1.5 flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${include[key] ? "bg-emerald-500 text-emerald-950" : "bg-black/70 text-white/60 border border-white/20"}`}>
                    {include[key] ? <Check className="w-3 h-3" /> : <span className="w-3 h-3 rounded-sm border border-white/50" />}{label}
                  </button>
                </div>
              ))}
            </div>
            {starsLoading && !starPosts.some(Boolean) && (
              <p className="text-[11px] text-white/45 flex items-center gap-1.5 pt-1"><Loader2 className="w-3 h-3 animate-spin" /> Skapar Stars of the Game-kort …</p>
            )}
            {starPosts.some(Boolean) && (
              <>
                <p className="text-white/50 text-[11px] pt-1">Stars of the Game-kort</p>
                <div className="grid grid-cols-3 gap-2">
                  {starPosts.map((p, i) => p && (
                    <div key={p.key} className={`relative rounded-lg overflow-hidden border-2 transition-all ${includeStars[i] ? "border-amber-300" : "border-white/10"}`}>
                      <button onClick={() => setPreview({ url: p.url, label: p.name, toggle: () => setIncludeStars((v) => v.map((x, k) => (k === i ? !x : x))), included: () => includeStars[i] })}
                        className={`block w-full aspect-[4/5] bg-black ${includeStars[i] ? "" : "opacity-45"}`}
                        title={p.hasCard ? `${p.name} – visa större` : `${p.name} har inget sparat hockeykort – kortet visar klubbens märke`}>
                        <img src={p.url} alt={`${["Första", "Andra", "Tredje"][i]} stjärnan`} className="w-full h-full object-cover" />
                      </button>
                      <button onClick={() => setIncludeStars((v) => v.map((x, k) => (k === i ? !x : x)))} aria-pressed={includeStars[i]}
                        className={`absolute top-1 left-1 flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${includeStars[i] ? "bg-amber-300 text-amber-950" : "bg-black/70 text-white/60 border border-white/20"}`}>
                        {includeStars[i] ? <Check className="w-2.5 h-2.5" /> : <span className="w-2.5 h-2.5 rounded-sm border border-white/50" />}{"★".repeat(starCounts(stars)[i] ?? 3 - i)}
                      </button>
                      {!p.hasCard && <span className="pointer-events-none absolute bottom-1 inset-x-1 text-[8px] text-center bg-black/70 text-white/70 rounded px-1 py-0.5">Inget sparat kort</span>}
                    </div>
                  ))}
                </div>
                <p className="text-white/35 text-[10px]">Guldkort med matchens siffror, bara för matchens stjärnor. Spelare utan sparat hockeykort får klubbens märke i stället för foto – skapa ett kort i Hockeykort så blir det spelarens bild.</p>
              </>
            )}
            <p className="text-white/35 text-[10px]">4:5 (1080×1350). Tryck på en bild för att se den större – bocken i hörnet väljer om den ska med.</p>
          </div>

          {/* Val */}
          <div className="space-y-4">
            <div>
              <label htmlFor="report-title" className="block text-white/50 text-[11px] mb-1.5">Rubrik på resultatbilden</label>
              <input
                id="report-title"
                value={title}
                maxLength={30}
                placeholder="Slutresultat"
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => persist({ title: title.trim() || null })}
                className={select}
              />
              <p className="text-white/35 text-[10px] mt-1">T.ex. Match 1/5 eller Julmatchen. Tomt = Slutresultat.</p>
              {match.location && (
                <label className="flex items-center gap-2 mt-2 text-[11px] text-white/60">
                  <input type="checkbox" checked={showLocation} onChange={(e) => setShowLocation(e.target.checked)} />
                  Visa plats ({match.location})
                </label>
              )}
              {campaignBadge && (
                <label className="flex items-center gap-2 mt-2 text-[11px] text-white/60">
                  <input type="checkbox" checked={showCampaign} onChange={(e) => setShowCampaign(e.target.checked)} />
                  {campaignBadge.name}-loggan i hörnet
                </label>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-white/50 text-[11px] flex items-center gap-1"><Star className="w-3 h-3" /> Stars of the Game</p>
                <div className="flex items-center gap-3">
                  <button onClick={() => void weightStars()} disabled={weighting} title="Den som brukar få höga poäng får det lite svårare, den som sällan gör poäng lite lättare. Sparas som ett handval." className="text-[10px] text-sky-300/80 hover:text-sky-200 flex items-center gap-1 disabled:opacity-50"><Scale className="w-3 h-3" /> Viktat</button>
                  <button onClick={resetStars} className="text-[10px] text-sky-300/80 hover:text-sky-200 flex items-center gap-1"><RotateCcw className="w-3 h-3" /> Automatiskt</button>
                </div>
              </div>
              <div className="space-y-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="w-12 shrink-0 text-xs">{starMarks[i]}</span>
                    <select value={starKeys[i] ?? ""} onChange={(e) => setStar(i, e.target.value)} className={`${select} flex-1 min-w-0`} aria-label={`Stjärna ${i + 1}`}>
                      {!starKeys[i] && <option value="" className="text-black">– Ingen –</option>}
                      {candidates.map((c) => (
                        <option key={c.key} value={c.key} className="text-black">{starLine(c)}{c.team === "white" ? " – Vita" : " – Gröna"}</option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1 text-[10px] text-white/55 shrink-0" title="Visa statistik (G/A/P eller GA) på bilden och i texten">
                      <input type="checkbox" checked={showStats[i]} onChange={() => toggleStats(i)} />
                      Stats
                    </label>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="report-sponsor" className="block text-white/50 text-[11px] mb-1.5">Presenteras av</label>
              <select id="report-sponsor" value={sponsorName ?? ""} onChange={(e) => chooseSponsor(e.target.value || null)} className={select}>
                <option value="" className="text-black">Ingen sponsor</option>
                {[...new Set([...(sponsorName ? [sponsorName] : []), ...activeSponsors.map((sp) => sp.name)])].map((n) => (
                  <option key={n} value={n} className="text-black">{n}</option>
                ))}
              </select>
            </div>

            <div>
              <p className="text-white/50 text-[11px] mb-1.5">Hashtags (sparas och används alltid)</p>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span key={t} className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200">
                    {t}
                    <button onClick={() => removeTag(t)} aria-label={`Ta bort ${t}`} className="text-sky-200/60 hover:text-white"><X className="w-3 h-3" /></button>
                  </span>
                ))}
                <span className="flex items-center gap-1">
                  <input value={newTag} onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addTag(); }}
                    placeholder="#ny" className="w-24 rounded-full bg-white/5 border border-white/10 text-white text-[11px] px-2 py-0.5" />
                  <button onClick={addTag} aria-label="Lägg till hashtag" className="text-white/50 hover:text-white"><Plus className="w-3.5 h-3.5" /></button>
                </span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="report-caption" className="text-white/50 text-[11px]">Bildtext</label>
                {captionEdited && (
                  <button onClick={() => setCaptionEdited(false)} className="text-[10px] text-sky-300/80 hover:text-sky-200 flex items-center gap-1"><RotateCcw className="w-3 h-3" /> Återställ</button>
                )}
              </div>
              <textarea id="report-caption" value={caption} onChange={(e) => { setCaptionEdited(true); setCaption(e.target.value); }} rows={8}
                className="w-full rounded-lg bg-white/5 border border-white/10 text-white text-xs px-3 py-2" />
              <p className="text-white/35 text-[10px] mt-1">Texten kopieras automatiskt när du delar – klistra in den i inlägget.</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 px-4 py-3 border-t border-white/10">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border border-white/15 text-white/70 text-xs font-bold uppercase tracking-wider hover:bg-white/5">Avbryt</button>
          <button onClick={() => download()} disabled={!images || nothing} title="Spara bilderna" aria-label="Spara bilderna"
            className="flex items-center justify-center px-3 py-2 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50">
            <Download className="w-4 h-4" />
          </button>
          <button onClick={copy} title="Kopiera bildtexten" aria-label="Kopiera bildtexten"
            className="flex items-center justify-center px-3 py-2 rounded-lg bg-sky-500/20 border border-sky-400/40 text-sky-300 hover:bg-sky-500/30">
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          </button>
          <div className="flex-1" />
          {canShare ? (
            <button onClick={share} disabled={!images || nothing || busy}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-fuchsia-500 to-orange-400 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />} Dela
            </button>
          ) : (
            <button onClick={() => download()} disabled={!images || nothing}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 text-emerald-950 text-xs font-black uppercase tracking-wider disabled:opacity-50">
              <Download className="w-3.5 h-3.5" /> Ladda ned
            </button>
          )}
        </div>
      </div>
      {preview && (
        <div className="fixed inset-0 z-[100000] bg-black/90 flex flex-col items-center justify-center p-4 gap-3" onClick={() => setPreview(null)}>
          <img src={preview.url} alt={preview.label} className="max-w-[94vw] max-h-[78vh] rounded-lg shadow-2xl object-contain" onClick={(e) => e.stopPropagation()} />
          <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => { preview.toggle(); setPreview(null); }}
              className={`px-4 py-2 rounded-lg text-sm font-semibold ${preview.included() ? "bg-white/10 border border-white/20 text-white/80" : "bg-emerald-500 text-emerald-950"}`}>
              {preview.included() ? "Ta bort ur inlägget" : "Ta med i inlägget"}
            </button>
            <button onClick={() => setPreview(null)} className="px-4 py-2 rounded-lg text-sm bg-white/10 border border-white/20 text-white/80">Stäng</button>
          </div>
        </div>
      )}
    </div>
  );
}
