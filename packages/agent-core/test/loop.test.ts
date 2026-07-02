import { expect, test } from "bun:test";
import { z } from "zod";
import { err, ok } from "../src/result";
import { defineTool, type AgentTool } from "../src/tool";
import { runLoop } from "../src/loop";
import { createTrace } from "../src/trace";
import { parseMarker } from "../src/externalized";
import type { ChatClient } from "../src/openai-chat-client";
import { system, user, toolCallFromWire } from "../src/chat";
import type { ChatRequest, ChatResponse } from "../src/chat";

function fakeClient(
  responses: ChatResponse[],
): ChatClient & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  let i = 0;
  return {
    calls,
    async create(req) {
      calls.push(req);
      const response = responses[i++];
      if (response == null) return err({ kind: "decode", message: "no more", bodyExcerpt: "" });
      return ok(response);
    },
  };
}

const addTool = defineTool({
  name: "add",
  parameters: z.object({ a: z.number(), b: z.number() }).strict(),
  invoke({ a, b }) {
    return ok(String(a + b));
  },
});

test("completed response returns ok outcome", async () => {
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [],
    messages: [user("hi")],
    maxSteps: 2,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.stopReason).toBe("completed");
});

test("model_request.tool_names includes sorted read_ref", async () => {
  const trace = createTrace();
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  await runLoop({
    client,
    model: "m",
    tools: [addTool],
    messages: [user("hi")],
    maxSteps: 1,
    trace,
  });
  const req = trace.events().find((e) => e.event === "model_request");
  expect(req?.event === "model_request" && req.tool_names).toEqual([
    "add",
    "read_ref",
  ]);
});

test("tool call dispatch appends assistant and tool reply", async () => {
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "add", '{"a":1,"b":2}')],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "final",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [addTool],
    messages: [user("add")],
    maxSteps: 4,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.history.some((m) => m.role === "tool")).toBe(true);
});

test("tool dispatch error becomes tool message", async () => {
  const bad: AgentTool = defineTool({
    name: "bad",
    parameters: z.object({}).strict(),
    invoke() {
      return err("nope");
    },
  });
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "bad", "{}")],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [bad],
    messages: [user("x")],
    maxSteps: 4,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const toolMsg = result.value.history.find((m) => m.role === "tool");
  expect(toolMsg?.role === "tool" && toolMsg.content).toBe("error: nope");
});

test("max_steps_reached records tool calls but does not dispatch", async () => {
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "add", '{"a":1,"b":1}')],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const trace = createTrace();
  const result = await runLoop({
    client,
    model: "m",
    tools: [addTool],
    messages: [user("x")],
    maxSteps: 1,
    trace,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.stopReason).toBe("max_steps_reached");
  expect(result.value.history.every((m) => m.role !== "tool")).toBe(true);
  expect(trace.events().some((e) => e.event === "tool_call")).toBe(true);
  expect(trace.events().some((e) => e.event === "tool_result")).toBe(false);
});

test("contextHardLimit returns bad_request before client is called", async () => {
  const client = fakeClient([]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [],
    messages: [user("x".repeat(200_000))],
    maxSteps: 2,
    contextHardLimit: 10,
  });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.kind).toBe("bad_request");
  expect(client.calls.length).toBe(0);
});

test("trace contains expected events for a tool run", async () => {
  const trace = createTrace();
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "add", '{"a":2,"b":2}')],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  await runLoop({
    client,
    model: "m",
    tools: [addTool],
    messages: [system("s"), user("u")],
    maxSteps: 4,
    trace,
  });
  const kinds = trace.events().map((e) => e.event);
  for (const k of [
    "context_plan",
    "model_request",
    "model_response",
    "tool_call",
    "tool_result",
    "loop_stop",
  ] as const) {
    expect(kinds.includes(k)).toBe(true);
  }
});

const bigTool = defineTool({
  name: "big",
  parameters: z.object({}).strict(),
  invoke() {
    return ok("HEADER\n" + "x".repeat(200) + "\nTAIL");
  },
});

test("oversized tool result records tool_externalized and marker in history", async () => {
  const trace = createTrace();
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "big", "{}")],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [bigTool],
    messages: [user("x")],
    maxSteps: 4,
    trace,
    contextBudget: {
      maxPromptTokens: 60_000,
      reserveOutputTokens: 4_000,
      maxToolResultChars: 50,
      maxToolResultsPerTurnChars: 200_000,
    },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(trace.events().some((e) => e.event === "tool_externalized")).toBe(true);
  const toolMsg = result.value.history.find((m) => m.role === "tool");
  expect(toolMsg?.role === "tool" && parseMarker(toolMsg.content)).toBe("ext-s1-c0");
});

test("multiple externalized tool results record tool_externalized before tool_result", async () => {
  const trace = createTrace();
  const big = defineTool({
    name: "big",
    parameters: z.object({}).strict(),
    invoke() {
      return ok("HEADER\n" + "x".repeat(200) + "\nTAIL");
    },
  });
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [
        toolCallFromWire("c1", "big", "{}"),
        toolCallFromWire("c2", "big", "{}"),
      ],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  await runLoop({
    client,
    model: "m",
    tools: [big],
    messages: [user("x")],
    maxSteps: 4,
    trace,
    contextBudget: {
      maxPromptTokens: 60_000,
      reserveOutputTokens: 4_000,
      maxToolResultChars: 50,
      maxToolResultsPerTurnChars: 200_000,
    },
  });
  const stepEvents = trace.events().filter((e) => "step" in e && e.step === 1);
  const externalizedIdx = stepEvents.flatMap((e, i) =>
    e.event === "tool_externalized" ? [i] : [],
  );
  const resultIdx = stepEvents.flatMap((e, i) =>
    e.event === "tool_result" ? [i] : [],
  );
  expect(externalizedIdx.length).toBe(2);
  expect(resultIdx.length).toBe(2);
  expect(Math.max(...externalizedIdx)).toBeLessThan(Math.min(...resultIdx));
});

test("read_ref output is not externalized", async () => {
  const trace = createTrace();
  const storePayload = "A".repeat(20_000);
  const emitBig = defineTool({
    name: "emit_big",
    parameters: z.object({}).strict(),
    invoke() {
      return ok(storePayload);
    },
  });
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c1", "emit_big", "{}")],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: null,
      toolCalls: [toolCallFromWire("c2", "read_ref", '{"ref_id":"ext-s1-c0"}')],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "3",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  const result = await runLoop({
    client,
    model: "m",
    tools: [emitBig],
    messages: [user("x")],
    maxSteps: 4,
    trace,
    contextBudget: {
      maxPromptTokens: 60_000,
      reserveOutputTokens: 4_000,
      maxToolResultChars: 50,
      maxToolResultsPerTurnChars: 200_000,
    },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const readRefResults = result.value.history.filter(
    (m) => m.role === "tool" && m.content.startsWith("read_ref:"),
  );
  expect(readRefResults.length).toBe(1);
  expect(parseMarker(readRefResults[0]!.role === "tool" ? readRefResults[0]!.content : "")).toBeUndefined();
  const externalizedEvents = trace.events().filter((e) => e.event === "tool_externalized");
  expect(externalizedEvents.length).toBe(1);
});

test("per-turn cap records one context_notice", async () => {
  const trace = createTrace();
  const chunk = defineTool({
    name: "chunk",
    parameters: z.object({ n: z.number() }).strict(),
    invoke() {
      return ok("A".repeat(30_000));
    },
  });
  const client = fakeClient([
    {
      id: "1",
      model: "m",
      content: null,
      toolCalls: [
        toolCallFromWire("c1", "chunk", '{"n":65}'),
        toolCallFromWire("c2", "chunk", '{"n":66}'),
      ],
      finishReason: "tool_calls",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
    {
      id: "2",
      model: "m",
      content: "done",
      toolCalls: [],
      finishReason: "stop",
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  ]);
  await runLoop({
    client,
    model: "m",
    tools: [chunk],
    messages: [user("x")],
    maxSteps: 4,
    trace,
    contextBudget: {
      maxPromptTokens: 60_000,
      reserveOutputTokens: 4_000,
      maxToolResultChars: 50_000,
      maxToolResultsPerTurnChars: 35_000,
    },
  });
  const capNotices = trace.events().filter(
    (e) =>
      e.event === "context_notice" &&
      e.message.includes("per-turn tool-result budget exceeded"),
  );
  expect(capNotices.length).toBe(1);
});
