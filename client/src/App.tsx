import { Toaster } from "@/components/ui/sonner";
import { ClubProvider } from "./contexts/ClubContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Hub from "./pages/Hub";
const Home = lazy(() => import("./pages/Home"));
const ShareView = lazy(() => import("./pages/ShareView"));
const OpponentLinkPage = lazy(() => import("./pages/opponent/OpponentLinkPage"));
import ScoreApp from "./pages/score/ScoreApp";
import { PublicGate } from "./components/auth/PublicGate";
const IceTimeApp = lazy(() => import("./pages/icetime/IceTimeApp"));
const StatsApp = lazy(() => import("./pages/stats/StatsApp"));
const CardsApp = lazy(() => import("./pages/cards/CardsApp"));
const HistoryApp = lazy(() => import("./pages/history/HistoryApp"));
const PlayersApp = lazy(() => import("./pages/players/PlayersApp"));
const SponsorsApp = lazy(() => import("./pages/sponsors/SponsorsApp"));
const SettingsApp = lazy(() => import("./pages/settings/SettingsApp"));
const MediaApp = lazy(() => import("./pages/media/MediaApp"));
const VideoApp = lazy(() => import("./pages/media/VideoApp"));
const ReportApp = lazy(() => import("./pages/report/ReportApp"));
const AccessRedeem = lazy(() => import("./pages/AccessRedeem"));
const LivePage = lazy(() => import("./pages/live/LivePage"));
const ActivitiesApp = lazy(() => import("./pages/activities/ActivitiesApp"));
const MemberApp = lazy(() => import("./pages/member/MemberApp"));
const MustaschApp = lazy(() => import("./pages/campaign/MustaschApp"));
const PollsApp = lazy(() => import("./pages/polls/PollsApp"));
import { useAuth } from "@/hooks/useAuth";
import InviteRedeem from "./pages/InviteRedeem";
import { RequireRole } from "./components/auth/RequireRole";
import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { trpc } from "@/lib/trpc";
import { setPirThresholds } from "@shared/pirThresholds";
import type { AccessModule } from "@shared/accessModules";

/** Skyddar en sida i gränssnittet. Servern kontrollerar alltid behörigheten själv. */
const guard = (need: "admin" | "lineup" | AccessModule[], Page: ComponentType<any>) => (props: any) => (
  <RequireRole need={need}>
    <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
      <Page {...props} />
    </Suspense>
  </RequireRole>
);

const LineupPage = guard("lineup", Home);
// Delade länkar är öppna och skrivskyddade (servern avgör om länken gått ut).
const SharedLineupPage = (props: any) => (
  <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
    <ShareView {...props} />
  </Suspense>
);
// Motståndarens länk: öppen (token i adressen, servern kontrollerar den)
const OpponentLinkRoute = (props: any) => (
  <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
    <OpponentLinkPage {...props} />
  </Suspense>
);
const IceTimePage = guard("admin", IceTimeApp);
// Behörighet: Admin, eller delar (moduler) via medlemmens behörighet eller en delad länk (Inställningar → Åtkomst)
const StatsPage = guard(["stats"], StatsApp);
const CardsGuarded = guard(["cards"], CardsApp);
/** Hockeykort: hela verktyget med behörighet, annars det egna kortet för en inloggad medlem */
function CardsPage(props: any) {
  const auth = useAuth();
  const me = trpc.member.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  if (auth.loading || me.isLoading) return <div className="min-h-[100dvh] bg-[#0a0a0a]" />;
  if (!auth.hasModule("cards") && me.data) {
    return (
      <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
        <CardsApp own />
      </Suspense>
    );
  }
  return <CardsGuarded {...props} />;
}
const HistoryPage = guard(["matches"], HistoryApp);
const PlayersGuarded = guard(["players"], PlayersApp);
const MyProfileApp = lazy(() => import("./pages/players/MyProfile"));
/** Spelare: hela registret med behörighet, annars den inloggade medlemmens egen profil */
function PlayersPage(props: any) {
  const auth = useAuth();
  const me = trpc.member.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  if (auth.loading || me.isLoading) return <div className="min-h-[100dvh] bg-[#0a0a0a]" />;
  if (!auth.hasModule("players") && me.data) {
    return (
      <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
        <MyProfileApp />
      </Suspense>
    );
  }
  return <PlayersGuarded {...props} />;
}
const ReportPage = guard(["report", "matches"], ReportApp);
const SponsorsPage = guard("admin", SponsorsApp);
const SettingsPage = guard("admin", SettingsApp);
const ActivitiesPage = guard(["activities"], ActivitiesApp);
const MemberPage = (props: any) => (
  <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}>
    <MemberApp {...props} />
  </Suspense>
);
const MediaPage = guard(["media"], MediaApp);
const VideoPage = guard(["media"], VideoApp);

function Router() {
  return (
    <Switch>
      {/* Hub landing page */}
      <Route path="/" component={Hub} />

      {/* Medlemmarna: logga in med e-post och svara på kallelser (egen inloggning) */}
      <Route path="/logga-in" component={MemberPage} />
      <Route path="/mina" component={MemberPage} />
      <Route path="/mina/:id" component={MemberPage} />

      {/* Aktiviteter och anmälan */}
      <Route path="/aktiviteter" component={ActivitiesPage} />
      <Route path="/aktiviteter/:id" component={ActivitiesPage} />

      {/* Lineup app */}
      <Route path="/lineup" component={LineupPage} />
      <Route path="/lineup/:id" component={SharedLineupPage} />

      {/* Motståndarens länk: fyll i lag och uppställning */}
      <Route path="/lag/:token" component={OpponentLinkRoute} />

      {/* Tillfällig länk från styrelsen */}
      <Route path="/lank/:token" component={InviteRedeem} />
      {/* Delad länk med moduler */}
      <Route path="/a/:token">{(params) => <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}><AccessRedeem token={params.token} /></Suspense>}</Route>
      <Route path="/rapport" component={ReportPage} />
      {/* Livesidan – öppen för alla, eller bara inloggade (Inställningar → Åtkomst) */}
      <Route path="/live">{() => <PublicGate area="live"><Suspense fallback={<div className="min-h-[100dvh] bg-[#07100b]" />}><LivePage /></Suspense></PublicGate>}</Route>

      {/* Score Tracker – öppen för alla, eller bara inloggade (Inställningar → Åtkomst) */}
      <Route path="/score">{() => <PublicGate area="score"><ScoreApp /></PublicGate>}</Route>

      {/* IceTime app */}
      <Route path="/icetime" component={IceTimePage} />
      <Route path="/icetime/oversikt" component={IceTimePage} />

      {/* Stats app */}
      <Route path="/stats" component={StatsPage} />

      {/* Hockey Cards app */}
      <Route path="/cards" component={CardsPage} />

      {/* Match History app */}
      <Route path="/history" component={HistoryPage} />
      <Route path="/players" component={PlayersPage} />
      <Route path="/sponsorer" component={SponsorsPage} />
      <Route path="/installningar" component={SettingsPage} />
      {/* Mustaschkampen: öppen för alla 1 nov–5 dec (styrelsen hela året) – servern avgör */}
      <Route path="/omrostningar">{() => <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}><PollsApp /></Suspense>}</Route>
      <Route path="/mustaschkampen">{() => <Suspense fallback={<div className="min-h-[100dvh] bg-[#0a0a0a]" />}><MustaschApp /></Suspense>}</Route>
      <Route path="/media/video" component={VideoPage} />
      <Route path="/media" component={MediaPage} />

      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

/** PIR-gränserna från servern (Inställningar → PIR), så att Lineup och prediktion räknar som servern */
function PirThresholdSync() {
  const q = trpc.pir.thresholds.useQuery(undefined, { staleTime: 10 * 60_000, retry: false, refetchOnWindowFocus: false });
  useEffect(() => { if (q.data) setPirThresholds(q.data); }, [q.data]);
  return null;
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <ClubProvider>
            <PirThresholdSync />
            <Router />
          </ClubProvider>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
