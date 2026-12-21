import { useCallback, useEffect, useMemo, useState } from "react";
import { emptyPlan, newId, PLAN_FORMAT, readPlanFile, rushPlan, type PlanFile } from "../plan.ts";
import { mapTypeNames } from "../rules/index.ts";
import { parseSave, type Save } from "../save/index.ts";
import type { Rulebook } from "../sim/rulebook.ts";
import { createWorld } from "../sim/world.ts";
import { EditorScreen } from "./EditorScreen.tsx";
import { DATABASE, loadRules, readRules, TEXTS } from "./rules.ts";
import { deletePlan, listPlans, listShared, openPlan, openShared, savePlan, type SharedPlan, type StoredPlan } from "./store.ts";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App() {
  const [book, setBook] = useState<Rulebook | null | undefined>(undefined);
  const [file, setFile] = useState<PlanFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadRules().then(setBook, (e) => setError(message(e)));
  }, []);
  const close = useCallback(() => setFile(null), []);
  if (error) return <main className="home"><h1>Civ 5 build planner</h1><p className="error">{error}</p></main>;
  if (book === undefined) return <main className="home"><p>Loading the game rules…</p></main>;
  if (book === null) return <Setup onReady={setBook} />;
  if (file) return <EditorScreen key={file.id} book={book} initial={file} onClose={close} onOpen={setFile} />;
  return <Home book={book} onOpen={setFile} />;
}

/** First visit: the rules belong to Firaxis, so each player reads them from their own copy of the game. */
function Setup({ onReady }: { onReady: (book: Rulebook) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setProblem(null);
    readRules([...files]).then(onReady, (e) => {
      setProblem(message(e));
      setBusy(false);
    });
  };
  return (
    <main className="home" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); read(e.dataTransfer.files); }}>
      <h1>Civ 5 build planner</h1>
      <p>Plan a Civilization V: Brave New World game on your own map. Queue builds, research and policies, march units, and follow the plan turn by turn.</p>
      <h2>First, read the rules from your game</h2>
      <p>The planner uses the rules of your own copy of the game. You do this once per browser. The files stay on this computer; nothing is uploaded.</p>
      <ol>
        <li>Start Civ 5 with Brave New World once, then quit.</li>
        <li>Open <code>Documents\My Games\Sid Meier's Civilization 5\cache</code>.</li>
        <li>Choose <code>{DATABASE}</code> and <code>{TEXTS}</code> together.</li>
      </ol>
      {problem && <p className="error">{problem}</p>}
      <label className="file">
        {busy ? "Reading the rules…" : "Choose both files…"} <input type="file" multiple accept=".db,.json" disabled={busy} onChange={(e) => read(e.target.files)} />
      </label>
      <p className="muted">
        This is a fan project. It is not made or endorsed by Firaxis or 2K. <a href="https://github.com/GuitarMusashi616/civ5-build-planner">Source code</a>
      </p>
    </main>
  );
}

/** Shipped with the page so anyone can start planning without the game files. */
const DEFAULT_SAVE = "Rome_Start";

/** Plans shipped with the page (in public/examples) so anyone can see what a finished plan looks like. */
const EXAMPLES = [
  { file: "ai-rome", name: "AI Rome plan", about: "Written by an AI through the MCP tools, on the built-in Rome start map." },
];

interface SaveEntry {
  key: string;
  name: string;
  modified: number;
}

function Home({ book, onOpen }: { book: Rulebook; onOpen: (file: PlanFile) => void }) {
  const [plans, setPlans] = useState<StoredPlan[]>([]);
  const [shared, setShared] = useState<SharedPlan[]>([]);
  const [saves, setSaves] = useState<SaveEntry[]>([]);
  const [save, setSave] = useState<{ name: string; save: Save } | null>(null);
  const [preset, setPreset] = useState<Save | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}${DEFAULT_SAVE}.Civ5Save`)
      .then((r) => {
        if (!r.ok) throw new Error(`The built-in map could not be loaded (${r.status}).`);
        return r.arrayBuffer();
      })
      .then((bytes) => setPreset(parseSave(new Uint8Array(bytes), mapTypeNames(book.rules))))
      .catch((e) => setProblem(message(e)));
    listPlans().then(setPlans, (e) => setProblem(`Could not read saved plans: ${message(e)}`));
    listShared().then(setShared, () => setShared([]));
    if (!import.meta.env.DEV) return; // Only the local server can list your saves.
    fetch("/api/saves")
      .then((r) => (r.headers.get("Content-Type")?.includes("json") ? r.json() : []))
      .then((list: SaveEntry[]) => setSaves(list), () => setSaves([])); // Optional: you can always pick a file instead.
  }, []);

  const read = async (name: string, data: Promise<ArrayBuffer>) => {
    setProblem(null);
    try {
      const bytes = new Uint8Array(await data);
      if (name.endsWith(".json")) onOpen({ ...readPlanFile(new TextDecoder().decode(bytes)), id: newId("p") });
      else setSave({ name, save: parseSave(bytes, mapTypeNames(book.rules)) });
    } catch (e) {
      setProblem(`${name}: ${message(e)}`);
    }
  };
  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void read(file.name, file.arrayBuffer());
  };

  return (
    <main
      className="home"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        pick(e.dataTransfer.files);
      }}
    >
      <h1>Civ 5 build planner</h1>
      {problem && <p className="error">{problem}</p>}
      {save ? (
        <NewPlan key={save.name} book={book} {...save} onOpen={onOpen} onCancel={() => setSave(null)} />
      ) : (
        <>
          <section>
            <h2>AI plans</h2>
            <p className="muted">Open one to see what a finished plan looks like. Your changes are saved as your own copy.</p>
            <ul className="cards">
              {EXAMPLES.map((x) => (
                <li key={x.file}>
                  <button className="card" onClick={() => void read(`${x.file}.json`, fetch(`${import.meta.env.BASE_URL}examples/${x.file}.civ5plan.json`).then((r) => {
                    if (!r.ok) throw new Error(`The plan could not be loaded (${r.status}).`);
                    return r.arrayBuffer();
                  }))}>
                    <strong>{x.name}</strong>
                    <span>{x.about}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {plans.length > 0 && (
            <section>
              <h2>Your plans</h2>
              <ul className="cards">
                {plans.map((p) => (
                  <li key={p.id}>
                    <button
                      className="card"
                      onClick={() => {
                        try {
                          onOpen(openPlan(p));
                        } catch (e) {
                          setProblem(`${p.name}: ${message(e)}`);
                        }
                      }}
                    >
                      <strong>{p.name}</strong>
                      <span>{new Date(p.modified).toLocaleString()}</span>
                    </button>
                    <button
                      className="quiet"
                      aria-label={`Delete ${p.name}`}
                      onClick={() => {
                        if (!confirm(`Delete the plan "${p.name}"? This cannot be undone.`)) return;
                        deletePlan(p.id).then(() => setPlans((all) => all.filter((x) => x.id !== p.id)), (e) => setProblem(message(e)));
                      }}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {shared.some((p) => !plans.some((x) => x.id === p.id)) && (
            <section>
              <h2>Plans folder</h2>
              <p className="muted">Shared with the MCP server, so an AI can read and write these. Open one here and its changes show up as the AI makes them.</p>
              <ul className="cards">
                {shared.filter((p) => !plans.some((x) => x.id === p.id)).map((p) => (
                  <li key={p.id}>
                    <button className="card" onClick={() => openShared(p.id).then(onOpen, (e) => setProblem(`${p.name}: ${message(e)}`))}>
                      <strong>{p.name}</strong>
                      <span>{new Date(p.modified).toLocaleString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {preset ? (
            <NewPlan key={DEFAULT_SAVE} book={book} name={`New plan on the ${DEFAULT_SAVE.replace("_", " ")} map`} save={preset} onOpen={onOpen} />
          ) : (
            <p>Loading the built-in map…</p>
          )}
          <section>
            <h2>Or use your own map</h2>
            <p>
              Start a game in Civ 5, then choose its autosave from turn 0 (named “AutoSave_Initial”). Files stay on this computer.
            </p>
            <label className="file">
              Choose a save or plan file… <input type="file" accept=".Civ5Save,.json" onChange={(e) => pick(e.target.files)} />
            </label>
            {saves.length > 0 && (
              <ul className="cards">
                {saves.map((s) => (
                  <li key={s.key}>
                    <button
                      className="card"
                      onClick={() =>
                        void read(
                          s.name,
                          fetch(`/api/saves/${encodeURIComponent(s.key)}`).then((r) => {
                            if (!r.ok) throw new Error("The save could not be read.");
                            return r.arrayBuffer();
                          }),
                        )
                      }
                    >
                      <strong>{s.name}{/Initial_0000/.test(s.name) && <em className="tag">start of a game</em>}</strong>
                      <span>{new Date(s.modified).toLocaleString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function NewPlan(props: { book: Rulebook; name: string; save: Save; onOpen: (file: PlanFile) => void; onCancel?: () => void }) {
  const { book, save } = props;
  const { header } = save;
  const [civ, setCiv] = useState(header.civilization);
  const [reveal, setReveal] = useState(false);
  const civs = useMemo(
    () =>
      book
        .table("Civilizations")
        .filter((row) => row.Playable === 1)
        .map((row) => ({ type: String(row.Type), name: book.rules.text[String(row.ShortDescription)] ?? String(row.Type) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [book],
  );
  const create = (example: boolean) => {
    const map = reveal ? { ...save.map, tiles: save.map.tiles.map((t) => ({ ...t, explored: true })) } : save.map;
    const changed = { ...header, civilization: civ };
    const w = createWorld(book, changed, map);
    const file: PlanFile = {
      format: PLAN_FORMAT,
      id: newId("p"),
      name: `${civs.find((c) => c.type === civ)?.name ?? "New"} ${example ? "rush" : "plan"}`,
      turns: 120,
      header: changed,
      map,
      plan: example ? rushPlan(w, (i) => map.tiles[i]!.explored) : emptyPlan(w),
      ticked: [],
    };
    void savePlan(file).catch((e) => alert(`The plan could not be stored in this browser: ${message(e)}`));
    props.onOpen(file);
  };
  return (
    <section>
      <h2>{props.name}</h2>
      <p>
        {[book.name("Civilizations", header.civilization), book.name("HandicapInfos", header.handicap), book.name("GameSpeeds", header.gameSpeed), book.name("Worlds", header.worldSize)].join(" · ")}
        {" · "}turn {header.turn}
      </p>
      {header.turn > 0 && (
        <p className="notice">
          This save is from turn {header.turn}. The plan still starts at turn 0 from your first city, because the planner cannot continue from the middle of a game yet.
        </p>
      )}
      <label className="row">
        Play as{" "}
        <select value={civ} onChange={(e) => setCiv(e.target.value)}>
          {civs.map((c) => (
            <option key={c.type} value={c.type}>{c.name}</option>
          ))}
        </select>
      </label>
      <label className="row">
        <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> Show the whole map, including what you have not explored
      </label>
      <div className="row">
        <button className="primary" onClick={() => create(false)}>Start empty</button>
        <button onClick={() => create(true)}>Start from an example rush</button>
        {props.onCancel && <button className="quiet" onClick={props.onCancel}>Back</button>}
      </div>
    </section>
  );
}
