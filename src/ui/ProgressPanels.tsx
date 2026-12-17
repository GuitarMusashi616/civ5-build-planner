import { useMemo, useState } from "react";
import { notSimulated } from "../sim/coverage.ts";
import { num, str } from "../sim/rulebook.ts";
import { nextStep, policyChain } from "../sim/simulate.ts";
import { move, useEditor } from "./context.ts";

/** Every technology in the order the plan studies it, including requirements. */
function order(w: Parameters<typeof nextStep>[0], start: string[], goals: string[]): string[] {
  const known = [...start];
  for (const goal of goals) for (let next = nextStep(w, known, goal); next; next = nextStep(w, known, goal)) known.push(next);
  return known.slice(start.length);
}

export function ResearchPanel() {
  const { w, plan, edit, snaps, learned, turn } = useEditor();
  const [search, setSearch] = useState("");
  const start = snaps[0]!.state.techs;
  const planned = useMemo(() => order(w, start, plan.research), [w, start, plan.research]);
  const unlocks = useMemo(() => {
    const out = new Map<string, string[]>();
    const add = (rows: Iterable<{ [k: string]: unknown }>, table: string) => {
      for (const row of rows) {
        const tech = row.PrereqTech;
        if (typeof tech === "string" && Number(row.Cost) > 0) out.set(tech, [...(out.get(tech) ?? []), w.book.name(table, String(row.Type))]);
      }
    };
    add(w.units.values(), "Units");
    add(w.buildings.values(), "Buildings");
    for (const row of w.book.table("Resources")) {
      const tech = str(row, "TechReveal");
      if (tech) out.set(tech, [...(out.get(tech) ?? []), `reveals ${w.book.name("Resources", String(row.Type))}`]);
    }
    return out;
  }, [w]);
  const name = (t: string) => w.book.name("Technologies", t);
  const needle = search.trim().toLowerCase();
  const others = w.book
    .table("Technologies")
    .map((row) => ({ type: String(row.Type), era: String(row.Era), cost: num(row, "Cost") }))
    .filter((t) => num(w.book.get("Technologies", t.type), "Disable") !== 1 && !start.includes(t.type) && !planned.includes(t.type))
    .filter((t) => !needle || `${name(t.type)} ${(unlocks.get(t.type) ?? []).join(" ")}`.toLowerCase().includes(needle))
    .sort((a, b) => a.cost - b.cost);
  const eras = [...new Set(others.map((t) => t.era))];

  return (
    <>
      <h3>Research order</h3>
      {planned.length === 0 && <p className="muted">Nothing planned. Choose a goal below; what it requires is added for you.</p>}
      <ol className="queue">
        {planned.map((tech) => {
          const n = plan.research.indexOf(tech);
          const when = learned.get(tech);
          return (
            <li key={tech} className={when !== undefined && when <= turn ? "finished" : ""}>
              <span className="what" title={(unlocks.get(tech) ?? []).join(", ")}>
                {name(tech)}
                {n < 0 && <small>required</small>}
              </span>
              <span className="when">{when === undefined ? "not finished" : `T${when}`}</span>
              <span className="tools">
                <button aria-label="Earlier" disabled={n === 0} onClick={() => edit((p) => { if (n < 0) p.research.unshift(tech); else move(p.research, n, -1); })}>↑</button>
                {n >= 0 && (
                  <>
                    <button aria-label="Later" disabled={n === plan.research.length - 1} onClick={() => edit((p) => move(p.research, n, 1))}>↓</button>
                    <button aria-label={`Remove ${name(tech)}`} onClick={() => edit((p) => { p.research.splice(n, 1); })}>✕</button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <h3>Add a goal</h3>
      <input type="search" placeholder="Search, e.g. “Catapult” or “iron”" value={search} onChange={(e) => setSearch(e.target.value)} />
      {eras.map((era) => (
        <section key={era}>
          <h4>{w.book.name("Eras", era)}</h4>
          <ul className="menu">
            {others.filter((t) => t.era === era).map((t) => (
              <li key={t.type}>
                <button onClick={() => edit((p) => { p.research.push(t.type); })}>
                  <span>{name(t.type)}</span>
                  <small className="clip">{(unlocks.get(t.type) ?? []).join(", ")}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function PoliciesPanel() {
  const { w, plan, edit, learned, turn } = useEditor();
  const { book } = w;
  const planned: string[] = [];
  for (const goal of plan.policies) planned.push(...policyChain(w, planned, goal));
  const name = (p: string) => book.name("Policies", p);
  const row = (policy: string) => {
    const missing = notSimulated(w, "Policies", policy);
    return (
      <li key={policy}>
        <button title={book.help("Policies", policy)} disabled={planned.includes(policy)} onClick={() => edit((p) => { p.policies.push(policy); })}>
          <span>{name(policy)}</span>
          <small>{planned.includes(policy) ? "planned" : ""}</small>
        </button>
        {missing.length > 0 && <small className="gap">Not simulated: {missing.join(", ")}</small>}
      </li>
    );
  };
  return (
    <>
      <h3>Policy order</h3>
      {planned.length === 0 && <p className="muted">Nothing planned. Choose a policy below; its opener and requirements are added for you.</p>}
      <ol className="queue">
        {planned.map((policy) => {
          const n = plan.policies.indexOf(policy);
          const when = learned.get(policy);
          return (
            <li key={policy} className={when !== undefined && when <= turn ? "finished" : ""}>
              <span className="what" title={book.help("Policies", policy)}>{name(policy)}{n < 0 && <small>required</small>}</span>
              <span className="when">{when === undefined ? "not adopted" : `T${when}`}</span>
              <span className="tools">
                {n >= 0 && (
                  <>
                    <button aria-label="Earlier" disabled={n === 0} onClick={() => edit((p) => move(p.policies, n, -1))}>↑</button>
                    <button aria-label="Later" disabled={n === plan.policies.length - 1} onClick={() => edit((p) => move(p.policies, n, 1))}>↓</button>
                    <button aria-label={`Remove ${name(policy)}`} onClick={() => edit((p) => { p.policies.splice(n, 1); })}>✕</button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <h3>Add a policy</h3>
      {book.table("PolicyBranchTypes").filter((b) => num(b, "PurchaseByLevel") !== 1).map((branch) => {
        const type = String(branch.Type);
        const opener = str(branch, "FreePolicy");
        const era = str(branch, "EraPrereq");
        return (
          <section key={type}>
            <h4>{book.name("PolicyBranchTypes", type)}{era ? ` (${book.name("Eras", era)})` : ""}</h4>
            <ul className="menu">
              {opener && row(opener)}
              {book.rows("Policies", "PolicyBranchType", type).filter((p) => p.Type !== branch.FreeFinishingPolicy).map((p) => row(String(p.Type)))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
