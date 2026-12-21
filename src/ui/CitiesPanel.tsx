import { Info } from "./InfoCard.tsx";
import { useMemo, useState } from "react";
import { newId } from "../plan.ts";
import { notSimulated } from "../sim/coverage.ts";
import { productionCost, purchaseCost, wonderKind } from "../sim/empire.ts";
import { blocker, buildable, faithItems } from "../sim/options.ts";
import { jobs, specialistCount } from "../sim/people.ts";
import { faithPrice, newCity } from "../sim/religion.ts";
import type { City, Focus, QueueItem, Site, Snapshot } from "../sim/types.ts";
import { move, useEditor } from "./context.ts";
import { Amount } from "./parts.tsx";

const FOCUS: Record<Focus, string> = { balanced: "Balanced", food: "Food", production: "Production", gold: "Gold", science: "Science", culture: "Culture", faith: "Faith", people: "Great People" };

export function CitiesPanel() {
  const { w, plan, edit, site: current, selectSite, selectTile, snap, founded, made } = useEditor();
  const index = plan.sites.findIndex((s) => s.id === current);
  const site = plan.sites[index];
  if (!site) return <p>Click a tile on the map and choose “Plan a city here”.</p>;
  const city = snap.state.cities.find((c) => c.id === site.id);
  const report = snap.report.cities.find((c) => c.id === site.id);
  const change = (fn: (s: Site) => void) => edit((p) => fn(p.sites[index]!));
  const foundedOn = founded.get(site.id);
  const name = (item: QueueItem) => w.book.name(item.kind === "unit" ? "Units" : "Buildings", item.type);

  return (
    <>
      <div className="chips">
        {plan.sites.map((s, n) => (
          <button key={s.id} aria-pressed={s.id === current} onClick={() => selectSite(s.id)}>
            {n === 0 ? "★ " : ""}{s.name}
          </button>
        ))}
      </div>
      <div className="row">
        <input aria-label="City name" value={site.name} onChange={(e) => change((s) => { s.name = e.target.value; })} />
        <button onClick={() => selectTile(w.grid.index(site.x, site.y))}>({site.x}, {site.y})</button>
        {index > 0 && (
          <>
            <button aria-label="Settle earlier" title="Settle earlier" disabled={index === 1} onClick={() => edit((p) => move(p.sites, index, -1))}>↑</button>
            <button className="quiet" aria-label="Remove this city" title="Remove this city" onClick={() => edit((p) => { p.sites.splice(index, 1); })}>✕</button>
          </>
        )}
      </div>
      <p className="muted">
        {foundedOn === undefined ? "Not founded yet: no settler reaches it within this plan." : `Founded on turn ${foundedOn}.`}
      </p>
      {report && city && (
        <dl className="facts">
          <div><dt>Citizens</dt><dd>{report.population}</dd></div>
          <div><dt>Food</dt><dd>{Math.floor(report.foodStored)}/{report.foodNeeded} ({report.foodSurplus >= 0 ? "+" : ""}{report.foodSurplus})</dd></div>
          <div><dt>Production</dt><dd>{report.production}</dd></div>
          <div><dt>Gold</dt><dd>{report.gold}</dd></div>
          <div><dt>Science</dt><dd>{report.science}</dd></div>
          <div><dt>Culture</dt><dd>{report.culture}</dd></div>
          <div><dt>Faith</dt><dd>{report.faith}</dd></div>
          <div><dt>Strength</dt><dd>{report.strength}</dd></div>
          <div><dt>Capital link</dt><dd>{city.capital ? "is the capital" : report.connected ? "connected" : "none"}</dd></div>
          <div className="wide">
            <dt>Building</dt>
            <dd>{report.building ? `${w.book.name(report.building.startsWith("UNIT") ? "Units" : "Buildings", report.building)} (${report.turnsLeft ?? "∞"} turns)` : "Nothing"}</dd>
          </div>
          <div className="wide"><dt>Has</dt><dd>{city.buildings.map((b) => w.book.name("Buildings", b)).join(", ") || "No buildings"}</dd></div>
        </dl>
      )}
      <label className="row">
        Citizens focus on{" "}
        <select value={site.focus} onChange={(e) => change((s) => { s.focus = e.target.value as Focus; })}>
          {Object.entries(FOCUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {site.locked.length > 0 && (
          <button className="quiet" onClick={() => change((s) => { s.locked = []; })}>Unlock {site.locked.length} tile{site.locked.length > 1 ? "s" : ""}</button>
        )}
      </label>
      {city && <Specialists site={site} city={city} change={change} />}

      <h3>Build queue</h3>
      {site.queue.length === 0 && <p className="muted">Empty. Add something below.</p>}
      <ol className="queue">
        {site.queue.map((item, n) => {
          const turns = made.get(item.id) ?? [];
          const last = snap.report.cities.find((c) => c.id === site.id);
          const active = city?.current === item.id && last?.building === item.type;
          return (
            <li key={item.id} className={active ? "active" : turns.length > 0 && !item.repeat && turns[0]! <= snap.state.turn ? "finished" : ""}>
              <span className="what">
                {name(item)} <Info table={item.kind === "unit" ? "Units" : "Buildings"} type={item.type} />
                {item.buy && <small>bought with gold</small>}
                {item.faith && <small>bought with faith</small>}
              </span>
              <span className="when">
                {turns.length === 0 ? "not finished" : item.repeat ? `${turns.length} made, first T${turns[0]}` : `T${turns[0]}`}
              </span>
              <span className="tools">
                {item.kind === "unit" && (
                  <button aria-pressed={!!item.repeat} title="Keep building this" aria-label="Keep building this" onClick={() => change((s) => { s.queue[n]!.repeat = !item.repeat; })}>∞</button>
                )}
                {!item.faith && (
                  <button aria-pressed={!!item.buy} title="Buy with gold once affordable" aria-label="Buy with gold once affordable" onClick={() => change((s) => { s.queue[n]!.buy = !item.buy; })}>Buy</button>
                )}
                <button aria-label="Move up" disabled={n === 0} onClick={() => change((s) => move(s.queue, n, -1))}>↑</button>
                <button aria-label="Move down" disabled={n === site.queue.length - 1} onClick={() => change((s) => move(s.queue, n, 1))}>↓</button>
                <button aria-label={`Remove ${name(item)}`} onClick={() => change((s) => { s.queue.splice(n, 1); })}>✕</button>
              </span>
            </li>
          );
        })}
      </ol>
      <AddMenu
        onAdd={(kind, type, faith) => change((s) => { s.queue.push({ id: newId("q"), kind, type, ...(faith && { faith }) }); })}
      />
    </>
  );
}

/** Jobs in this city on the current turn. Left alone, the governor fills them as the focus asks. */
function Specialists({ site, city, change }: { site: Site; city: City; change: (fn: (s: Site) => void) => void }) {
  const { w } = useEditor();
  const open = jobs(w, city);
  if (open.length === 0) return null;
  return (
    <details open={site.specialists !== undefined}>
      <summary>Specialists: {specialistCount(city)} of {open.reduce((sum, j) => sum + j.slots, 0)} jobs filled</summary>
      <label className="row">
        <input type="checkbox" checked={site.specialists !== undefined} onChange={(e) => change((s) => { if (e.target.checked) s.specialists = { ...city.specialists }; else delete s.specialists; })} />
        Choose them myself
      </label>
      <div className="grid">
        {open.map((job) => (
          <label key={job.building}>
            {w.book.name("Specialists", job.specialist)} ({w.book.name("Buildings", job.building)}){" "}
            {site.specialists ? (
              <Amount label={`Specialists in ${job.building}`} max={job.slots} value={site.specialists[job.building] ?? 0} onChange={(v) => change((s) => { s.specialists![job.building] = v; })} />
            ) : (
              <span>{city.specialists[job.building] ?? 0}/{job.slots}</span>
            )}
          </label>
        ))}
      </div>
    </details>
  );
}

/** The position when the queue runs dry, which decides what can be built next. */
function whenFree(snaps: Snapshot[], siteId: string, queue: QueueItem[]): Snapshot {
  const free = snaps.find(({ state }) => {
    const city = state.cities.find((c) => c.id === siteId);
    return city && queue.every((item) => !item.repeat && city.made[item.id]);
  });
  return free ?? snaps.at(-1)!;
}

function AddMenu({ onAdd }: { onAdd: (kind: "unit" | "building", type: string, faith: boolean) => void }) {
  const { w, plan, snaps, site: siteId, learned } = useEditor();
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const site = plan.sites.find((s) => s.id === siteId)!;
  const groups = useMemo(() => {
    const { state } = whenFree(snaps, site.id, site.queue);
    const real = state.cities.find((c) => c.id === site.id);
    // A city that does not exist yet is judged as if it had just been founded.
    const city: City = real ?? newCity(site.id, site.name, w.grid.index(site.x, site.y), 0, 2);
    const queued = new Set(site.queue.filter((q) => q.kind === "building").map((q) => q.type));
    // Earlier queue items count as built, so a Library in the queue does not hide what follows it.
    const planned = { ...city, buildings: [...new Set([...city.buildings, ...queued])], population: Math.max(2, city.population) };
    const imagined = { ...state, cities: real ? state.cities.map((c) => (c.id === site.id ? planned : c)) : [...state.cities, planned] };
    const entries = buildable(w).flatMap(({ kind, row }) => {
      const type = String(row.Type);
      if (kind === "building" && planned.buildings.includes(type)) return [];
      const why = blocker(w, imagined, planned, kind, type);
      if (why?.never) return [];
      if (why?.text === "Obsolete" || why?.text === "Already built") return [];
      const tech = why?.tech ?? (row.PrereqTech as string | undefined);
      const unlock = tech ? learned.get(tech) : 0;
      const group = kind === "unit" ? "Units" : wonderKind(w, type) ? "Wonders" : "Buildings";
      return [{
        kind, type, group, unlock, faith: false,
        name: w.book.name(kind === "unit" ? "Units" : "Buildings", type),
        status: !why ? "ready" : why.tech && unlock !== undefined ? `from T${unlock}` : why.text,
        ready: !why,
        planned: !why || (why.tech !== undefined && unlock !== undefined) || !why.tech,
        cost: productionCost(w, imagined, kind, type),
        gold: purchaseCost(w, imagined, kind, type),
        missing: kind === "building" ? notSimulated(w, "Buildings", type) : [],
      }];
    });
    // Units and buildings for faith depend on your religion, so they are listed once there is a pantheon to build on.
    if (state.religion.pantheon) {
      for (const { kind, row } of faithItems(w)) {
        const type = String(row.Type);
        if (kind === "building" && planned.buildings.includes(type)) continue;
        const why = blocker(w, imagined, planned, kind, type, true);
        if (why?.never) continue;
        const price = faithPrice(w, imagined, planned, kind, type);
        entries.push({
          kind, type, group: "Bought with faith", unlock: 0, faith: true, name: w.book.name(kind === "unit" ? "Units" : "Buildings", type), status: why ? why.text : "ready",
          ready: !why, planned: !why, cost: typeof price === "number" ? price : 0, gold: null, missing: [],
        });
      }
    }
    entries.sort((a, b) => Number(b.ready) - Number(a.ready) || (a.unlock ?? 999) - (b.unlock ?? 999) || a.cost - b.cost);
    return { turn: state.turn, entries };
  }, [w, snaps, site, learned]);

  const needle = search.trim().toLowerCase();
  const visible = groups.entries.filter((e) => (needle ? e.name.toLowerCase().includes(needle) : all || e.planned));
  return (
    <>
      <h3>Add to queue</h3>
      <p className="muted">
        What {site.name} can build when its queue is finished{site.queue.some((q) => q.repeat) ? " (it never is, because an item repeats)" : ""}, on turn {groups.turn}.
      </p>
      <div className="row">
        <input type="search" placeholder="Search all units and buildings" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show not planned</label>
      </div>
      {["Units", "Buildings", "Wonders", "Bought with faith"].map((group) => {
        const entries = visible.filter((e) => e.group === group);
        return entries.length === 0 ? null : (
          <section key={group}>
            <h4>{group}</h4>
            <ul className="menu">
              {entries.map((e) => (
                <li key={e.type + e.faith} className="withinfo">
                  <button className={e.ready ? "" : "locked"} onClick={() => onAdd(e.kind, e.type, e.faith)} title={e.gold ? `${e.gold} gold to buy` : undefined}>
                    <span>{e.name}</span>
                    <small>{e.status}</small>
                    <small>{e.faith ? (e.cost ? `${e.cost} faith` : "") : `${e.cost} production`}</small>
                  </button>
                  <Info table={e.kind === "unit" ? "Units" : "Buildings"} type={e.type} />
                  {e.missing.length > 0 && <small className="gap">Not simulated: {e.missing.join(", ")}</small>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
