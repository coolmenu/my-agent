#!/usr/bin/env bun
/**
 * agent_tools_ts — port of demos/agent_tools/main.ml
 *
 *   bun demos/agent_tools_ts/main.ts
 *   Env: DEEPSEEK_API_KEY
 */

import {
  createOpenAIChatClient,
  dispatch,
  exampleTools,
  responseMessage,
  system,
  user,
  type ChatMessage,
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

const toolSpecs = exampleTools.map((t) => t.spec);

function ppToolCall(tc: ToolCall): string {
  const argStatus = tc.arguments.ok ? "ok" : `bad-json: ${tc.arguments.error}`;
  return `  - id=${tc.id}  ${tc.name}(${tc.argumentsJson})  [args: ${argStatus}]`;
}

function ppToolReply(msg: ChatMessage): string {
  if (msg.role !== "tool") return String(msg);
  return `  tool(${msg.toolCallId}) -> ${msg.content}`;
}

const messages0 = [
  system(
    "You are a helpful assistant. For any addition, use the `add` tool. To answer date questions, use `get_current_date`. After the tools return, respond in Chinese in one short sentence.",
  ),
  user("今天是几号?顺便用工具帮我算 17 + 25。"),
];

const r1 = await client.create({
  model: "deepseek-v4-flash",
  messages: messages0,
  tools: toolSpecs,
  toolChoice: "auto",
  temperature: 0.2,
});

if (!r1.ok) {
  console.error("turn 1:", r1.error);
  process.exit(1);
}

const resp1 = r1.value;
console.log("=== turn 1: model asks for tools ===");
console.log(`finish_reason : ${resp1.finishReason}`);
console.log(`tool_calls    : ${resp1.toolCalls.length}`);
for (const tc of resp1.toolCalls) console.log(ppToolCall(tc));

if (resp1.toolCalls.length === 0) {
  console.log("(model didn't call any tools)");
  if (resp1.content) console.log(resp1.content);
  process.exit(0);
}

const toolReplies = await Promise.all(
  resp1.toolCalls.map((tc) => dispatch(exampleTools, tc)),
);
console.log("\n=== local execution ===");
for (const reply of toolReplies) console.log(ppToolReply(reply));

const messages1 = [
  ...messages0,
  responseMessage(resp1),
  ...toolReplies,
];

const r2 = await client.create({
  model: "deepseek-v4-flash",
  messages: messages1,
  tools: toolSpecs,
});

if (!r2.ok) {
  console.error("turn 2:", r2.error);
  process.exit(1);
}

console.log("\n=== turn 2 (final) ===");
console.log(r2.value.content ?? "(no content)");
console.log(
  `\n[total tokens: ${resp1.usage.promptTokens + r2.value.usage.promptTokens} in / ${resp1.usage.completionTokens + r2.value.usage.completionTokens} out across 2 turns]`,
);
