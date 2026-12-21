import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newId, type PlanFile } from "../plan.ts";
import type { Rulebook } from "../sim/rulebook.ts";
import { simulate } from "../sim/simulate.ts";
import type { Plan } from "../sim/types.ts";
import { createWorld } from "../sim/world.ts";
import { CitiesPanel } from "./CitiesPanel.tsx";
import { ChecklistPanel, ComparePanel } from "./PlayPanels.tsx";
import { EditorContext, indexSnapshots, type Editor } from "./context.ts";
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

export function EditorScreen(props: { book: Rulebook; initial: PlanFile; onClose: () => void; onOpen: (file: PlanFile) => void }) {
  const { book, initial } = props;
  const [file, setFile] = useState(initial);
  const [turn, setTurnRaw] = useState(0);
  const [tab, setTab] = useState<Tab>("cities");
  const [tile, selectTile] = useState<number | null>(null);
  const [unit, selectUnit] = useState<string | null>(null);
  const [site, selectSite] = useState(initial.plan.sites[0]?.id ?? "");
  const [storage, setStorage] = useState<"saved" | "saving" | "failed">("saved");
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
      else if (e.key === "Escape") selectTile(null);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") (e.shiftKey ? redo : undo)();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn, setTurn, undo, redo]);

  const editor: Editor = {
    w, file, plan, snaps, snap: snaps[Math.min(turn, snaps.length - 1)]!, turn, setTurn, edit, update: setFile,
    tile, selectTile, unit, selectUnit, site: plan.sites.some((s) => s.id === site) ? site : (plan.sites[0]?.id ?? ""),
    selectSite: (id) => {
      selectSite(id);
      setTab("cities");
    },
    openTab: setTab,
    ...index,
  };
  const warnings = snaps.reduce((sum, s) => sum + s.events.filter((e) => e.kind === "warning").length, 0);

  return (
    <EditorContext value={editor}>
      <div className="editor">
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
        </div>
        <aside className="side">
          <nav className="tabs">
            {(Object.keys(TABS) as Tab[]).map((key) => (
              <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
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
