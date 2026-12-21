import { Info } from "./InfoCard.tsx";
import { notSimulated } from "../sim/coverage.ts";
import { beliefsFor, majority } from "../sim/religion.ts";
import { num } from "../sim/rulebook.ts";
import type { BeliefSlot } from "../sim/types.ts";
import { move, useEditor } from "./context.ts";
import { Amount, Pick, Row, usePlaces } from "./parts.tsx";

const SLOTS: [BeliefSlot, string, string][] = [
  ["pantheon", "Pantheon", "as soon as you have the faith"],
  ["founder", "Founder", "with your first Great Prophet"],
  ["follower", "Follower", "with your first Great Prophet"],
  ["bonus", "Bonus", "with your first Great Prophet"],
  ["follower2", "Second follower", "when a second prophet enhances the religion"],
  ["enhancer", "Enhancer", "when a second prophet enhances the religion"],
  ["reformation", "Reformation", "needs the Reformation policy of Piety"],
];

export function ReligionPanel() {
  const { w, plan, edit, snap, snaps } = useEditor();
  const { book } = w;
  const places = usePlaces();
  const { state, report } = snap;
  const { religion } = state;
  const { beliefs } = plan.religion;
  const name = (b: string) => book.rules.text[String(book.get("Beliefs", b).ShortDescription)] ?? b;
  const chosen = new Set(Object.values(beliefs));
  const when = (test: (s: (typeof snaps)[number]) => boolean) => {
    const turn = snaps.find(test)?.state.turn;
    return turn === undefined ? "not within this plan" : `turn ${turn}`;
  };
  const extra = num(w.trait, "BonusReligiousBelief") === 1;
  return (
    <>
      <h3>Beliefs</h3>
      <dl className="facts">
        <div><dt>Pantheon</dt><dd>{when((s) => s.state.religion.pantheon)}</dd></div>
        <div><dt>Founded</dt><dd>{when((s) => s.state.religion.founded)}</dd></div>
        <div><dt>Enhanced</dt><dd>{when((s) => s.state.religion.enhanced)}</dd></div>
      </dl>
      {SLOTS.filter(([slot]) => slot !== "bonus" || extra).map(([slot, title, moment]) => {
        const belief = beliefs[slot];
        const missing = belief ? notSimulated(w, "Beliefs", belief) : [];
        return (
          <section key={slot} className="field">
            <h4>{title} <span>{moment}</span></h4>
            <Pick
              label={title}
              value={belief ?? ""}
              empty="Not planned"
              options={beliefsFor(book, slot).filter((b) => b === belief || !chosen.has(b)).map((b) => [b, name(b)] as const).sort((a, b) => a[1].localeCompare(b[1]))}
              onChange={(b) => edit((p) => { if (b) p.religion.beliefs[slot] = b; else delete p.religion.beliefs[slot]; })}
            />
            {belief && <p className="muted">{book.help("Beliefs", belief) || book.name("Beliefs", belief)} <Info table="Beliefs" type={belief} /></p>}
            {missing.length > 0 && <small className="gap">Not simulated: {missing.join(", ")}</small>}
          </section>
        );
      })}
      <label className="row">
        Civilizations with a pantheon before you{" "}
        <Amount label="Rival pantheons" max={20} value={plan.religion.rivalPantheons} onChange={(n) => edit((p) => { p.religion.rivalPantheons = n; })} />
      </label>
      <p className="muted">
        Another player can take a belief before you. Change the plan here when that happens. The turn a Great Prophet appears is random in the game; the plan uses the turn by which it is more likely than not.
      </p>

      <h3>Cities to convert</h3>
      <p className="muted">Missionaries go to these cities first, then to your own cities that do not follow you yet. Buy Missionaries with faith in a city’s build queue.</p>
      <ol className="queue">
        {plan.missions.map((id, n) => {
          const turn = snaps.find(({ state: s }) => {
            const there = s.cities.find((c) => c.id === id) ?? s.foreign[id];
            return there && majority(w, there.faiths, there.population) === "own";
          })?.state.turn;
          return (
            <Row key={id} what={places.name(id)} name={places.name(id)} when={turn === undefined ? "not converted" : `T${turn}`} done={turn !== undefined && turn <= state.turn} index={n} count={plan.missions.length}
              onMove={(by) => edit((p) => move(p.missions, n, by))} onRemove={() => edit((p) => { p.missions.splice(n, 1); })} />
          );
        })}
      </ol>
      <Pick label="Add a city to convert" value="" empty="Add a city…" options={[...places.foreign, ...places.own].filter(([id]) => !plan.missions.includes(id))} onChange={(id) => { if (id) edit((p) => { p.missions.push(id); }); }} />

      <h3>Followers on turn {state.turn}</h3>
      <p className="muted">
        {Math.floor(state.faith)} faith, {report.faithPerTurn >= 0 ? "+" : ""}{report.faithPerTurn} per turn
        {report.faithGoal !== null ? `. The next ${religion.pantheon ? "Great Prophet" : "pantheon"} needs ${report.faithGoal}.` : "."}
      </p>
      <table>
        <thead><tr><th>City</th><th>Yours</th><th>Pantheon</th><th>Others</th><th>None</th></tr></thead>
        <tbody>
          {report.cities.map((c) => (
            <tr key={c.id}><td>{state.cities.find((x) => x.id === c.id)!.name}</td><td>{c.followers.own}</td><td>{c.followers.pantheon}</td><td>{c.followers.other}</td><td>{c.followers.none}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
