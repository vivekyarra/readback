import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";

import Console from "./pages/Console";
import Insights from "./pages/Insights";
import Landing from "./pages/Landing";
import Ledger from "./pages/Ledger";
import NotFound from "./pages/NotFound";
import UnderTheHood from "./pages/UnderTheHood";
import Worker from "./pages/Worker";

function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash]);

  return null;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/c/:crewId" element={<Console />} />
        <Route path="/c/:crewId/ledger" element={<Ledger />} />
        <Route path="/c/:crewId/insights" element={<Insights />} />
        <Route path="/c/:crewId/how" element={<UnderTheHood />} />
        <Route path="/w/:token" element={<Worker />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}
