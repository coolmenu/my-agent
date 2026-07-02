#!/usr/bin/env bun
import { readFileSync } from "node:fs";

type JsonLine = Record<string, unknown>;

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

function readJsonl(path: string): JsonLine[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as JsonLine);
}

function sortedToolNames(event: JsonLine): string[] | undefined {
  if (!Array.isArray(event.tool_names)) return undefined;
  return [...(event.tool_names as string[])].sort();
}

function stableFields(event: JsonLine): Record<string, unknown> {
  const base: Record<string, unknown> = { event: event.event };
  if (typeof event.step === "number") base.step = event.step;
  if (typeof event.reason === "string") base.reason = event.reason;
  if (typeof event.message_count === "number") base.message_count = event.message_count;
  if (event.tool_names != null) base.tool_names = sortedToolNames(event);
  if (typeof event.tool_calls === "number") base.tool_calls = event.tool_calls;
  if (typeof event.arguments_valid === "boolean") base.arguments_valid = event.arguments_valid;
  if (event.event === "context_plan") {
    base.policy = event.policy;
    base.input_items = event.input_items;
    base.output_messages = event.output_messages;
    base.estimated_prompt_tokens = event.estimated_prompt_tokens;
    base.budget_prompt_tokens = event.budget_prompt_tokens;
    base.dropped_items = event.dropped_items;
    base.externalized_items = event.externalized_items;
    base.over_budget = event.over_budget;
  }
  if (event.event === "model_response") {
    const usage = event.usage as Record<string, unknown> | undefined;
    base.usage_shape = usage
      ? {
          has_prompt: "prompt_tokens" in usage,
          has_completion: "completion_tokens" in usage,
          has_total: "total_tokens" in usage,
          has_cache: usage.cache != null,
          top_level_tokens: "prompt_tokens" in event,
        }
      : null;
  }
  if (event.event === "tool_externalized") {
    base.ref_id = event.ref_id;
    base.full_chars = event.full_chars;
    base.preview_chars = event.preview_chars;
  }
  return base;
}

export function compareTraces(ocaml: JsonLine[], ts: JsonLine[]): string[] {
  const diffs: string[] = [];
  if (ocaml.length !== ts.length) {
    diffs.push(`event count: ocaml=${ocaml.length} ts=${ts.length}`);
  }
  const n = Math.min(ocaml.length, ts.length);
  for (let i = 0; i < n; i++) {
    const a = ocaml[i]!;
    const b = ts[i]!;
    if (a.event !== b.event) {
      diffs.push(`line ${i + 1}: event ${String(a.event)} != ${String(b.event)}`);
      continue;
    }
    const sa = JSON.stringify(stableFields(a));
    const sb = JSON.stringify(stableFields(b));
    if (sa !== sb) {
      diffs.push(`line ${i + 1} (${String(a.event)}): stable field mismatch`);
      diffs.push(`  ocaml: ${sa}`);
      diffs.push(`  ts:    ${sb}`);
    }
    if (b.event === "model_response" && "prompt_tokens" in b) {
      diffs.push(`line ${i + 1}: model_response has top-level prompt_tokens (expected nested usage)`);
    }
    if (b.event === "model_request") {
      const names = sortedToolNames(b);
      if (names != null && !names.includes("read_ref")) {
        diffs.push(`line ${i + 1}: model_request.tool_names missing read_ref`);
      }
    }
  }
  return diffs;
}

function main() {
  const ocamlPath = arg("--ocaml");
  const tsPath = arg("--ts");
  if (!ocamlPath || !tsPath) {
    console.error("usage: compare_traces.ts --ocaml <path> --ts <path>");
    process.exit(2);
  }
  const diffs = compareTraces(readJsonl(ocamlPath), readJsonl(tsPath));
  if (diffs.length === 0) {
    console.log("traces match (stable fields)");
    process.exit(0);
  }
  for (const d of diffs) console.error(d);
  process.exit(1);
}

if (import.meta.main) main();
