import type { RulesRow } from "../rules/index.ts";
import { useMemo, useState } from "react";
import { notSimulated } from "../sim/coverage.ts";
import { num, str } from "../sim/rulebook.ts";
import { nextStep, policyChain } from "../sim/simulate.ts";
import { move, useEditor } from "./context.ts";
import { Info } from "./InfoCard.tsx";
import { Tree, type TreeNode } from "./Tree.tsx";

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
  const nodes = useMemo(() => {
    const have = new Set([...start, ...planned]);
    return w.book
      .table("Technologies")
      .filter((row) => num(row, "Disable") !== 1)
      .map((row): TreeNode => {
        const type = String(row.Type);
        const needs = w.book.rows("Technology_PrereqTechs", "TechType", type).map((r) => String(r.PrereqTech));
        const sub = (unlocks.get(type) ?? []).join(", ");
        return {
          type,
          x: num(row, "GridX"),
          y: num(row, "GridY"),
          label: name(type),
          sub,
          needs,
          state: start.includes(type) ? "known" : planned.includes(type) ? "planned" : needs.every((t) => have.has(t)) ? "open" : "locked",
          dim: !!needle && !`${name(type)} ${sub}`.toLowerCase().includes(needle),
          extra: <Info table="Technologies" type={type} />,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, start, planned, unlocks, needle]);
  const firstOpen = Math.min(...nodes.filter((n) => n.state === "open").map((n) => n.x));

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
              <span className="what">
                {name(tech)} <Info table="Technologies" type={tech} />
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
      <p className="muted small">Lines show what each technology needs. Point at one to light up its whole chain; choosing it adds every step on the way.</p>
      <input type="search" placeholder="Search, e.g. “Catapult” or “iron”" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Legend />
      <Tree
        label="Technology tree"
        nodes={nodes}
        width={150}
        height={44}
        gapX={28}
        gapY={8}
        startColumn={Number.isFinite(firstOpen) ? firstOpen : undefined}
        onPick={(t) => edit((p) => { p.research.push(t); })}
      />
    </>
  );
}

export function PoliciesPanel() {
  const { w, plan, edit, learned, turn, snap, snaps } = useEditor();
  const { book } = w;
  const eraId = (era: string) => num(book.find("Eras", era), "ID");
  const eraOf = (techs: readonly string[]) => Math.max(0, ...techs.map((t) => eraId(String(book.get("Technologies", t).Era))));
  const reached = eraOf(snap.state.techs);
  /** First turn the plan reaches an era, if it does. */
  const reachedOn = (era: string) => snaps.find((s) => eraOf(s.state.techs) >= eraId(era))?.state.turn;
  const planned: string[] = [];
  for (const goal of plan.policies) planned.push(...policyChain(w, planned, goal));
  const name = (p: string) => book.name("Policies", p);
  const adopted = (policy: string) => planned.includes(policy);
  const branchNodes = (branch: RulesRow): TreeNode[] => {
    const type = String(branch.Type);
    const opener = str(branch, "FreePolicy");
    const era = str(branch, "EraPrereq");
    let blocked: string | undefined;
    if (era && eraId(era) > reached) {
      const on = reachedOn(era);
      blocked = on === undefined ? `Needs the ${book.name("Eras", era)}` : `Needs the ${book.name("Eras", era)} (turn ${on})`;
    }
    const members = book.rows("Policies", "PolicyBranchType", type).filter((p) => p.Type !== branch.FreeFinishingPolicy && p.Type !== opener);
    const xs = members.map((p) => num(p, "GridX"));
    const node = (policy: string, x: number, y: number, needs: string[]): TreeNode => {
      const missing = notSimulated(w, "Policies", policy);
      return {
        type: policy,
        x,
        y,
        label: name(policy),
        needs,
        state: adopted(policy) ? "planned" : needs.every(adopted) && !blocked ? "open" : "locked",
        blocked: adopted(policy) ? undefined : blocked,
        extra: (
          <>
            <Info table="Policies" type={policy} />
            {missing.length > 0 && <i className="gapmark" title={`Not simulated: ${missing.join(", ")}`}>!</i>}
          </>
        ),
      };
    };
    const out = members.map((p) => {
      const policy = String(p.Type);
      const needs = book.rows("Policy_PrereqPolicies", "PolicyType", policy).map((r) => String(r.PrereqPolicy));
      return node(policy, num(p, "GridX"), num(p, "GridY"), needs.length || !opener ? needs : [opener]);
    });
    if (opener) out.unshift(node(opener, Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.min(...members.map((p) => num(p, "GridY"))) - 1, []));
    return out;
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
              <span className="what">{name(policy)} <Info table="Policies" type={policy} />{n < 0 && <small>required</small>}</span>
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
      <p className="muted small">
        Each branch opens with the top policy; lines show what each one needs. Choosing one adds its requirements for you.
        Later branches open once your research reaches their era by the turn shown on the timeline (turn {turn}).
      </p>
      <Legend />
      {book.table("PolicyBranchTypes").filter((b) => num(b, "PurchaseByLevel") !== 1).map((branch) => {
        const type = String(branch.Type);
        const era = str(branch, "EraPrereq");
        const opener = str(branch, "FreePolicy");
        const locked = !!era && eraId(era) > reached;
        return (
          <section key={type}>
            <h4 className={locked ? "muted" : ""}>
              {book.name("PolicyBranchTypes", type)}{era ? ` (${book.name("Eras", era)}${locked ? ", not reached yet" : ""})` : ""}
              {opener && <> <Info table="Policies" type={opener} /></>}
            </h4>
            <Tree label={`${book.name("PolicyBranchTypes", type)} policies`} nodes={branchNodes(branch)} width={66} height={52} gapX={6} gapY={14} flow="down" onPick={(policy) => edit((p) => { p.policies.push(policy); })} />
          </section>
        );
      })}
    </>
  );
}

function Legend() {
  return (
    <p className="legend">
      <span className="node known">Known</span>
      <span className="node planned">Planned</span>
      <span className="node open">Can take next</span>
      <span className="node locked">Needs more first</span>
    </p>
  );
}
