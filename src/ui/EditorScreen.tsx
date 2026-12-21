import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { newId, type PlanFile } from "../plan.ts";
import type { Rulebook } from "../sim/rulebook.ts";
import { simulate } from "../sim/simulate.ts";
import type { Plan } from "../sim/types.ts";
import { createWorld } from "../sim/world.ts";
import { CitiesPanel } from "./CitiesPanel.tsx";
import { ChecklistPanel, ComparePanel } from "./PlayPanels.tsx";
import { EditorContext, indexSnapshots, type Editor } from "./context.ts";
import { InfoCard } from "./InfoCard.tsx";
import type { InfoRef } from "./describe.ts";
import { MapView } from "./MapView.tsx";
import { PeoplePanel } from "./PeoplePanel.tsx";
import { PoliciesPanel, ResearchPanel } from "./ProgressPanels.tsx";
import { ReligionPanel } from "./ReligionPanel.tsx";
import { RivalsPanel } from "./RivalsPanel.tsx";
import { download, savePlan, sharedChange } from "./store.ts";
import { TilePanel } from "./TilePanel.tsx";
import { Timeline } from "./Timeline.tsx";
import { TradePanel } from "./TradePanel.tsx";
import { UnitsPanel } from "./UnitsPanel.tsx";

const TABS = {
  cities: "Cities", research: "Research", policies: "Policies", religion: "Religion", people: "People",
  units: "Units", trade: "Trade", rivals: "Rivals", checklist: "Checklist", compare: "Compare",
};
export type Tab = keyof typeof TABS;

const WIDTH_KEY = "civ5-planner:side-width";
const FOG_KEY = "civ5-planner:fog-of-war";
const MIN_SIDE = 320;
/** Keep room for the map beside the panel. */
const maxSide = () => Math.max(MIN_SIDE, window.innerWidth - 360);
const clampSide = (width: number) => Math.round(Math.min(maxSide(), Math.max(MIN_SIDE, width)));

function initialSide(): number {
  try {
    const stored = Number(localStorage.getItem(WIDTH_KEY));
    if (stored > 0) return clampSide(stored);
  } catch {
    // Storage can be unavailable; the default is fine.
  }
  return clampSide(Math.min(620, window.innerWidth * 0.42));
}

/** The panel's left edge, which drags to make the panel wider or narrower. Arrow keys work too. */
function Resizer({ width, setWidth, dragging, onDrag }: { width: number; setWidth: (w: number) => void; dragging: boolean; onDrag: (on: boolean) => void }) {
  const start = useRef<{ x: number; width: number } | null>(null);
  return (
    <button
      type="button"
      className={dragging ? "resizer dragging" : "resizer"}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      aria-valuenow={width}
      aria-valuemin={MIN_SIDE}
      aria-valuemax={maxSide()}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width };
        onDrag(true);
      }}
      onPointerMove={(e) => {
        if (start.current) setWidth(clampSide(start.current.width + start.current.x - e.clientX));
      }}
      onPointerUp={() => {
        start.current = null;
        onDrag(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        onDrag(false);
      }}
      onDoubleClick={() => setWidth(clampSide(Math.min(620, window.innerWidth * 0.42)))}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          setWidth(clampSide(width + (e.key === "ArrowLeft" ? 40 : -40)));
        }
      }}
    />
  );
}

export function EditorScreen(props: { book: Rulebook; initial: PlanFile; onClose: () => void; onOpen: (file: PlanFile) => void }) {
  const { book, initial } = props;
  const [file, setFile] = useState(initial);
  const [turn, setTurnRaw] = useState(0);
  const [tab, setTab] = useState<Tab>("cities");
  const [tile, selectTile] = useState<number | null>(null);
  const [unit, selectUnit] = useState<string | null>(null);
  const [site, selectSite] = useState(initial.plan.sites[0]?.id ?? "");
  const [info, setInfo] = useState<InfoRef[]>([]);
  const [storage, setStorage] = useState<"saved" | "saving" | "failed">("saved");
  const [sideWidth, setSideWidth] = useState(initialSide);
  const [resizing, setResizing] = useState(false);
  const [fog, setFogRaw] = useState(() => {
    try {
      return localStorage.getItem(FOG_KEY) === "1";
    } catch {
      return false;
    }
  });
  const setFog = useCallback((on: boolean) => {
    setFogRaw(on);
    try {
      localStorage.setItem(FOG_KEY, on ? "1" : "0");
    } catch {
      // Not remembered this time.
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(sideWidth));
    } catch {
      // Not remembered this time.
    }
  }, [sideWidth]);
  useEffect(() => {
    const fit = () => setSideWidth((width) => clampSide(width));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const past = useRef<Plan[]>([]);
  const future = useRef<Plan[]>([]);
  const { plan, turns } = file;

  const w = useMemo(() => createWorld(book, file.header, file.map), [book, file.header, file.map]);
  const snaps = useMemo(() => simulate(w, plan, turns), [w, plan, turns]);
  const index = useMemo(() => indexSnapshots(snaps), [snaps]);
  const setTurn = useCallback((t: number) => setTurnRaw(Math.max(0, Math.min(turns, t))), [turns]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setStorage("saving");
    const timer = setTimeout(() => {
      savePlan(file).then(() => setStorage("saved"), () => setStorage("failed"));
    }, 400);
    return () => clearTimeout(timer);
  }, [file]);

  // Another program (the MCP server, for an AI) may change this plan in the plans folder. Take its version.
  const [outside, setOutside] = useState<string | null>(null);
  const latest = useRef(file);
  latest.current = file;
  useEffect(() => {
    const timer = setInterval(() => {
      sharedChange(initial.id).then((theirs) => {
        const mine = latest.current;
        if (!theirs || (JSON.stringify(theirs.plan) === JSON.stringify(mine.plan) && theirs.name === mine.name && theirs.turns === mine.turns)) return;
        past.current = [...past.current.slice(-99), mine.plan];
        future.current = [];
        setFile({ ...mine, plan: theirs.plan, name: theirs.name, turns: theirs.turns });
        setOutside(new Date().toLocaleTimeString());
      }, () => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [initial.id]);

  const edit = useCallback(
    (change: (draft: Plan) => void) => {
      const draft = structuredClone(plan);
      change(draft);
      past.current = [...past.current.slice(-99), plan];
      future.current = [];
      setFile((f) => ({ ...f, plan: draft }));
    },
    [plan],
  );
  const travel = useCallback((from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, plan];
    setFile((f) => ({ ...f, plan: target }));
  }, [plan]);
  const undo = useCallback(() => travel(past, future), [travel]);
  const redo = useCallback(() => travel(future, past), [travel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowLeft") setTurn(turn - 1);
      else if (e.key === "ArrowRight") setTurn(turn + 1);
      else if (e.key === "Escape") { if (info.length > 0) setInfo([]); else selectTile(null); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") (e.shiftKey ? redo : undo)();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn, setTurn, undo, redo, info.length]);

  const editor: Editor = {
    w, file, plan, snaps, snap: snaps[Math.min(turn, snaps.length - 1)]!, turn, setTurn, edit, update: setFile,
    tile, selectTile, unit, selectUnit, site: plan.sites.some((s) => s.id === site) ? site : (plan.sites[0]?.id ?? ""),
    selectSite: (id) => {
      selectSite(id);
      setTab("cities");
    },
    openTab: setTab,
    info,
    showInfo: (ref, follow) => setInfo((list) => (ref ? (follow ? [...list, ref].slice(-20) : [ref]) : [])),
    backInfo: () => setInfo((list) => list.slice(0, -1)),
    fog, setFog,
    ...index,
  };
  const warnings = snaps.reduce((sum, s) => sum + s.events.filter((e) => e.kind === "warning").length, 0);

  return (
    <EditorContext value={editor}>
      <div className={resizing ? "editor resizing" : "editor"} style={{ "--side-width": `${sideWidth}px` } as CSSProperties}>
        <header className="top">
          <button className="quiet" onClick={() => { void savePlan(file).then(props.onClose, () => setStorage("failed")); }}>← Plans</button>
          <input className="name" aria-label="Plan name" value={file.name} onChange={(e) => setFile({ ...file, name: e.target.value })} />
          <span className="muted">{book.name("Civilizations", file.header.civilization)}</span>
          <span className={storage === "failed" ? "error" : "muted"}>
            {storage === "failed" ? "Not saved! Export the plan to keep it." : storage === "saving" ? "Saving…" : "Saved"}
          </span>
          {outside && <span className="notice" title="Undo goes back to your version">Updated from the plans folder at {outside}</span>}
          <span className="grow" />
          <button onClick={undo} disabled={past.current.length === 0}>Undo</button>
          <button onClick={redo} disabled={future.current.length === 0}>Redo</button>
          <button
            onClick={() => {
              const copy = { ...structuredClone(file), id: newId("p"), name: `${file.name} (copy)`, ticked: [] };
              savePlan(copy).then(() => props.onOpen(copy), () => setStorage("failed"));
            }}
          >
            Duplicate
          </button>
          <button onClick={() => download(file)}>Export</button>
        </header>
        <div className="stage">
          <MapView />
          {tile !== null && <TilePanel tile={tile} />}
          <div id="stage-overlay" />
          <InfoCard />
        </div>
        <aside className="side">
          <Resizer width={sideWidth} setWidth={setSideWidth} dragging={resizing} onDrag={setResizing} />
          <nav className="tabs">
            {(Object.keys(TABS) as Tab[]).map((key) => (
              <button key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setInfo([]); }}>
                {TABS[key]}
                {key === "checklist" && warnings > 0 && <em className="badge" title="Warnings">{warnings}</em>}
              </button>
            ))}
          </nav>
          <div className="panel">
            {tab === "cities" && <CitiesPanel />}
            {tab === "research" && <ResearchPanel />}
            {tab === "policies" && <PoliciesPanel />}
            {tab === "religion" && <ReligionPanel />}
            {tab === "people" && <PeoplePanel />}
            {tab === "trade" && <TradePanel />}
            {tab === "rivals" && <RivalsPanel />}
            {tab === "units" && <UnitsPanel />}
            {tab === "checklist" && <ChecklistPanel />}
            {tab === "compare" && <ComparePanel />}
          </div>
        </aside>
        <Timeline />
      </div>
    </EditorContext>
  );
}
