import { createContext, useContext } from "react";
import type { Tab } from "./EditorScreen.tsx";
import type { PlanFile } from "../plan.ts";
import type { Plan, Snapshot } from "../sim/types.ts";
export { indexSnapshots } from "../compare.ts";
import type { World } from "../sim/world.ts";
import type { InfoRef } from "./describe.ts";

export interface Editor {
  w: World;
  file: PlanFile;
  plan: Plan;
  snaps: Snapshot[];
  snap: Snapshot;
  turn: number;
  setTurn: (turn: number) => void;
  /** Changes the plan. Every edit can be undone. */
  edit: (change: (draft: Plan) => void) => void;
  update: (file: PlanFile) => void;
  tile: number | null;
  selectTile: (tile: number | null) => void;
  unit: string | null;
  selectUnit: (id: string | null) => void;
  site: string;
  selectSite: (id: string) => void;
  openTab: (tab: Tab) => void;
  /** Entries opened in the details card, last one shown. */
  info: InfoRef[];
  /** Opens an entry's details (null closes the card). `follow` keeps the previous one for Back. */
  showInfo: (ref: InfoRef | null, follow?: boolean) => void;
  backInfo: () => void;
  /** First turn each technology or policy is owned. */
  learned: Map<string, number>;
  /** Show only what the plan's units and cities have seen so far, not what the save had explored. */
  fog: boolean;
  setFog: (fog: boolean) => void;
  /** Turns on which copies of a queue item appear. */
  made: Map<string, number[]>;
  founded: Map<string, number>;
}

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("No plan is open");
  return editor;
}

export function move<T>(list: T[], from: number, by: number): void {
  const to = from + by;
  if (to < 0 || to >= list.length) return;
  list.splice(to, 0, ...list.splice(from, 1));
}
