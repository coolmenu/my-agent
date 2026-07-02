import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import {
  createTrace,
  excerpt,
  traceEventToJson,
  type TraceEvent,
} from "../src/trace";

test("recording preserves chronological order", () => {
  const trace = createTrace();
  trace.record({ event: "loop_stop", step: 1, reason: "completed" });
  trace.record({ event: "loop_stop", step: 2, reason: "max_steps_reached" });
  expect(trace.events().map((e) => ("step" in e ? e.step : undefined))).toEqual([
    1, 2,
  ]);
});

test("JSONL file contains one JSON object per line", () => {
  const path = join(tmpdir(), `trace-test-${Date.now()}.jsonl`);
  const trace = createTrace({ path });
  trace.record({
    event: "model_request",
    step: 1,
    model: "m",
    message_count: 1,
    tool_names: ["read_ref"],
  });
  trace.close();
  const text = readFileSync(path, "utf8");
  const lines = text.trim().split("\n");
  expect(lines.length).toBe(1);
  expect(() => JSON.parse(lines[0]!)).not.toThrow();
  writeFileSync(path, "");
});

test("createTrace truncates file on each create at the same path", () => {
  const path = join(tmpdir(), `trace-truncate-${Date.now()}.jsonl`);
  const first = createTrace({ path });
  first.record({ event: "loop_stop", step: 1, reason: "completed" });
  first.close();
  const second = createTrace({ path });
  second.record({
    event: "model_request",
    step: 2,
    model: "m",
    message_count: 1,
    tool_names: ["read_ref"],
  });
  second.close();
  const lines = readFileSync(path, "utf8").trim().split("\n");
  expect(lines.length).toBe(1);
  expect(JSON.parse(lines[0]!).event).toBe("model_request");
  writeFileSync(path, "");
});

test("long ASCII content gets ...(truncated)", () => {
  const s = "a".repeat(600);
  expect(excerpt(s).endsWith("...(truncated)")).toBe(true);
});

test("long Chinese content truncates without broken characters", () => {
  const s = "中".repeat(300);
  const out = excerpt(s, 10);
  expect(out.endsWith("...(truncated)")).toBe(true);
  expect(new TextEncoder().encode(out.replace("...(truncated)", "")).length).toBeLessThanOrEqual(10);
});

test("model_response serialization nests usage", () => {
  const event: TraceEvent = {
    event: "model_response",
    step: 1,
    id: "id",
    model: "m",
    finish_reason: "stop",
    content: "hi",
    tool_calls: 0,
    usage: {
      prompt_tokens: 1,
      completion_tokens: 2,
      total_tokens: 3,
      cache: { hit_tokens: null, miss_tokens: null, hit_rate: null },
    },
  };
  const json = traceEventToJson(event);
  expect(json.usage).toBeDefined();
  expect((json.usage as { prompt_tokens: number }).prompt_tokens).toBe(1);
  expect(json.prompt_tokens).toBeUndefined();
});

test("context_plan serialization matches documented fields", () => {
  const json = traceEventToJson({
    event: "context_plan",
    policy: "full",
    input_items: 2,
    output_messages: 2,
    estimated_prompt_tokens: 10,
    budget_prompt_tokens: 60000,
    dropped_items: 0,
    externalized_items: 0,
    over_budget: false,
  });
  expect(json.step).toBeUndefined();
  expect(json.policy).toBe("full");
});
