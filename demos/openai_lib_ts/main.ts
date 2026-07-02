#!/usr/bin/env bun
/**
 * openai_lib_ts — port of demos/openai_lib/main.ml
 *
 *   bun demos/openai_lib_ts/main.ts
 *   Env: DEEPSEEK_API_KEY
 */

import { createOpenAIChatClient, system, user } from "@my-agent/core";

const apiKey = Bun.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("error: DEEPSEEK_API_KEY not set");
  process.exit(2);
}

const client = createOpenAIChatClient({
  apiKey,
  baseURL: "https://api.deepseek.com",
});

const result = await client.create({
  model: "deepseek-v4-flash",
  messages: [
    system("You are a concise assistant. Reply in Chinese."),
    user("用一句话说明 OCaml 的 effect system 是什么,不超过 40 个字。"),
  ],
  temperature: 0.3,
});

if (!result.ok) {
  console.error("error:", result.error);
  process.exit(1);
}

const resp = result.value;
console.log(resp.content ?? "(no content)");
console.log(
  `[finish=${resp.finishReason} | tokens: ${resp.usage.promptTokens} in / ${resp.usage.completionTokens} out / ${resp.usage.totalTokens} total]`,
);
