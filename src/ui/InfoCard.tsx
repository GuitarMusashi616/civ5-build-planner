import { useMemo } from "react";
import { useEditor } from "./context.ts";
import { describe, type InfoRef } from "./describe.ts";

/** A small button that opens the details card for one entry of the rules. */
export function Info({ table, type }: InfoRef) {
  const { w, info, showInfo } = useEditor();
  const open = info.at(-1);
  const pressed = open?.table === table && open.type === type;
  const name = w.book.name(table, type);
  return (
    <button
      type="button"
      className="info"
      aria-pressed={pressed}
      aria-label={`About ${name}`}
      title={`About ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        showInfo(pressed ? null : { table, type });
      }}
    >
      i
    </button>
  );
}

/** What the entry the player asked about does, unlocks and needs. Linked entries open in place; Back returns. */
export function InfoCard() {
  const { w, info, showInfo, backInfo } = useEditor();
  const current = info.at(-1);
  const d = useMemo(() => (current ? describe(w, current) : null), [w, current]);
  if (!d) return null;
  return (
    <section className="infocard" aria-label={`About ${d.title}`}>
      <header>
        {info.length > 1 && <button className="quiet" aria-label="Back" onClick={backInfo}>←</button>}
        <div className="grow">
          <strong>{d.title}</strong> <small className="muted">{d.kind}</small>
        </div>
        <button className="quiet" aria-label="Close details" onClick={() => showInfo(null)}>✕</button>
      </header>
      {d.facts.length > 0 && (
        <dl className="infofacts">
          {d.facts.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      )}
      {d.text.map((p, i) => <p key={i}>{p}</p>)}
      {d.sections.map((section) => (
        <div key={section.label} className="infosection">
          <h4>{section.label}</h4>
          {section.text.map((p, i) => <p key={i}>{p}</p>)}
          {section.effects.length > 0 && (
            <ul className="effects" aria-label={`Effects of ${section.label}`}>
              {section.effects.map((e, i) => (
                <li key={i} className={e.simulated ? "" : "unsimulated"} title={e.simulated ? "The planner plays this out" : "The planner does not simulate this"}>
                  {e.text}{!e.simulated && <small> (not simulated)</small>}
                </li>
              ))}
            </ul>
          )}
          {section.effects.length === 0 && section.text.length === 0 && <p className="muted small">No effects of its own.</p>}
        </div>
      ))}
      {d.links.map((group) => (
        <div key={group.label} className="infolinks">
          <h4>{group.label}</h4>
          <ul>
            {group.items.map((item) => (
              <li key={item.table + item.type + item.name}>
                {item.type ? <button className="link" onClick={() => showInfo({ table: item.table, type: item.type }, true)}>{item.name}</button> : <span>{item.name}</span>}
                {item.note && <small className="muted"> {item.note}</small>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {d.notSimulated.length > 0 && <p className="gap">The planner does not simulate: {d.notSimulated.join(", ")}</p>}
    </section>
  );
}
