import type { Rules } from "../rules/index.ts";
import { readPlanFile, type PlanFile } from "../plan.ts";

// Plans and the game rules live in this browser only. Exporting makes a file you can keep or move.
const open = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open("civ5-build-planner", 2);
    request.onupgradeneeded = () => {
      const stores = request.result.objectStoreNames;
      if (!stores.contains("plans")) request.result.createObjectStore("plans", { keyPath: "id" });
      if (!stores.contains("rules")) request.result.createObjectStore("rules");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>, name: "plans" | "rules" = "plans"): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      const request = action(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export interface StoredPlan {
  id: string;
  name: string;
  modified: number;
  text: string;
}

export const listPlans = async (): Promise<StoredPlan[]> =>
  (await run<StoredPlan[]>("readonly", (s) => s.getAll())).sort((a, b) => b.modified - a.modified);

export const savePlan = (file: PlanFile): Promise<IDBValidKey> =>
  run("readwrite", (s) => s.put({ id: file.id, name: file.name, modified: Date.now(), text: JSON.stringify(file) } satisfies StoredPlan));

export const deletePlan = (id: string): Promise<undefined> => run("readwrite", (s) => s.delete(id));

export const storedRules = (): Promise<Rules | undefined> => run<Rules | undefined>("readonly", (s) => s.get("rules"), "rules");
export const storeRules = (rules: Rules): Promise<IDBValidKey> => run("readwrite", (s) => s.put(rules, "rules"), "rules");

export const openPlan = (stored: StoredPlan): PlanFile => readPlanFile(stored.text);

export function download(file: PlanFile): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${file.name.replace(/[^\w -]/g, "") || "plan"}.civ5plan.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
