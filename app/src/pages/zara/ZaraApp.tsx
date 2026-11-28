import type { ReactElement } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { Home, CalendarDays, HeartPulse, Receipt } from "lucide-react";
import { Wordmark } from "@/components/fallon/shared";
import { ZaraProvider, useZara } from "@/lib/zara";
import { DemoBadge } from "@/components/app/kit";
import { BookedScreen, HistoryScreen, HomeScreen, JoinScreen, LimitsScreen, LogScreen, OptionsScreen, PatternScreen, RateScreen, type ZStep } from "./screens";

function Inner() {
  const z = useZara();
  const nav = useNavigate();
  const go = (to: ZStep, extra?: { verify?: string }) => (extra?.verify ? nav(`/verify?sig=${extra.verify}`) : nav(to === "home" ? "/app" : `/app/${to}`));
  const need = (el: ReactElement) => (z.s.enrollment ? el : <Navigate to="/app/join" replace />);
  return (
    <div className="app-bg">
      <header className="app-top"><Wordmark /><div className="row"><DemoBadge>Demo</DemoBadge>{z.s.enrollment && <button className="tiny muted" onClick={() => { if (confirm("Start over on this device? Your Care Key here will be forgotten.")) { z.reset(); nav("/app/join"); } }}>Start over</button>}</div></header>
      <main className="app-col">
        <Routes>
          <Route path="join" element={<JoinScreen go={go} />} />
          <Route path="limits" element={need(<LimitsScreen go={go} />)} />
          <Route index element={need(<HomeScreen go={go} />)} />
          <Route path="log" element={need(<LogScreen go={go} />)} />
          <Route path="pattern" element={need(<PatternScreen go={go} />)} />
          <Route path="options" element={need(<OptionsScreen go={go} />)} />
          <Route path="booked" element={need(<BookedScreen go={go} />)} />
          <Route path="rate" element={need(<RateScreen go={go} />)} />
          <Route path="history" element={need(<HistoryScreen go={go} />)} />
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </main>
      {z.s.enrollment && (
        <div className="bottom-nav"><nav aria-label="Main">
          <NavLink end to="/app"><Home size={20} />Home</NavLink>
          <NavLink to="/app/log"><CalendarDays size={20} />Log</NavLink>
          <NavLink to="/app/pattern"><HeartPulse size={20} />Care</NavLink>
          <NavLink to="/app/history"><Receipt size={20} />Visits</NavLink>
        </nav></div>
      )}
    </div>
  );
}
export default function ZaraApp() { return <ZaraProvider ns="app"><Inner /></ZaraProvider>; }
