import { expect, test } from "bun:test";
import {
  assistant,
  system,
  toolCallFromWire,
  toolResult,
  user,
  type ChatMessage,
} from "../src/chat";
import {
  defaultBudget,
  ofHistory,
  plan,
  type ContextItem,
  type ContextPlan,
} from "../src/context";

function visible(msg: ChatMessage, p: ContextPlan): boolean {
  return p.messages.includes(msg);
}

function pinFirst(items: ContextItem[]): ContextItem[] {
  if (items.length === 0) return [];
  return [{ ...items[0]!, retention: { kind: "pinned" } }, ...items.slice(1)];
}

const keyFact = user(
  "target platform is macOS; do not use Linux-only inotify.",
);
const question = user(
  "implement a file watcher: kqueue/FSEvents or inotify?",
);
const noise = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    assistant(`unrelated log #${i + 1}`),
  );
const history = (noiseCount: number) => [...[keyFact], ...noise(noiseCount), question];

test("Case 1: Full keeps every item", () => {
  const items = ofHistory(history(8));
  const full = plan({ policy: { kind: "full" }, budget: defaultBudget, items });
  expect(full.messages.length).toBe(items.length);
  expect(visible(keyFact, full)).toBe(true);
  expect(full.dropped).toEqual([]);
});

test("Case 1: SlidingWindow(4) drops early key fact", () => {
  const items = ofHistory(history(8));
  const sw = plan({
    policy: { kind: "sliding_window", maxMessages: 4 },
    budget: defaultBudget,
    items,
  });
  expect(sw.messages.length).toBe(4);
  expect(visible(keyFact, sw)).toBe(false);
});

test("Case 1: PinnedRecent(4) keeps pinned early key fact", () => {
  const items = pinFirst(ofHistory(history(8)));
  const pr = plan({
    policy: { kind: "pinned_recent", recentMessages: 4 },
    budget: defaultBudget,
    items,
  });
  expect(visible(keyFact, pr)).toBe(true);
});

test("Case 5: over-budget plan still returns messages and notice", () => {
  const instruction = system("stable instruction.");
  const requirement = user("REQUIREMENT: " + ".".repeat(100_000));
  const items = ofHistory([instruction, requirement]).map((it) =>
    it.content === requirement
      ? { ...it, retention: { kind: "pinned" as const } }
      : it,
  );
  const tight = { ...defaultBudget, maxPromptTokens: 1000 };
  const p = plan({ policy: { kind: "full" }, budget: tight, items });
  expect(p.estimatedPromptTokens).toBeGreaterThan(tight.maxPromptTokens);
  expect(p.notices.some((n) => n.startsWith("over budget"))).toBe(true);
  expect(visible(requirement, p)).toBe(true);
});

test("Full plan resends exactly the input messages, in order", () => {
  const msgs = history(5);
  const p = plan({
    policy: { kind: "full" },
    budget: defaultBudget,
    items: ofHistory(msgs),
  });
  expect(p.messages).toEqual(msgs);
});

const call1 = toolCallFromWire("call_1", "add", "{}");
const toolBlockHistory: ChatMessage[] = [
  system("sys"),
  user("u1"),
  { role: "assistant", content: null, toolCalls: [call1] },
  toolResult("call_1", "3"),
  user("u2"),
];

function noOrphanTool(msgs: ChatMessage[]): boolean {
  const available: string[] = [];
  for (const m of msgs) {
    if (m.role === "assistant") {
      for (const tc of m.toolCalls ?? []) available.push(tc.id);
    } else if (m.role === "tool") {
      if (!available.includes(m.toolCallId)) return false;
    }
  }
  return true;
}

test("SlidingWindow(2) emits no orphan tool result", () => {
  const items = ofHistory(toolBlockHistory);
  const sw2 = plan({
    policy: { kind: "sliding_window", maxMessages: 2 },
    budget: defaultBudget,
    items,
  });
  expect(noOrphanTool(sw2.messages)).toBe(true);
  expect(sw2.messages.length).toBeLessThan(2);
});

test("SlidingWindow(3) keeps intact tool block", () => {
  const items = ofHistory(toolBlockHistory);
  const sw3 = plan({
    policy: { kind: "sliding_window", maxMessages: 3 },
    budget: defaultBudget,
    items,
  });
  expect(noOrphanTool(sw3.messages)).toBe(true);
});

test("PinnedRecent(2) emits no orphan tool result", () => {
  const items = ofHistory(toolBlockHistory);
  const pr2 = plan({
    policy: { kind: "pinned_recent", recentMessages: 2 },
    budget: defaultBudget,
    items,
  });
  expect(noOrphanTool(pr2.messages)).toBe(true);
});

test("Full keeps the complete tool block", () => {
  const items = ofHistory(toolBlockHistory);
  const full = plan({ policy: { kind: "full" }, budget: defaultBudget, items });
  expect(noOrphanTool(full.messages)).toBe(true);
  expect(full.messages.length).toBe(5);
});
