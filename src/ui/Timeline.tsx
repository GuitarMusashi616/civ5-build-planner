import { useEffect, useState } from "react";
import { useEditor } from "./context.ts";

const signed = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(Math.round(n * 10) / 10)}`;

export function Timeline() {
  const { w, file, snap, snaps, turn, setTurn, update, fog, setFog } = useEditor();
  const [playing, setPlaying] = useState(false);
  const { state, report } = snap;
  useEffect(() => {
    if (!playing) return;
    if (turn >= file.turns) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setTurn(turn + 1), 350);
    return () => clearTimeout(timer);
  }, [playing, turn, file.turns, setTurn]);

  const people = state.cities.reduce((sum, c) => sum + c.population, 0);
  return (
    <footer className="timeline">
      <div className="stats">
        <b className="turn">Turn {turn}</b>
        <span>{state.cities.length} {state.cities.length === 1 ? "city" : "cities"}, {people} {people === 1 ? "citizen" : "citizens"}</span>
        <span>Gold {Math.floor(state.gold100 / 100)} ({signed(report.goldPerTurn)})</span>
        <span>Science {signed(report.sciencePerTurn)}</span>
        <span title="Culture towards the next policy">Culture {state.culture}/{report.policyCost} ({signed(report.culturePerTurn)})</span>
        <span className={report.happiness < 0 ? "error" : ""}>Happiness {report.happiness}</span>
        {(state.faith > 0 || report.faithPerTurn > 0) && (
          <span title={report.faithGoal === null ? "Faith" : "Faith towards the next pantheon or Great Prophet"}>Faith {Math.floor(state.faith)}{report.faithGoal === null ? "" : `/${report.faithGoal}`} ({signed(report.faithPerTurn)})</span>
        )}
        {report.tradeSlots > 0 && <span title="Running / possible">Trade routes {report.tradeRoutes.length}/{report.tradeSlots}</span>}
        {Object.entries(report.resources).map(([type, { have, used }]) => (
          <span key={type} title="Used / connected">{w.book.name("Resources", type)} {used}/{have}</span>
        ))}
        {state.goldenAgeTurns > 0 && <span>Golden age ({state.goldenAgeTurns})</span>}
        <span>{report.researching ? `${w.book.name("Technologies", report.researching)} in ${report.researchLeft ?? "∞"}` : "No research"}</span>
      </div>
      <div className="scrub">
        <button onClick={() => { if (!playing && turn >= file.turns) setTurn(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</button>
        <label className="fog" title="Hide the map except what your units and cities have seen so far">
          <input type="checkbox" checked={fog} onChange={(e) => setFog(e.target.checked)} /> Fog of war
        </label>
        <button aria-label="Previous turn" onClick={() => setTurn(turn - 1)}>‹</button>
        <div className="track">
          <input type="range" aria-label="Turn" min={0} max={file.turns} value={turn} onChange={(e) => setTurn(Number(e.target.value))} />
          <div className="marks" aria-hidden>
            {snaps.map((s) =>
              s.events.some((e) => e.kind === "warning") ? (
                <i key={s.state.turn} style={{ left: `${(s.state.turn / file.turns) * 100}%` }} />
              ) : null,
            )}
          </div>
        </div>
        <button aria-label="Next turn" onClick={() => setTurn(turn + 1)}>›</button>
        <label>
          of{" "}
          <select value={file.turns} onChange={(e) => { const turns = Number(e.target.value); update({ ...file, turns }); if (turn > turns) setTurn(turns); }}>
            {[60, 90, 120, 150, 200].map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
      </div>
    </footer>
  );
}
