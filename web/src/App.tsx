import { useEffect, useState } from "react";
import { Ticker } from "./components/Broadcast";
import { useData } from "./lib/data";
import type { Season as SeasonData } from "./lib/types";
import { GameCenter } from "./pages/GameCenter";
import { Highlights } from "./pages/Highlights";
import { Leaderboards } from "./pages/Leaderboards";
import { Method } from "./pages/Method";
import { Players } from "./pages/Players";
import { Season } from "./pages/Season";
import { Teams } from "./pages/Teams";

const TABS = [
  { id: "highlights", label: "Highlights" },
  { id: "game", label: "Game center" },
  { id: "season", label: "Season" },
  { id: "leaders", label: "Leaderboards" },
  { id: "players", label: "Players" },
  { id: "teams", label: "Teams" },
  { id: "method", label: "Method" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const fromHash = (): TabId => {
  const h = window.location.hash.replace("#/", "").split("?")[0] as TabId;
  return TABS.some((t) => t.id === h) ? h : "highlights";
};

export function App() {
  const [tab, setTab] = useState<TabId>(fromHash);
  const { data: season } = useData<SeasonData>("season.json");
  useEffect(() => {
    const on = () => setTab(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return (
    <div className="app">
      <nav className="topnav" aria-label="Sections">
        <div className="brand">Airspace <span>2023</span></div>
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className="tab" aria-current={tab === t.id ? "page" : undefined} onClick={() => (window.location.hash = `#/${t.id}`)}>
              {t.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="credit">Big Data Bowl 2026 tracking and nflverse. Non-commercial, not affiliated with the NFL.</span>
      </nav>
      <main>
        {tab === "game" && <GameCenter />}
        {tab === "highlights" && <Highlights />}
        {tab === "season" && <Season />}
        {tab === "leaders" && <Leaderboards />}
        {tab === "players" && <Players />}
        {tab === "teams" && <Teams />}
        {tab === "method" && <Method />}
      </main>
      <Ticker season={season} />
    </div>
  );
}
