import { useEffect, useRef, useState, type PointerEvent } from "react";
import { cityHitPoints } from "../sim/combat.ts";
import { num } from "../sim/rulebook.ts";
import { visibleResource } from "../sim/tiles.ts";
import { seenBy, sightedBy } from "../sim/vision.ts";
import { useEditor, type Editor } from "./context.ts";

const SQRT3 = Math.sqrt(3);
const TERRAIN: Record<string, string> = {
  TERRAIN_GRASS: "#5d8a3c", TERRAIN_PLAINS: "#a59a4c", TERRAIN_DESERT: "#d9c88a", TERRAIN_TUNDRA: "#8d8f80",
  TERRAIN_SNOW: "#e6ecef", TERRAIN_COAST: "#3f86a8", TERRAIN_OCEAN: "#24557a",
};
const FEATURE: Record<string, [string, string]> = {
  FEATURE_FOREST: ["▲", "#1f4d22"], FEATURE_JUNGLE: ["♣", "#1c5c2a"], FEATURE_MARSH: ["≈", "#2f5d55"],
  FEATURE_FLOOD_PLAINS: ["≡", "#4d7a2b"], FEATURE_OASIS: ["●", "#2f8f9c"], FEATURE_ICE: ["❄", "#ffffff"],
};
const CITY_COLORS = ["#f2c14e", "#e8743b", "#b07cf0", "#48c9b0", "#f06292", "#7fb3ff", "#c0ca33", "#ff8a65"];

interface View {
  x: number;
  y: number;
  size: number;
}

/** Centre of a tile in map units, where a hexagon has side length 1. North is up. */
function center(e: Editor, i: number): [number, number] {
  const { x, y } = e.w.grid.tile(i);
  return [(x + (y & 1) / 2 + 0.5) * SQRT3, (e.w.grid.map.height - 1 - y) * 1.5 + 1];
}

export function MapView() {
  const editor = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<View>(() => {
    const [x, y] = center(editor, editor.w.start);
    return { x, y, size: 34 };
  });
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);

  useEffect(() => {
    const element = canvas.current!;
    const observer = new ResizeObserver(() => setBox({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left - rect.width / 2;
      const py = event.clientY - rect.top - rect.height / 2;
      setView((v) => {
        const size = Math.min(80, Math.max(7, v.size * Math.exp(-event.deltaY / 600)));
        return { size, x: v.x + px / v.size - px / size, y: v.y + py / v.size - py / size };
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", wheel);
    };
  }, []);

  useEffect(() => {
    const ratio = window.devicePixelRatio || 1;
    const element = canvas.current!;
    element.width = box.width * ratio;
    element.height = box.height * ratio;
    const g = element.getContext("2d")!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(g, box, view, editor);
  }, [box, view, editor]);

  const pick = (event: PointerEvent): number | null => {
    const rect = canvas.current!.getBoundingClientRect();
    const x = (event.clientX - rect.left - rect.width / 2) / view.size + view.x;
    const y = (event.clientY - rect.top - rect.height / 2) / view.size + view.y;
    const { grid } = editor.w;
    const row = grid.map.height - 1 - Math.round((y - 1) / 1.5);
    let best: number | null = null;
    let nearest = 1.05;
    for (let r = row - 1; r <= row + 1; r++) {
      const column = Math.round(x / SQRT3 - 0.5 - (r & 1) / 2);
      for (let c = column - 1; c <= column + 1; c++) {
        if (c < 0 || c >= grid.map.width || r < 0 || r >= grid.map.height) continue;
        const i = grid.index(c, r);
        const [cx, cy] = center(editor, i);
        const distance = Math.hypot(cx - x, cy - y);
        if (distance < nearest) {
          nearest = distance;
          best = i;
        }
      }
    }
    return best;
  };

  return (
    <canvas
      ref={canvas}
      className="map"
      aria-label="Map. Drag to move, scroll to zoom, click a tile for its options."
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (Math.hypot(dx, dy) > 4) d.moved = true;
        if (d.moved) setView({ ...d.view, x: d.view.x - dx / d.view.size, y: d.view.y - dy / d.view.size });
      }}
      onPointerUp={(e) => {
        if (drag.current && !drag.current.moved) {
          const tile = pick(e);
          editor.selectTile(tile);
        }
        drag.current = null;
      }}
    />
  );
}

function hexPath(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const angle = (Math.PI / 3) * k - Math.PI / 2;
    g.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
  }
  g.closePath();
}

// Sides in the neighbour order of Grid: NE, E, SE, SW, W, NW.
function edge(g: CanvasRenderingContext2D, x: number, y: number, r: number, side: number): void {
  const corner = (k: number) => [x + r * Math.cos((Math.PI / 3) * k - Math.PI / 2), y + r * Math.sin((Math.PI / 3) * k - Math.PI / 2)] as const;
  g.moveTo(...corner(side));
  g.lineTo(...corner(side + 1));
}

function draw(g: CanvasRenderingContext2D, box: { width: number; height: number }, view: View, e: Editor): void {
  const { w, snap, plan } = e;
  const { state } = snap;
  const { grid, book } = w;
  const r = view.size;
  g.fillStyle = "#10151b";
  g.fillRect(0, 0, box.width, box.height);
  const terrains = book.table("Terrains");
  const cityColor = new Map(plan.sites.map((s, n) => [s.id, CITY_COLORS[n % CITY_COLORS.length]!]));
  const place = (i: number): [number, number] => {
    const [x, y] = center(e, i);
    return [(x - view.x) * r + box.width / 2, (y - view.y) * r + box.height / 2];
  };
  const shown: { i: number; x: number; y: number }[] = [];
  const fog: typeof shown = [];
  const seen = (e.fog ? sightedBy : seenBy)(state);
  for (let i = 0; i < grid.map.tiles.length; i++) {
    const [x, y] = place(i);
    if (x > -r && y > -r && x < box.width + r && y < box.height + r) (seen(w, i) ? shown : fog).push({ i, x, y });
  }
  // Unexplored tiles stay dark, but can still be picked as a destination for a unit.
  g.fillStyle = "#171d24";
  g.strokeStyle = "#0c1015";
  g.lineWidth = 1;
  for (const { x, y } of fog) {
    hexPath(g, x, y, r - 0.5);
    g.fill();
    if (r > 10) g.stroke();
  }
  const hidden = fog;
  const label = (text: string, x: number, y: number, size: number, color: string) => {
    g.font = `600 ${size}px system-ui, sans-serif`;
    g.lineWidth = Math.max(2, size / 5);
    g.strokeStyle = "rgba(10,14,18,.85)";
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  };
  const bar = (x: number, y: number, health: number) => {
    g.fillStyle = "#14181d";
    g.fillRect(x - r * 0.32, y, r * 0.64, Math.max(3, r * 0.1));
    g.fillStyle = health > 0.5 ? "#8fd45c" : health > 0.25 ? "#f2c14e" : "#ff6b57";
    g.fillRect(x - r * 0.32, y, r * 0.64 * Math.max(0, health), Math.max(3, r * 0.1));
  };
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";

  for (const { i, x, y } of shown) {
    const tile = grid.tile(i);
    hexPath(g, x, y, r + 0.5);
    g.fillStyle = w.lakes.has(i) ? "#58a5c4" : (TERRAIN[String(terrains[tile.terrain]?.Type)] ?? "#777");
    g.fill();
    if (r > 14) {
      g.strokeStyle = "rgba(0,0,0,.18)";
      g.lineWidth = 1;
      g.stroke();
    }
    const cleared = state.tiles[i]?.cleared;
    if (tile.plot === "mountain") {
      g.fillStyle = "#5b5350";
      g.beginPath();
      g.moveTo(x, y - r * 0.6);
      g.lineTo(x + r * 0.6, y + r * 0.45);
      g.lineTo(x - r * 0.6, y + r * 0.45);
      g.fill();
      g.fillStyle = "#f3f3f3";
      g.beginPath();
      g.moveTo(x, y - r * 0.6);
      g.lineTo(x + r * 0.2, y - r * 0.25);
      g.lineTo(x - r * 0.2, y - r * 0.25);
      g.fill();
    } else if (tile.plot === "hills") {
      g.strokeStyle = "rgba(60,40,15,.65)";
      g.lineWidth = Math.max(1, r / 14);
      g.beginPath();
      g.arc(x - r * 0.22, y + r * 0.62, r * 0.28, Math.PI, 0);
      g.arc(x + r * 0.28, y + r * 0.62, r * 0.22, Math.PI, 0);
      g.stroke();
    }
    if (tile.feature && !cleared && r > 10) {
      const known = FEATURE[tile.feature];
      g.font = `${r * 0.42}px system-ui, sans-serif`;
      if (known) {
        g.fillStyle = known[1];
        g.fillText(known[0], x - r * 0.42, y - r * 0.3);
        if (tile.feature === "FEATURE_FOREST" || tile.feature === "FEATURE_JUNGLE") g.fillText(known[0], x - r * 0.12, y - r * 0.5);
      } else if (r > 20) label(book.name("Features", tile.feature), x, y - r * 0.35, r * 0.24, "#ffe9a8");
    }
  }

  // Rivers, then borders.
  g.lineCap = "round";
  g.strokeStyle = "#2f7fd1";
  g.lineWidth = Math.max(1.5, r / 9);
  g.beginPath();
  for (const { i, x, y } of shown) {
    const { river } = grid.tile(i);
    if (river.e) edge(g, x, y, r, 1);
    if (river.se) edge(g, x, y, r, 2);
    if (river.sw) edge(g, x, y, r, 3);
  }
  g.stroke();
  for (const { i, x, y } of shown) {
    const owner = state.owners[i];
    if (owner === undefined) continue;
    const color = cityColor.get(owner) ?? "#fff";
    hexPath(g, x, y, r);
    g.fillStyle = color + "22";
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.5, r / 12);
    g.beginPath();
    for (const n of grid.neighbors(i)) {
      if (state.owners[n] === owner) continue;
      const [nx, ny] = place(n);
      const side = Math.round(((Math.atan2(ny - y, nx - x) + Math.PI / 3) / (Math.PI / 3) + 6) % 6) % 6;
      edge(g, x, y, r * 0.95, side);
    }
    g.stroke();
  }

  // Other players' land, also where you have not explored, so you know where not to settle.
  const kindOf = new Map(plan.foreign.map((f) => [f.id, f.kind]));
  for (const { i, x, y } of [...hidden, ...shown]) {
    const owner = state.foreignOwners[i];
    if (owner === undefined) continue;
    const color = kindOf.get(owner) === "state" ? "#9fb3c8" : "#e0525f";
    hexPath(g, x, y, r);
    g.fillStyle = color + (seen(w, i) ? "26" : "40");
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.5, r / 12);
    g.setLineDash([5, 4]);
    g.beginPath();
    for (const n of grid.neighbors(i)) {
      if (state.foreignOwners[n] === owner) continue;
      const [nx, ny] = place(n);
      const side = Math.round(((Math.atan2(ny - y, nx - x) + Math.PI / 3) / (Math.PI / 3) + 6) % 6) % 6;
      edge(g, x, y, r * 0.95, side);
    }
    g.stroke();
    g.setLineDash([]);
  }

  // Roads join the centres of neighbouring tiles. Cities count as road.
  const hub = new Set(state.cities.map((c) => c.tile));
  for (const { i, x, y } of shown) {
    const route = state.tiles[i]?.route;
    if (!route) continue;
    for (const n of grid.neighbors(i)) {
      const other = state.tiles[n]?.route;
      if ((!other && !hub.has(n)) || (other && n < i)) continue;
      const [nx, ny] = place(n);
      if (Math.hypot(nx - x, ny - y) > r * 2) continue; // across the edge of a map that wraps around
      g.strokeStyle = route === "ROUTE_RAILROAD" ? "#3b3b3b" : "#7a5230";
      g.lineWidth = Math.max(2, r / 7);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(nx, ny);
      g.stroke();
    }
  }
  const line = (path: readonly number[], color: string, width: number, dash: number[]) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    path.forEach((i, n) => {
      const [x, y] = place(i);
      const [px, py] = n > 0 ? place(path[n - 1]!) : [x, y];
      if (n === 0 || Math.hypot(x - px, y - py) > r * 2) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();
    g.setLineDash([]);
  };
  for (const route of state.routes) line(route.path, route.kind === "gold" ? "#ffd54a" : route.kind === "food" ? "#a6e07a" : "#f0a35e", Math.max(1.5, r / 14), [3, 6]);

  // Things on tiles.
  const worked = new Set(state.cities.flatMap((c) => c.worked));
  for (const { i, x, y } of shown) {
    const change = state.tiles[i];
    const resource = visibleResource(w, state, i);
    if (resource) {
      const row = book.get("Resources", resource);
      const color = num(row, "Happiness") > 0 ? "#ffd1f3" : num(row, "ResourceUsage") === 1 ? "#ffb08a" : "#e9f5c9";
      const count = grid.tile(i).resourceCount;
      if (r > 18) label(book.name("Resources", resource) + (count > 1 ? ` ${count}` : ""), x, y + r * 0.32, Math.max(8, r * 0.27), color);
      else {
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, y + r * 0.2, Math.max(1.5, r * 0.18), 0, 7);
        g.fill();
      }
    }
    if (change?.improvement && r > 14) label(book.name("Improvements", change.improvement), x, y + r * 0.62, Math.max(7, r * 0.22), "#f5e6c4");
    if (worked.has(i) && r > 12) {
      g.fillStyle = "#b8f27c";
      g.strokeStyle = "#1c2a10";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(x + r * 0.55, y - r * 0.35, r * 0.11, 0, 7);
      g.fill();
      g.stroke();
    }
  }

  for (const site of plan.sites) {
    const i = grid.index(site.x, site.y);
    const city = state.cities.find((c) => c.id === site.id);
    const [x, y] = place(i);
    const color = cityColor.get(site.id)!;
    g.lineWidth = 2;
    g.strokeStyle = "#14181d";
    hexPath(g, x, y, r * 0.5);
    if (city) {
      g.fillStyle = color;
      g.fill();
      g.stroke();
      label(String(city.population), x, y, r * 0.5, "#fff");
    } else {
      g.setLineDash([4, 4]);
      g.strokeStyle = color;
      g.stroke();
      g.setLineDash([]);
    }
    label((city?.capital ? "★ " : "") + site.name, x, y - r * 0.78, Math.max(10, r * 0.34), city ? "#fff" : color);
  }

  for (const f of plan.foreign) {
    const i = grid.index(f.x, f.y);
    const there = state.foreign[f.id];
    const city = state.cities.find((c) => c.id === f.id);
    const [x, y] = place(i);
    hexPath(g, x, y, r * 0.5);
    g.fillStyle = city ? "#8bc34a" : f.kind === "state" ? "#6b7f8c" : "#8e3b46";
    g.fill();
    g.strokeStyle = "#14181d";
    g.lineWidth = 2;
    g.stroke();
    label(String(city?.population ?? there?.population ?? f.population), x, y, r * 0.5, "#fff");
    label(f.name, x, y - r * 0.78, Math.max(10, r * 0.34), "#ffd9d0");
    if (!city && there && there.damage > 0) bar(x, y + r * 0.6, 1 - there.damage / cityHitPoints(w, f.buildings));
  }

  if (plan.army) {
    const [x, y] = place(grid.index(plan.army.x, plan.army.y));
    label("⚑ army", x, y - r * 0.5, Math.max(10, r * 0.36), "#ff7b6b");
  }

  // A tile holds one soldier and one civilian. Only caravans and cargo ships share their city's tile.
  const trading = new Set(state.routes.map((t) => t.unit));
  const together = new Map<number, typeof state.units>();
  for (const unit of state.units) if (!trading.has(unit.id)) together.set(unit.tile, [...(together.get(unit.tile) ?? []), unit]);
  for (const [i, units] of together) {
    const [cx, cy] = place(i);
    const onCity = state.cities.some((c) => c.tile === i);
    units.forEach(({ type, damage }, n, all) => {
      const x = cx + (n - (all.length - 1) / 2) * r * 0.62;
      const y = cy + (onCity ? r * 0.72 : 0);
      const military = num(book.get("Units", type), "Combat") > 0;
      g.beginPath();
      g.arc(x, y, r * 0.3, 0, 7);
      g.fillStyle = military ? "#9c2f2f" : "#2f5f9c";
      g.fill();
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.stroke();
      if (r > 13) {
        g.font = `700 ${r * 0.27}px system-ui, sans-serif`;
        g.fillStyle = "#fff";
        g.fillText(book.name("Units", type).slice(0, 3), x, y);
      }
      if (damage > 0) bar(x, y + r * 0.34, 1 - damage / 100);
    });
  }

  const unit = state.units.find((u) => u.id === e.unit);
  if (unit) {
    const path = unit.goal !== null ? unit.path : [];
    line([unit.tile, ...path], "#ffe082", 2.5, [6, 5]);
    const [x, y] = place(unit.tile);
    g.beginPath();
    g.arc(x, y, r * 0.5, 0, 7);
    g.stroke();
  }
  if (e.tile !== null) {
    const [x, y] = place(e.tile);
    hexPath(g, x, y, r * 0.97);
    g.strokeStyle = "#ffffff";
    g.lineWidth = 3;
    g.stroke();
  }
}
