import { useState } from "react";
import { cityHitPoints, cityStrength, fight, foreignFortress, type Fighter } from "../sim/combat.ts";
import { wonderKind } from "../sim/empire.ts";
import { freePromotions } from "../sim/movement.ts";
import { rivalCapitals } from "../plan.ts";
import { num } from "../sim/rulebook.ts";
import type { Assault, ForeignCity } from "../sim/types.ts";
import { useEditor } from "./context.ts";
import { Amount, Pick, Remove } from "./parts.tsx";

const AFTER: [Assault["then"], string][] = [["puppet", "make it a puppet"], ["annex", "annex it"], ["raze", "raze it"]];

export function RivalsPanel() {
  const { w, plan, edit, snap, snaps, selectTile } = useEditor();
  const { book } = w;
  const { assault } = plan;
  const change = (n: number, fn: (f: ForeignCity) => void) => edit((p) => fn(p.foreign[n]!));
  // Buildings that change how hard a city is to take or what trade with it brings.
  const relevant = book.table("Buildings").filter((r) => (num(r, "Defense") > 0 || num(r, "TradeRouteTargetBonus") > 0) && (r.Type === "BUILDING_PALACE" || !wonderKind(w, String(r.Type))) && book.get("BuildingClasses", String(r.BuildingClass)).DefaultBuilding === r.Type).sort((a, b) => num(a, "Defense") - num(b, "Defense"));
  const guards = [...w.book.table("Units")].filter((r) => num(r, "Combat") > 0 && r.Domain === "DOMAIN_LAND" && num(r, "Cost") > 0 && book.get("UnitClasses", String(r.Class)).DefaultUnit === r.Type);
  const captured = assault && snaps.find((s) => s.state.foreign[assault.city]?.captured)?.state.turn;
  const missing = plan.foreign.some((f) => f.rival) ? [] : rivalCapitals(w).filter((r) => !plan.foreign.some((f) => f.x === r.x && f.y === r.y));
  return (
    <>
      <h3>Cities of other players</h3>
      <p className="muted">
        Every rival capital from the save is placed where its settler starts, as if founded on turn 0. They grow by themselves (food from their best tiles, borders from
        the palace) but build nothing, so their real land will usually be larger. You cannot settle inside their borders or within 3 tiles of a city. Add other cities
        you find by clicking their tile on the map.
      </p>
      {missing.length > 0 && (
        <div className="row notice">
          This plan was made before rival capitals were placed.{" "}
          <button onClick={() => edit((p) => { p.foreign.push(...missing); })}>Place the {missing.length} rival capitals from the save</button>
        </div>
      )}
      {plan.foreign.map((f, n) => {
        const now = snap.state.foreign[f.id];
        const full = cityHitPoints(w, f.buildings);
        const strength = cityStrength(w, foreignFortress(w, f, now?.population ?? f.population)) / 100;
        const target = assault?.city === f.id;
        return (
          <details key={f.id} className="rival" open={plan.foreign.length < 3 || target}>
            <summary>
              <strong>{f.name}</strong>{" "}
              <small>
                {f.kind === "state" ? "city-state" : "civilization"}{f.rival ? " capital" : ""}, size {now?.population ?? f.population} on turn {snap.state.turn}, strength {Math.round(strength)}, {full - (now?.damage ?? 0)}/{full} hit points{now?.captured ? ", captured" : ""}
              </small>
            </summary>
            <div className="row">
              <input aria-label="Name" value={f.name} onChange={(e) => change(n, (x) => { x.name = e.target.value; })} />
              <button onClick={() => selectTile(w.grid.index(f.x, f.y))}>({f.x}, {f.y})</button>
              <Remove what={f.name} onClick={() => edit((p) => {
                p.foreign.splice(n, 1);
                p.trade = p.trade.filter((t) => t.to !== f.id);
                p.missions = p.missions.filter((id) => id !== f.id);
                if (p.assault?.city === f.id) p.assault = null;
              })} />
            </div>
            <div className="grid">
              <label>Belongs to <Pick label="Kind" value={f.kind} options={[["civ", "a civilization"], ["state", "a city-state"]]} onChange={(v) => change(n, (x) => { x.kind = v as ForeignCity["kind"]; })} /></label>
              <label>{f.grows ? "Citizens at founding" : "Citizens"} <Amount label="Citizens" min={1} value={f.population} onChange={(v) => change(n, (x) => { x.population = v; })} /></label>
              <label title="Grows from its best tiles and claims land with its palace's culture">Grows by itself <input type="checkbox" checked={f.grows === true} onChange={(e) => change(n, (x) => { x.grows = e.target.checked; })} /></label>
              <label title="Shown when you plan a trade route there">Gold per turn of the city <Amount label="Gold per turn" value={f.gold} onChange={(v) => change(n, (x) => { x.gold = v; })} /></label>
              <label title="Luxury and strategic resources that only one of the two cities has">Different resources <Amount label="Different resources" max={30} value={f.resources} onChange={(v) => change(n, (x) => { x.resources = v; })} /></label>
              <label>Technologies they know and you do not <Amount label="Technologies ahead" max={80} value={f.techsAhead} onChange={(v) => change(n, (x) => { x.techsAhead = v; })} /></label>
              <label>Technologies they know in total <Amount label="Technologies" max={81} value={f.techs} onChange={(v) => change(n, (x) => { x.techs = v; })} /></label>
              <label>Garrison <Pick label="Garrison" value={f.garrison ?? ""} empty="none" options={guards.map((r) => [String(r.Type), book.name("Units", String(r.Type))] as const)} onChange={(v) => change(n, (x) => { x.garrison = v || null; })} /></label>
              <label>Follows another religion <input type="checkbox" checked={f.otherReligion} onChange={(e) => change(n, (x) => { x.otherReligion = e.target.checked; })} /></label>
            </div>
            <div className="chips">
              {relevant.map((r) => {
                const type = String(r.Type);
                const has = f.buildings.includes(type);
                return <button key={type} aria-pressed={has} onClick={() => change(n, (x) => { x.buildings = has ? x.buildings.filter((b) => b !== type) : [...x.buildings, type]; })}>{book.name("Buildings", type)}</button>;
              })}
            </div>
            {target && assault ? (
              <div className="row notice">
                Attack on turn <Amount label="Attack on turn" value={assault.turn} onChange={(v) => edit((p) => { p.assault!.turn = v; })} /> and then{" "}
                <Pick label="After capture" value={assault.then} options={AFTER} onChange={(v) => edit((p) => { p.assault!.then = v as Assault["then"]; })} />
                <Remove what="attack" onClick={() => edit((p) => { p.assault = null; })} />
                <span>{captured === undefined ? "The city does not fall within this plan." : `The city falls on turn ${captured}.`} Enemy units in the field are not part of this forecast.</span>
              </div>
            ) : (
              <div className="row"><button onClick={() => edit((p) => { p.assault = { city: f.id, turn: Math.max(snap.state.turn, p.army?.leave ?? 0), then: "puppet" }; })}>{assault ? "Attack this city instead" : "Attack this city"}</button></div>
            )}
          </details>
        );
      })}
      <Calculator />
    </>
  );
}

function Calculator() {
  const { w } = useEditor();
  const { book } = w;
  const [mine, setMine] = useState(() => String(w.units.get("UNITCLASS_SWORDSMAN")?.Type));
  const [theirs, setTheirs] = useState("UNIT_WARRIOR");
  const [wounds, setWounds] = useState({ mine: 0, theirs: 0 });
  const [flags, setFlags] = useState({ hills: false, river: false, fortified: false, general: false });
  const [flanking, setFlanking] = useState(0);
  const options = book.table("Units").filter((r) => num(r, "Combat") > 0 && r.Domain !== "DOMAIN_AIR" && num(r, "Cost") > 0).map((r) => [String(r.Type), book.name("Units", String(r.Type))] as const).sort((a, b) => a[1].localeCompare(b[1]));
  const ranged = num(book.get("Units", mine), "RangedCombat") > 0;
  const fighter = (type: string, damage: number, fortified = 0): Fighter => ({ type, damage, fortified, promotions: freePromotions(w, type) });
  // The calculator needs some hill or flat tile to stand on; which one does not matter.
  const tile = w.grid.map.tiles.findIndex((t) => t.plot === (flags.hills ? "hills" : "flat") && !t.feature);
  const battle = fight(w, null, fighter(mine, wounds.mine), fighter(theirs, wounds.theirs, flags.fortified ? 2 : 0), {
    attacker: { tile, river: flags.river, general: flags.general, flanking },
    defender: { tile },
  }, ranged);
  const range = (d: { low: number; average: number; high: number }) => `${d.low} to ${d.high} (average ${d.average})`;
  const flag = (key: keyof typeof flags, text: string) => (
    <label><input type="checkbox" checked={flags[key]} onChange={(e) => setFlags({ ...flags, [key]: e.target.checked })} /> {text}</label>
  );
  return (
    <>
      <h3>Battle calculator</h3>
      <div className="grid">
        <label>Your unit <Pick label="Your unit" value={mine} options={options} onChange={setMine} /></label>
        <label>Your damage so far <Amount label="Your damage" max={99} value={wounds.mine} onChange={(v) => setWounds({ ...wounds, mine: v })} /></label>
        <label>Attacks <Pick label="Enemy unit" value={theirs} options={options} onChange={setTheirs} /></label>
        <label>Its damage so far <Amount label="Enemy damage" max={99} value={wounds.theirs} onChange={(v) => setWounds({ ...wounds, theirs: v })} /></label>
        <label>Your units next to the enemy <Amount label="Flanking units" max={5} value={flanking} onChange={setFlanking} /></label>
      </div>
      <div className="row">
        {flag("hills", "enemy on a hill")}
        {flag("fortified", "enemy fortified")}
        {flag("river", "across a river")}
        {flag("general", "Great General near you")}
      </div>
      <dl className="facts">
        <div><dt>Strength</dt><dd>{battle.attack / 100} against {battle.defense / 100}</dd></div>
        <div><dt>Enemy loses</dt><dd>{range(battle.dealt)}</dd></div>
        <div><dt>You lose</dt><dd>{battle.taken ? range(battle.taken) : "nothing (ranged)"}</dd></div>
      </dl>
    </>
  );
}
