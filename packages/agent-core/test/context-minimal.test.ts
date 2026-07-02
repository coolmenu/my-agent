import { expect, test } from "bun:test";
import { assistant, system, toolResult, user } from "../src/chat";
import { marker } from "../src/externalized";
import {
  defaultBudget,
  estimateMessage,
  ofHistory,
  plan,
} from "../src/context";
import { toolCallFromWire } from "../src/chat";

test("Full identity: planned messages equal input history", () => {
  const msgs = [
    user("u1"),
    assistant("a1"),
    user("u2"),
  ];
  const items = ofHistory(msgs);
  const p = plan({ policy: { kind: "full" }, budget: defaultBudget, items });
  expect(p.messages).toEqual(msgs);
});

test("over-budget plan still returns messages and notice", () => {
  const requirement = user("REQUIREMENT: " + ".".repeat(100_000));
  const items = ofHistory([system("stable instruction."), requirement]).map(
    (it) =>
      it.content === requirement
        ? { ...it, retention: { kind: "pinned" as const } }
        : it,
  );
  const tight = { ...defaultBudget, maxPromptTokens: 1000 };
  const p = plan({ policy: { kind: "full" }, budget: tight, items });
  expect(p.estimatedPromptTokens).toBeGreaterThan(tight.maxPromptTokens);
  expect(p.notices.some((n) => n.startsWith("over budget:"))).toBe(true);
  expect(p.messages.length).toBe(2);
});

test("system item is pinned", () => {
  const items = ofHistory([system("s")]);
  expect(items[0]!.retention).toEqual({ kind: "pinned" });
});

test("tool marker item becomes externalized", () => {
  const content = `preview\n${marker("ext-s2-c1", 100, 7)}`;
  const call = toolCallFromWire("c1", "big_tool", "{}");
  const items = ofHistory([
    {
      role: "assistant",
      content: null,
      toolCalls: [call],
    },
    toolResult("c1", content),
  ]);
  expect(items[1]!.retention).toEqual({ kind: "externalized", refId: "ext-s2-c1" });
  const p = plan({ policy: { kind: "full" }, budget: defaultBudget, items });
  expect(p.externalizedItems.length).toBe(1);
});

test("estimate uses UTF-8 byte length for content", () => {
  expect(estimateMessage(user("中")).chars).toBe(3);
  expect(estimateMessage(user("a")).chars).toBe(1);
  expect(estimateMessage(user("中文")).chars).toBe(6);
});

test("estimate uses harsher divisor for tool messages", () => {
  const plain = estimateMessage(user("abcd"));
  const tool = estimateMessage(toolResult("id", '{"x":1}'));
  expect(tool.tokensUpperBound).toBeGreaterThan(plain.tokensUpperBound);
});

test("estimate uses harsher divisor for assistant tool calls", () => {
  const plain = estimateMessage(assistant("hi"));
  const withTools = estimateMessage({
    role: "assistant",
    content: null,
    toolCalls: [toolCallFromWire("c1", "add", "{}")],
  });
  expect(withTools.tokensUpperBound).toBeGreaterThan(plain.tokensUpperBound);
});
