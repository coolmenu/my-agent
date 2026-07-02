import { expect, test } from "bun:test";
import { compareTraces } from "./compare_traces";

test("matching minimal traces pass", () => {
  const trace = [
    {
      event: "model_request",
      step: 1,
      message_count: 1,
      tool_names: ["add", "read_ref"],
    },
    {
      event: "model_response",
      step: 1,
      tool_calls: 0,
      usage: {
        prompt_tokens: 1,
        completion_tokens: 1,
        total_tokens: 2,
        cache: { hit_tokens: null, miss_tokens: null, hit_rate: null },
      },
    },
    { event: "loop_stop", step: 1, reason: "completed" },
  ];
  expect(compareTraces(trace, structuredClone(trace))).toEqual([]);
});

test("event sequence mismatch fails", () => {
  const a = [{ event: "loop_stop", step: 1, reason: "completed" }];
  const b = [{ event: "model_request", step: 1, message_count: 1, tool_names: ["read_ref"] }];
  expect(compareTraces(a, b).length).toBeGreaterThan(0);
});

test("top-level token fields in TS trace fail", () => {
  const ocaml = [
    {
      event: "model_response",
      step: 1,
      tool_calls: 0,
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cache: {} },
    },
  ];
  const bad = [
    {
      event: "model_response",
      step: 1,
      tool_calls: 0,
      prompt_tokens: 1,
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cache: {} },
    },
  ];
  expect(compareTraces(ocaml, bad).some((d) => d.includes("top-level"))).toBe(true);
});

test("missing read_ref in tool_names fails", () => {
  const ocaml = [
    { event: "model_request", step: 1, message_count: 1, tool_names: ["add", "read_ref"] },
  ];
  const bad = [
    { event: "model_request", step: 1, message_count: 1, tool_names: ["add"] },
  ];
  expect(compareTraces(ocaml, bad).some((d) => d.includes("read_ref"))).toBe(true);
});

test("context_plan estimated_prompt_tokens mismatch fails", () => {
  const ocaml = [
    {
      event: "context_plan",
      policy: "full",
      input_items: 2,
      output_messages: 2,
      estimated_prompt_tokens: 100,
      budget_prompt_tokens: 60000,
      dropped_items: 0,
      externalized_items: 0,
      over_budget: false,
    },
  ];
  const bad = [
    {
      event: "context_plan",
      policy: "full",
      input_items: 2,
      output_messages: 2,
      estimated_prompt_tokens: 50,
      budget_prompt_tokens: 60000,
      dropped_items: 0,
      externalized_items: 0,
      over_budget: false,
    },
  ];
  expect(compareTraces(ocaml, bad).length).toBeGreaterThan(0);
});

test("different model content is ignored", () => {
  const a = [
    {
      event: "model_response",
      step: 1,
      content: "hello",
      tool_calls: 0,
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cache: {} },
    },
  ];
  const b = [
    {
      event: "model_response",
      step: 1,
      content: "different",
      tool_calls: 0,
      usage: { prompt_tokens: 99, completion_tokens: 88, total_tokens: 187, cache: {} },
    },
  ];
  expect(compareTraces(a, b)).toEqual([]);
});
