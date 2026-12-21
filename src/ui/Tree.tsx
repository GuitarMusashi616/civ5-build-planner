import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type NodeState = "known" | "planned" | "open" | "locked";

export interface TreeNode {
  type: string;
  /** Column and row on the grid; columns run left to right in the order things can be learned. */
  x: number;
  y: number;
  label: string;
  sub?: string;
  state: NodeState;
  /** Types that must come first. */
  needs: string[];
  dim?: boolean;
  /** Why it cannot be chosen yet, such as an era not reached. */
  blocked?: string;
  extra?: ReactNode;
}

interface Props {
  nodes: TreeNode[];
  width: number;
  height: number;
  gapX: number;
  gapY: number;
  onPick: (type: string) => void;
  /** Scroll so this column is in view when the tree first draws. */
  startColumn?: number;
  label: string;
  /** Which way requirements flow: technologies read left to right, policies top to bottom. */
  flow?: "right" | "down";
}

/** Everything a node needs, directly or through its requirements. */
function ancestors(byType: Map<string, TreeNode>, type: string, out = new Set<string>()): Set<string> {
  for (const need of byType.get(type)?.needs ?? []) {
    if (out.has(need)) continue;
    out.add(need);
    ancestors(byType, need, out);
  }
  return out;
}

/**
 * A prerequisite tree: each box sits in its column, with lines from what it needs.
 * Pointing at a box lights up the whole chain that leads to it.
 */
export function Tree(props: Props) {
  const [big, setBig] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  // The map area exists only once the page has drawn, so find it afterwards.
  useEffect(() => setHost(document.getElementById("stage-overlay")), []);
  useEffect(() => {
    if (!big) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setBig(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [big]);
  if (big && host) {
    const scale = 1.35;
    return (
      <>
        <p className="treebar"><span className="muted small">{props.label} is open over the map.</span><button onClick={() => setBig(false)}>Close larger view</button></p>
        {createPortal(
          <div className="treeview" role="dialog" aria-label={props.label}>
            <header><strong>{props.label}</strong><span className="grow" /><button onClick={() => setBig(false)}>Close ✕</button></header>
            <TreeBody {...props} width={Math.round(props.width * (props.flow === "down" ? 2 : scale))} height={Math.round(props.height * scale)} gapX={Math.round(props.gapX * 2)} gapY={Math.round(props.gapY * 2)} big />
          </div>,
          host,
        )}
      </>
    );
  }
  return (
    <>
      {host && <p className="treebar"><button className="quiet" onClick={() => setBig(true)}>⤢ Larger view</button></p>}
      <TreeBody {...props} />
    </>
  );
}

function TreeBody({ nodes, width, height, gapX, gapY, onPick, startColumn, label, flow = "right", big = false }: Props & { big?: boolean }) {
  const [focus, setFocus] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const byType = useMemo(() => new Map(nodes.map((n) => [n.type, n])), [nodes]);
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const left = (n: TreeNode) => (n.x - minX) * (width + gapX);
  const top = (n: TreeNode) => (n.y - minY) * (height + gapY);
  const totalW = Math.max(...nodes.map(left)) + width;
  const totalH = Math.max(...nodes.map(top)) + height;
  const chain = useMemo(() => (focus ? ancestors(byType, focus).add(focus) : null), [byType, focus]);

  useLayoutEffect(() => {
    if (scroller.current && startColumn !== undefined) scroller.current.scrollLeft = Math.max(0, (startColumn - minX) * (width + gapX) - 12);
    // Only when the tree first appears; later edits keep the reader's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={big ? "tree big" : "tree"} ref={scroller} role="group" aria-label={label}>
      <div className="tree-canvas" style={{ width: totalW, height: totalH }}>
        <svg width={totalW} height={totalH} aria-hidden="true">
          {nodes.flatMap((n) =>
            n.needs.map((need) => {
              const from = byType.get(need);
              if (!from) return null;
              const d =
                flow === "down"
                  ? `M${left(from) + width / 2},${top(from) + height} V${top(n) - gapY / 2} H${left(n) + width / 2} V${top(n)}`
                  : `M${left(from) + width},${top(from) + height / 2} H${left(n) - gapX / 2} V${top(n) + height / 2} H${left(n)}`;
              const lit = chain?.has(n.type) && chain.has(need);
              const cls = lit ? "lit" : from.state === "known" || from.state === "planned" ? "met" : "";
              return <path key={`${need}>${n.type}`} d={d} className={cls} />;
            }),
          )}
        </svg>
        {nodes.map((n) => (
          <div
            key={n.type}
            className={`node ${n.state}${n.dim ? " dim" : ""}${chain?.has(n.type) ? " lit" : ""}`}
            style={{ left: left(n), top: top(n), width, height }}
            onMouseEnter={() => setFocus(n.type)}
            onMouseLeave={() => setFocus((f) => (f === n.type ? null : f))}
          >
            <button
              disabled={n.state === "known" || n.state === "planned" || !!n.blocked}
              onFocus={() => setFocus(n.type)}
              onBlur={() => setFocus((f) => (f === n.type ? null : f))}
              onClick={() => onPick(n.type)}
              title={n.blocked ? `${n.label}: ${n.blocked}` : n.sub ? `${n.label}: ${n.sub}` : n.label}
            >
              <span>{n.label}</span>
              {(n.blocked ?? n.sub) && <small>{n.blocked ?? n.sub}</small>}
            </button>
            {n.extra}
          </div>
        ))}
      </div>
    </div>
  );
}
