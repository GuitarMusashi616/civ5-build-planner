import type { ReactNode } from "react";
import { useEditor } from "./context.ts";

/** A dropdown over [value, label] pairs. `empty` adds a first entry that stands for nothing chosen. */
export function Pick(props: { label: string; value: string; options: readonly (readonly [string, string])[]; empty?: string; onChange: (value: string) => void }) {
  return (
    <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      {props.empty !== undefined && <option value="">{props.empty}</option>}
      {props.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  );
}

export function Amount(props: { label: string; value: number; min?: number; max?: number; onChange: (value: number) => void }) {
  const { min = 0, max = 9999 } = props;
  return (
    <input type="number" aria-label={props.label} min={min} max={max} value={props.value} onChange={(e) => props.onChange(Math.min(max, Math.max(min, Math.round(Number(e.target.value) || 0))))} />
  );
}

export function Remove({ what, onClick }: { what: string; onClick: () => void }) {
  return <button className="quiet" aria-label={`Remove ${what}`} title="Remove" onClick={onClick}>✕</button>;
}

/** One entry of an ordered list that can be moved and removed. */
export function Row(props: { what: ReactNode; when?: ReactNode; done?: boolean; index: number; count: number; name: string; onMove: (by: number) => void; onRemove: () => void }) {
  return (
    <li className={props.done ? "finished" : ""}>
      <span className="what">{props.what}</span>
      {props.when !== undefined && <span className="when">{props.when}</span>}
      <span className="tools">
        <button aria-label={`Move ${props.name} up`} disabled={props.index === 0} onClick={() => props.onMove(-1)}>↑</button>
        <button aria-label={`Move ${props.name} down`} disabled={props.index === props.count - 1} onClick={() => props.onMove(1)}>↓</button>
        <button aria-label={`Remove ${props.name}`} onClick={props.onRemove}>✕</button>
      </span>
    </li>
  );
}

/** Names of your planned cities and of other players' cities, by ID. */
export function usePlaces() {
  const { plan } = useEditor();
  const own = plan.sites.map((s) => [s.id, s.name] as const);
  const foreign = plan.foreign.map((f) => [f.id, f.name] as const);
  const names = new Map([...own, ...foreign]);
  return { own, foreign, name: (id: string) => names.get(id) ?? "a removed city" };
}
