import React, { useCallback, useEffect, useState } from "react";
import fs from "node:fs";
import ShelfLink from "./components/ShelfLink.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import Console from "./pages/Console.jsx";
import Diagram from "./pages/Diagram.jsx";
import Settings from "./pages/Settings.jsx";
import TopMenu, { applyFontSize } from "./top-menu/TopMenu.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import talkMd from "../../docs/talk-track.md?raw";
import { get, post } from "./lib/api.js";
import ModeModal from "./mode-modal/ModeModal.jsx";

const VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version || null; } catch { return null; } })();

const PAGES = [["console", "Console"], ["settings", "Settings"], ["diagram", "How it fits"]];
const store = {
  read(k) { try { return localStorage.getItem(k); } catch { return null; } },
  write(k, v) { try { localStorage.setItem(k, v); } catch { /* storage may be blocked */ } },
};
const UNVERIFIED = "The request and response shapes follow an earlier internal integration and are UNVERIFIED against PingOne's documentation.";

// The Real-or-mock modal (shared mode-modal) says the same mode as the header toggle, and shows nothing until /api/info has answered (mode={null}).
// Live maps to the modal's REAL. Live is not always PingOne: Settings can point it at a loopback base URL or any PingAuthorize URL, for example the Mock
// Authorize lab, which is a local simulation. The REAL line says so.
// The request-shape hedge stays in both lines: this page has no other persistent UNVERIFIED label.
export function modeLines(liveConfigured) {
  const real = liveConfigured === null ? "Checking whether Live is set up. Nothing is sent until it is."
    : !liveConfigured ? "Live is not set up. Nothing is sent: open Settings to connect your own PingOne environment or an on-prem PingAuthorize. No call leaves this machine until you do."
    : `Owner-run. Decisions go only to the PingOne hosts for your region, or to the PingAuthorize URL or loopback base URL you saved on Settings, and to no other host. The answers are as real as what sits at that address: a Mock Authorize you point it at is still a simulation. ${UNVERIFIED}`;
  return {
    mock: `The built-in Mock engine answers inside this app. It is not PingOne Authorize, and nothing leaves this machine. ${UNVERIFIED}`,
    real,
  };
}

export default function App() {
  const [mode, setModeState] = useState("mock");
  const [talkOpen, setTalkOpen] = useState(false);
  const talkSteps = (() => {
    const steps = []; let n = 0;
    for (const line of talkMd.split("\n")) {
      const m = line.match(/^\d+\.\s+(?:"(.+?)"|\*\*(.+?)\.\*\*\s*(.*))$/);
      if (m) { n += 1; steps.push({ id: `s${n}`, title: (m[1] || m[2]).slice(0, 60), say: m[1] || m[3] }); }
    }
    return steps.length ? steps : [{ id: "s1", title: "Talk track", say: talkMd.slice(0, 600) }];
  })();
  const [liveConfigured, setLiveConfigured] = useState(null); // null = not known yet
  const [modeInfo, setModeInfo] = useState(null);
  const [switching, setSwitching] = useState(false);
  const [page, setPage] = useState(() => (PAGES.some(([id]) => id === window.location.hash.slice(1)) ? window.location.hash.slice(1) : "console"));
  const [theme, setTheme] = useState(() => store.read("p1az-theme") || "system");
  const [fontStep, setFontStep] = useState(() => { const f = store.read("p1az.font"); return ["S", "M", "L"].includes(f) ? f : "M"; });
  useEffect(() => { applyFontSize(fontStep); store.write("p1az.font", fontStep); }, [fontStep]);
  const [presenter, setPresenter] = useState(false);
  const [epoch, setEpoch] = useState(0); // bumped by Reset: remounts the pages, so the diagram boxes and form fields start over
  const [resetNote, setResetNote] = useState("");

  const loadConfig = useCallback(() => { get("/api/config").then((r) => setLiveConfigured(r.ok ? Boolean(r.data.liveConfigured) : false)); }, []);
  useEffect(() => { loadConfig(); }, [loadConfig]);
  // Rule 19: the Mock/Real toggle is server-side. /api/info is fetched once and after every switch; switching reloads the pages.
  const loadInfo = useCallback(() => {
    get("/api/info").then((r) => {
      if (r.ok) { setModeInfo(r.data); setModeState(r.data.source === "real" ? "live" : "mock"); }
    }).catch(() => {});
  }, []);
  useEffect(() => { loadInfo(); }, [loadInfo]);
  const setMode = async (m) => {
    const target = m === "real" ? "live" : m;
    if (switching || target === mode) return;
    if (target === "live" && modeInfo?.realAvailable === false) return; // Real is disabled with the reason; the button is too
    setSwitching(true);
    const r = await post("/api/mode", { source: target === "live" ? "real" : "mock" });
    setSwitching(false);
    if (!r.ok) { setResetNote(`Could not switch modes: ${r.data?.message || r.data?.error || "unknown error"}`); return; }
    setModeState(target);
    loadInfo();
    setEpoch((n) => n + 1); // remount the pages, so every page reloads its data for the new mode
  };

  const reset = async () => {
    const r = await post("/api/reset");
    setEpoch((n) => n + 1);
    setResetNote(r.ok ? "Reset: call log cleared, diagram restored. Saved settings kept." : "Reset failed: could not reach the server.");
  };

  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", theme);
    store.write("p1az-theme", theme);
  }, [theme]);
  useEffect(() => { window.location.hash = page; }, [page]);
  useEffect(() => { document.title = `${PAGES.find(([id]) => id === page)?.[1] || "Console"} · P1AZ Inspector LAB`; }, [page]);
  useEffect(() => {
    const on = (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "p" || e.key === "P") setPresenter((v) => !v);
      else if (e.key === "Escape") setPresenter(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <div className={`app${presenter ? " app--presenter" : ""}`}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">AZ</span>
          <h1>P1AZ Inspector LAB</h1>
          <span className={`shell-badge${mode === "live" ? " shell-badge--real" : ""}`} data-testid="mode">Mode: {mode}</span>
        </span>
        <nav className="shell-nav" aria-label="Pages">
          {PAGES.map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? "page" : undefined}
              onClick={(e) => { e.preventDefault(); setPage(id); }}>{label}</a>
          ))}
        </nav>
        <TopMenu
          mode={{ value: mode === "live" ? "real" : "mock", onChange: setMode, realAvailable: modeInfo ? modeInfo.realAvailable : null, realHint: modeInfo?.realReason }}
          theme={{ value: theme, onChange: setTheme }}
          fontSize={{ value: fontStep, onChange: setFontStep }}
          present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (P)" }}
          talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
          help={{ href: "https://github.com/curtismu7/p1az-inspector-LAB#readme" }}
          version={VERSION}
          onReset={reset}
        >
          <ShelfLink />
          <VerifyMark id="p1az-inspector" />
        </TopMenu>
      </header>
      <main id="main" className="page" tabIndex={-1} key={epoch}>
        <div>
          {page === "console" && <Console mode={mode} goSettings={() => setPage("settings")} />}
          {page === "settings" && <Settings onSaved={() => { loadConfig(); loadInfo(); }} />}
          {page === "diagram" && <Diagram theme={theme} />}
        </div>
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talkSteps} />

      </main>
      <p className="sr-only" role="status">{resetNote}</p>
      <ModeModal mode={modeInfo ? (mode === "live" ? "real" : "mock") : null} lines={modeLines(liveConfigured)} storageKey="p1az-mode" />
    </div>
  );
}
