#!/usr/bin/env bun
/**
 * openai_tools_ts — port of demos/openai_tools/main.ml (manual 2-turn tool loop)
 *
 *   bun demos/openai_tools_ts/main.ts
 *   Env: DEEPSEEK_API_KEY
 */

import {
  addTool,
  createOpenAIChatClient,
  dispatch,
  responseMessage,
  system,
  user,
  type ToolCall,
} from "@my-agent/core";

const apiKey = Bun.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("error: DEEPSEEK_API_KEY not set");
  process.exit(2);
}

const client = createOpenAIChatClient({
  apiKey,
  baseURL: "https://api.deepseek.com",
});

function ppToolCall(tc: ToolCall): string {
  const argStatus = tc.arguments.ok ? "ok" : `bad-json: ${tc.arguments.error}`;
  return `  - id=${tc.id}  ${tc.name}(${tc.argumentsJson})  [args: ${argStatus}]`;
}

const messages0 = [
  system(
    "You are an arithmetic assistant. For any addition, use the `add` tool — do not compute it yourself. After the tool returns, summarize the result in Chinese in one short sentence.",
  ),
  user("请用工具算一下 17 + 25,然后告诉我答案。"),
];

const r1 = await client.create({
  model: "deepseek-v4-flash",
  messages: messages0,
  tools: [addTool.spec],
  toolChoice: "auto",
  temperature: 0.2,
});

if (!r1.ok) {
  console.error("turn 1:", r1.error);
  process.exit(1);
}

const resp1 = r1.value;
console.log("=== turn 1 ===");
console.log(`finish_reason : ${resp1.finishReason}`);
console.log(`content       : ${resp1.content ?? "(none)"}`);
console.log(`tool_calls    : ${resp1.toolCalls.length}`);
for (const tc of resp1.toolCalls) console.log(ppToolCall(tc));

if (resp1.toolCalls.length === 0) {
  console.log("\n(model declined to use tools; nothing more to do)");
  process.exit(0);
}

console.log("\n=== local execution ===");
const toolReplies = await Promise.all(
  resp1.toolCalls.map((tc) => dispatch([addTool], tc)),
);
for (let i = 0; i < resp1.toolCalls.length; i++) {
  const tc = resp1.toolCalls[i]!;
  const reply = toolReplies[i]!;
  if (reply.role === "tool") {
    console.log(`  ${tc.name} -> ${reply.content}`);
  }
}

const messages1 = [
  ...messages0,
  responseMessage(resp1),
  ...toolReplies,
];

const r2 = await client.create({
  model: "deepseek-v4-flash",
  messages: messages1,
  tools: [addTool.spec],
});

if (!r2.ok) {
  console.error("turn 2:", r2.error);
  process.exit(1);
}

const resp2 = r2.value;
console.log("\n=== turn 2 (final) ===");
console.log(`finish_reason : ${resp2.finishReason}`);
console.log(resp2.content ?? "(no content)");
console.log(
  `\n[total tokens across 2 turns: ${resp1.usage.promptTokens + resp2.usage.promptTokens} in / ${resp1.usage.completionTokens + resp2.usage.completionTokens} out]`,
);
