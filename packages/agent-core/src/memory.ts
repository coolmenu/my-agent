import { system } from "./chat";
import { estimateMessage, type ContextItem } from "./context";

export type Provenance =
  | "user_confirmed"
  | "tool_observed"
  | "model_summarized";

export type Fact = {
  id: string;
  key: string;
  text: string;
  provenance: Provenance;
  createdStep: number;
  supersededBy: string | null;
};

export type Conflict = {
  key: string;
  winner: Fact;
  loser: Fact;
  reason: string;
};

export type WriteResult =
  | { kind: "added"; fact: Fact }
  | { kind: "superseded"; oldFact: Fact; newFact: Fact; reason: string }
  | { kind: "conflict"; conflict: Conflict };

export type MemoryStore = {
  facts: Fact[];
};

export function emptyMemory(): MemoryStore {
  return { facts: [] };
}

function trust(p: Provenance): number {
  switch (p) {
    case "user_confirmed":
      return 2;
    case "tool_observed":
      return 1;
    case "model_summarized":
      return 0;
  }
}

function makeId(store: MemoryStore, key: string, step: number): string {
  const sameSlot = store.facts.filter(
    (f) => f.key === key && f.createdStep === step,
  ).length;
  if (sameSlot === 0) return `${key}#${step}`;
  return `${key}#${step}.${sameSlot + 1}`;
}

function makeFact(
  store: MemoryStore,
  key: string,
  text: string,
  provenance: Provenance,
  step: number,
): Fact {
  return {
    id: makeId(store, key, step),
    key,
    text,
    provenance,
    createdStep: step,
    supersededBy: null,
  };
}

function addFact(store: MemoryStore, fact: Fact): MemoryStore {
  return { facts: [...store.facts, fact] };
}

function retire(store: MemoryStore, id: string, by: string): MemoryStore {
  return {
    facts: store.facts.map((f) =>
      f.id === id ? { ...f, supersededBy: by } : f,
    ),
  };
}

function supersede(
  store: MemoryStore,
  oldFact: Fact,
  newFact: Fact,
): MemoryStore {
  return addFact(retire(store, oldFact.id, newFact.id), newFact);
}

function activeFactForKey(store: MemoryStore, key: string): Fact | undefined {
  return store.facts.find((f) => f.key === key && f.supersededBy == null);
}

export function write(
  store: MemoryStore,
  options: {
    key: string;
    provenance: Provenance;
    step: number;
    text: string;
  },
): [MemoryStore, WriteResult] {
  const { key, provenance, step, text } = options;
  const newFact = makeFact(store, key, text, provenance, step);
  const oldFact = activeFactForKey(store, key);
  if (oldFact == null) {
    return [addFact(store, newFact), { kind: "added", fact: newFact }];
  }

  const delta = trust(provenance) - trust(oldFact.provenance);
  if (delta > 0) {
    const reason = `higher trust: ${stringOfProvenance(provenance)} > ${stringOfProvenance(oldFact.provenance)}`;
    return [
      supersede(store, oldFact, newFact),
      { kind: "superseded", oldFact, newFact, reason },
    ];
  }
  if (delta === 0 && step > oldFact.createdStep) {
    const reason = `equal trust (${stringOfProvenance(provenance)}): step ${step} supersedes step ${oldFact.createdStep}`;
    return [
      supersede(store, oldFact, newFact),
      { kind: "superseded", oldFact, newFact, reason },
    ];
  }

  const loser: Fact = { ...newFact, supersededBy: oldFact.id };
  const reason =
    delta === 0
      ? `same trust (${stringOfProvenance(provenance)}): incumbent step ${oldFact.createdStep} is not older than step ${step}`
      : `sticky incumbent ${stringOfProvenance(oldFact.provenance)} beats ${stringOfProvenance(provenance)}`;
  return [
    addFact(store, loser),
    {
      kind: "conflict",
      conflict: { key, winner: oldFact, loser, reason },
    },
  ];
}

export function active(store: MemoryStore): Fact[] {
  return store.facts.filter((f) => f.supersededBy == null);
}

export function recall(
  store: MemoryStore,
  options: { budgetFacts: number },
): Fact[] {
  const sorted = [...active(store)].sort((a, b) => {
    const byTrust = trust(b.provenance) - trust(a.provenance);
    if (byTrust !== 0) return byTrust;
    return b.createdStep - a.createdStep;
  });
  return sorted.slice(0, Math.max(0, options.budgetFacts));
}

export function toItems(facts: Fact[]): ContextItem[] {
  return facts.map((f) => {
    const content = system(`[memory:${f.key}] ${f.text}`);
    return {
      id: `memory-${f.id}`,
      source: "memory" as const,
      content,
      estimate: estimateMessage(content),
      retention: { kind: "pinned" as const },
    };
  });
}

export function stringOfProvenance(p: Provenance): string {
  return p;
}

export function stringOfWriteResult(r: WriteResult): string {
  switch (r.kind) {
    case "added":
      return `added ${r.fact.id}`;
    case "superseded":
      return `superseded ${r.oldFact.id} by ${r.newFact.id} (${r.reason})`;
    case "conflict": {
      const { key, winner, loser, reason } = r.conflict;
      return `conflict on ${key}: ${winner.id} beats ${loser.id} (${reason})`;
    }
  }
}
