import { useEffect, useMemo, useRef, useState } from "react";
import { checkAgainstSave, mergeExplored, milestones, type Check } from "../compare.ts";
import { newId } from "../plan.ts";
import { mapTypeNames } from "../rules/index.ts";
import { parseSave } from "../save/index.ts";
import { notSimulated } from "../sim/coverage.ts";
import { simulate } from "../sim/simulate.ts";
import type { Happening, PlanEvent } from "../sim/types.ts";
import { createWorld } from "../sim/world.ts";
import { useEditor } from "./context.ts";
import { listPlans, openPlan, type StoredPlan } from "./store.ts";

export function ChecklistPanel() {
  const { w, file, update, snaps, turn, setTurn, selectTile } = useEditor();
  const current = useRef<HTMLLIElement>(null);
  const [borders, setBorders] = useState(false);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest" });
  }, [turn]);
  const warnings = snaps.flatMap((s) => s.events.filter((e) => e.kind === "warning"));
  const trait = w.trait ? notSimulated(w, "Traits", String(w.trait.Type)) : [];
  const go = (e: PlanEvent) => {
    setTurn(e.turn);
    if (e.tile !== undefined) selectTile(e.tile);
  };
  const toggle = (key: string) =>
    update({ ...file, ticked: file.ticked.includes(key) ? file.ticked.filter((k) => k !== key) : [...file.ticked, key] });
  return (
    <>
      {warnings.length > 0 && (
        <>
          <h3>Warnings</h3>
          <ul className="warnings">
            {warnings.map((e) => (
              <li key={`${e.turn}${e.text}`}><button className="link" onClick={() => go(e)}><b>T{e.turn}</b> {e.text}</button></li>
            ))}
          </ul>
        </>
      )}
      <details className="limits">
        <summary>What this version does not simulate</summary>
        <p>
          What other players do: their units in the field, wonders and beliefs they take first, diplomacy, friendship with city-states, spies and
          the World Congress. Also barbarians, ruins, tourism, theming bonuses, archaeology, aircraft, unit upgrades, and cities that build Wealth
          or Research. Use “Something happened” below for gold, culture, faith, science or technologies you get from those.
        </p>
        <p>
          Luck is replaced by what is typical: battles deal average damage, and a Great Prophet appears on the turn by which it is more likely than not.
          Cities you capture choose their own buildings, courthouse first.
        </p>
        {trait.length > 0 && <p>From your civilization’s ability: {trait.join(", ")}.</p>}
        {w.book.rules.corrections.some((c) => String(c.type) === "UNIT_SETTLER") && <p>The Settler’s cost is missing from the game’s files; the planner uses 106 before game speed.</p>}
      </details>
      <HappeningForm />
      <h3>Turn by turn</h3>
      <label className="row"><input type="checkbox" checked={borders} onChange={(e) => setBorders(e.target.checked)} /> Also show growth and borders</label>
      <ol className="steps">
        {snaps.map(({ state, events }) => {
          const rows = events.filter((e) => e.kind !== "warning" && (borders || !/ claims | grows to /.test(e.text)));
          if (rows.length === 0 && state.turn !== turn) return null;
          return (
            <li key={state.turn} ref={state.turn === turn ? current : null} className={state.turn === turn ? "active" : ""}>
              <button className="link turnno" onClick={() => setTurn(state.turn)}>T{state.turn}</button>
              <ul>
                {rows.map((e) => {
                  const key = `${e.turn}|${e.text}`;
                  return (
                    <li key={key} className={e.kind}>
                      {e.kind === "do" ? (
                        <label>
                          <input type="checkbox" checked={file.ticked.includes(key)} onChange={() => toggle(key)} /> {e.text}
                        </label>
                      ) : (
                        <span>{e.text}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
    </>
  );
}

function HappeningForm() {
  const { w, plan, edit, turn, learned } = useEditor();
  const [kind, setKind] = useState<Happening["kind"]>("gold");
  const [amount, setAmount] = useState(30);
  const [tech, setTech] = useState("");
  const techs = w.book.table("Technologies").map((t) => String(t.Type)).filter((t) => (learned.get(t) ?? Infinity) > turn);
  return (
    <details open={plan.happenings.length > 0}>
      <summary>Something happened in the game</summary>
      <div className="row">
        On turn {turn} I got
        {kind !== "tech" && <input type="number" aria-label="Amount" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />}
        <select aria-label="What" value={kind} onChange={(e) => setKind(e.target.value as Happening["kind"])}>
          <option value="gold">gold</option>
          <option value="culture">culture</option>
          <option value="science">science</option>
          <option value="faith">faith</option>
          <option value="tech">a technology</option>
        </select>
        {kind === "tech" && (
          <select aria-label="Technology" value={tech} onChange={(e) => setTech(e.target.value)}>
            <option value="">choose…</option>
            {techs.map((t) => <option key={t} value={t}>{w.book.name("Technologies", t)}</option>)}
          </select>
        )}
        <button
          disabled={kind === "tech" ? !tech : !amount}
          onClick={() => edit((p) => { p.happenings.push({ id: newId("h"), turn, kind, amount: kind === "tech" ? 0 : amount, ...(kind === "tech" && { tech }) }); })}
        >
          Add
        </button>
      </div>
      <ul className="queue">
        {plan.happenings.map((h, n) => (
          <li key={h.id}>
            <span className="what">{h.tech ? w.book.name("Technologies", h.tech) : `${h.amount} ${h.kind}`}</span>
            <span className="when">T{h.turn}</span>
            <span className="tools"><button aria-label="Remove" onClick={() => edit((p) => { p.happenings.splice(n, 1); })}>✕</button></span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ComparePanel() {
  const { w, file, snaps, update, setTurn } = useEditor();
  const [plans, setPlans] = useState<StoredPlan[]>([]);
  const [other, setOther] = useState("");
  const [checks, setChecks] = useState<{ turn: number; rows: Check[]; explored: number; found: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    listPlans().then((all) => setPlans(all.filter((p) => p.id !== file.id)), () => setProblem("Could not read your saved plans."));
  }, [file.id]);

  const table = useMemo(() => {
    const mine = milestones(w, snaps);
    const stored = plans.find((p) => p.id === other);
    if (!stored) return null;
    const theirs = openPlan(stored);
    const world = createWorld(w.book, theirs.header, theirs.map);
    const reached = milestones(world, simulate(world, theirs.plan, file.turns));
    const names = [...new Set([...mine.keys(), ...reached.keys()])].filter((n) => mine.get(n) !== reached.get(n));
    const first = (n: string) => Math.min(mine.get(n) ?? Infinity, reached.get(n) ?? Infinity);
    return { name: theirs.name, sameMap: theirs.map.guid === file.map.guid, rows: names.sort((a, b) => first(a) - first(b)).map((n) => [n, mine.get(n), reached.get(n)] as const) };
  }, [w, snaps, plans, other, file.turns, file.map.guid]);

  const sync = async (chosen: File) => {
    setProblem(null);
    setChecks(null);
    try {
      const save = parseSave(new Uint8Array(await chosen.arrayBuffer()), mapTypeNames(w.book.rules));
      if (save.map.guid !== file.map.guid) throw new Error("This save is from a different game than the plan.");
      const rows = checkAgainstSave(w, snaps, save);
      const merged = mergeExplored(file, save);
      const count = (tiles: { explored: boolean }[]) => tiles.filter((t) => t.explored).length;
      setChecks({ turn: save.header.turn, rows, explored: count(merged.map.tiles) - count(file.map.tiles), found: merged.plan.foreign.length - file.plan.foreign.length });
      update(merged);
      setTurn(save.header.turn);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      {problem && <p className="error">{problem}</p>}
      <h3>Check against your game</h3>
      <p className="muted">Choose a newer save of the same game. Tiles you have explored and cities you have found since are added to the plan.</p>
      <label className="file">
        Choose a save… <input type="file" accept=".Civ5Save" onChange={(e) => { const f = e.target.files?.[0]; if (f) void sync(f); e.target.value = ""; }} />
      </label>
      {checks && (
        <>
          <table>
            <thead><tr><th>Turn {checks.turn}</th><th>Plan</th><th>Game</th></tr></thead>
            <tbody>
              {checks.rows.map((c) => (
                <tr key={c.what} className={c.ok ? "" : "differs"}><td>{c.what}</td><td>{c.planned}</td><td>{c.actual}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted">{checks.explored} newly explored tiles and {checks.found} cities of other players added. Enter what you know about those cities under Rivals.</p>
        </>
      )}
      <h3>Compare with another plan</h3>
      {plans.length === 0 ? (
        <p className="muted">Use “Duplicate” at the top, change the copy, then compare the two here.</p>
      ) : (
        <select aria-label="Other plan" value={other} onChange={(e) => setOther(e.target.value)}>
          <option value="">Choose a plan…</option>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {table && !table.sameMap && <p className="notice">That plan uses a different map.</p>}
      {table && table.rows.length === 0 && <p>Both plans reach every milestone on the same turns.</p>}
      {table && table.rows.length > 0 && (
        <table>
          <thead><tr><th>Turn reached</th><th>This plan</th><th>{table.name}</th></tr></thead>
          <tbody>
            {table.rows.map(([name, a, b]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className={(a ?? Infinity) < (b ?? Infinity) ? "better" : ""}>{a ?? "—"}</td>
                <td className={(b ?? Infinity) < (a ?? Infinity) ? "better" : ""}>{b ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
