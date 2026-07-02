#!/usr/bin/env bun
/**
 * agent_loop_ts — TS port of demos/agent_loop/main.ml
 *
 *   bun demos/agent_loop_ts/main.ts
 *   (loads DEEPSEEK_API_KEY from repo-root .env via Bun)
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addTool,
  createOpenAIChatClient,
  getCurrentDateTool,
  runLoop,
  system,
  user,
  withTrace,
} from "@my-agent/core";

const here = dirname(fileURLToPath(import.meta.url));
const tracePath = join(here, "last_trace.jsonl");

const apiKey = Bun.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("error: DEEPSEEK_API_KEY not set");
  process.exit(2);
}

const client = createOpenAIChatClient({
  apiKey,
  baseURL: "https://api.deepseek.com",
});

const result = await withTrace({ path: tracePath }, async (trace) =>
  runLoop({
    trace,
    client,
    model: "deepseek-v4-flash",
    tools: [addTool, getCurrentDateTool],
    messages: [
      system(
        "You are a concise agent. Use tools when they are relevant. After tools return, answer in Chinese in one short sentence.",
      ),
      user("今天是几号? 顺便用工具计算 17 + 25。"),
    ],
    maxSteps: 4,
    temperature: 0.2,
  }),
);

if (!result.ok) {
  console.error("agent loop:", result.error);
  console.error(`trace: ${tracePath}`);
  process.exit(1);
}

const outcome = result.value;
console.log(outcome.final.content ?? "(no final content)");
console.log(`\n[stop=${outcome.stopReason} | steps=${outcome.steps}]`);
console.log(
  `[tokens: ${outcome.final.usage.promptTokens} in / ${outcome.final.usage.completionTokens} out / ${outcome.final.usage.totalTokens} total]`,
);
const hit = outcome.final.usage.promptCacheHitTokens;
const miss = outcome.final.usage.promptCacheMissTokens;
console.log(`[cache: ${hit ?? "null"} hit / ${miss ?? "null"} miss]`);
console.log(`[trace: ${tracePath}]`);
