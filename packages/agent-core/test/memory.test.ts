import { expect, test } from "bun:test";
import {
  active,
  emptyMemory,
  recall,
  toItems,
  write,
  type Provenance,
  type WriteResult,
} from "../src/memory";

type WriteSpec = [step: number, key: string, provenance: Provenance, text: string];

function build(writes: WriteSpec[]): [ReturnType<typeof emptyMemory>, WriteResult[]] {
  let store = emptyMemory();
  const results: WriteResult[] = [];
  for (const [step, key, provenance, text] of writes) {
    const [next, result] = write(store, { key, provenance, step, text });
    store = next;
    results.push(result);
  }
  return [store, results];
}

function resultAt(results: WriteResult[], step: number, writes: WriteSpec[]): WriteResult {
  const index = writes.findIndex(([s]) => s === step);
  return results[index]!;
}

const scenario: WriteSpec[] = [
  [1, "project.default_model", "model_summarized", "gpt-4o-mini"],
  [2, "project.default_model", "tool_observed", "deepseek-v4-flash"],
  [3, "user.name", "user_confirmed", "Li Ming"],
  [4, "user.name", "tool_observed", "Alice"],
];

test("Memory Case 4: higher trust supersedes lower trust", () => {
  const [, results] = build(scenario);
  expect(resultAt(results, 2, scenario).kind).toBe("superseded");
});

test("Memory Case 4: conflict winner is User_confirmed incumbent", () => {
  const [, results] = build(scenario);
  const r = resultAt(results, 4, scenario);
  expect(r.kind).toBe("conflict");
  if (r.kind !== "conflict") return;
  expect(r.conflict.winner.provenance).toBe("user_confirmed");
  expect(r.conflict.loser.supersededBy).not.toBeNull();
  expect(r.conflict.loser.text).toBe("Alice");
});

test("Memory Case 4: active set holds winners only", () => {
  const [store] = build(scenario);
  const activeTexts = active(store).map((f) => f.text);
  expect(activeTexts).not.toContain("gpt-4o-mini");
  expect(activeTexts).toContain("deepseek-v4-flash");
  expect(activeTexts).not.toContain("Alice");
  expect(activeTexts).toContain("Li Ming");
});

test("Memory Case 4: recall is budgeted and trust-ordered", () => {
  const [store] = build(scenario);
  const recalled = (budget: number) =>
    recall(store, { budgetFacts: budget }).map((f) => f.text);

  const all = recalled(10);
  expect(all).toContain("deepseek-v4-flash");
  expect(all).toContain("Li Ming");
  expect(all).not.toContain("gpt-4o-mini");
  expect(all).not.toContain("Alice");
  expect(recalled(1)).toEqual(["Li Ming"]);
});

test("toItems creates pinned memory context items", () => {
  const [store] = build(scenario);
  const items = toItems(recall(store, { budgetFacts: 2 }));
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(item.source).toBe("memory");
    expect(item.retention).toEqual({ kind: "pinned" });
    expect(item.content.role).toBe("system");
    if (item.content.role === "system") {
      expect(item.content.content).toMatch(/^\[memory:/);
    }
    expect(item.id.startsWith("memory-")).toBe(true);
  }
});

test("recall with non-positive budget returns empty", () => {
  const [store] = build(scenario);
  expect(recall(store, { budgetFacts: 0 })).toEqual([]);
  expect(recall(store, { budgetFacts: -1 })).toEqual([]);
});
