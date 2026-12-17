import { useState } from "react";
import { newId } from "../plan.ts";
import { USES } from "../sim/greatpeople.ts";
import { generalThreshold } from "../sim/people.ts";
import type { PersonUse } from "../sim/types.ts";
import { buildName, buildsFor } from "../sim/workers.ts";
import type { World } from "../sim/world.ts";
import { move, useEditor } from "./context.ts";
import { Pick, Remove, Row, usePlaces } from "./parts.tsx";

const LABEL: Record<PersonUse, string> = {
  improve: "Build", discover: "Discover a technology", hurry: "Hurry production", trade: "Trade mission", "golden-age": "Start a golden age", culture: "Political treatise",
  found: "Found the religion", enhance: "Enhance the religion", spread: "Spread the religion", "great-work": "Create a Great Work", keep: "Keep",
};

export const personName = (w: World, cls: string): string => w.book.name("Units", String(w.units.get(cls)?.Type ?? cls));

/** What a use means for this person, e.g. "Build Academy". */
export function useName(w: World, cls: string, use: PersonUse): string {
  const build = buildsFor(w, String(w.units.get(cls)?.Type))[0];
  return use === "improve" && build ? `Build ${buildName(w, build)}` : LABEL[use];
}

export function PeoplePanel() {
  const { w, plan, edit, snap, snaps, turn } = useEditor();
  const places = usePlaces();
  const [person, setPerson] = useState("UNITCLASS_SCIENTIST");
  const { report, state } = snap;
  const classes = Object.keys(USES);
  const uses = (cls: string) => USES[cls]!.map((use) => [use, useName(w, cls, use)] as const);
  const states = new Set(plan.foreign.filter((f) => f.kind === "state").map((f) => f.id));
  const progress = report.cities.flatMap((c) => Object.entries(c.people).map(([cls, p]) => ({ city: state.cities.find((x) => x.id === c.id)!.name, cls, ...p })));
  const born = snaps.flatMap((s) => s.events.filter((e) => /^A Great .* (is born|appears) in /.test(e.text)).map((e) => ({ turn: e.turn, text: e.text })));
  return (
    <>
      <h3>What Great People do</h3>
      <p className="muted">The first person of a kind takes the first order for that kind. To plant an improvement, click its tile on the map.</p>
      <ol className="queue">
        {plan.people.map((order, n) => {
          const needsCity = order.use === "hurry" || order.use === "found" || order.use === "trade";
          return (
            <Row
              key={order.id}
              name={personName(w, order.person)}
              what={
                <>
                  {personName(w, order.person)}
                  <span className="row tight">
                    <Pick label="Use" value={order.use} options={uses(order.person)} onChange={(use) => edit((p) => { const o = p.people[n]!; o.use = use as PersonUse; delete o.city; })} />
                    {order.use === "improve" && (order.x === undefined ? <small className="error">choose a tile on the map</small> : <small>at ({order.x}, {order.y})</small>)}
                    {needsCity && (
                      <Pick
                        label="City"
                        value={order.city ?? ""}
                        empty={order.use === "trade" ? "First city-state" : "Nearest city"}
                        options={order.use === "trade" ? places.foreign.filter(([id]) => states.has(id)) : places.own}
                        onChange={(city) => edit((p) => { if (city) p.people[n]!.city = city; else delete p.people[n]!.city; })}
                      />
                    )}
                  </span>
                </>
              }
              index={n}
              count={plan.people.length}
              onMove={(by) => edit((p) => move(p.people, n, by))}
              onRemove={() => edit((p) => { p.people.splice(n, 1); })}
            />
          );
        })}
      </ol>
      <div className="row">
        <Pick label="Great Person" value={person} options={classes.map((c) => [c, personName(w, c)] as const)} onChange={setPerson} />
        <button onClick={() => edit((p) => { p.people.push({ id: newId("g"), person, use: USES[person]![0]! }); })}>Add order</button>
      </div>

      <h3>Free choices</h3>
      <p className="muted">Finishing Liberty, the Leaning Tower of Pisa and the Maya calendar let you choose a Great Person. Pick them in order.</p>
      <div className="row">
        {plan.freePeople.map((cls, n) => (
          <span key={n} className="chip">{n + 1}. {personName(w, cls)} <Remove what={personName(w, cls)} onClick={() => edit((p) => { p.freePeople.splice(n, 1); })} /></span>
        ))}
        <Pick label="Add a free choice" value="" empty="Add…" options={classes.filter((c) => !/GENERAL|ADMIRAL/.test(c)).map((c) => [c, personName(w, c)] as const)} onChange={(cls) => { if (cls) edit((p) => { p.freePeople.push(cls); }); }} />
      </div>

      <h3>Progress on turn {turn}</h3>
      {progress.length === 0 ? (
        <p className="muted">No city earns Great People points yet. Specialists and wonders give them; set specialists in the Cities tab.</p>
      ) : (
        <table>
          <thead><tr><th>City</th><th>Person</th><th>Points</th><th>Per turn</th></tr></thead>
          <tbody>
            {progress.map((p) => <tr key={p.city + p.cls}><td>{p.city}</td><td>{personName(w, p.cls)}</td><td>{p.have}/{p.needed}</td><td>{p.points}</td></tr>)}
          </tbody>
        </table>
      )}
      <p className="muted">
        Great General: {state.generalPoints}/{generalThreshold(w, state, "UNITCLASS_GREAT_GENERAL")} from combat. Great Admiral: {state.admiralPoints}/{generalThreshold(w, state, "UNITCLASS_GREAT_ADMIRAL")}.
      </p>
      {born.length > 0 && (
        <>
          <h3>Who appears when</h3>
          <ul className="queue">{born.map((b) => <li key={b.turn + b.text}><span className="what">{b.text}</span><span className="when">T{b.turn}</span></li>)}</ul>
        </>
      )}
    </>
  );
}
