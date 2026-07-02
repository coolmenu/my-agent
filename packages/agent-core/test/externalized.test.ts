import { expect, test } from "bun:test";
import {
  createStore,
  createTurnState,
  get,
  maybeExternalize,
  maybeExternalizeForTurn,
  parseMarker,
  put,
  readRefTool,
} from "../src/externalized";
import { defaultBudget as contextDefaultBudget, ofHistory, plan } from "../src/context";
import { toolCallFromWire, toolResult } from "../src/chat";

const contains = (sub: string, s: string) => s.includes(sub);

const byteLen = (s: string) => new TextEncoder().encode(s).length;

test("oversized content externalizes to preview + marker", () => {
  const store = createStore();
  const full = "HEADER\n" + "x".repeat(200) + "\nTAIL";
  const decision = maybeExternalize({
    store,
    step: 2,
    callIndex: 1,
    maxInlineChars: 50,
    previewChars: 32,
    content: full,
  });
  expect(decision.kind).toBe("externalized");
  if (decision.kind !== "externalized") return;
  expect(decision.refId).toBe("ext-s2-c1");
  expect(decision.fullChars).toBe(byteLen(full));
  expect(decision.previewChars).toBe(32);
  expect(contains("[externalized ref=ext-s2-c1", decision.content)).toBe(true);
  expect(get(store, decision.refId)).toBe(full);
  expect(parseMarker(decision.content)).toBe("ext-s2-c1");
});

test("Context recognizes externalized marker", () => {
  const store = createStore();
  const full = "HEADER\n" + "x".repeat(200) + "\nTAIL";
  const decision = maybeExternalize({
    store,
    step: 2,
    callIndex: 1,
    maxInlineChars: 50,
    previewChars: 32,
    content: full,
  });
  if (decision.kind !== "externalized") throw new Error("expected externalized");
  const call = toolCallFromWire("call_1", "big_tool", "{}");
  const items = ofHistory([
    { role: "assistant", content: null, toolCalls: [call] },
    toolResult("call_1", decision.content),
  ]);
  expect(items[1]!.retention).toEqual({
    kind: "externalized",
    refId: "ext-s2-c1",
  });
  const p = plan({
    policy: { kind: "full" },
    budget: contextDefaultBudget,
    items,
  });
  expect(p.externalizedItems.length).toBe(1);
});

test("per-turn cumulative cap externalizes after crossing", () => {
  const store = createStore();
  const turnState = createTurnState();
  const smallA = "A".repeat(30_000);
  const smallB = "B".repeat(30_000);
  const first = maybeExternalizeForTurn({
    store,
    turnState,
    step: 1,
    callIndex: 0,
    maxInlineChars: 50_000,
    maxTurnChars: 35_000,
    previewChars: 1024,
    content: smallA,
  });
  expect(first.decision.kind).toBe("inline");
  if (first.decision.kind === "inline") {
    expect(first.decision.content).toBe(smallA);
  }
  expect(first.turnCapExceeded).toBe(false);

  const second = maybeExternalizeForTurn({
    store,
    turnState,
    step: 1,
    callIndex: 1,
    maxInlineChars: 50_000,
    maxTurnChars: 35_000,
    previewChars: 1024,
    content: smallB,
  });
  expect(second.decision.kind).toBe("externalized");
  expect(second.turnCapExceeded).toBe(true);
  if (second.decision.kind === "externalized") {
    expect(parseMarker(second.decision.content)).toBe(second.decision.refId);
    expect(get(store, second.decision.refId)).toBe(smallB);
    expect(second.decision.fullChars).toBe(byteLen(smallB));
  }

  const third = maybeExternalizeForTurn({
    store,
    turnState,
    step: 1,
    callIndex: 2,
    maxInlineChars: 50_000,
    maxTurnChars: 35_000,
    previewChars: 1024,
    content: "later",
  });
  expect(third.decision.kind).toBe("externalized");
  expect(third.turnCapExceeded).toBe(false);
  if (third.decision.kind === "externalized") {
    expect(parseMarker(third.decision.content)).toBe(third.decision.refId);
  }
});

test("empty result stays inline at zero turn cap", () => {
  const store = createStore();
  const turnState = createTurnState();
  const empty = maybeExternalizeForTurn({
    store,
    turnState,
    step: 1,
    callIndex: 0,
    maxInlineChars: 50_000,
    maxTurnChars: 0,
    previewChars: 1024,
    content: "",
  });
  expect(empty.decision.kind).toBe("inline");
  if (empty.decision.kind === "inline") expect(empty.decision.content).toBe("");
  expect(empty.turnCapExceeded).toBe(false);
});

test("default budget does not externalize small results", () => {
  const budget = contextDefaultBudget;
  const store = createStore();
  const turnState = createTurnState();
  const r1 = "r".repeat(30_000);
  const r2 = "s".repeat(30_000);
  const first = maybeExternalizeForTurn({
    store,
    turnState,
    step: 2,
    callIndex: 0,
    maxInlineChars: budget.maxToolResultChars,
    maxTurnChars: budget.maxToolResultsPerTurnChars,
    previewChars: 1024,
    content: r1,
  });
  const second = maybeExternalizeForTurn({
    store,
    turnState,
    step: 2,
    callIndex: 1,
    maxInlineChars: budget.maxToolResultChars,
    maxTurnChars: budget.maxToolResultsPerTurnChars,
    previewChars: 1024,
    content: r2,
  });
  expect(first.decision.kind).toBe("inline");
  expect(second.decision.kind).toBe("inline");
  expect(first.turnCapExceeded).toBe(false);
  expect(second.turnCapExceeded).toBe(false);
});

test("tight budget externalizes after cap", () => {
  const budget = {
    ...contextDefaultBudget,
    maxToolResultsPerTurnChars: 35_000,
  };
  const store = createStore();
  const turnState = createTurnState();
  const r1 = "r".repeat(30_000);
  const r2 = "s".repeat(30_000);
  const first = maybeExternalizeForTurn({
    store,
    turnState,
    step: 3,
    callIndex: 0,
    maxInlineChars: budget.maxToolResultChars,
    maxTurnChars: budget.maxToolResultsPerTurnChars,
    previewChars: 1024,
    content: r1,
  });
  const second = maybeExternalizeForTurn({
    store,
    turnState,
    step: 3,
    callIndex: 1,
    maxInlineChars: budget.maxToolResultChars,
    maxTurnChars: budget.maxToolResultsPerTurnChars,
    previewChars: 1024,
    content: r2,
  });
  expect(first.decision.kind).toBe("inline");
  expect(first.turnCapExceeded).toBe(false);
  expect(second.decision.kind).toBe("externalized");
  expect(second.turnCapExceeded).toBe(true);
  if (second.decision.kind === "externalized") {
    expect(parseMarker(second.decision.content)).toBe(second.decision.refId);
    expect(get(store, second.decision.refId)).toBe(r2);
  }
});

test("read_ref retrieves bounded slices", async () => {
  const store = createStore();
  put(store, "ext-s2-c1", "A".repeat(20_000));
  const tool = readRefTool(store);
  const first = await tool.invoke({ ref_id: "ext-s2-c1" });
  expect(first.ok).toBe(true);
  if (!first.ok) return;
  expect(first.value).toContain("read_ref: ref=ext-s2-c1 chars 0-7999 of 20000");
  expect(first.value).toContain("complete=false");
  expect(first.value).toContain("next_offset=8000");
  const page = await tool.invoke({ ref_id: "ext-s2-c1", offset: 8000 });
  expect(page.ok).toBe(true);
  if (page.ok) expect(page.value).toContain("chars 8000-15999 of 20000");
});

test("read_ref is complete for small ref", async () => {
  const store = createStore();
  put(store, "ext-s1-c0", "small payload");
  const result = await readRefTool(store).invoke({ ref_id: "ext-s1-c0" });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value).toContain("complete=true");
});
